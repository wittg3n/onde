use super::*;
use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicU64, Ordering},
};

pub(crate) struct TestFile(pub(crate) PathBuf);

impl TestFile {
    pub(crate) fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let directory = std::env::temp_dir();
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let time = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = directory.join(format!(
            "onde-catalog-test-{}-{time}-{id}.sqlite3",
            std::process::id()
        ));
        fs::File::create_new(&path).unwrap();
        Self(path)
    }
}

impl Drop for TestFile {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn feed() -> FeedInput {
    serde_json::from_value(serde_json::json!({
        "feedUrl": "https://PUBLISHER.example.org:443/feed#fragment", "title": "Field Notes",
        "creator": "Renée", "category": "Architecture",
        "episodes": [{"title": "An old bridge", "enclosureUrl": "https://publisher.example.org/bridge.mp3",
            "description": "Lyon rivers", "durationSeconds": 123}]
    })).unwrap()
}

#[test]
fn upgrades_version_one_and_keeps_existing_data_searchable() {
    let file = TestFile::new();
    {
        let db = Connection::open(&file.0).unwrap();
        db.execute_batch(MIGRATIONS[0]).unwrap();
        db.pragma_update(None, "user_version", 1).unwrap();
        db.execute("INSERT INTO podcasts(id,feed_url,title,creator) VALUES(7,'https://archive.example.org/feed','Letters','Sam')", []).unwrap();
        db.execute("INSERT INTO episodes(id,podcast_id,guid,title) VALUES(9,7,'signed-letter','Correspondence')", []).unwrap();
    }
    let db = open(&file.0).unwrap();
    assert_eq!(search(&db, "letters").unwrap().podcasts[0].id, "7");
    assert_eq!(search(&db, "corres").unwrap().episodes[0].id, "9");
    let version: u32 = db
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap();
    assert_eq!(version as usize, MIGRATIONS.len());
    assert!(
        db.execute(
            "INSERT INTO episodes(podcast_id,title) VALUES(999,'broken')",
            []
        )
        .is_err()
    );
}

#[test]
fn refresh_preserves_ids_and_updates_the_index_after_reopen() {
    let file = TestFile::new();
    let mut db = open(&file.0).unwrap();
    let mut data = feed();
    let id = cache_feed(&mut db, &data).unwrap();
    let episode_id = search(&db, "old bridge").unwrap().episodes[0].id.clone();
    data.feed_url = "https://publisher.example.org/feed".into();
    data.provider_id = Some(42);
    data.episodes[0].guid = Some("bridge-guid".into());
    data.episodes[0].provider_id = Some(59);
    assert_eq!(id, cache_feed(&mut db, &data).unwrap());
    data.feed_url = "https://new.example.org/rss".into();
    data.episodes[0].enclosure_url = Some("https://cdn.example.org/new.mp3".into());
    data.episodes[0].title = "River crossing".into();
    assert_eq!(id, cache_feed(&mut db, &data).unwrap());
    drop(db);
    let mut db = open(&file.0).unwrap();
    assert_eq!(search(&db, "Renée").unwrap().podcasts.len(), 1);
    assert_eq!(
        search(&db, "river cross").unwrap().episodes[0].id,
        episode_id
    );
    assert!(search(&db, "bridge").unwrap().episodes.is_empty());
    let mut older = feed();
    older.episodes.clear();
    assert_eq!(cache_feed(&mut db, &older).unwrap(), id);
    let cached = podcast(&db, id).unwrap().unwrap();
    assert_eq!(cached.episodes.len(), 1);
    assert_eq!(cached.episodes[0].duration_seconds, Some(123));
    assert!(podcast(&db, -2).unwrap().is_none());
    assert!(episode(&db, -2).unwrap().is_none());
    assert!(search(&db, "\"* OR ?' --").is_ok());
}

#[test]
fn failed_batch_rolls_back_metadata_and_full_text_index() {
    let file = TestFile::new();
    let mut db = open(&file.0).unwrap();
    let mut data = feed();
    cache_feed(&mut db, &data).unwrap();
    data.title = "Accidental update".into();
    data.episodes[0].title = "Accidental episode".into();
    data.episodes
        .push(serde_json::from_value(serde_json::json!({"title":"Missing identity"})).unwrap());
    assert!(cache_feed(&mut db, &data).is_err());
    let result = search(&db, "accidental").unwrap();
    assert!(result.episodes.is_empty() && result.podcasts.is_empty());
    assert_eq!(search(&db, "old bridge").unwrap().episodes.len(), 1);
}

#[test]
fn reused_enclosures_and_conflicting_provider_ids_do_not_merge_unrelated_items() {
    let file = TestFile::new();
    let mut db = open(&file.0).unwrap();
    let mut data = feed();
    data.provider_id = Some(1);
    data.episodes[0].guid = Some("one".into());
    let id = cache_feed(&mut db, &data).unwrap();
    data.episodes[0].guid = Some("two".into());
    cache_feed(&mut db, &data).unwrap();
    assert_eq!(podcast(&db, id).unwrap().unwrap().episodes.len(), 2);
    data.episodes[0].guid = None;
    assert!(matches!(cache_feed(&mut db, &data), Err(Error::Conflict)));
    data.provider_id = Some(2);
    data.feed_url = "https://second.example.org/rss".into();
    data.episodes[0].guid = Some("one".into());
    let other = cache_feed(&mut db, &data).unwrap();
    assert_ne!(id, other);
    data.feed_url = feed().feed_url;
    assert!(matches!(cache_feed(&mut db, &data), Err(Error::Conflict)));
    assert_eq!(search(&db, "").unwrap().podcasts.len(), 2);
}

#[test]
fn concurrent_refreshes_share_one_identity_and_future_schemas_are_preserved() {
    let file = TestFile::new();
    let barrier = std::sync::Barrier::new(4);
    std::thread::scope(|scope| {
        let handles: Vec<_> = (0..4)
            .map(|_| {
                scope.spawn(|| {
                    barrier.wait();
                    let mut db = open(&file.0).unwrap();
                    cache_feed(&mut db, &feed()).unwrap()
                })
            })
            .collect();
        for handle in handles {
            assert_eq!(handle.join().unwrap(), 1);
        }
    });
    let db = open(&file.0).unwrap();
    assert_eq!(podcast(&db, 1).unwrap().unwrap().episodes.len(), 1);
    db.pragma_update(None, "user_version", 99).unwrap();
    drop(db);
    assert!(matches!(open(&file.0), Err(Error::NewerSchema)));
    let db = Connection::open(&file.0).unwrap();
    assert_eq!(
        db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
            .unwrap(),
        99
    );
    assert_eq!(
        db.query_row("SELECT title FROM podcasts", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "Field Notes"
    );
}

#[test]
fn failed_migration_leaves_the_previous_schema_and_rows_intact() {
    let file = TestFile::new();
    let db = Connection::open(&file.0).unwrap();
    db.execute_batch(MIGRATIONS[0]).unwrap();
    db.pragma_update(None, "user_version", 1).unwrap();
    // A conflicting pre-existing table makes the second half of migration 2 fail.
    db.execute_batch(
        "CREATE TABLE episode_search(existing TEXT); INSERT INTO episode_search VALUES('keep');",
    )
    .unwrap();
    drop(db);
    assert!(matches!(open(&file.0), Err(Error::Database(_))));
    let db = Connection::open(&file.0).unwrap();
    assert_eq!(
        db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
    assert_eq!(
        db.query_row("SELECT existing FROM episode_search", [], |r| r
            .get::<_, String>(0))
            .unwrap(),
        "keep"
    );
    assert_eq!(
        db.query_row(
            "SELECT count(*) FROM sqlite_master WHERE name='podcast_search'",
            [],
            |r| r.get::<_, i64>(0)
        )
        .unwrap(),
        0
    );
}

#[test]
fn publisher_identifiers_are_canonical_and_do_not_accept_local_resources() {
    assert_eq!(
        canonical_url("HTTPS://Radio.Example.Org.:443/feed?q=2#ep").unwrap(),
        "https://radio.example.org/feed?q=2"
    );
    assert!(canonical_url("https://8.8.8.8/feed").is_ok());
    for url in [
        "file:///a.xml",
        "https://user:pass@radio.example.org/rss",
        "http://127.0.0.1/feed",
        "http://[::1]/feed",
        "http://[::ffff:127.0.0.1]/rss",
        "http://intranet/feed",
        "http://host.local/feed",
    ] {
        assert!(canonical_url(url).is_err());
    }
}
