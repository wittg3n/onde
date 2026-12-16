use crate::{
    catalog::{self, FeedInput},
    catalog_commands::open_catalog,
    directory::ShowItem,
    listening::{SHOW_FIELDS, show_row},
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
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

pub(crate) fn public_client() -> reqwest::blocking::ClientBuilder {
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::blocking::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("onde/0.1")
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(12))
}

fn fetch(url: &str) -> Result<Value, String> {
    static CLIENT: OnceLock<Result<reqwest::blocking::Client, reqwest::Error>> = OnceLock::new();
    let client = CLIENT
        .get_or_init(|| public_client().build())
        .as_ref()
        .map_err(|_| CHART_ERROR)?;
    let response = client.get(url).send().and_then(|res| res.error_for_status()).map_err(|_| CHART_ERROR)?;
    read_json(response).map_err(|_| CHART_ERROR.to_owned())
}

pub(crate) fn read_json(response: reqwest::blocking::Response) -> Result<Value, &'static str> {
    let mut bytes = Vec::new();
    response
        .take(LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "interrupted response")?;
    if bytes.len() as u64 > LIMIT {
        return Err("size limit");
    }
    serde_json::from_slice(&bytes).map_err(|_| "invalid JSON")
}

pub(crate) fn read(db: &Connection, name: &str) -> Result<Option<(i64, String)>, String> {
    db.query_row(
        "SELECT updated_at,value FROM discovery_cache WHERE name=?1",
        [name],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
    .optional()
    .map_err(|e| catalog::Error::from(e).message())
}
pub(crate) fn save(db: &Connection, name: &str, now: i64, value: &str) -> Result<(), String> {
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

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Regional {
    country: String,
    language: String,
    podcasts: Vec<ShowItem>,
    source: String,
    warning: Option<String>,
}

pub(crate) fn apple_lookup(ids: &[i64], country: &str, fetch: &impl Fn(&str) -> Result<Value, String>) -> Result<HashMap<i64, Value>, String> {
    let mut records = HashMap::new();
    for batch in ids.chunks(25) {
        let ids_param = batch.iter().map(i64::to_string).collect::<Vec<_>>().join(",");
        let lookup = fetch(&format!("{LOOKUP}?id={ids_param}&country={country}&entity=podcast"))?;
        let rows = lookup["results"].as_array().ok_or(CHART_ERROR)?;
        for row in rows {
            if let Some(id) = row["collectionId"].as_i64().or_else(|| row["trackId"].as_i64()) {
                records.insert(id, row.clone());
            }
        }
    }
    Ok(records)
}

fn chart(
    db: &mut Connection,
    country: &str,
    fetch: &impl Fn(&str) -> Result<Value, String>,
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
    let records = apple_lookup(&ids, country, fetch)?;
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
            language: row["language"].as_str().and_then(crate::home::language_base).unwrap_or_default(),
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
    tx.commit().map_err(|e| catalog::Error::from(e).message())?;
    Ok(shows)
}


// One primary language per country; this is a content default, not a claim about a person's language.
// Countries without a configured mapping deliberately fall back to English.
fn country_language(country: &str) -> &'static str {
    match country {
        "DE" | "AT" | "LI" | "CH" => "de",
        "FR" | "MC" | "BE" | "LU" | "RE" | "GP" | "MQ" | "GF" | "NC" | "PF" | "SN" | "CI" | "BJ" | "BF" | "TG" | "NE" | "ML" | "GN" | "CD" | "CG" | "GA" | "DJ" | "HT" => "fr",
        "ES" | "MX" | "AR" | "CL" | "CO" | "PE" | "VE" | "EC" | "BO" | "PY" | "UY" | "CR" | "PA" | "GT" | "HN" | "SV" | "NI" | "DO" | "CU" | "PR" | "GQ" => "es",
        "BR" | "PT" | "AO" | "MZ" | "CV" | "GW" | "ST" => "pt",
        "IT" | "SM" | "VA" => "it",
        "IR" | "AF" => "fa", "TR" => "tr", "RU" | "BY" => "ru", "UA" => "uk",
        "JP" => "ja", "KR" | "KP" => "ko", "CN" | "TW" | "HK" | "MO" => "zh",
        "NL" | "SR" => "nl", "SE" => "sv", "NO" => "no", "DK" => "da", "FI" => "fi", "IS" => "is",
        "PL" => "pl", "CZ" => "cs", "SK" => "sk", "HU" => "hu", "RO" | "MD" => "ro", "BG" => "bg",
        "GR" | "CY" => "el", "HR" => "hr", "RS" | "ME" => "sr", "BA" => "bs", "SI" => "sl", "MK" => "mk", "AL" | "XK" => "sq",
        "EE" => "et", "LV" => "lv", "LT" => "lt", "AM" => "hy", "GE" => "ka", "AZ" => "az", "KZ" => "kk", "UZ" => "uz", "KG" => "ky", "TJ" => "tg", "TM" => "tk",
        "SA" | "AE" | "EG" | "IQ" | "JO" | "LB" | "SY" | "PS" | "OM" | "YE" | "KW" | "QA" | "BH" | "MA" | "DZ" | "TN" | "LY" | "SD" | "MR" => "ar",
        "IL" => "he", "IN" => "hi", "PK" => "ur", "BD" => "bn", "LK" => "si", "NP" => "ne",
        "ID" => "id", "MY" | "BN" => "ms", "PH" => "tl", "TH" => "th", "VN" => "vi", "KH" => "km", "LA" => "lo", "MM" => "my", "MN" => "mn",
        "ET" => "am", "SO" => "so", "TZ" | "KE" => "sw", "RW" => "rw", "BI" => "rn", "MG" => "mg",
        _ => "en",
    }
}

fn country(db: &Connection, now: i64, fetch: &impl Fn(&str) -> Result<Value, String>) -> Result<(String, Option<String>), String> {
    let previous = read(db, "country")?.and_then(|(t,s)| country_code(&s).map(|cc| (t,cc)));
    if let Some((t, cc)) = &previous {
        if (0..3600).contains(&(now - t)) { return Ok((cc.clone(), None)); }
    }
    if let Some(cc) = fetch(GEO).ok().and_then(|v| country_code(v["country"].as_str()?)) {
        save(db, "country", now, &cc)?;
        return Ok((cc, None));
    }
    previous.map(|(_,cc)| (cc, Some("Using your last detected country.".into()))).ok_or_else(|| GEO_ERROR.into())
}

fn filter_language(db: &Connection, shows: Vec<ShowItem>, target: &str) -> Result<Vec<ShowItem>, String> {
    let mut out = Vec::new();
    for show in shows {
        let language: Option<String> = db.query_row("SELECT language FROM podcasts WHERE id=?1", [&show.local_id], |r| r.get(0)).optional().map_err(|e| catalog::Error::from(e).message())?;
        if language.as_deref().and_then(crate::home::language_base).as_deref() == Some(target) { out.push(show); }
    }
    Ok(out)
}

// Apple charts describe a storefront, not a podcast language. Resolve missing
// language metadata using the existing authenticated directory helper. Bound
// concurrent requests and never mark a feed as verified on a failed lookup.
fn enrich_languages(db: &Connection, shows: &[ShowItem], now: i64) -> Result<(), String> {
    let storage = |e| catalog::Error::from(e).message();
    let mut pending = Vec::new();
    for show in shows {
        let (url, language): (String, String) = db.query_row("SELECT feed_url,language FROM podcasts WHERE id=?1", [&show.local_id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(storage)?;
        let key = format!("suggest-language-v1:{}", show.local_id);
        if read(db, &key)?.is_some_and(|(t, _)| (0..86400).contains(&(now - t))) { continue; }
        if crate::home::language_base(&language).is_some() { continue; }
        pending.push((show.local_id.clone(), url, key, language));
        if pending.len() == 24 { break; }
    }
    for batch in pending.chunks(4) {
        let results = std::thread::scope(|scope| {
            let tasks: Vec<_> = batch.iter().map(|(_, url, _, _)| scope.spawn(move || crate::directory::lookup_feed_language(url))).collect();
            tasks.into_iter().map(|task| task.join().ok().flatten()).collect::<Vec<_>>()
        });
        for ((id, _, key, previous), language) in batch.iter().zip(results) {
            if let Some(language) = language {
                db.execute("UPDATE podcasts SET language=?1 WHERE id=?2 AND language=?3", params![language,id,previous]).map_err(storage)?;
                save(db, key, now, "verified")?;
            }
        }
    }
    Ok(())
}

const SUGGESTION_MIN: usize = 6;
fn suggestions(db: &mut Connection, now: i64) -> Result<Regional, String> {
    let (country, geo_warning) = country(db, now, &fetch)?;
    let target = country_language(&country);
    let key = format!("suggestions-v1:{country}:{target}");
    let old = read(db, &key)?.and_then(|(t, s)| serde_json::from_str::<Regional>(&s).ok().map(|v| (t,v)));
    if let Some((t, mut cached)) = old.clone() {
        if (0..3600).contains(&(now-t)) {
            cached.podcasts = filter_language(db, cached.podcasts, target)?;
            if !cached.podcasts.is_empty() { cached.warning = geo_warning; return Ok(cached); }
        }
    }
    let mut shows = match chart(db, &country, &fetch) {
        Ok(shows) => { enrich_languages(db, &shows, now)?; filter_language(db, shows, target)? },
        Err(_) => vec![],
    };
    let mut source = "Apple Podcasts".to_owned();
    let mut warning = geo_warning;
    if shows.len() < SUGGESTION_MIN {
        match crate::directory::regional_trending(db, target) {
            Ok(more) => {
                let mut seen: HashSet<_> = shows.iter().map(|s| s.local_id.clone()).collect();
                let had_apple = !shows.is_empty();
                let before = shows.len();
                shows.extend(more.into_iter().filter(|s| seen.insert(s.local_id.clone())));
                if shows.len() > before { source = if had_apple { "Apple Podcasts + PodcastIndex" } else { "PodcastIndex" }.into(); }
            }
            Err(_) if shows.is_empty() => {
                if let Some((_, mut previous)) = old.clone() {
                    previous.podcasts = filter_language(db, previous.podcasts, target)?;
                    if !previous.podcasts.is_empty() { previous.warning = Some("Showing the last available suggestions.".into()); return Ok(previous); }
                }
                return Err("Couldn't load suggestions for your detected country.".into());
            }
            Err(_) => warning = Some("Only the available Apple Podcasts suggestions are shown.".into()),
        }
    }
    shows = filter_language(db, shows, target)?;
    shows.truncate(24);
    if shows.is_empty() {
        if let Some((_, mut previous)) = old {
            previous.podcasts = filter_language(db, previous.podcasts, target)?;
            if !previous.podcasts.is_empty() {
                previous.warning = Some("Showing the last available suggestions.".into());
                return Ok(previous);
            }
        }
        return Err("No podcasts matching your detected country's language were found.".into());
    }
    let result = Regional { country, language: target.into(), podcasts: shows, source, warning };
    if !result.podcasts.is_empty() { save(db, &key, now, &serde_json::to_string(&result).map_err(|_| CHART_ERROR)?)?; }
    Ok(result)
}

#[tauri::command]
pub(crate) async fn get_regional_podcasts(app: AppHandle) -> Result<Regional, String> {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let guard = LOCK.lock().await;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        let mut db = open_catalog(&app)?;
        let now = db.query_row("SELECT unixepoch()", [], |r| r.get(0)).map_err(|e| catalog::Error::from(e).message())?;
        suggestions(&mut db, now)
    }).await.map_err(|_| "The regional suggestions request was interrupted.".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn country_mapping() {
        for (cc, lang) in [("US","en"),("GB","en"),("CA","en"),("AU","en"),("DE","de"),("FR","fr"),("IR","fa"),("JP","ja"),("BR","pt")] {
            assert_eq!(country_language(cc), lang);
        }
    }
    #[test]
    fn storefront_is_not_language() {
        let file = catalog::TestFile::new();
        let mut db = catalog::open(&file.0).unwrap();
        let api = |url: &str| Ok(if url.contains("/podcasts/top/") { serde_json::json!({"feed":{"results":[{"id":"12"},{"id":"11"}]}}) } else { serde_json::json!({"results":[{"collectionId":11,"collectionName":"French","feedUrl":"https://example.org/b","language":"fr"},{"collectionId":12,"collectionName":"German","feedUrl":"https://example.org/a","language":"de"}]}) });
        let items = chart(&mut db, "DE", &api).unwrap();
        let items = filter_language(&db, items, "de").unwrap();
        assert_eq!(items.len(),1);
        assert_eq!(items[0].title,"German");
    }
}
