use crate::{
    catalog::{self, FeedInput},
    catalog_commands::open_catalog,
    directory::ShowItem,
    listening::{SHOW_FIELDS, show_row},
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    io::Read,
    sync::OnceLock,
    time::Duration,
};
use tauri::AppHandle;

const GEO: &str = "https://api.country.is/";
const CHART: &str = "https://rss.marketingtools.apple.com/api/v2";
const LOOKUP: &str = "https://itunes.apple.com/lookup";
const LIMIT: u64 = 3 * 1024 * 1024;
const GEO_ERROR: &str = "Couldn't identify your country from this connection.";
const CHART_ERROR: &str = "The regional podcast chart is unavailable.";

fn fetch(url: &str) -> Result<Value, String> {
    static CLIENT: OnceLock<Result<reqwest::blocking::Client, reqwest::Error>> = OnceLock::new();
    let client = CLIENT
        .get_or_init(|| {
            let _ = rustls::crypto::ring::default_provider().install_default();
            reqwest::blocking::Client::builder()
                .https_only(true)
                .redirect(reqwest::redirect::Policy::none())
                .user_agent("onde/0.1")
                .connect_timeout(Duration::from_secs(5))
                .timeout(Duration::from_secs(12))
                .build()
        })
        .as_ref()
        .map_err(|_| CHART_ERROR)?;
    let response = client
        .get(url)
        .send()
        .and_then(|res| res.error_for_status())
        .map_err(|_| CHART_ERROR)?;
    let mut bytes = Vec::new();
    response
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| CHART_ERROR)?;
    if bytes.len() as u64 > LIMIT {
        return Err(CHART_ERROR.into());
    }
    serde_json::from_slice(&bytes).map_err(|_| CHART_ERROR.into())
}

fn read(db: &Connection, name: &str) -> Result<Option<(i64, String)>, String> {
    db.query_row(
        "SELECT updated_at,value FROM discovery_cache WHERE name=?1",
        [name],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(|e| catalog::Error::from(e).message())
}
fn save(db: &Connection, name: &str, now: i64, value: &str) -> Result<(), String> {
    db.execute(
        "INSERT INTO discovery_cache(name,updated_at,value) VALUES(?1,?2,?3)
        ON CONFLICT(name) DO UPDATE SET updated_at=excluded.updated_at,value=excluded.value",
        params![name, now, value],
    )
    .map_err(|e| catalog::Error::from(e).message())?;
    Ok(())
}
fn country_code(value: &str) -> Option<String> {
    (value.len() == 2 && value.bytes().all(|c| c.is_ascii_alphabetic()))
        .then(|| value.to_ascii_uppercase())
}

#[derive(Serialize)]
pub(crate) struct Regional {
    country: String,
    podcasts: Vec<ShowItem>,
    warning: Option<String>,
}

fn chart(
    db: &mut Connection,
    country: &str,
    fetch: &impl Fn(&str) -> Result<Value, String>,
    key: &str,
    now: i64,
) -> Result<Vec<ShowItem>, String> {
    let chart = fetch(&format!(
        "{CHART}/{}/podcasts/top/50/podcasts.json",
        country.to_ascii_lowercase()
    ))?;
    let entries = chart["feed"]["results"].as_array().ok_or(CHART_ERROR)?;
    let ids: Vec<i64> = entries
        .iter()
        .filter_map(|row| row["id"].as_str()?.parse().ok())
        .filter(|n| *n > 0)
        .take(50)
        .collect();
    if ids.is_empty() {
        return Err(CHART_ERROR.into());
    }
    let ids_param = ids.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
    let lookup = fetch(&format!(
        "{LOOKUP}?id={ids_param}&country={country}&entity=podcast"
    ))?;
    let records: HashMap<i64, &Value> = lookup["results"]
        .as_array()
        .ok_or(CHART_ERROR)?
        .iter()
        .filter_map(|r| {
            Some((
                r["collectionId"]
                    .as_i64()
                    .or_else(|| r["trackId"].as_i64())?,
                r,
            ))
        })
        .collect();
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| catalog::Error::from(e).message())?;
    let mut shows = Vec::new();
    let mut seen = HashSet::new();
    for id in ids {
        let Some(row) = records.get(&id) else {
            continue;
        };
        let Some(url) = row["feedUrl"]
            .as_str()
            .and_then(|s| catalog::canonical_url(s).ok())
        else {
            continue;
        };
        let Some(title) = row["collectionName"]
            .as_str()
            .or(row["trackName"].as_str())
            .filter(|t| !t.trim().is_empty())
        else {
            continue;
        };
        let feed = FeedInput {
            provider_id: None,
            feed_url: url,
            title: title.into(),
            creator: row["artistName"].as_str().unwrap_or_default().into(),
            category: row["genres"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str())
                .filter(|s| *s != "Podcasts")
                .collect::<Vec<_>>()
                .join(", "),
            artwork_url: ["artworkUrl600", "artworkUrl100"]
                .iter()
                .find_map(|k| catalog::canonical_url(row[*k].as_str()?).ok()),
            language: String::new(),
            description: String::new(),
            episodes: vec![],
        };
        let local = catalog::upsert_feed(&tx, &feed).map_err(|e| e.message())?;
        if seen.insert(local) {
            shows.push(
                tx.query_row(
                    &format!("SELECT {SHOW_FIELDS} FROM podcasts p WHERE p.id=?1"),
                    [local],
                    show_row,
                )
                .map_err(|e| catalog::Error::from(e).message())?,
            );
        }
    }
    if shows.is_empty() {
        return Err(CHART_ERROR.into());
    }
    save(
        &tx,
        key,
        now,
        &serde_json::to_string(&shows).map_err(|_| CHART_ERROR)?,
    )?;
    tx.commit().map_err(|e| catalog::Error::from(e).message())?;
    Ok(shows)
}

fn load(
    db: &mut Connection,
    now: i64,
    fetch: &impl Fn(&str) -> Result<Value, String>,
) -> Result<Regional, String> {
    let last = read(db, "country")?.and_then(|(time, s)| country_code(&s).map(|cc| (time, cc)));
    let mut warning = None;
    let country = match last {
        Some((time, code)) if (0..21_600).contains(&(now - time)) => code,
        old => match fetch(GEO)
            .ok()
            .and_then(|v| country_code(v["country"].as_str()?))
        {
            Some(code) => {
                save(db, "country", now, &code)?;
                code
            }
            None => {
                warning = Some("Using your last detected country.".into());
                old.ok_or(GEO_ERROR)?.1
            }
        },
    };
    let key = format!("chart:{country}");
    let cached = read(db, &key)?.and_then(|(t, s)| {
        serde_json::from_str::<Vec<ShowItem>>(&s)
            .ok()
            .map(|shows| (t, shows))
    });
    let podcasts = match cached {
        Some((time, shows)) if (0..3600).contains(&(now - time)) => shows,
        old => match chart(db, &country, fetch, &key, now) {
            Ok(shows) => shows,
            Err(_) => {
                warning = Some(
                    if old.is_some() {
                        "Showing the last available chart."
                    } else {
                        CHART_ERROR
                    }
                    .into(),
                );
                old.map(|(_, v)| v).unwrap_or_default()
            }
        },
    };
    Ok(Regional {
        country,
        podcasts,
        warning,
    })
}

// Bound additional network calls, do not hold a SQLite write transaction while fetching.
fn enrich_languages(db: &Connection, shows: &[ShowItem], now: i64) -> Result<(), String> {
    let storage = |e| catalog::Error::from(e).message();
    let mut pending = Vec::new();
    for show in shows {
        let (url, language): (String, String) = db.query_row(
            "SELECT feed_url,language FROM podcasts WHERE id=?1", [&show.local_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        ).map_err(storage)?;
        if crate::home::language_base(&language).is_some() { continue; }
        let key = format!("language:{}", show.local_id);
        if read(db, &key)?.is_some_and(|(time, _)| (0..1800).contains(&(now - time))) { continue; }
        pending.push((show.local_id.clone(), url, key, language));
        if pending.len() == 16 { break; }
    }
    for batch in pending.chunks(4) {
        let results = std::thread::scope(|scope| {
            let tasks: Vec<_> = batch.iter().map(|(_, url, _, _)| scope.spawn(move || crate::directory::lookup_feed_language(url))).collect();
            tasks.into_iter().map(|task| task.join().ok().flatten()).collect::<Vec<_>>()
        });
        for ((id, _, key, previous), language) in batch.iter().zip(results) {
            if let Some(language) = language {
                db.execute("UPDATE podcasts SET language=?1 WHERE id=?2 AND language=?3", params![language,id,previous]).map_err(storage)?;
            }
            save(db, key, now, "checked")?;
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn get_regional_podcasts(app: AppHandle) -> Result<Regional, String> {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let guard = LOCK.lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let mut db = open_catalog(&app)?;
        let now = db
            .query_row("SELECT unixepoch()", [], |r| r.get(0))
            .map_err(|e| catalog::Error::from(e).message())?;
        let mut result = load(&mut db, now, &fetch)?;
        enrich_languages(&db, &result.podcasts, now)?;
        // The chart keeps its original rank; only verified English feeds are eligible for Home.
        let mut english = Vec::new();
        for show in result.podcasts {
            let language: String = db.query_row("SELECT language FROM podcasts WHERE id=?1", [&show.local_id], |r| r.get(0))
                .map_err(|e| catalog::Error::from(e).message())?;
            if crate::home::language_base(&language).as_deref() == Some("en") { english.push(show); }
        }
        result.podcasts = english;
        Ok(result)
    })
    .await
    .map_err(|_| "The regional chart request was interrupted.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::TestFile;
    use serde_json::json;

    #[test]
    fn country_chart_preserves_rank_feed_identity_and_offline_region() {
        let file = TestFile::new();
        let mut db = catalog::open(&file.0).unwrap();
        let api = |url: &str| {
            Ok(if url == GEO {
                json!({"country":"fr","ip":"discard-this"})
            } else if url == format!("{CHART}/fr/podcasts/top/50/podcasts.json") {
                json!({"feed":{"results":[{"id":"12"},{"id":"11"},{"id":"13"}]}})
            } else {
                assert_eq!(
                    url,
                    format!("{LOOKUP}?id=12,11,13&country=FR&entity=podcast")
                );
                json!({"results":[{"collectionId":11,"collectionName":"Second","feedUrl":"https://radio.example.org/b"},
                {"collectionId":12,"collectionName":"First","artistName":"Broadcaster","genres":["Arts","Podcasts"],"feedUrl":"https://radio.example.org/a"}]})
            })
        };
        let chart = load(&mut db, 100, &api).unwrap();
        assert_eq!(chart.country, "FR");
        assert_eq!(
            chart
                .podcasts
                .iter()
                .map(|s| s.title.as_str())
                .collect::<Vec<_>>(),
            ["First", "Second"]
        );
        assert_eq!(chart.podcasts[0].category, "Arts");
        assert_eq!(read(&db, "country").unwrap().unwrap().1, "FR");
        assert_eq!(
            load(&mut db, 1000, &|_| panic!("fresh cache"))
                .unwrap()
                .podcasts
                .len(),
            2
        );
        drop(db);
        let mut db = catalog::open(&file.0).unwrap();
        let stale = load(&mut db, 86_400, &|_| Err("offline".into())).unwrap();
        assert_eq!(stale.country, "FR");
        assert!(stale.warning.is_some());
        assert_eq!(stale.podcasts[0].local_id, chart.podcasts[0].local_id);
        let moved = load(&mut db, 90_000, &|url| {
            if url == GEO {
                Ok(json!({"country":"DE"}))
            } else {
                Err("offline".into())
            }
        })
        .unwrap();
        assert_eq!(moved.country, "DE");
        assert!(moved.podcasts.is_empty() && moved.warning.is_some());
    }
}
