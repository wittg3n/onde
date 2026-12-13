use super::*;
use DirectoryRequest::*;
use serde_json::json;
use std::{cell::Cell, path::Path};

fn database() -> Connection {
    catalog::open(Path::new(":memory:")).unwrap()
}
fn show() -> Value {
    json!({"id":71,"url":"https://publisher.example.org/feed","title":"City archive","author":"A Studio",
        "categories":{"9":"Design","3":"Arts"},"language":"en","description":"Oral histories"})
}
fn episode() -> Value {
    json!({"id":92,"feedId":71,"title":"Bridge survey","feedTitle":"City archive","description":"<b>Field notes</b>",
        "guid":"field-92","datePublished":1700000000,"enclosureUrl":"https://publisher.example.org/bridge.mp3"})
}
fn fixture(url: &Url) -> Result<Value, Failure> {
    Ok(match url.path().strip_prefix("/api/1.0/").unwrap() {
        "search/byterm" | "podcasts/trending" => json!({"status":"true","feeds":[show()]}),
        "podcasts/byfeedid" => json!({"status":"true","feed":show()}),
        "episodes/byfeedid" => {
            let mut item = episode();
            item.as_object_mut().unwrap().remove("feedTitle");
            json!({"status":true,"items":[item]})
        }
        "episodes/byid" => json!({"status":"true","episode":episode()}),
        "search/byperson" | "recent/episodes" => json!({"status":true,"items":[episode()]}),
        "categories/list" => json!({"status":"true","feeds":[{"id":9,"name":"Design"}]}),
        _ => panic!("unexpected request path"),
    })
}

#[test]
fn directory_persists_publisher_art_and_playback_across_partial_offline_replies() {
    let mut db = database();
    let tx = db.transaction().unwrap();
    let mut series = show();
    series["image"] = json!("");
    series["artwork"] = json!("https://publisher.example.org/cover.jpg");
    let podcast = read_show(&tx, &series).unwrap().unwrap();
    let mut row = episode();
    row["image"] = json!("https://publisher.example.org/bridge.jpg");
    let item = read_episode(&tx, &row, Some(71)).unwrap().unwrap();
    assert!(item.audio_id.is_some() && item.artwork_id.is_some());
    assert_eq!(item.podcast_artwork_id, podcast.artwork_id);
    assert_ne!(item.artwork_id, item.podcast_artwork_id);
    let request = Episode { id: "92".into() };
    let old = json!({"podcasts":[],"categories":[],"episodes":[{
        "directoryId":"92","localId":item.local_id,"podcastDirectoryId":"71","podcastLocalId":podcast.local_id,
        "title":"Bridge survey","podcastTitle":"City archive","description":""
    }]});
    tx.execute(
        "INSERT INTO directory_cache(request_key,fetched_at,partial,payload) VALUES(?1,10,1,?2)",
        params![request.url().unwrap().as_str(), old.to_string()],
    )
    .unwrap();
    tx.commit().unwrap();
    let reply = load(&mut db, &request, 8000, &|_| Err(Failure::Offline)).unwrap();
    let cached = &reply.page.episodes[0];
    assert_eq!(cached.audio_id, item.audio_id);
    assert_eq!(cached.artwork_id, item.artwork_id);
    assert_eq!(cached.podcast_artwork_id, item.podcast_artwork_id);
}

#[test]
fn urls_encode_user_text_limit_results_and_reject_invalid_inputs() {
    let special = "پارک & art";
    let search = Search {
        query: special.into(),
    }
    .url()
    .unwrap();
    assert_eq!(search.host_str(), Some("api.podcastindex.org"));
    assert_eq!(
        search.query_pairs().collect::<Vec<_>>(),
        vec![("q".into(), special.into()), ("max".into(), "24".into())]
    );
    let trending = Trending {
        category: Some(9),
        language: Some("EN-GB".into()),
    }
    .url()
    .unwrap();
    assert_eq!(trending.query(), Some("max=24&cat=9&lang=en-gb"));
    assert_eq!(
        Episodes { id: "0071".into() }.url().unwrap().query(),
        Some("id=71&max=60")
    );
    for request in [
        Search { query: " ".into() },
        Creator {
            query: "a\nb".into(),
        },
        Episode { id: "-1".into() },
        Feed {
            id: "https://example.org".into(),
        },
        Trending {
            category: Some(0),
            language: None,
        },
        Trending {
            category: None,
            language: Some("en&max=999".into()),
        },
    ] {
        assert!(matches!(request.url(), Err(Error::Input(_))));
    }
}

#[test]
fn all_eight_shapes_share_stable_catalog_ids_and_index_metadata() {
    let mut db = database();
    let search = load(
        &mut db,
        &Search {
            query: "city".into(),
        },
        100,
        &fixture,
    )
    .unwrap();
    let local_id = &search.page.podcasts[0].local_id;
    let trending = load(
        &mut db,
        &Trending {
            category: Some(9),
            language: Some("en".into()),
        },
        101,
        &fixture,
    )
    .unwrap();
    assert_eq!(&trending.page.podcasts[0].local_id, local_id);
    let feed = load(&mut db, &Feed { id: "71".into() }, 102, &fixture).unwrap();
    assert_eq!(feed.page.podcasts[0].category, "Arts, Design");
    let archive = load(&mut db, &Episodes { id: "71".into() }, 103, &fixture).unwrap();
    let local_episode = archive.page.episodes[0].local_id.as_ref().unwrap();
    assert_eq!(archive.page.episodes[0].podcast_title, "City archive");
    for request in [
        Creator {
            query: "A Studio".into(),
        },
        Recent,
        Episode { id: "92".into() },
    ] {
        let data = load(&mut db, &request, 104, &fixture).unwrap();
        assert_eq!(data.page.episodes[0].local_id.as_ref(), Some(local_episode));
        let serialized = serde_json::to_string(&data).unwrap();
        assert!(!serialized.contains("publisher.example.org") && !serialized.contains("field-92"));
    }
    assert_eq!(
        load(&mut db, &Categories, 105, &fixture)
            .unwrap()
            .page
            .categories[0]
            .name,
        "Design"
    );
    assert_eq!(
        catalog::search(&db, "Bridge").unwrap().episodes[0].id,
        *local_episode
    );
    assert_eq!(
        catalog::podcast(&db, local_id.parse().unwrap())
            .unwrap()
            .unwrap()
            .podcast
            .directory_id
            .as_deref(),
        Some("71")
    );
}

#[test]
fn fresh_cache_skips_network_and_expired_cache_survives_refresh_failure() {
    let mut db = database();
    let request = Search {
        query: "City".into(),
    };
    let count = Cell::new(0);
    let fetch = |url: &Url| {
        count.set(count.get() + 1);
        fixture(url)
    };
    load(&mut db, &request, 1000, &fetch).unwrap();
    let fresh = load(&mut db, &request, 1299, &fetch).unwrap();
    assert_eq!(
        (count.get(), fresh.fetched_at, fresh.warning),
        (1, 1000, None)
    );
    for (index, failure) in [
        Failure::Offline,
        Failure::RateLimited,
        Failure::Credentials,
        Failure::Authentication,
    ]
    .into_iter()
    .enumerate()
    {
        let cached = load(&mut db, &request, 1300 + index as i64, &|_| Err(failure)).unwrap();
        assert_eq!(cached.warning.as_deref(), Some(failure.message()));
        assert_eq!(cached.fetched_at, 1000);
        assert_eq!(cached.page.podcasts[0].title, "City archive");
    }
    let empty = load(&mut db, &request, 1400, &|_| {
        Ok(json!({"status":true,"feeds":[]}))
    })
    .unwrap();
    assert!(empty.page.podcasts.is_empty() && empty.warning.is_none());
    assert!(!catalog::search(&db, "City").unwrap().podcasts.is_empty());
    assert!(matches!(
        load(&mut db, &Recent, 1500, &|_| Err(Failure::Offline)),
        Err(Error::Provider(Failure::Offline))
    ));
}

#[test]
fn a_recent_episode_without_a_feed_url_opens_offline_and_resolves_its_parent_online() {
    let mut db = database();
    let recent = load(&mut db, &Recent, 100, &fixture).unwrap();
    assert!(recent.page.episodes[0].local_id.is_none());
    let detail = Episode { id: "92".into() };
    let offline = load(&mut db, &detail, 101, &|_| Err(Failure::Offline)).unwrap();
    assert_eq!(offline.fetched_at, 100);
    assert_eq!(offline.page.episodes[0].description, "<b>Field notes</b>");
    assert!(offline.warning.is_some());
    let calls = Cell::new(0);
    let complete = load(&mut db, &detail, 102, &|url| {
        calls.set(calls.get() + 1);
        fixture(url)
    })
    .unwrap();
    assert_eq!(calls.get(), 2);
    assert!(complete.page.episodes[0].local_id.is_some());
    assert!(
        load(&mut db, &detail, 103, &|_| panic!("fresh detail fetched"))
            .unwrap()
            .warning
            .is_none()
    );
}

#[test]
fn rejects_a_wrong_parent_or_singleton_id_and_rolls_back_a_partial_page() {
    let mut db = database();
    load(&mut db, &Feed { id: "71".into() }, 100, &fixture).unwrap();
    let mut second = episode();
    second["feedId"] = json!(99);
    let wrong = json!({"status":true,"items":[episode(),second]});
    assert!(matches!(
        load(&mut db, &Episodes { id: "71".into() }, 101, &|_| Ok(
            wrong.clone()
        )),
        Err(Error::Provider(Failure::Invalid))
    ));
    assert!(catalog::search(&db, "Bridge").unwrap().episodes.is_empty());
    assert!(
        cached(&db, Episode { id: "92".into() }.url().unwrap().as_str())
            .unwrap()
            .is_none()
    );
    assert!(matches!(
        load(&mut db, &Episode { id: "999".into() }, 102, &fixture),
        Err(Error::Provider(Failure::Invalid))
    ));
    assert!(matches!(
        load(&mut db, &Categories, 103, &|_| Ok(
            json!({"status":true,"items":[]})
        )),
        Err(Error::Provider(Failure::Invalid))
    ));
}

#[test]
fn cache_and_returned_lists_stay_within_limits() {
    let mut db = database();
    for n in 0..130 {
        load(
            &mut db,
            &Search {
                query: format!("query {n}"),
            },
            1000 + n,
            &|_| Ok(json!({"status":true,"feeds":[]})),
        )
        .unwrap();
    }
    assert_eq!(
        db.query_row("SELECT count(*) FROM directory_cache", [], |r| r
            .get::<_, i64>(0))
            .unwrap(),
        128
    );
    let rows:Vec<_>=(1..=90).map(|id|json!({"id":id,"title":"Show","url":format!("https://publisher.example.org/{id}")})).collect();
    let result = load(
        &mut db,
        &Trending {
            category: None,
            language: None,
        },
        2000,
        &|_| Ok(json!({"status":true,"feeds":rows})),
    )
    .unwrap();
    assert_eq!(result.page.podcasts.len(), 24);
}

#[test]
fn a_slower_refresh_keeps_the_newer_result_after_reopening_the_database() {
    let file = catalog::TestFile::new();
    let request = Search {
        query: "City".into(),
    };
    {
        let mut db = catalog::open(&file.0).unwrap();
        let older = load(&mut db, &request, 100, &|_| {
            let mut other = catalog::open(&file.0).unwrap();
            load(&mut other, &request, 101, &fixture).unwrap();
            Ok(json!({"status":true,"feeds":[]}))
        })
        .unwrap();
        assert_eq!(older.fetched_at, 101);
        assert_eq!(older.page.podcasts[0].title, "City archive");
    }
    let mut reopened = catalog::open(&file.0).unwrap();
    let result = load(&mut reopened, &request, 500, &|_| Err(Failure::Offline)).unwrap();
    assert_eq!(result.fetched_at, 101);
    assert_eq!(result.warning.as_deref(), Some(Failure::Offline.message()));
    assert_eq!(
        catalog::search(&reopened, "City").unwrap().podcasts[0].id,
        result.page.podcasts[0].local_id
    );
}

#[test]
fn missing_details_and_nullable_categories_are_empty_but_provider_errors_surface() {
    let mut db = database();
    let missing = Episode { id: "999".into() };
    let result = load(&mut db, &missing, 100, &|_| Err(Failure::NotFound)).unwrap();
    assert!(result.page.episodes.is_empty() && result.warning.is_none());
    assert!(
        load(&mut db, &missing, 101, &|_| panic!(
            "missing detail fetched again"
        ))
        .is_ok()
    );
    assert!(
        load(&mut db, &Categories, 100, &|_| Ok(
            json!({"status":"true","feeds":null})
        ))
        .unwrap()
        .page
        .categories
        .is_empty()
    );
    assert!(matches!(
        load(&mut db, &Recent, 100, &|_| Err(Failure::NotFound)),
        Err(Error::Provider(Failure::NotFound))
    ));
}

#[test]
#[ignore = "uses runtime credentials and the live Podcast Index service"]
fn live_signed_catalog() {
    let mut db = database();
    let now = http::unix_time().unwrap();
    let mut get = |request| {
        load(&mut db, &request, now, &http::fetch)
            .unwrap_or_else(|e| panic!("{}", e.message()))
            .page
    };
    assert!(!get(Categories).categories.is_empty());
    let shows = get(Search {
        query: "99% Invisible".into(),
    })
    .podcasts;
    assert!(!shows.is_empty());
    let trending = get(Trending {
        category: None,
        language: Some("en".into()),
    });
    assert!(!trending.podcasts.is_empty());
    let recent = get(Recent);
    assert!(!recent.episodes.is_empty());
    let item = &recent.episodes[0];
    assert!(
        !get(Feed {
            id: item.podcast_directory_id.clone()
        })
        .podcasts
        .is_empty()
    );
    assert!(
        !get(Episodes {
            id: item.podcast_directory_id.clone()
        })
        .episodes
        .is_empty()
    );
    assert!(
        !get(Episode {
            id: item.directory_id.clone()
        })
        .episodes
        .is_empty()
    );
    get(Creator {
        query: "Roman Mars".into(),
    });
}
