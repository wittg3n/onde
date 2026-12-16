pub(crate) mod feed;
pub(crate) mod subscriptions;
#[cfg(test)]
mod tests;

use crate::{
    catalog::{self, Episode, episode_fields, episode_row},
    catalog_commands::open_catalog,
    directory,
};
use rusqlite::{Connection, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub(crate) struct PublisherFeeds(pub(crate) std::sync::OnceLock<reqwest::Client>);

impl PublisherFeeds {
    pub(crate) fn fetch(&self, url: &str) -> Result<feed::Document, String> {
        if self.0.get().is_none() {
            let client = crate::media::publisher::client()
                .map_err(|_| "Couldn't open the publisher feed client.")?;
            let _ = self.0.set(client);
        }
        feed::fetch(self.0.get().unwrap(), url)
    }
}

pub(crate) const PAGE_SIZE: i64 = 32;
const REFRESH: i64 = 24 * 60 * 60;
const INVALID_CURSOR: &str = "This episode list has changed. Reopen the podcast.";
static FEED_LOCKS: [tokio::sync::Mutex<()>; 32] = [const { tokio::sync::Mutex::const_new(()) }; 32];

#[derive(Serialize, Deserialize)]
enum Position {
    Rows {
        floor: i64,
        upper: i64,
        date: Option<i64>,
        id: i64,
    },
    Sources {
        through: i64,
        step: u64,
    },
}

#[derive(Serialize, Deserialize)]
struct Cursor {
    podcast: i64,
    position: Position,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Page {
    episodes: Vec<Episode>,
    next_cursor: Option<String>,
}

fn cursor(podcast: i64, position: Position) -> String {
    serde_json::to_string(&Cursor { podcast, position }).expect("serializable archive cursor")
}

struct Sources {
    feed_url: String,
    provider: Option<i64>,
    root_checked: i64,
    next: Option<String>,
    directory_checked: i64,
}

impl Sources {
    fn read(db: &Connection, podcast: i64) -> Result<Self, String> {
        db.query_row("SELECT p.feed_url,p.provider_id,coalesce(a.root_checked,0),
            (SELECT url FROM episode_archive_documents WHERE podcast_id=p.id AND fetched=0 ORDER BY id LIMIT 1),
            coalesce(a.directory_checked,0)
            FROM podcasts p LEFT JOIN episode_archives a ON a.podcast_id=p.id WHERE p.id=?1", [podcast], |r| {
            Ok(Self {feed_url:r.get(0)?,provider:r.get(1)?,root_checked:r.get(2)?,next:r.get(3)?,directory_checked:r.get(4)?})
        }).map_err(storage)
    }

    fn pending(&self, now: i64) -> bool {
        self.root_checked <= now - REFRESH
            || self.next.is_some()
            || (self.provider.is_some() && self.directory_checked <= now - REFRESH)
    }
}

fn storage(e: rusqlite::Error) -> String {
    catalog::Error::from(e).message()
}

fn high_water(db: &Connection, podcast: i64) -> Result<i64, String> {
    db.query_row(
        "SELECT coalesce(max(id),0) FROM episodes WHERE podcast_id=?1",
        [podcast],
        |r| r.get(0),
    )
    .map_err(storage)
}

fn rows(
    db: &Connection,
    podcast: i64,
    floor: i64,
    upper: i64,
    after: Option<(Option<i64>, i64)>,
    more_sources: bool,
) -> Result<Page, String> {
    let boundary = match after {
        Some((Some(_), _)) => "AND ((e.published_at,e.id) < (?4,?5) OR e.published_at IS NULL)",
        Some((None, _)) => "AND e.published_at IS NULL AND e.id < ?5",
        None => "",
    };
    let sql = format!(
        "SELECT {} FROM episodes e JOIN podcasts p ON p.id=e.podcast_id
        WHERE e.podcast_id=?1 AND e.id>?2 AND e.id<=?3 {boundary}
        ORDER BY e.published_at DESC,e.id DESC LIMIT ?6",
        episode_fields(false)
    );
    let (date, id) = after.unwrap_or((None, 0));
    let mut stmt = db.prepare(&sql).map_err(storage)?;
    let mut episodes: Vec<_> = stmt
        .query_map(
            params![podcast, floor, upper, date, id, PAGE_SIZE + 1],
            episode_row,
        )
        .map_err(storage)?
        .collect::<Result<_, _>>()
        .map_err(storage)?;
    let next = if episodes.len() > PAGE_SIZE as usize {
        episodes.pop();
        let last = episodes.last().unwrap();
        Some(Position::Rows {
            floor,
            upper,
            date: last.published_at,
            id: last.id.parse().expect("SQLite row id"),
        })
    } else if more_sources || high_water(db, podcast)? > upper {
        Some(Position::Sources {
            through: upper,
            step: 0,
        })
    } else {
        None
    };
    Ok(Page {
        episodes,
        next_cursor: next.map(|p| cursor(podcast, p)),
    })
}

fn store_document(
    db: &mut Connection,
    podcast: i64,
    url: &str,
    root: bool,
    doc: feed::Document,
    now: i64,
) -> Result<(), String> {
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(storage)?;
    tx.execute(
        "INSERT OR IGNORE INTO episode_archives(podcast_id) VALUES(?1)",
        [podcast],
    )
    .map_err(storage)?;
    if root {
        tx.execute(
            "DELETE FROM episode_archive_documents WHERE podcast_id=?1",
            [podcast],
        )
        .map_err(storage)?;
        tx.execute(
            "UPDATE episode_archives SET root_checked=?2 WHERE podcast_id=?1",
            params![podcast, now],
        )
        .map_err(storage)?;
        if let Some(art) =
            catalog::media_id(&tx, "image", doc.artwork.as_deref()).map_err(|e| e.message())?
        {
            tx.execute(
                "UPDATE podcasts SET artwork_id=?2 WHERE id=?1",
                params![podcast, art],
            )
            .map_err(storage)?;
        }
    }
    for episode in &doc.episodes {
        catalog::cache_episode(&tx, podcast, episode).map_err(|e| e.message())?;
    }
    tx.execute(
        "INSERT INTO episode_archive_documents(podcast_id,url,fetched) VALUES(?1,?2,1)
         ON CONFLICT(podcast_id,url) DO UPDATE SET fetched=1",
        params![podcast, url],
    )
    .map_err(storage)?;
    for next in doc.links {
        tx.execute(
            "INSERT OR IGNORE INTO episode_archive_documents(podcast_id,url) VALUES(?1,?2)",
            params![podcast, next],
        )
        .map_err(storage)?;
    }
    tx.commit().map_err(storage)
}

fn store_directory(
    db: &mut Connection,
    podcast: i64,
    provider: i64,
    full: bool,
    now: i64,
) -> Result<(), String> {
    let body = directory::archive_items(provider, if full { 1000 } else { PAGE_SIZE as u16 })?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(storage)?;
    directory::store_archive_items(&tx, provider, &body)?;
    if full {
        tx.execute(
            "INSERT INTO episode_archives(podcast_id,directory_checked) VALUES(?1,?2)
            ON CONFLICT(podcast_id) DO UPDATE SET directory_checked=excluded.directory_checked",
            params![podcast, now],
        )
        .map_err(storage)?;
    }
    tx.commit().map_err(storage)
}

fn load(
    db: &mut Connection,
    podcast: i64,
    position: Option<Position>,
    now: i64,
    fetch: &impl Fn(&str) -> Result<feed::Document, String>,
) -> Result<Page, String> {
    let mut sources = Sources::read(db, podcast)?;
    let first = position.is_none();
    let mut upper = high_water(db, podcast)?;
    let (floor, step) = match position {
        Some(Position::Rows {
            floor,
            upper,
            date,
            id,
        }) => {
            return rows(
                db,
                podcast,
                floor,
                upper,
                Some((date, id)),
                sources.pending(now),
            );
        }
        Some(Position::Sources { through, step }) => (through, step),
        None => (0, 0),
    };
    // On a cold directory record get a small first slice before indexing large feeds.
    // Cached rows can already be rendered by the detail response during a refresh.
    let mut root_error = None;
    if first {
        if upper == 0
            && let Some(provider) = sources.provider
            && sources.root_checked == 0
        {
            let _ = store_directory(db, podcast, provider, false, now);
            upper = high_water(db, podcast)?;
        } else if sources.root_checked <= now - REFRESH {
            match fetch(&sources.feed_url) {
                Ok(doc) => store_document(db, podcast, &sources.feed_url, true, doc, now)?,
                Err(error) => root_error = Some(error),
            }
            sources = Sources::read(db, podcast)?;
            upper = high_water(db, podcast)?;
        }
    }
    if upper > floor {
        return rows(db, podcast, floor, upper, None, sources.pending(now));
    }
    // A publisher may link through duplicate or empty documents. Yield after
    // a few such documents and resume the persisted link on the next request.
    for _ in 0..4 {
        let root = sources.root_checked <= now - REFRESH;
        if let Some(url) = if root {
            Some(&sources.feed_url)
        } else {
            sources.next.as_ref()
        } && root_error.is_none()
        {
            match fetch(url) {
                Ok(doc) => store_document(db, podcast, url, root, doc, now)?,
                Err(error) => root_error = Some(error),
            }
        } else if let Some(provider) = sources
            .provider
            .filter(|_| sources.directory_checked <= now - REFRESH)
        {
            store_directory(db, podcast, provider, true, now)
                .map_err(|e| root_error.as_ref().map(|r| format!("{r} {e}")).unwrap_or(e))?;
        } else if let Some(error) = root_error {
            return Err(error);
        } else {
            break;
        }
        sources = Sources::read(db, podcast)?;
        upper = high_water(db, podcast)?;
        if upper > floor {
            return rows(db, podcast, floor, upper, None, sources.pending(now));
        }
    }
    if let Some(error) = root_error {
        return Err(error);
    }
    Ok(Page {
        episodes: vec![],
        next_cursor: sources.pending(now).then(|| {
            cursor(
                podcast,
                Position::Sources {
                    through: upper,
                    step: step.saturating_add(1),
                },
            )
        }),
    })
}

#[tauri::command]
pub(crate) async fn get_podcast_episode_page(
    app: AppHandle,
    id: String,
    cursor: Option<String>,
) -> Result<Page, String> {
    let podcast = id
        .parse::<i64>()
        .ok()
        .filter(|v| *v > 0)
        .ok_or("Invalid podcast identifier.")?;
    let position = cursor
        .map(|s| {
            let value: Cursor = if s.len() <= 256 {
                serde_json::from_str(&s).ok()
            } else {
                None
            }
            .ok_or(INVALID_CURSOR)?;
            if value.podcast != podcast {
                return Err(INVALID_CURSOR);
            }
            Ok(value.position)
        })
        .transpose()?;
    // Coalesce overlapping requests to index the same feed, including two open windows.
    let guard = FEED_LOCKS[podcast as usize % FEED_LOCKS.len()].lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let mut db = open_catalog(&app)?;
        let now = db
            .query_row("SELECT unixepoch()", [], |r| r.get(0))
            .map_err(storage)?;
        let feeds = app.state::<PublisherFeeds>();
        load(&mut db, podcast, position, now, &|url| feeds.fetch(url))
    })
    .await
    .map_err(|_| "The episode archive request was interrupted.".to_string())?
}

pub(crate) mod queue;
