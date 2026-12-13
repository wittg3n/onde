use super::{FEED_LOCKS, PublisherFeeds, feed::Document, storage};
use crate::{catalog, catalog_commands::open_catalog};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use tauri::{AppHandle, Manager};

struct Follow {
    id: i64,
    url: String,
    since: i64,
    checked: Option<i64>,
}

pub(super) fn check(
    db: &mut Connection,
    podcast: i64,
    now: i64,
    force: bool,
    fetch: impl FnOnce(&str) -> Result<Document, String>,
) -> Result<usize, String> {
    let follow = db
        .query_row(
            "SELECT s.id,p.feed_url,s.followed_at,s.checked_at
        FROM subscriptions s JOIN podcasts p ON p.id=s.podcast_id WHERE p.id=?1",
            [podcast],
            |r| {
                Ok(Follow {
                    id: r.get(0)?,
                    url: r.get(1)?,
                    since: r.get(2)?,
                    checked: r.get(3)?,
                })
            },
        )
        .optional()
        .map_err(storage)?;
    let Some(follow) = follow else { return Ok(0) };
    if !force
        && follow
            .checked
            .is_some_and(|last| (0..900).contains(&(now - last)))
    {
        return Ok(0);
    }
    let doc = fetch(&follow.url)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(storage)?;
    // A follow created while the network is busy has its own baseline.
    let active = tx
        .execute(
            "UPDATE subscriptions SET checked_at=?2 WHERE id=?1",
            params![follow.id, now],
        )
        .map_err(storage)?;
    if active == 0 {
        return Ok(0);
    }
    let mut added = 0;
    let mut before_known_item = true;
    for episode in &doc.episodes {
        let id = catalog::cache_episode(&tx, podcast, episode).map_err(|e| e.message())?;
        if episode.published_at.is_some_and(|date| date > now) {
            continue;
        }
        let release = match episode.published_at {
            Some(date) => date > follow.since,
            None => follow.checked.is_some() && before_known_item,
        };
        let inserted = tx
            .execute(
                "INSERT INTO subscription_episodes(subscription_id,episode_id,notice_at)
            VALUES(?1,?2,?3) ON CONFLICT(subscription_id,episode_id) DO NOTHING",
                params![follow.id, id, release.then_some(now)],
            )
            .map_err(storage)?;
        if inserted == 0 {
            before_known_item = false;
        }
        if release {
            added += inserted;
        }
    }
    tx.commit().map_err(storage)?;
    Ok(added)
}

#[tauri::command]
pub(crate) async fn refresh_subscription(
    app: AppHandle,
    id: String,
    force: bool,
) -> Result<usize, String> {
    let podcast = id
        .parse::<i64>()
        .ok()
        .filter(|n| *n > 0)
        .ok_or("Invalid subscription.")?;
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);
    let guard = FEED_LOCKS[podcast as usize % FEED_LOCKS.len()].lock().await;
    let permit = SLOTS
        .acquire()
        .await
        .map_err(|_| "Release checks are unavailable.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let (_guard, _permit) = (guard, permit);
        let mut db = open_catalog(&app)?;
        let now = db
            .query_row("SELECT unixepoch()", [], |r| r.get(0))
            .map_err(storage)?;
        check(&mut db, podcast, now, force, |url| {
            app.state::<PublisherFeeds>().fetch(url)
        })
    })
    .await
    .map_err(|_| "The release check was interrupted.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::{EpisodeInput, FeedInput, TestFile};
    use serde_json::json;

    fn document(rows: &[(&str, Option<i64>)]) -> Document {
        Document {
            episodes: rows
                .iter()
                .map(|(name, date)| EpisodeInput {
                    title: (*name).into(),
                    guid: Some((*name).into()),
                    published_at: *date,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn baseline_offline_catchup_backfills_read_and_refollow() {
        let file = TestFile::new();
        let mut db = catalog::open(&file.0).unwrap();
        let feed: FeedInput = serde_json::from_value(
            json!({"feedUrl":"https://radio.example.org/rss","title":"Radio"}),
        )
        .unwrap();
        let id = catalog::cache_feed(&mut db, &feed).unwrap();
        crate::listening::follow(&mut db, id, true).unwrap();
        db.execute("UPDATE subscriptions SET followed_at=100", [])
            .unwrap();
        assert!(check(&mut db, id, 101, true, |_| Err("offline".into())).is_err());
        assert_eq!(
            check(&mut db, id, 120, true, |_| Ok(document(&[
                ("new", Some(110)),
                ("old", Some(50)),
                ("undated", None),
                ("scheduled", Some(180))
            ])))
            .unwrap(),
            1
        );
        assert_eq!(
            check(&mut db, id, 130, false, |_| panic!("recently checked")).unwrap(),
            0
        );
        assert_eq!(
            check(&mut db, id, 200, true, |_| Ok(document(&[
                ("another", None),
                ("scheduled", Some(180)),
                ("new", Some(110)),
                ("backfill", Some(85)),
                ("old undated", None)
            ])))
            .unwrap(),
            2
        );
        let notices = crate::listening::inbox(&mut db).unwrap();
        assert_eq!(notices.len(), 3);
        let ids = notices
            .iter()
            .map(|n| n.episode.id.clone())
            .collect::<Vec<_>>();
        crate::listening::mark(&mut db, &ids, true).unwrap();
        drop(db);
        let mut db = catalog::open(&file.0).unwrap();
        assert!(
            crate::listening::inbox(&mut db)
                .unwrap()
                .iter()
                .all(|n| !n.unread)
        );
        assert_eq!(
            check(&mut db, id, 250, true, |_| Ok(document(&[
                ("new", Some(110)),
                ("another", None)
            ])))
            .unwrap(),
            0
        );
        crate::listening::follow(&mut db, id, false).unwrap();
        assert_eq!(
            check(&mut db, id, 260, true, |_| panic!("unfollowed")).unwrap(),
            0
        );
        assert!(crate::listening::inbox(&mut db).unwrap().is_empty());
        crate::listening::follow(&mut db, id, true).unwrap();
        assert_eq!(
            check(&mut db, id, 300, true, |_| Ok(document(&[(
                "new",
                Some(110)
            )])))
            .unwrap(),
            0
        );
    }
}
