mod http;
#[cfg(test)]
mod tests;

use crate::{
    catalog::{self, EpisodeInput, FeedInput},
    catalog_commands::open_catalog,
};
use http::Failure;
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;
use url::Url;

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DirectoryRequest {
    Search {
        query: String,
    },
    Creator {
        query: String,
    },
    Feed {
        id: String,
    },
    Episodes {
        id: String,
    },
    Episode {
        id: String,
    },
    Trending {
        category: Option<u32>,
        language: Option<String>,
    },
    Recent,
    RecentEnglish,
    Categories,
}

#[derive(Debug)]
enum Error {
    Provider(Failure),
    Storage(catalog::Error),
    Input(&'static str),
}
impl From<Failure> for Error {
    fn from(e: Failure) -> Self {
        Self::Provider(e)
    }
}
impl From<catalog::Error> for Error {
    fn from(e: catalog::Error) -> Self {
        Self::Storage(e)
    }
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Self::Storage(e.into())
    }
}
impl Error {
    fn message(&self) -> String {
        match self {
            Self::Provider(e) => e.message().into(),
            Self::Storage(e) => e.message(),
            Self::Input(text) => (*text).into(),
        }
    }
}

impl DirectoryRequest {
    fn url(&self) -> Result<Url, Error> {
        use DirectoryRequest::*;
        let path = match self {
            Search { .. } => "search/byterm",
            Creator { .. } => "search/byperson",
            Feed { .. } => "podcasts/byfeedid",
            Episodes { .. } => "episodes/byfeedid",
            Episode { .. } => "episodes/byid",
            Trending { .. } => "podcasts/trending",
            Recent | RecentEnglish => "recent/episodes",
            Categories => "categories/list",
        };
        let mut url = Url::parse(&format!("https://api.podcastindex.org/api/1.0/{path}"))
            .expect("fixed directory URL");
        match self {
            Search { query } | Creator { query } => {
                let query = query.trim();
                if query.is_empty() || query.len() > 600 || query.chars().any(char::is_control) {
                    return Err(Error::Input("Enter a shorter, nonempty search term."));
                }
                url.query_pairs_mut()
                    .append_pair("q", query)
                    .append_pair("max", "24");
            }
            Feed { id } | Episodes { id } | Episode { id } => {
                let id = id
                    .parse::<i64>()
                    .ok()
                    .filter(|n| *n > 0)
                    .ok_or(Error::Input("Invalid directory identifier."))?;
                url.query_pairs_mut().append_pair("id", &id.to_string());
                if matches!(self, Episodes { .. }) {
                    url.query_pairs_mut().append_pair("max", "60");
                }
            }
            Trending { category, language } => {
                url.query_pairs_mut().append_pair("max", "24");
                if let Some(cat) = category {
                    if *cat == 0 {
                        return Err(Error::Input("Invalid category."));
                    }
                    url.query_pairs_mut().append_pair("cat", &cat.to_string());
                }
                if let Some(language) = language.as_deref().filter(|s| !s.is_empty()) {
                    let mut parts = language.split('-');
                    let base = parts.next().unwrap_or_default();
                    if language.len() > 35
                        || !(2..=8).contains(&base.len())
                        || !base.bytes().all(|b| b.is_ascii_alphabetic())
                        || !parts.all(|part| {
                            (1..=8).contains(&part.len())
                                && part.bytes().all(|b| b.is_ascii_alphanumeric())
                        })
                    {
                        return Err(Error::Input("Enter a language code such as en or fr."));
                    }
                    url.query_pairs_mut()
                        .append_pair("lang", &language.to_ascii_lowercase());
                }
            }
            Recent | RecentEnglish => {
                url.query_pairs_mut().append_pair("max", "24");
                if matches!(self, RecentEnglish) { url.query_pairs_mut().append_pair("lang", "en"); }
            }
            Categories => {}
        }
        Ok(url)
    }

    fn ttl(&self) -> i64 {
        match self {
            Self::Categories => 86400,
            Self::Feed { .. } | Self::Episode { .. } => 3600,
            _ => 300,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShowItem {
    pub local_id: String,
    pub artwork_id: Option<String>,
    pub title: String,
    pub creator: String,
    pub category: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct EpisodeItem {
    pub directory_id: String,
    pub artwork_id: Option<String>,
    pub podcast_artwork_id: Option<String>,
    pub audio_id: Option<String>,
    pub local_id: Option<String>,
    pub podcast_directory_id: String,
    pub podcast_local_id: Option<String>,
    pub title: String,
    pub podcast_title: String,
    pub description: String,
    pub duration_seconds: Option<i64>,
    pub published_at: Option<i64>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct Category {
    pub id: i64,
    pub name: String,
}
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct DirectoryPage {
    pub podcasts: Vec<ShowItem>,
    pub episodes: Vec<EpisodeItem>,
    pub categories: Vec<Category>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryResult {
    pub page: DirectoryPage,
    pub fetched_at: i64,
    pub warning: Option<String>,
    #[serde(skip)]
    partial: bool,
}

fn number(row: &Value, key: &str) -> Option<i64> {
    let value = row.get(key)?;
    value.as_i64().or_else(|| value.as_str()?.parse().ok())
}

fn text(row: &Value, key: &str, max: usize) -> String {
    let value = row[key].as_str().unwrap_or_default().trim();
    let mut end = value.len().min(max);
    while !value.is_char_boundary(end) {
        end -= 1;
    }
    value[..end].replace('\0', "")
}

fn known_show(db: &Connection, directory_id: i64) -> Result<Option<(i64, String)>, Error> {
    Ok(db
        .query_row(
            "SELECT id,title FROM podcasts WHERE provider_id=?1",
            [directory_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

fn resource(row: &Value, fields: &[&str]) -> Option<String> {
    fields
        .iter()
        .find_map(|field| catalog::canonical_url(row[*field].as_str()?).ok())
}

fn read_show(tx: &Transaction<'_>, row: &Value) -> Result<Option<ShowItem>, Error> {
    let Some(id) = number(row, "id").filter(|id| *id > 0) else {
        return Ok(None);
    };
    let title = text(row, "title", 4096);
    let Some(url) = row["url"]
        .as_str()
        .and_then(|v| catalog::canonical_url(v).ok())
    else {
        return Ok(None);
    };
    if title.is_empty() {
        return Ok(None);
    }
    let mut names: Vec<_> = row["categories"]
        .as_object()
        .into_iter()
        .flatten()
        .filter_map(|(_, v)| v.as_str())
        .filter(|s| !s.is_empty() && s.len() <= 120 && !s.contains('\0'))
        .take(32)
        .collect();
    names.sort_unstable();
    names.dedup();
    let feed = FeedInput {
        feed_url: url,
        artwork_url: resource(row, &["artwork", "image"]),
        provider_id: Some(id),
        title,
        creator: text(row, "author", 4096),
        category: names.join(", "),
        language: text(row, "language", 128),
        description: text(row, "description", 16384),
        episodes: vec![],
    };
    let local_id = catalog::upsert_feed(tx, &feed)?;
    let artwork_id: Option<String> = tx.query_row(
        "SELECT CAST(artwork_id AS TEXT) FROM podcasts WHERE id=?1",
        [local_id],
        |r| r.get(0),
    )?;
    Ok(Some(ShowItem {
        local_id: local_id.to_string(),
        artwork_id,
        title: feed.title,
        creator: feed.creator,
        category: feed.category,
    }))
}

fn read_episode(
    tx: &Transaction<'_>,
    row: &Value,
    expected_feed: Option<i64>,
) -> Result<Option<EpisodeItem>, Error> {
    let Some(id) = number(row, "id").filter(|id| *id > 0) else {
        return Ok(None);
    };
    let Some(feed_id) = number(row, "feedId").or(expected_feed).filter(|id| *id > 0) else {
        return Ok(None);
    };
    if expected_feed.is_some_and(|expected| expected != feed_id) {
        return Err(Failure::Invalid.into());
    }
    let title = text(row, "title", 4096);
    if title.is_empty() {
        return Ok(None);
    }
    let mut parent = known_show(tx, feed_id)?;
    let feed_title = text(row, "feedTitle", 4096);
    let feed_art = resource(row, &["feedImage", "feedArtwork"]);
    if parent.is_none()
        && !feed_title.is_empty()
        && let Some(url) = row["feedUrl"]
            .as_str()
            .and_then(|v| catalog::canonical_url(v).ok())
    {
        let feed = FeedInput {
            feed_url: url,
            artwork_url: feed_art.clone(),
            provider_id: Some(feed_id),
            title: feed_title.clone(),
            creator: text(row, "feedAuthor", 4096),
            category: String::new(),
            description: String::new(),
            language: text(row, "feedLanguage", 128),
            episodes: vec![],
        };
        parent = Some((catalog::upsert_feed(tx, &feed)?, feed_title.clone()));
    }
    if let Some((local, _)) = &parent {
        let language = text(row, "feedLanguage", 128);
        if crate::home::language_base(&language).is_some() {
            tx.execute("UPDATE podcasts SET language=?1 WHERE id=?2 AND trim(language)=''", params![language, local])?;
        }
    }
    let episode = EpisodeInput {
        provider_id: Some(id),
        title,
        description: text(row, "description", 16384),
        guid: row["guid"]
            .as_str()
            .filter(|g| g.len() <= 8192 && !g.contains('\0'))
            .map(str::to_owned),
        enclosure_url: resource(row, &["enclosureUrl"]),
        artwork_url: resource(row, &["image", "artwork"]),
        duration_seconds: number(row, "duration").filter(|v| *v >= 0),
        published_at: number(row, "datePublished"),
    };
    let local_id = parent
        .as_ref()
        .map(|(local, _)| catalog::cache_episode(tx, *local, &episode))
        .transpose()?;
    let feed_art_id = catalog::media_id(tx, "image", feed_art.as_deref())?;
    let (artwork_id, podcast_artwork_id, audio_id) = if let Some(local) = local_id {
        if let Some(art) = feed_art_id {
            tx.execute("UPDATE podcasts SET artwork_id=?1 WHERE id=(SELECT podcast_id FROM episodes WHERE id=?2) AND artwork_id IS NULL", params![art,local])?;
        }
        let record = catalog::episode(tx, local)?.ok_or(Failure::Invalid)?;
        (
            record.artwork_id,
            record.podcast_artwork_id,
            record.audio_id,
        )
    } else {
        (
            catalog::media_id(tx, "image", episode.artwork_url.as_deref())?
                .map(|id| id.to_string()),
            feed_art_id.map(|id| id.to_string()),
            catalog::media_id(tx, "audio", episode.enclosure_url.as_deref())?
                .map(|id| id.to_string()),
        )
    };
    Ok(Some(EpisodeItem {
        directory_id: id.to_string(),
        local_id: local_id.map(|id| id.to_string()),
        artwork_id,
        podcast_artwork_id,
        audio_id,
        podcast_directory_id: feed_id.to_string(),
        podcast_local_id: parent.as_ref().map(|(local, _)| local.to_string()),
        podcast_title: parent.map(|(_, title)| title).unwrap_or(feed_title),
        title: episode.title,
        description: episode.description,
        duration_seconds: episode.duration_seconds,
        published_at: episode.published_at,
    }))
}

fn normalize(
    tx: &Transaction<'_>,
    request: &DirectoryRequest,
    body: &Value,
) -> Result<DirectoryPage, Error> {
    use DirectoryRequest::*;
    if !(body["status"] == true || body["status"] == "true") {
        return Err(Failure::Invalid.into());
    }
    let (key, single) = match request {
        Feed { .. } => ("feed", true),
        Episode { .. } => ("episode", true),
        Search { .. } | Trending { .. } | Categories => ("feeds", false),
        _ => ("items", false),
    };
    let field = body.get(key).ok_or(Failure::Invalid)?;
    let rows = if single {
        if field.is_null() || field.as_array().is_some_and(Vec::is_empty) {
            &[][..]
        } else if field.is_object() {
            std::slice::from_ref(field)
        } else {
            return Err(Failure::Invalid.into());
        }
    } else if field.is_null() && matches!(request, Categories) {
        &[][..]
    } else {
        field.as_array().ok_or(Failure::Invalid)?.as_slice()
    };
    let mut page = DirectoryPage::default();
    let mut seen = std::collections::HashSet::new();
    let max = match request {
        Categories => 512,
        Episodes { .. } => 60,
        _ => 24,
    };
    for row in rows.iter().take(max) {
        if let Feed { id } | Episode { id } = request
            && number(row, "id") != id.parse().ok()
        {
            return Err(Failure::Invalid.into());
        }
        match request {
            Categories => {
                let name = text(row, "name", 256);
                if let Some(id) = number(row, "id").filter(|v| *v > 0 && !name.is_empty())
                    && seen.insert(id.to_string())
                {
                    page.categories.push(Category { id, name });
                }
            }
            Search { .. } | Trending { .. } | Feed { .. } => {
                if let Some(show) = read_show(tx, row)?
                    && seen.insert(show.local_id.clone())
                {
                    page.podcasts.push(show);
                }
            }
            _ => {
                let expected = if let Episodes { id } = request {
                    id.parse().ok()
                } else {
                    None
                };
                if let Some(item) = read_episode(tx, row, expected)?
                    && seen.insert(item.directory_id.clone())
                {
                    page.episodes.push(item);
                }
            }
        }
    }
    if !rows.is_empty()
        && page.podcasts.is_empty()
        && page.episodes.is_empty()
        && page.categories.is_empty()
    {
        return Err(Failure::Invalid.into());
    }
    Ok(page)
}

// Podcast Index supports a bounded newest slice, without an older-page cursor.
// The episode archive also walks the publisher's feed and its archive links.
pub(crate) fn archive_items(id: i64, count: u16) -> Result<Value, String> {
    let mut url = Url::parse("https://api.podcastindex.org/api/1.0/episodes/byfeedid").unwrap();
    url.query_pairs_mut()
        .append_pair("id", &id.to_string())
        .append_pair("max", &count.to_string());
    match http::fetch_with_limit(&url, 24 * 1024 * 1024) {
        Ok(body)
            if (body["status"] == true || body["status"] == "true") && body["items"].is_array() =>
        {
            Ok(body)
        }
        Ok(_) => Err(Failure::Invalid.message().into()),
        Err(Failure::NotFound) => Ok(serde_json::json!({"items": []})),
        Err(e) => Err(e.message().into()),
    }
}

pub(crate) fn store_archive_items(
    tx: &Transaction<'_>,
    feed: i64,
    body: &Value,
) -> Result<(), String> {
    let rows = body["items"].as_array().ok_or(Failure::Invalid.message())?;
    for row in rows {
        read_episode(tx, row, Some(feed)).map_err(|e| e.message())?;
    }
    Ok(())
}

fn cached(db: &Connection, key: &str) -> Result<Option<DirectoryResult>, Error> {
    let row: Option<(i64, bool, String)> = db
        .query_row(
            "SELECT fetched_at,partial,payload FROM directory_cache WHERE request_key=?1",
            [key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?;
    Ok(row.and_then(|(fetched_at, partial, bytes)| {
        serde_json::from_str(&bytes)
            .ok()
            .map(|page| DirectoryResult {
                page,
                fetched_at,
                warning: None,
                partial,
            })
    }))
}

pub(crate) fn cached_episode(db: &Connection, id: i64) -> Option<EpisodeItem> {
    let url = DirectoryRequest::Episode { id: id.to_string() }
        .url()
        .ok()?;
    cached(db, url.as_str())
        .ok()??
        .page
        .episodes
        .into_iter()
        .next()
}

fn load(
    db: &mut Connection,
    request: &DirectoryRequest,
    now: i64,
    fetch: &impl Fn(&Url) -> Result<Value, Failure>,
) -> Result<DirectoryResult, Error> {
    let url = request.url()?;
    let key = url.as_str();
    let previous = cached(db, key)?;
    let fresh = |value: &DirectoryResult| {
        !value.partial && (0..request.ttl()).contains(&now.saturating_sub(value.fetched_at))
    };
    let previous = match previous {
        Some(value) if fresh(&value) => return Ok(value),
        other => other,
    };
    let refresh = (|| -> Result<DirectoryResult, Error> {
        let body = match fetch(&url) {
            Ok(body) => Some(body),
            Err(Failure::NotFound)
                if matches!(
                    request,
                    DirectoryRequest::Feed { .. }
                        | DirectoryRequest::Episode { .. }
                        | DirectoryRequest::Episodes { .. }
                ) =>
            {
                None
            }
            Err(error) => return Err(error.into()),
        };
        // Single-episode and recent responses can omit the parent feed URL.
        // On an explicit detail request, resolve at most one missing parent.
        let parent_id = match (request, body.as_ref()) {
            (DirectoryRequest::Episode { id }, Some(body))
                if number(&body["episode"], "id") == id.parse().ok() =>
            {
                number(&body["episode"], "feedId")
            }
            (DirectoryRequest::Episodes { id }, Some(body))
                if body["items"]
                    .as_array()
                    .is_some_and(|items| !items.is_empty()) =>
            {
                id.parse().ok()
            }
            _ => None,
        };
        if let Some(id) = parent_id.filter(|id| *id > 0)
            && known_show(db, id)?.is_none()
            && let Err(Error::Storage(e)) = load(
                db,
                &DirectoryRequest::Feed { id: id.to_string() },
                now,
                fetch,
            )
        {
            return Err(Error::Storage(e));
        }
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if let Some(current) = cached(&tx, key)? {
            // A later request may have finished while this one was fetching.
            let changed = previous.as_ref().is_none_or(|old| {
                old.fetched_at != current.fetched_at || old.partial != current.partial
            });
            if fresh(&current) || (!current.partial && changed && current.fetched_at > now) {
                return Ok(current);
            }
        }
        let page = match body {
            Some(body) => normalize(&tx, request, &body)?,
            None => DirectoryPage::default(),
        };
        if !matches!(request, DirectoryRequest::Episode { .. }) {
            for item in &page.episodes {
                let detail_key = DirectoryRequest::Episode {
                    id: item.directory_id.clone(),
                }
                .url()?;
                let fallback = DirectoryPage {
                    episodes: vec![item.clone()],
                    ..Default::default()
                };
                tx.execute("INSERT INTO directory_cache(request_key,fetched_at,partial,payload) VALUES(?1,?2,1,?3)
                    ON CONFLICT(request_key) DO UPDATE SET fetched_at=excluded.fetched_at,payload=excluded.payload
                    WHERE directory_cache.partial=1 AND directory_cache.fetched_at<=excluded.fetched_at",
                    params![detail_key.as_str(),now,serde_json::to_string(&fallback).map_err(|_|Failure::Invalid)?])?;
            }
        }
        tx.execute("INSERT INTO directory_cache(request_key,fetched_at,payload) VALUES(?1,?2,?3)
            ON CONFLICT(request_key) DO UPDATE SET fetched_at=excluded.fetched_at,partial=0,payload=excluded.payload",
            params![key,now,serde_json::to_string(&page).map_err(|_|Failure::Invalid)?])?;
        tx.execute_batch(
            "DELETE FROM directory_cache WHERE request_key IN (
            SELECT request_key FROM (SELECT request_key, row_number() OVER w AS n,
            sum(length(CAST(payload AS BLOB))) OVER w AS bytes FROM directory_cache
            WINDOW w AS (ORDER BY fetched_at DESC,rowid DESC)) WHERE n>128 OR bytes>16777216)",
        )?;
        tx.commit()?;
        Ok(DirectoryResult {
            page,
            fetched_at: now,
            warning: None,
            partial: false,
        })
    })();
    match (refresh, previous) {
        (Err(Error::Provider(error)), Some(mut fallback)) => {
            for item in &mut fallback.page.episodes {
                if let Some(id) = item.local_id.as_deref().and_then(|id| id.parse().ok())
                    && let Some(local) = catalog::episode(db, id)?
                {
                    item.artwork_id = local.artwork_id.or(item.artwork_id.take());
                    item.podcast_artwork_id =
                        local.podcast_artwork_id.or(item.podcast_artwork_id.take());
                    item.audio_id = local.audio_id.or(item.audio_id.take());
                }
            }
            fallback.warning = Some(error.message().to_string());
            Ok(fallback)
        }
        (Err(Error::Provider(error)), None)
            if matches!(request, DirectoryRequest::Episode { .. }) =>
        {
            let DirectoryRequest::Episode { id } = request else {
                unreachable!()
            };
            let saved: Option<String> = db
                .query_row(
                    "SELECT orphan FROM listening_activity WHERE directory_id=?1",
                    [id],
                    |r| r.get(0),
                )
                .optional()?;
            if let Some(item) =
                saved.and_then(|json| serde_json::from_str::<EpisodeItem>(&json).ok())
            {
                Ok(DirectoryResult {
                    page: DirectoryPage {
                        episodes: vec![item],
                        ..Default::default()
                    },
                    fetched_at: now,
                    warning: Some(error.message().to_string()),
                    partial: true,
                })
            } else {
                Err(Error::Provider(error))
            }
        }
        (result, _) => result,
    }
}

#[tauri::command]
pub async fn query_directory(
    app: AppHandle,
    request: DirectoryRequest,
) -> Result<DirectoryResult, String> {
    static SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(3);
    let permit = SLOTS
        .acquire()
        .await
        .map_err(|_| "Directory unavailable.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let mut db = open_catalog(&app)?;
        let now = http::unix_time().map_err(|e| e.message().to_string())?;
        load(&mut db, &request, now, &http::fetch).map_err(|e| e.message())
    })
    .await
    .map_err(|_| "The directory request was interrupted. Try again.".to_string())?
}

// Apple chart metadata does not reliably include a language. Resolve only from the feed's directory record.
pub(crate) fn lookup_feed_language(feed_url: &str) -> Option<String> {
    let mut url = Url::parse("https://api.podcastindex.org/api/1.0/podcasts/byfeedurl").ok()?;
    url.query_pairs_mut().append_pair("url", feed_url);
    let body = http::fetch(&url).ok()?;
    if !(body["status"] == true || body["status"] == "true") { return None; }
    let language = text(&body["feed"], "language", 128);
    crate::home::language_base(&language)?;
    Some(language)
}


// Only the regional suggestion fallback uses PodcastIndex's ranking on Home.
// Filter the current response, not an old directory cache or a stored language.
pub(crate) fn regional_trending(db: &mut Connection, language: &str) -> Result<Vec<ShowItem>, String> {
    let request = DirectoryRequest::Trending { category: None, language: Some(language.into()) };
    let url = request.url().map_err(|e| e.message())?;
    let body = http::fetch(&url).map_err(|e| e.message().to_owned())?;
    regional_response(db, language, &body)
}

fn regional_response(db: &mut Connection, language: &str, body: &Value) -> Result<Vec<ShowItem>, String> {
    if !(body["status"] == true || body["status"] == "true") { return Err(Failure::Invalid.message().into()); }
    let rows = body["feeds"].as_array().ok_or(Failure::Invalid.message())?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|e| catalog::Error::from(e).message())?;
    let mut shows = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for row in rows {
        if crate::home::language_base(&text(row, "language", 128)).as_deref() != Some(language) { continue; }
        if let Some(show) = read_show(&tx, row).map_err(|e| e.message())? {
            if seen.insert(show.local_id.clone()) { shows.push(show); }
        }
    }
    tx.commit().map_err(|e| catalog::Error::from(e).message())?;
    Ok(shows)
}

#[cfg(test)]
mod regional_language_tests {
    use super::*;
    #[test]
    fn regional_fallback_checks_each_response_language() {
        let file = catalog::TestFile::new();
        let mut db = catalog::open(&file.0).unwrap();
        let body = serde_json::json!({"status":"true","feeds":[
            {"id":1,"url":"https://example.org/a","title":"German","language":"de-DE"},
            {"id":2,"url":"https://example.org/b","title":"English","language":"en"},
            {"id":3,"url":"https://example.org/c","title":"Unknown"}
        ]});
        let result = regional_response(&mut db,"de",&body).unwrap();
        assert_eq!(result.len(),1);
        assert_eq!(result[0].title,"German");
    }
}
