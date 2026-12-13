use super::*;
use crate::catalog::{self, FeedInput, TestFile};
use serde_json::json;

#[test]
fn history_likes_progress_and_follows_survive_reopening_the_catalog() {
    let file = TestFile::new();
    let mut db = catalog::open(&file.0).unwrap();
    let feed: FeedInput = serde_json::from_value(
        json!({"feedUrl":"https://radio.example.org/rss","title":"Radio","episodes":[
        {"guid":"a","providerId":900,"title":"One"},{"guid":"b","title":"Two"}]}),
    )
    .unwrap();
    let podcast = catalog::cache_feed(&mut db, &feed).unwrap();
    let id: i64 = db
        .query_row("SELECT id FROM episodes WHERE guid='a'", [], |r| r.get(0))
        .unwrap();
    let key = format!("local:{id}");
    follow(&mut db, podcast, true).unwrap();
    follow(&mut db, podcast, true).unwrap();
    update(&mut db, "directory:900", Change::Like { value: true }).unwrap();
    update(&mut db, &key, Change::Play).unwrap();
    update(
        &mut db,
        &key,
        Change::Progress {
            position: 12.5,
            duration: 24.,
        },
    )
    .unwrap();
    update(&mut db, "directory:900", Change::Play).unwrap();
    drop(db);
    let mut db = catalog::open(&file.0).unwrap();
    let saved = state(&mut db).unwrap();
    assert_eq!(saved.subscriptions.len(), 1);
    assert_eq!(saved.activity.len(), 1);
    assert_eq!(saved.activity[0].position, 12.5);
    assert_eq!(saved.activity[0].duration, 24.);
    assert!(saved.activity[0].liked.is_some() && saved.activity[0].played.is_some());
    update(&mut db, &key, Change::Like { value: false }).unwrap();
    follow(&mut db, podcast, false).unwrap();
    let saved = state(&mut db).unwrap();
    assert!(
        saved.subscriptions.is_empty()
            && saved.activity[0].liked.is_none()
            && saved.activity[0].played.is_some()
    );
}

#[test]
fn orphan_activity_survives_cache_eviction_and_merges_with_rss_identity() {
    let file = TestFile::new();
    let mut db = catalog::open(&file.0).unwrap();
    let json = json!({"episodes":[{"directoryId":"850","podcastDirectoryId":"10","title":"Tape","podcastTitle":"Radio","description":"Details","durationSeconds":60}],"podcasts":[],"categories":[]});
    db.execute("INSERT INTO directory_cache(request_key,fetched_at,payload) VALUES('https://api.podcastindex.org/api/1.0/episodes/byid?id=850',1,?1)",[json.to_string()]).unwrap();
    update(&mut db, "directory:850", Change::Like { value: true }).unwrap();
    db.execute("DELETE FROM directory_cache", []).unwrap();
    update(&mut db, "directory:850", Change::Play).unwrap();
    assert!(matches!(
        state(&mut db).unwrap().activity[0].episode,
        Track::Directory(_)
    ));
    let mut feed:FeedInput=serde_json::from_value(json!({"feedUrl":"https://radio.example.org/rss","title":"Radio","episodes":[{"guid":"g","title":"Tape"}]})).unwrap();
    catalog::cache_feed(&mut db, &feed).unwrap();
    let id: i64 = db
        .query_row("SELECT id FROM episodes", [], |r| r.get(0))
        .unwrap();
    let key = format!("local:{id}");
    update(&mut db, &key, Change::Play).unwrap();
    update(
        &mut db,
        &key,
        Change::Progress {
            position: 42.,
            duration: 60.,
        },
    )
    .unwrap();
    feed.episodes[0].provider_id = Some(850);
    catalog::cache_feed(&mut db, &feed).unwrap();
    let saved = state(&mut db).unwrap();
    assert_eq!(saved.activity.len(), 1);
    assert!(matches!(saved.activity[0].episode, Track::Local(_)));
    assert_eq!(saved.activity[0].position, 42.);
    assert!(saved.activity[0].liked.is_some());
}

#[test]
fn home_releases_only_include_english_current_subscriptions_in_date_order() {
    let file = TestFile::new();
    let mut db = catalog::open(&file.0).unwrap();
    for (title, lang, date, followed) in [("English older", "en", 10, true), ("French", "fr", 20, true), ("Unknown", "", 30, true), ("English newer", "en-US", 40, true), ("Unfollowed", "en", 50, false), ("Future", "en", 100, true)] {
        let feed: FeedInput = serde_json::from_value(json!({"feedUrl":format!("https://example.org/{date}"), "title":title,"language":lang,"episodes":[{"guid":"a","title":title,"publishedAt":date}]})).unwrap();
        let id = catalog::cache_feed(&mut db, &feed).unwrap();
        if followed { follow(&mut db, id, true).unwrap(); }
    }
    let items = subscription_episodes(&mut db, 60).unwrap();
    assert_eq!(items.iter().map(|e| e.title.as_str()).collect::<Vec<_>>(), ["English newer", "English older"]);
}
