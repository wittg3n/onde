//! Home discovery. Charthaus determines rank; publisher feeds supply episodes.
mod http;
use crate::{archive::PublisherFeeds, catalog::{self, Episode, FeedInput}, catalog_commands::open_catalog,
    directory::ShowItem, listening::{SHOW_FIELDS, show_row}, regional::{apple_lookup, read, save}};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use tauri::{AppHandle, Manager};

const URL: &str = "https://api.chart.haus/language-charts/en?limit=100";
const KEY: &str = "charthaus:en:v1";
const UNAVAILABLE: &str = "Couldn't load the English Charthaus chart.";
const TTL: i64 = 12 * 3600;
const FEED_TTL: i64 = 3600;
const MAX_SHOWS: usize = 30;
const MAX_EPISODE_FEEDS: usize = 6;

fn storage(e: rusqlite::Error) -> String { catalog::Error::from(e).message() }
fn now(db: &Connection) -> Result<i64, String> { db.query_row("SELECT unixepoch()", [], |r| r.get(0)).map_err(storage) }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EnglishChart { podcasts: Vec<ShowItem>, warning: Option<String> }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ChartEpisodes { episodes: Vec<Episode>, excluded_ids: Vec<String> }

// The English endpoint returns a ranked array. Also accept wrapped and nested
// records, but never silently substitute a different ranking.
fn rows(value: &Value, depth: usize) -> Option<&Vec<Value>> {
    if let Some(list) = value.as_array() { return Some(list); }
    if depth == 0 { return None; }
    ["podcasts", "entries", "results", "items", "rankings", "chart", "data", "shows", "rows", "ranking"].iter()
        .find_map(|k| value.get(*k).and_then(|v| rows(v, depth - 1)))
}
fn record(row: &Value) -> &Value { row.get("podcast").filter(|v| v.is_object()).or_else(|| row.get("show").filter(|v| v.is_object())).unwrap_or(row) }
fn string<'a>(row: &'a Value, keys: &[&str]) -> Option<&'a str> {
    keys.iter().find_map(|k| row.get(*k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()))
}
fn clip(value: &str, max: usize) -> String { value[..value.floor_char_boundary(value.len().min(max))].replace('\0', "") }
fn number(value: &Value) -> Option<i64> { value.as_i64().or_else(|| value.as_str()?.parse().ok()).filter(|v| *v > 0) }
fn apple_id(row: &Value) -> Option<i64> {
    ["apple_id", "appleId", "apple_podcasts_id", "applePodcastsId", "itunes_id", "itunesId", "apple_podcast_id", "applePodcastId", "apple_podcasts", "itunes", "apple"].iter().find_map(|k| number(&row[*k]))
        .or_else(|| number(&row["platforms"]["apple"]["id"]))
        .or_else(|| number(&row["platforms"]["apple"]))
        .or_else(|| number(&row["ids"]["apple"]))
        .or_else(|| number(&row["external_ids"]["apple"]))
        .or_else(|| number(&row["externalIds"]["apple"]))
}
fn feed_url(row: &Value) -> Option<String> {
    string(row, &["rss_url", "rssUrl", "rss_feed", "rssFeed", "rss_feed_url", "rssFeedUrl", "feed_url", "feedUrl", "rss", "feed"])
        .or_else(|| string(&row["rss"], &["url", "feed_url"]))
        .or_else(|| string(&row["rss_feed"], &["url", "feed_url"]))
        .or_else(|| string(&row["feed"], &["url", "feed_url"]))
        .or_else(|| string(&row["links"], &["rss", "feed", "rss_url"]))
        .and_then(|s| catalog::canonical_url(s).ok())
}
fn accepted_language(row: &Value) -> bool {
    // The requested chart is already language-scoped; reject contradictory
    // per-show language tags rather than treating an explicit mismatch as English.
    let value = row.get("language").or_else(|| row.get("language_code")).or_else(|| row.get("languageCode"));
    match value {
        None | Some(Value::Null) => true,
        Some(v) => v.as_str().or_else(|| string(v, &["code", "iso", "language_code"])).and_then(crate::home::language_base).as_deref() == Some("en"),
    }
}
fn parse_feeds(body: &Value, fetch: &impl Fn(&str) -> Result<Value, String>) -> Result<Vec<FeedInput>, String> {
    if !accepted_language(body) { return Err("Charthaus returned a different language chart.".into()); }
    let list = rows(body, 3).ok_or("Unexpected Charthaus chart response format.")?;
    let candidates: Vec<_> = list.iter().take(100).filter(|r| accepted_language(r) && accepted_language(record(r))).collect();
    let mut ids = HashSet::new();
    let missing: Vec<_> = candidates.iter().filter_map(|row| {
        let show = record(row);
        if feed_url(show).or_else(|| feed_url(row)).is_none() { apple_id(show).or_else(|| apple_id(row)) } else { None }
    }).filter(|id| ids.insert(*id)).collect();
    // Apple lookup is metadata only; it cannot add shows to the Charthaus chart.
    let mut lookups = HashMap::new();
    let mut lookup_failure = None;
    let mut batches = missing.chunks(25).peekable();
    let mut rate_limited = false;
    let mut feeds = Vec::new();
    let mut seen = HashSet::new();
    for row in candidates {
        let show = record(row);
        let direct = feed_url(show).or_else(|| feed_url(row));
        let id = apple_id(show).or_else(|| apple_id(row));
        // Resolve batches in rank order only when needed. Lower-ranked shows
        // must not delay a complete chart or consume Apple's request quota.
        if direct.is_none() && !rate_limited
            && let Some(batch) = batches.next_if(|batch| batch.first().copied() == id)
        {
            match apple_lookup(batch, "US", fetch) {
                Ok(records) => lookups.extend(records),
                Err(error) => {
                    rate_limited = error.contains("too many requests");
                    lookup_failure = Some(error);
                }
            }
        }
        let lookup = id.and_then(|id| lookups.get(&id));
        let Some(url) = direct.or_else(|| lookup.and_then(feed_url)) else { continue; };
        let Some(title) = string(show, &["title", "name", "podcast_title", "podcast_name"]).or_else(|| string(row, &["title", "name"])).or_else(|| lookup.and_then(|v| string(v,&["collectionName", "trackName"]))) else { continue; };
        if !seen.insert(url.clone()) { continue; }
        let creator = string(show, &["author", "publisher", "publisher_name", "creator", "artist", "artist_name"])
            .or_else(|| lookup.and_then(|v| string(v,&["artistName"]))).unwrap_or_default();
        let art = string(show, &["artwork", "artwork_url", "artworkUrl", "image", "image_url", "imageUrl", "cover_url", "cover", "thumbnail_url", "cover_image_url", "coverImageUrl"])
            .or_else(|| string(&show["artwork"], &["url"]))
            .or_else(|| lookup.and_then(|v| string(v,&["artworkUrl600", "artworkUrl100"])))
            .and_then(|s| catalog::canonical_url(s).ok());
        let category = string(show, &["category", "genre", "primary_genre"]).map(str::to_owned)
            .or_else(|| show["categories"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", "))).unwrap_or_default();
        feeds.push(FeedInput { provider_id: None, feed_url: url, title: clip(title,4096), creator: clip(creator,4096),
            category: clip(&category,4096), artwork_url: art, language: "en".into(),
            description: clip(string(show,&["description", "summary"]).unwrap_or_default(),16384), episodes: vec![] });
        if feeds.len() == MAX_SHOWS { break; }
    }
    if feeds.is_empty() { return Err(lookup_failure.unwrap_or_else(|| "Charthaus returned no usable English podcast feeds. Check the API response schema.".into())); }
    Ok(feeds)
}
fn verified(db: &Connection, shows: Vec<ShowItem>) -> Result<Vec<ShowItem>, String> {
    let mut out = Vec::new();
    for show in shows {
        let lang: Option<String> = db.query_row("SELECT language FROM podcasts WHERE id=?1", [&show.local_id], |r| r.get(0)).optional().map_err(storage)?;
        if lang.as_deref().and_then(crate::home::language_base).as_deref() == Some("en") { out.push(show); }
    }
    Ok(out)
}
fn refresh(db: &mut Connection, clock: i64, fetch: &impl Fn(&str) -> Result<Value, String>) -> Result<Vec<ShowItem>, String> {
    let feeds = parse_feeds(&fetch(URL)?, fetch)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(storage)?;
    let mut shows = Vec::new();
    let mut seen = HashSet::new();
    for feed in feeds {
        let previous: Option<String> = tx.query_row("SELECT p.language FROM feed_urls f JOIN podcasts p ON p.id=f.podcast_id WHERE f.url=?1", [&feed.feed_url], |r| r.get(0)).optional().map_err(storage)?;
        if previous.as_deref().and_then(crate::home::language_base).is_some_and(|lang| lang != "en") { continue; }
        let id = catalog::upsert_feed(&tx, &feed).map_err(|e| e.message())?;
        if seen.insert(id) {
            shows.push(tx.query_row(&format!("SELECT {SHOW_FIELDS} FROM podcasts p WHERE p.id=?1"), [id], show_row).map_err(storage)?);
        }
    }
    if shows.is_empty() { return Err(UNAVAILABLE.into()); }
    save(&tx, KEY, clock, &serde_json::to_string(&shows).map_err(|_| UNAVAILABLE)?)?;
    tx.commit().map_err(storage)?;
    Ok(shows)
}
fn load(db: &mut Connection, clock: i64, fetch: &impl Fn(&str) -> Result<Value, String>) -> Result<EnglishChart, String> {
    let old = read(db, KEY)?.and_then(|(t,s)| serde_json::from_str::<Vec<ShowItem>>(&s).ok().map(|v| (t,v)));
    if let Some((t, shows)) = &old {
        if (0..TTL).contains(&(clock-t)) {
            let podcasts = verified(db, shows.clone())?;
            if !podcasts.is_empty() { return Ok(EnglishChart { podcasts, warning: None }); }
        }
    }
    match refresh(db, clock, fetch) {
        Ok(podcasts) => {
            crate::diagnostics::record(&format!("chart refreshed shows={}", podcasts.len()));
            Ok(EnglishChart { podcasts, warning: None })
        }
        Err(error) => {
            let podcasts = verified(db, old.map(|(_,v)|v).unwrap_or_default())?;
            crate::diagnostics::record(&format!("chart refresh failed cached={} reason={error}", podcasts.len()));
            if podcasts.is_empty() { Err(error) } else { Ok(EnglishChart { podcasts, warning: Some(error) }) }
        }
    }
}

#[tauri::command]
pub(crate) async fn get_home_english_chart(app: AppHandle) -> Result<EnglishChart, String> {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let guard = LOCK.lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let mut db = open_catalog(&app)?;
        let clock = now(&db)?;
        load(&mut db, clock, &http::fetcher())
    }).await.map_err(|_| UNAVAILABLE.to_owned())?
}

// New episodes are drawn only from the English chart's publisher feeds.
// Fetch a bounded set separately from the chart so the carousel can load first.
#[tauri::command]
pub(crate) async fn get_home_chart_episodes(app: AppHandle) -> Result<ChartEpisodes, String> {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let guard = LOCK.lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let mut db = open_catalog(&app)?;
        let clock = now(&db)?;
        let shows = read(&db, KEY)?.and_then(|(_,s)| serde_json::from_str::<Vec<ShowItem>>(&s).ok()).unwrap_or_default();
        let valid = verified(&db, shows.clone())?;
        let valid_ids: HashSet<_> = valid.iter().map(|s| s.local_id.clone()).collect();
        let mut excluded_ids: Vec<_> = shows.into_iter().filter(|s| !valid_ids.contains(&s.local_id)).map(|s| s.local_id).collect();
        let mut ids = Vec::new();
        let mut pending = Vec::new();
        for show in valid.into_iter().take(MAX_EPISODE_FEEDS) {
            let id: i64 = show.local_id.parse().map_err(|_| UNAVAILABLE)?;
            let url: String = db.query_row("SELECT feed_url FROM podcasts WHERE id=?1", [id], |r| r.get(0)).map_err(storage)?;
            ids.push(id);
            let key = format!("chart-feed-v1:{id}");
            if !read(&db, &key)?.is_some_and(|(t,_)| (0..FEED_TTL).contains(&(clock-t))) { pending.push((id,url,key)); }
        }
        let feeds = app.state::<PublisherFeeds>();
        let mut any_failure = false;
        for batch in pending.chunks(3) {
            let results = std::thread::scope(|scope| {
                let client = &*feeds;
                let tasks: Vec<_> = batch.iter().map(|(_, url, _)| scope.spawn(move || client.fetch(url))).collect();
                tasks.into_iter().map(|t| t.join().ok().and_then(Result::ok)).collect::<Vec<_>>()
            });
            for ((id,_,key), document) in batch.iter().zip(results) {
                let Some(mut doc) = document else { any_failure = true; continue; };
                let tx = db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(storage)?;
                if let Some(lang) = doc.language.as_deref().and_then(crate::home::language_base) {
                    if lang != "en" {
                        tx.execute("UPDATE podcasts SET language=?1 WHERE id=?2", params![lang,id]).map_err(storage)?;
                        tx.commit().map_err(storage)?;
                        continue;
                    }
                }
                doc.episodes.sort_by_key(|e| std::cmp::Reverse(e.published_at));
                let mut failed = false;
                for ep in doc.episodes.iter().filter(|e| e.enclosure_url.is_some() && e.published_at.is_some_and(|d| d <= clock)).take(8) {
                    if catalog::cache_episode(&tx, *id, ep).is_err() { failed = true; break; }
                }
                if failed { any_failure = true; continue; } // drop the transaction and retain the prior feed cache
                save(&tx,key,clock,"checked")?;
                tx.commit().map_err(storage)?;
            }
        }
        let mut episodes = Vec::new();
        for id in ids {
            let lang: String = db.query_row("SELECT language FROM podcasts WHERE id=?1", [id], |r| r.get(0)).map_err(storage)?;
            if crate::home::language_base(&lang).as_deref() != Some("en") { excluded_ids.push(id.to_string()); continue; }
            let mut stmt = db.prepare(&format!("SELECT {} FROM episodes e JOIN podcasts p ON p.id=e.podcast_id WHERE e.podcast_id=?1 AND e.audio_id IS NOT NULL AND e.published_at<=?2 ORDER BY e.published_at DESC,e.id DESC LIMIT 8", catalog::episode_fields(false))).map_err(storage)?;
            episodes.extend(stmt.query_map(params![id,clock], catalog::episode_row).map_err(storage)?.collect::<rusqlite::Result<Vec<_>>>().map_err(storage)?);
        }
        episodes.sort_by_key(|e| std::cmp::Reverse(e.published_at));
        episodes.truncate(24);
        if episodes.is_empty() && any_failure && excluded_ids.is_empty() { return Err("Couldn't reach the chart's publisher feeds.".into()); }
        Ok(ChartEpisodes { episodes, excluded_ids })
    }).await.map_err(|_| "Couldn't load chart episodes.".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn adapter_keeps_rank_rejects_non_english_and_deduplicates() {
        let data = json!({"data":{"entries":[{"rank":1,"podcast":{"title":"A","rss_url":"https://example.org/a","language":"en"}},{"rank":2,"podcast":{"title":"French","rss_url":"https://example.org/fr","language":"fr"}},{"rank":3,"podcast":{"title":"A duplicate","rss_url":"https://example.org/a"}},{"rank":4,"podcast":{"title":"B","rss_url":"https://example.org/b"}}]}});
        let feeds = parse_feeds(&data, &|_| panic!("no metadata lookup needed")).unwrap();
        assert_eq!(feeds.iter().map(|f|f.title.as_str()).collect::<Vec<_>>(), ["A","B"]);
    }
    #[test]
    fn unsupported_shape_is_not_an_empty_success() { assert!(parse_feeds(&json!({"unexpected":true}), &|_| panic!()).is_err()); }
    #[test]
    fn only_own_cache_is_used_when_offline() {
        let file = catalog::TestFile::new();
        let mut db = catalog::open(&file.0).unwrap();
        let api = |url: &str| { assert_eq!(url,URL); Ok(json!({"podcasts":[{"title":"A","rss_url":"https://example.org/a","language":"en"}]})) };
        let first = load(&mut db,100,&api).unwrap();
        let stale = load(&mut db,100+TTL,&|_| Err("offline".into())).unwrap();
        assert_eq!(first.podcasts[0].local_id,stale.podcasts[0].local_id);
        assert_eq!(stale.warning.as_deref(), Some("offline"));
        assert_eq!(read(&db, KEY).unwrap().unwrap().0, 100);
        let fresh = load(&mut db,101+TTL,&api).unwrap();
        assert!(fresh.warning.is_none());
        assert_eq!(read(&db, KEY).unwrap().unwrap().0, 101+TTL);
    }

    #[test]
    fn installed_cache_survives_restart_and_apple_outage_then_updates() {
        let file = catalog::TestFile::new();
        let mut db = catalog::open(&file.0).unwrap();
        load(&mut db, 100, &|_| Ok(json!([
            {"title":"Saved","rss_url":"https://example.org/saved"}
        ]))).unwrap();
        drop(db);

        let mut db = catalog::open(&file.0).unwrap();
        let clock = 100 + 53 * 3600;
        let api = |url: &str, online: bool| {
            if url == URL { return Ok(json!([{"apple_id":42,"title":"Updated"}])); }
            assert_eq!(url, "https://itunes.apple.com/lookup?id=42&country=US&entity=podcast");
            if !online { return Err("Couldn't reach Apple Podcasts.".into()); }
            Ok(json!({"results":[{"collectionId":42,"feedUrl":"https://example.org/new"}]}))
        };
        let stale = load(&mut db, clock, &|url| api(url, false)).unwrap();
        assert_eq!(stale.podcasts[0].title, "Saved");
        assert_eq!(stale.warning.as_deref(), Some("Couldn't reach Apple Podcasts."));
        assert_eq!(read(&db, KEY).unwrap().unwrap().0, 100);
        let updated = load(&mut db, clock + 1, &|url| api(url, true)).unwrap();
        assert!(updated.warning.is_none());
        assert_eq!(updated.podcasts[0].title, "Updated");
        let cached = load(&mut db, clock + 2, &|_| panic!("fresh cache")).unwrap();
        assert_eq!(cached.podcasts[0].title, "Updated");
    }

    #[test]
    fn apple_batch_failure_does_not_discard_successful_lookups() {
        let rows: Vec<_> = (1..=26).map(|id| json!({"apple_id":id,"title":"Show"})).collect();
        let feeds = parse_feeds(&json!(rows), &|url| {
            if url.contains("id=26&") { return Err("Couldn't reach Apple Podcasts.".into()); }
            Ok(json!({"results":[{"collectionId":2,"feedUrl":"https://example.org/b"},
                                {"collectionId":1,"feedUrl":"https://example.org/a"}]}))
        }).unwrap();
        assert_eq!(feeds.len(), 2);
        assert_eq!(feeds[0].feed_url, "https://example.org/a");
    }

    #[test]
    fn completed_chart_skips_lower_ranked_metadata_batches() {
        let rows: Vec<_> = (1..=100).map(|id| json!({"apple_id":id,"title":"Show"})).collect();
        let calls = std::cell::Cell::new(0);
        let feeds = parse_feeds(&json!(rows), &|_| {
            let start = 25 * calls.get() + 1;
            calls.set(calls.get() + 1);
            let results: Vec<_> = (start..start+25).map(|id| json!({
                "collectionId":id, "feedUrl":format!("https://example.org/{id}")
            })).collect();
            Ok(json!({"results":results}))
        }).unwrap();
        assert_eq!(calls.get(), 2);
        assert_eq!(feeds.len(), MAX_SHOWS);
        assert_eq!(feeds.last().unwrap().feed_url, "https://example.org/30");
    }

    #[test]
    fn apple_rate_limit_keeps_direct_feeds_and_stops_lookups() {
        let mut rows: Vec<_> = (1..=60).map(|id| json!({"apple_id":id,"title":"Show"})).collect();
        rows.push(json!({"rss_url":"https://example.org/rss","title":"Direct"}));
        let called = std::cell::Cell::new(false);
        let feeds = parse_feeds(&json!(rows), &|_| {
            assert!(!called.replace(true));
            Err("Apple Podcasts is receiving too many requests.".into())
        }).unwrap();
        assert!(called.get());
        assert_eq!(feeds.len(), 1);
        assert_eq!(feeds[0].title, "Direct");
    }

    #[test]
    #[ignore = "requires a saved public Charthaus response in ONDE_CHART_FIXTURE"]
    fn replay_english_chart() {
        let body = std::fs::read(std::env::var_os("ONDE_CHART_FIXTURE").unwrap()).unwrap();
        let file = catalog::TestFile::new();
        let mut db = catalog::open(&file.0).unwrap();
        let chart = load(&mut db, 100, &|url| {
            assert_eq!(url, URL, "expected direct publisher feeds");
            Ok(serde_json::from_slice(&body).unwrap())
        }).unwrap();
        assert!(chart.warning.is_none());
        assert_eq!(chart.podcasts.len(), MAX_SHOWS);
        assert_eq!(verified(&db, chart.podcasts).unwrap().len(), MAX_SHOWS);
    }

    #[test]
    #[ignore = "requires live public chart network access"]
    fn live_english_chart() {
        let file = catalog::TestFile::new();
        let mut db = catalog::open(&file.0).unwrap();
        let chart = load(&mut db, 100, &http::fetcher()).unwrap();
        assert!(!chart.podcasts.is_empty() && chart.warning.is_none());
    }
}
