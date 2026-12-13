pub(crate) mod suggestions;
use crate::{
    catalog::{Episode, Error, episode_fields, episode_row},
    catalog_commands::with_catalog,
    directory::{self, EpisodeItem, ShowItem},
};
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum Track {
    Local(Episode),
    Directory(EpisodeItem),
}

#[derive(Serialize)]
struct Activity {
    episode: Track,
    played: Option<i64>,
    liked: Option<i64>,
    position: f64,
    duration: f64,
}

#[derive(Serialize)]
pub(crate) struct ListeningState {
    activity: Vec<Activity>,
    subscriptions: Vec<ShowItem>,
}

fn positive(value: &str) -> Result<i64, Error> {
    value
        .parse()
        .ok()
        .filter(|n| *n > 0)
        .ok_or(Error::Invalid("Invalid listening record."))
}

// An episode discovered before its feed was resolved can already be liked or played.
// Move that activity to the stable local catalog row in the same catalog transaction.
pub(crate) fn attach_episode(
    tx: &Transaction<'_>,
    local: i64,
    directory: i64,
) -> rusqlite::Result<()> {
    let moved = tx.execute("INSERT INTO listening_activity(episode_id,played,liked,position,duration)
        SELECT ?1,played,liked,position,duration FROM listening_activity WHERE directory_id=?2
        ON CONFLICT(episode_id) DO UPDATE SET
        position=CASE WHEN coalesce(excluded.played,0)>coalesce(played,0) THEN excluded.position ELSE position END,
        duration=max(duration,excluded.duration),
        played=nullif(max(coalesce(played,0),coalesce(excluded.played,0)),0),
        liked=nullif(max(coalesce(liked,0),coalesce(excluded.liked,0)),0)", params![local,directory])?;
    if moved > 0 {
        tx.execute(
            "DELETE FROM listening_activity WHERE directory_id=?1",
            [directory],
        )?;
    }
    Ok(())
}

pub(crate) fn show_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<ShowItem> {
    Ok(ShowItem {
        local_id: row.get::<_, i64>(0)?.to_string(),
        artwork_id: row.get::<_, Option<i64>>(1)?.map(|v| v.to_string()),
        title: row.get(2)?,
        creator: row.get(3)?,
        category: row.get(4)?,
    })
}
pub(crate) const SHOW_FIELDS: &str = "p.id,p.artwork_id,p.title,p.creator,p.category";

fn state(db: &mut Connection) -> Result<ListeningState, Error> {
    let tx = db.transaction()?;
    let subscriptions = tx.prepare(&format!("SELECT {SHOW_FIELDS} FROM subscriptions s JOIN podcasts p ON p.id=s.podcast_id ORDER BY s.id DESC"))?
        .query_map([],show_row)?.collect::<rusqlite::Result<_>>()?;
    let activity = tx.prepare(&format!("SELECT {},a.orphan,a.played,a.liked,a.position,a.duration
        FROM listening_activity a LEFT JOIN episodes e ON e.id=a.episode_id LEFT JOIN podcasts p ON p.id=e.podcast_id", episode_fields(false)))?
        .query_map([],|r| {
            let episode = if r.get::<_,Option<i64>>(0)?.is_some() { Track::Local(episode_row(r)?) } else {
                let json: String = r.get(11)?;
                Track::Directory(serde_json::from_str(&json).map_err(|e| rusqlite::Error::FromSqlConversionFailure(11, rusqlite::types::Type::Text, Box::new(e)))?)
            };
            Ok(Activity{episode,played:r.get(12)?,liked:r.get(13)?,position:r.get(14)?,duration:r.get(15)?})
        })?.collect::<rusqlite::Result<_>>()?;
    Ok(ListeningState {
        activity,
        subscriptions,
    })
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub(crate) enum Change {
    Like { value: bool },
    Play,
    Progress { position: f64, duration: f64 },
}

fn update(db: &mut Connection, key: &str, change: Change) -> Result<(), Error> {
    let (source, id) = key
        .split_once(':')
        .ok_or(Error::Invalid("Invalid episode."))?;
    let id = positive(id)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let local = match source {
        "local" => Some(id),
        "directory" => tx
            .query_row("SELECT id FROM episodes WHERE provider_id=?1", [id], |r| {
                r.get(0)
            })
            .optional()?,
        _ => return Err(Error::Invalid("Unknown episode source.")),
    };
    let row: i64 = if let Some(local) = local {
        tx.query_row(
            "INSERT INTO listening_activity(episode_id) VALUES(?1)
            ON CONFLICT(episode_id) DO UPDATE SET episode_id=excluded.episode_id RETURNING id",
            [local],
            |r| r.get(0),
        )?
    } else if let Some(row) = tx
        .query_row(
            "SELECT id FROM listening_activity WHERE directory_id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()?
    {
        row
    } else {
        let item = directory::cached_episode(&tx, id)
            .ok_or(Error::Invalid("Reopen this episode to save its details."))?;
        let json = serde_json::to_string(&item)
            .map_err(|_| Error::Invalid("Cannot save this episode."))?;
        tx.query_row(
            "INSERT INTO listening_activity(directory_id,orphan) VALUES(?1,?2) RETURNING id",
            params![id, json],
            |r| r.get(0),
        )?
    };
    match change {
        Change::Like { value } => tx.execute("UPDATE listening_activity SET liked=CASE WHEN ?2 THEN coalesce(liked,(SELECT coalesce(max(liked),0)+1 FROM listening_activity)) END WHERE id=?1",params![row,value])?,
        Change::Play => tx.execute("UPDATE listening_activity SET played=(SELECT coalesce(max(played),0)+1 FROM listening_activity) WHERE id=?1",[row])?,
        Change::Progress { position,duration } => {
            if !position.is_finite() || !duration.is_finite() || position < 0. || duration < 0. {return Err(Error::Invalid("Invalid playback position."));}
            tx.execute("UPDATE listening_activity SET position=?2,duration=?3 WHERE id=?1 AND played IS NOT NULL",params![row,position,duration])?
        }
    };
    tx.execute(
        "DELETE FROM listening_activity WHERE id=?1 AND played IS NULL AND liked IS NULL",
        [row],
    )?;
    tx.commit()?;
    Ok(())
}

pub(crate) fn follow(db: &mut Connection, podcast: i64, value: bool) -> Result<(), Error> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if value {
        let inserted = tx.execute("INSERT INTO subscriptions(podcast_id,followed_at) VALUES(?1,unixepoch()) ON CONFLICT(podcast_id) DO NOTHING",[podcast])?;
        if inserted > 0 {
            tx.execute("INSERT INTO subscription_episodes(subscription_id,episode_id)
                SELECT s.id,e.id FROM subscriptions s JOIN episodes e ON e.podcast_id=s.podcast_id
                WHERE s.podcast_id=?1 AND (e.published_at IS NULL OR e.published_at<=s.followed_at)",[podcast])?;
        }
    } else {
        tx.execute("DELETE FROM subscriptions WHERE podcast_id=?1", [podcast])?;
    }
    tx.commit()?;
    Ok(())
}

#[derive(Serialize)]
pub(crate) struct Notice {
    pub(crate) episode: Episode,
    pub(crate) unread: bool,
}

pub(crate) fn inbox(db: &mut Connection) -> Result<Vec<Notice>, Error> {
    Ok(db
        .prepare(&format!(
            "SELECT {},n.is_read FROM subscription_episodes n
        JOIN episodes e ON e.id=n.episode_id JOIN podcasts p ON p.id=e.podcast_id
        WHERE n.notice_at IS NOT NULL ORDER BY n.notice_at DESC,e.published_at DESC,e.id DESC",
            episode_fields(false)
        ))?
        .query_map([], |r| {
            Ok(Notice {
                episode: episode_row(r)?,
                unread: !r.get::<_, bool>(11)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?)
}

pub(crate) fn mark(db: &mut Connection, ids: &[String], read: bool) -> Result<(), Error> {
    let tx = db.transaction()?;
    {
        let mut stmt=tx.prepare("UPDATE subscription_episodes SET is_read=?2 WHERE episode_id=?1 AND notice_at IS NOT NULL")?;
        for id in ids {
            stmt.execute(params![positive(id)?, read])?;
        }
    }
    tx.commit()?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn get_listening_state(app: AppHandle) -> Result<ListeningState, String> {
    with_catalog(app, state).await
}
#[tauri::command]
pub(crate) async fn update_episode_activity(
    app: AppHandle,
    key: String,
    change: Change,
) -> Result<(), String> {
    with_catalog(app, move |db| update(db, &key, change)).await
}
#[tauri::command]
pub(crate) async fn set_subscription(
    app: AppHandle,
    id: String,
    value: bool,
) -> Result<(), String> {
    with_catalog(app, move |db| follow(db, positive(&id)?, value)).await
}
#[tauri::command]
pub(crate) async fn get_release_notifications(app: AppHandle) -> Result<Vec<Notice>, String> {
    with_catalog(app, inbox).await
}
#[tauri::command]
pub(crate) async fn mark_release_notifications(
    app: AppHandle,
    ids: Vec<String>,
    read: bool,
) -> Result<(), String> {
    with_catalog(app, move |db| mark(db, &ids, read)).await
}

#[cfg(test)]
mod tests;

// Recent dated releases from current subscriptions, not just unread notices.
fn subscription_episodes(db: &mut Connection, now: i64) -> Result<Vec<Episode>, Error> {
    let mut statement = db.prepare(&format!(
        "SELECT {},p.language FROM episodes e JOIN podcasts p ON p.id=e.podcast_id
         WHERE EXISTS(SELECT 1 FROM subscriptions s WHERE s.podcast_id=p.id)
         AND e.published_at IS NOT NULL AND e.published_at<=?1
         ORDER BY e.published_at DESC,e.id DESC", episode_fields(false)
    ))?;
    let mut rows = statement.query([now])?;
    let mut episodes = Vec::new();
    while let Some(row) = rows.next()? {
        if crate::home::language_base(&row.get::<_, String>(11)?).as_deref() == Some("en") {
            episodes.push(episode_row(row)?);
            if episodes.len() == 30 { break; }
        }
    }
    Ok(episodes)
}

#[tauri::command]
pub(crate) async fn get_subscription_episodes(app: AppHandle) -> Result<Vec<Episode>, String> {
    with_catalog(app, |db| {
        let now = db.query_row("SELECT unixepoch()", [], |r| r.get(0))?;
        subscription_episodes(db, now)
    }).await
}
