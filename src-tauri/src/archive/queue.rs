use super::{FEED_LOCKS, PublisherFeeds, REFRESH, Sources, storage, store_directory, store_document};
use crate::{catalog::{Episode, episode_fields, episode_row}, catalog_commands::open_catalog, directory::{self, DirectoryRequest}};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct QueueResult {
    episodes: Vec<Episode>,
    warning: Option<String>,
}

fn anchor(db: &Connection, kind: &str, id: i64) -> Result<Option<(i64, i64, Option<i64>)>, String> {
    let sql = match kind {
        "local" => "SELECT id,podcast_id,published_at FROM episodes WHERE id=?1",
        "directory" => "SELECT id,podcast_id,published_at FROM episodes WHERE provider_id=?1 ORDER BY id LIMIT 1",
        _ => return Err("Invalid episode source.".into()),
    };
    db.query_row(sql, [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .optional().map_err(storage)
}

// Same ordering as the archive: newest first, stable ID tie-break, unknown dates last.
fn successors(db: &Connection, (id, podcast, date): (i64, i64, Option<i64>), excluded: &str, count: u32) -> Result<Vec<Episode>, String> {
    let sql = format!("SELECT {} FROM episodes e JOIN podcasts p ON p.id=e.podcast_id
        WHERE e.podcast_id=?1 AND e.audio_id IS NOT NULL AND
        ((?2 IS NOT NULL AND (e.published_at<?2 OR e.published_at IS NULL OR (e.published_at=?2 AND e.id<?3)))
         OR (?2 IS NULL AND e.published_at IS NULL AND e.id<?3))
        AND NOT EXISTS (SELECT 1 FROM json_each(?4) x WHERE x.value='local:'||e.id OR x.value='directory:'||e.provider_id)
        ORDER BY e.published_at DESC,e.id DESC LIMIT ?5", episode_fields(false));
    let mut stmt = db.prepare(&sql).map_err(storage)?;
    let items = stmt.query_map(params![podcast, date, id, excluded, count], episode_row)
        .map_err(storage)?.collect::<Result<Vec<_>, _>>().map_err(storage)?;
    Ok(items)
}

#[tauri::command]
pub(crate) async fn get_queue_successors(app: AppHandle, key: String, excluded: Vec<String>, count: u32) -> Result<QueueResult, String> {
    let (kind, raw) = key.split_once(':').ok_or("Invalid episode identifier.")?;
    let kind = kind.to_owned();
    let id = raw.parse::<i64>().ok().filter(|n| *n > 0).ok_or("Invalid episode identifier.")?;
    if !matches!(kind.as_str(), "local" | "directory") || !(1..=10).contains(&count) || excluded.len() > 20000 || excluded.iter().any(|key| key.len() > 64) {
        return Err("Invalid queue request.".into());
    }
    let json = serde_json::to_string(&excluded).map_err(|_| "Invalid queue exclusions.")?;
    // Directory-only episodes may not yet have a local catalog record. Resolve the
    // parent using the existing authenticated directory commands, never raw URLs.
    let app_read = app.clone();
    let kind_read = kind.clone();
    let found = tauri::async_runtime::spawn_blocking(move || {
        anchor(&open_catalog(&app_read)?, &kind_read, id)
    }).await.map_err(|_| "Queue lookup interrupted.")??;
    let found = if found.is_none() && kind == "directory" {
        let result = directory::query_directory(app.clone(), DirectoryRequest::Episode { id: id.to_string() }).await?;
        let episode = result.page.episodes.into_iter().next().ok_or("Episode not found in the directory.")?;
        let feed = episode.podcast_directory_id;
        directory::query_directory(app.clone(), DirectoryRequest::Feed { id: feed.clone() }).await?;
        // Force normalization of the archive in the catalog below, even when
        // the cached directory response still describes an orphan episode.
        let provider = feed.parse::<i64>().map_err(|_| "Invalid podcast identifier.")?;
        let app_read = app.clone();
        let podcast: i64 = tauri::async_runtime::spawn_blocking(move || {
            open_catalog(&app_read)?.query_row("SELECT id FROM podcasts WHERE provider_id=?1", [provider], |r| r.get(0)).map_err(storage)
        }).await.map_err(|_| "Queue lookup interrupted.")??;
        let guard = FEED_LOCKS[podcast as usize % FEED_LOCKS.len()].lock().await;
        let app_read = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let _guard = guard;
            let mut db = open_catalog(&app_read)?;
            if let Some(value) = anchor(&db, "directory", id)? { return Ok(Some(value)); }
            let now = db.query_row("SELECT unixepoch()", [], |r| r.get(0)).map_err(storage)?;
            store_directory(&mut db, podcast, provider, true, now)?;
            anchor(&db, "directory", id)
        }).await.map_err(|_| "Queue lookup interrupted.")??
    } else { found };
    let mut position = found.ok_or("This episode is not yet available in the local archive.")?;
    let podcast = position.1;
    let guard = FEED_LOCKS[podcast as usize % FEED_LOCKS.len()].lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let mut db = open_catalog(&app)?;
        let now: i64 = db.query_row("SELECT unixepoch()", [], |r| r.get(0)).map_err(storage)?;
        let mut items = successors(&db, position, &json, count)?;
        let sources = Sources::read(&db, podcast)?;
        // A catalog can contain sparse search results before the feed has ever
        // been indexed. Resolve the real archive once before trusting that order.
        let unindexed = sources.root_checked == 0 && sources.directory_checked == 0;
        if items.len() >= count as usize && !unindexed { return Ok(QueueResult { episodes: items, warning: None }); }
        let feeds = app.state::<PublisherFeeds>();
        let mut warning = None;
        let mut attempted_root = false;
        let mut attempted_directory = false;
        let mut failed_link = false;
        // Bounded work: use local data first; only extend the archive on shortage.
        for _ in 0..4 {
            let sources = Sources::read(&db, podcast)?;
            let root = !attempted_root && sources.root_checked <= now - REFRESH;
            let outcome = if root {
                attempted_root = true;
                feeds.fetch(&sources.feed_url).and_then(|doc| store_document(&mut db, podcast, &sources.feed_url, true, doc, now))
            } else if let Some(url) = sources.next.as_ref().filter(|_| !failed_link) {
                let result = feeds.fetch(url).and_then(|doc| store_document(&mut db, podcast, url, false, doc, now));
                if result.is_err() { failed_link = true; }
                result
            } else if let Some(provider) = sources.provider.filter(|_| !attempted_directory && sources.directory_checked <= now - REFRESH) {
                attempted_directory = true;
                store_directory(&mut db, podcast, provider, true, now)
            } else { break; };
            if let Err(error) = outcome {
                warning = Some(error);
                if items.len() >= count as usize { break; }
                continue;
            }
            position = anchor(&db, "local", position.0)?.unwrap_or(position);
            items = successors(&db, position, &json, count)?;
            if items.len() >= count as usize { warning = None; break; }
        }
        // More archive pages may exist beyond this bounded request. Expose a
        // retry rather than claiming the entire publisher archive is exhausted.
        if items.len() < count as usize && warning.is_none() && Sources::read(&db, podcast)?.pending(now) {
            warning = Some("More episodes may be available. Retry to extend the archive.".into());
        }
        Ok(QueueResult { episodes: items, warning })
    }).await.map_err(|_| "Queue request interrupted.".to_string())?
}
