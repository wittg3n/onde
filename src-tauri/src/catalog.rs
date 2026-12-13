use rusqlite::{Connection, OptionalExtension, Row, Transaction, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use std::{path::Path, time::Duration};
use url::{Host, Url};

const MIGRATIONS: &[&str] = &[
    include_str!("../migrations/001_catalog.sql"),
    include_str!("../migrations/002_catalog_search.sql"),
    include_str!("../migrations/003_directory_cache.sql"),
    include_str!("../migrations/004_publisher_media.sql"),
    include_str!("../migrations/005_episode_archive.sql"),
    include_str!("../migrations/006_listening.sql"),
];

#[derive(Debug)]
pub enum Error {
    Database(rusqlite::Error),
    Invalid(&'static str),
    Conflict,
    NewerSchema,
}

impl From<rusqlite::Error> for Error {
    fn from(error: rusqlite::Error) -> Self {
        Self::Database(error)
    }
}

impl Error {
    pub fn message(&self) -> String {
        match self {
            Self::Invalid(message) => message,
            Self::Conflict => "Conflicting catalog identifiers. The refresh was rolled back.",
            Self::NewerSchema => "This catalog was created by a newer version of onde.",
            Self::Database(e)
                if matches!(
                    e.sqlite_error_code(),
                    Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
                ) =>
            {
                "The local catalog is busy. Try again."
            }
            Self::Database(_) => {
                "Couldn’t open or update the local catalog. Check the app’s storage and try again."
            }
        }
        .to_string()
    }
}

type Result<T> = std::result::Result<T, Error>;

pub fn open(path: &Path) -> Result<Connection> {
    let mut db = Connection::open(path)?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.pragma_update(None, "foreign_keys", true)?;
    if migrate(&mut db)? {
        // Only the migrating connection attempts this optimization. Another
        // reader can already be using the original journal mode at startup.
        if let Err(e) = db.pragma_update(None, "journal_mode", "WAL")
            && !matches!(
                e.sqlite_error_code(),
                Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked)
            )
        {
            return Err(e.into());
        }
    }
    Ok(db)
}

fn migrate(db: &mut Connection) -> Result<bool> {
    let version =
        |conn: &Connection| conn.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0));
    if version(db)? as usize == MIGRATIONS.len() {
        return Ok(false);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let previous = version(&tx)? as usize;
    if previous > MIGRATIONS.len() {
        return Err(Error::NewerSchema);
    }
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(previous) {
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", (index + 1) as u32)?;
    }
    tx.commit()?;
    Ok(previous < MIGRATIONS.len())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedInput {
    pub feed_url: String,
    pub artwork_url: Option<String>,
    pub provider_id: Option<i64>,
    pub title: String,
    #[serde(default)]
    pub creator: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub language: String,
    #[serde(default)]
    pub episodes: Vec<EpisodeInput>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpisodeInput {
    pub provider_id: Option<i64>,
    pub guid: Option<String>,
    pub enclosure_url: Option<String>,
    pub artwork_url: Option<String>,
    pub title: String,
    #[serde(default)]
    pub description: String,
    pub duration_seconds: Option<i64>,
    pub published_at: Option<i64>,
}

// The media client also checks the actual DNS answers before connecting.
pub(crate) fn canonical_url(value: &str) -> Result<String> {
    let invalid = || Error::Invalid("Expected a public HTTP or HTTPS publisher URL.");
    if value.len() > 8192 {
        return Err(invalid());
    }
    let mut url = Url::parse(value.trim()).map_err(|_| invalid())?;
    if !matches!(url.scheme(), "http" | "https")
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err(invalid());
    }
    match url.host().ok_or_else(invalid)? {
        Host::Domain(name) => {
            let domain = name.trim_end_matches('.').to_owned();
            if !domain.contains('.')
                || domain == "home.arpa"
                || [
                    ".localhost",
                    ".local",
                    ".internal",
                    ".home.arpa",
                    ".test",
                    ".invalid",
                    ".onion",
                ]
                .iter()
                .any(|suffix| domain.ends_with(suffix))
            {
                return Err(invalid());
            }
            url.set_host(Some(&domain)).map_err(|_| invalid())?;
        }
        Host::Ipv4(ip) if !public_ip(ip.into()) => return Err(invalid()),
        Host::Ipv6(ip) if !public_ip(ip.into()) => return Err(invalid()),
        _ => {}
    }
    url.set_fragment(None);
    Ok(url.into())
}

pub(crate) fn public_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(ip) => {
            let [a, b, c, d] = ip.octets();
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_documentation()
                || a == 0
                || a >= 224
                || (a == 100 && (64..128).contains(&b))
                || (a == 198 && (b == 18 || b == 19))
                || (a == 192 && b == 0 && c == 0 && d != 9 && d != 10)
                || (a == 192 && b == 88 && c == 99))
        }
        std::net::IpAddr::V6(ip) => {
            let [a, b, ..] = ip.segments();
            !(a >> 13 != 1
                || (a == 0x2001 && (b < 0x200 || b == 0xdb8))
                || a == 0x2002
                || (a == 0x3fff && b < 0x1000))
        }
    }
}

fn valid_text(value: &str, max: usize, required: bool) -> Result<()> {
    if value.len() > max || value.contains('\0') || (required && value.trim().is_empty()) {
        return Err(Error::Invalid("A catalog text field is empty or too long."));
    }
    Ok(())
}

fn agree(left: Option<i64>, right: Option<i64>) -> Result<Option<i64>> {
    if left.is_some() && right.is_some() && left != right {
        Err(Error::Conflict)
    } else {
        Ok(left.or(right))
    }
}

pub fn cache_feed(db: &mut Connection, feed: &FeedInput) -> Result<i64> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let id = upsert_feed(&tx, feed)?;
    tx.commit()?;
    Ok(id)
}

pub(crate) fn media_id(db: &Connection, kind: &str, value: Option<&str>) -> Result<Option<i64>> {
    let Some(value) = value else { return Ok(None) };
    let url = canonical_url(value)?;
    db.execute(
        "INSERT INTO publisher_media(kind,url) VALUES(?1,?2) ON CONFLICT(kind,url) DO NOTHING",
        params![kind, url],
    )?;
    Ok(Some(db.query_row(
        "SELECT id FROM publisher_media WHERE kind=?1 AND url=?2",
        params![kind, url],
        |r| r.get(0),
    )?))
}

pub(crate) fn upsert_feed(tx: &Transaction<'_>, feed: &FeedInput) -> Result<i64> {
    if feed.episodes.len() > 5000 || feed.provider_id.is_some_and(|id| id <= 0) {
        return Err(Error::Invalid(
            "Invalid podcast identifier or episode count.",
        ));
    }
    let batch_bytes = feed
        .episodes
        .iter()
        .map(|e| {
            e.title.len()
                + e.description.len()
                + e.guid.as_deref().unwrap_or_default().len()
                + e.enclosure_url.as_deref().unwrap_or_default().len()
        })
        .sum::<usize>();
    if batch_bytes > 8 * 1024 * 1024 {
        return Err(Error::Invalid("This episode batch is too large."));
    }
    valid_text(&feed.title, 4096, true)?;
    valid_text(&feed.creator, 4096, false)?;
    valid_text(&feed.category, 4096, false)?;
    valid_text(&feed.language, 128, false)?;
    valid_text(&feed.description, 131072, false)?;
    let url = canonical_url(&feed.feed_url)?;
    let by_url = tx
        .query_row(
            "SELECT podcast_id FROM feed_urls WHERE url=?1",
            [&url],
            |r| r.get(0),
        )
        .optional()?;
    let by_provider = tx
        .query_row(
            "SELECT id FROM podcasts WHERE provider_id=?1",
            [feed.provider_id],
            |r| r.get(0),
        )
        .optional()?;
    let id = agree(by_url, by_provider)?;
    let artwork = media_id(tx, "image", feed.artwork_url.as_deref())?;
    let podcast_id: i64 = tx.query_row(
        "INSERT INTO podcasts(id,provider_id,feed_url,title,creator,description,category,language,artwork_id)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)
         ON CONFLICT(id) DO UPDATE SET provider_id=coalesce(excluded.provider_id,podcasts.provider_id),
           feed_url=excluded.feed_url, title=excluded.title,
           creator=coalesce(nullif(excluded.creator,''),podcasts.creator),
           description=coalesce(nullif(excluded.description,''),podcasts.description),
           category=coalesce(nullif(excluded.category,''),podcasts.category),
           language=coalesce(nullif(excluded.language,''),podcasts.language),
           artwork_id=coalesce(excluded.artwork_id,podcasts.artwork_id)
         WHERE podcasts.provider_id IS NULL OR excluded.provider_id IS NULL OR podcasts.provider_id=excluded.provider_id
         RETURNING id",
        params![id, feed.provider_id, url, feed.title.trim(), feed.creator, feed.description, feed.category, feed.language, artwork],
        |r| r.get(0),
    ).optional()?.ok_or(Error::Conflict)?;
    tx.execute(
        "INSERT INTO feed_urls(url,podcast_id) VALUES (?1,?2) ON CONFLICT(url) DO NOTHING",
        params![url, podcast_id],
    )?;
    for episode in &feed.episodes {
        cache_episode(tx, podcast_id, episode)?;
    }
    Ok(podcast_id)
}

pub(crate) fn cache_episode(
    tx: &Transaction<'_>,
    podcast: i64,
    episode: &EpisodeInput,
) -> Result<i64> {
    valid_text(&episode.title, 4096, true)?;
    valid_text(&episode.description, 131072, false)?;
    let guid = episode
        .guid
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    if let Some(value) = guid {
        valid_text(value, 8192, false)?;
    }
    let media = episode
        .enclosure_url
        .as_deref()
        .map(canonical_url)
        .transpose()?;
    if (guid.is_none() && media.is_none() && episode.provider_id.is_none())
        || episode.provider_id.is_some_and(|id| id <= 0)
        || episode.duration_seconds.is_some_and(|v| v < 0)
    {
        return Err(Error::Invalid("Invalid episode identity or duration."));
    }
    let by_guid = tx
        .query_row(
            "SELECT id FROM episodes WHERE podcast_id=?1 AND guid=?2",
            params![podcast, guid],
            |r| r.get(0),
        )
        .optional()?;
    let by_provider = tx
        .query_row(
            "SELECT id FROM episodes WHERE podcast_id=?1 AND provider_id=?2",
            params![podcast, episode.provider_id],
            |r| r.get(0),
        )
        .optional()?;
    let mut id = agree(by_guid, by_provider)?;
    if id.is_none() && media.is_some() {
        // Publishers sometimes reuse an enclosure. Distinct known GUIDs or
        // provider IDs keep separate rows. An ambiguous fallback is rejected.
        let mut stmt = tx.prepare(
            "SELECT id FROM episodes WHERE podcast_id=?1 AND enclosure_url=?2
            AND (guid IS NULL OR ?3 IS NULL OR guid=?3)
            AND (provider_id IS NULL OR ?4 IS NULL OR provider_id=?4) LIMIT 2",
        )?;
        let candidates = stmt
            .query_map(params![podcast, media, guid, episode.provider_id], |r| {
                r.get(0)
            })?
            .collect::<rusqlite::Result<Vec<i64>>>()?;
        if candidates.len() > 1 {
            return Err(Error::Conflict);
        }
        id = candidates.first().copied();
    }
    let artwork = media_id(tx, "image", episode.artwork_url.as_deref())?;
    let audio = media_id(tx, "audio", media.as_deref())?;
    let local_id = tx.query_row(
        "INSERT INTO episodes(id,podcast_id,provider_id,guid,enclosure_url,title,description,duration_seconds,published_at,artwork_id,audio_id)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
         ON CONFLICT(id) DO UPDATE SET provider_id=coalesce(excluded.provider_id,episodes.provider_id),
           guid=coalesce(excluded.guid,episodes.guid), enclosure_url=coalesce(excluded.enclosure_url,episodes.enclosure_url),
           title=excluded.title, description=coalesce(nullif(excluded.description,''),episodes.description),
           duration_seconds=coalesce(excluded.duration_seconds,episodes.duration_seconds),
           published_at=coalesce(excluded.published_at,episodes.published_at),
           artwork_id=coalesce(excluded.artwork_id,episodes.artwork_id),audio_id=coalesce(excluded.audio_id,episodes.audio_id)
         WHERE (episodes.provider_id IS NULL OR excluded.provider_id IS NULL OR episodes.provider_id=excluded.provider_id)
           AND (episodes.guid IS NULL OR excluded.guid IS NULL OR episodes.guid=excluded.guid)
         RETURNING id",
        params![id, podcast, episode.provider_id, guid, media, episode.title.trim(), episode.description, episode.duration_seconds, episode.published_at,artwork,audio],
        |r| r.get(0),
    ).optional()?.ok_or(Error::Conflict)?;
    if let Some(directory_id) = episode.provider_id {
        crate::listening::attach_episode(tx, local_id, directory_id)?;
    }
    Ok(local_id)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Podcast {
    pub id: String,
    pub artwork_id: Option<String>,
    pub directory_id: Option<String>,
    pub title: String,
    pub creator: String,
    pub description: String,
    pub category: String,
    pub language: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Episode {
    pub id: String,
    pub directory_id: Option<String>,
    pub artwork_id: Option<String>,
    pub podcast_artwork_id: Option<String>,
    pub audio_id: Option<String>,
    pub podcast_id: String,
    pub podcast_title: String,
    pub title: String,
    pub description: String,
    pub duration_seconds: Option<i64>,
    pub published_at: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct CatalogPage {
    pub podcasts: Vec<Podcast>,
    pub episodes: Vec<Episode>,
}

#[derive(Debug, Serialize)]
pub struct PodcastDetail {
    pub podcast: Podcast,
    pub episodes: Vec<Episode>,
}

const PODCAST_FIELDS: &str =
    "p.id,p.title,p.creator,p.description,p.category,p.language,p.provider_id,p.artwork_id";
pub(crate) fn episode_fields(with_description: bool) -> String {
    let notes = if with_description {
        "e.description"
    } else {
        "''"
    };
    format!(
        "e.id,e.podcast_id,p.title,e.title,{notes},e.duration_seconds,e.published_at,e.provider_id,e.artwork_id,p.artwork_id,e.audio_id"
    )
}

fn podcast_row(r: &Row<'_>) -> rusqlite::Result<Podcast> {
    Ok(Podcast {
        id: r.get::<_, i64>(0)?.to_string(),
        directory_id: r.get::<_, Option<i64>>(6)?.map(|id| id.to_string()),
        artwork_id: r.get::<_, Option<i64>>(7)?.map(|id| id.to_string()),
        title: r.get(1)?,
        creator: r.get(2)?,
        description: r.get(3)?,
        category: r.get(4)?,
        language: r.get(5)?,
    })
}

pub(crate) fn episode_row(r: &Row<'_>) -> rusqlite::Result<Episode> {
    Ok(Episode {
        id: r.get::<_, i64>(0)?.to_string(),
        directory_id: r.get::<_, Option<i64>>(7)?.map(|id| id.to_string()),
        artwork_id: r.get::<_, Option<i64>>(8)?.map(|id| id.to_string()),
        podcast_artwork_id: r.get::<_, Option<i64>>(9)?.map(|id| id.to_string()),
        audio_id: r.get::<_, Option<i64>>(10)?.map(|id| id.to_string()),
        podcast_id: r.get::<_, i64>(1)?.to_string(),
        podcast_title: r.get(2)?,
        title: r.get(3)?,
        description: r.get(4)?,
        duration_seconds: r.get(5)?,
        published_at: r.get(6)?,
    })
}

pub fn search(db: &Connection, text: &str) -> Result<CatalogPage> {
    valid_text(text, 1024, false)?;
    let snapshot = db.unchecked_transaction()?;
    let expr = text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| !s.is_empty())
        .take(24)
        .map(|s| format!("\"{s}\"*"))
        .collect::<Vec<_>>()
        .join(" AND ");
    if expr.is_empty() {
        let podcasts = if text.trim().is_empty() {
            snapshot.prepare(&format!("SELECT {PODCAST_FIELDS} FROM podcasts p ORDER BY title COLLATE NOCASE,id LIMIT 60"))?
                .query_map([], podcast_row)?.collect::<rusqlite::Result<_>>()?
        } else {
            Vec::new()
        };
        return Ok(CatalogPage {
            podcasts,
            episodes: Vec::new(),
        });
    }
    let podcasts = snapshot.prepare(&format!("SELECT {PODCAST_FIELDS} FROM podcast_search
        JOIN podcasts p ON p.id=podcast_search.rowid WHERE podcast_search MATCH ?1 ORDER BY rank,p.id LIMIT 60"))?
        .query_map([&expr], podcast_row)?.collect::<rusqlite::Result<_>>()?;
    let episodes = snapshot
        .prepare(&format!(
            "SELECT {} FROM episode_search
        JOIN episodes e ON e.id=episode_search.rowid JOIN podcasts p ON p.id=e.podcast_id
        WHERE episode_search MATCH ?1 ORDER BY rank,e.id LIMIT 60",
            episode_fields(true)
        ))?
        .query_map([&expr], episode_row)?
        .collect::<rusqlite::Result<_>>()?;
    Ok(CatalogPage { podcasts, episodes })
}

pub fn podcast(db: &Connection, id: i64) -> Result<Option<PodcastDetail>> {
    let snapshot = db.unchecked_transaction()?;
    let show = snapshot
        .query_row(
            &format!("SELECT {PODCAST_FIELDS} FROM podcasts p WHERE p.id=?1"),
            [id],
            podcast_row,
        )
        .optional()?;
    let Some(show) = show else {
        return Ok(None);
    };
    let episodes = snapshot
        .prepare(&format!(
            "SELECT {} FROM episodes e JOIN podcasts p ON p.id=e.podcast_id
        WHERE p.id=?1 ORDER BY e.published_at DESC,e.id DESC LIMIT ?2",
            episode_fields(true)
        ))?
        .query_map([id, crate::archive::PAGE_SIZE], episode_row)?
        .collect::<rusqlite::Result<_>>()?;
    Ok(Some(PodcastDetail {
        podcast: show,
        episodes,
    }))
}

pub fn episode(db: &Connection, id: i64) -> Result<Option<Episode>> {
    Ok(db
        .query_row(
            &format!(
                "SELECT {} FROM episodes e JOIN podcasts p ON p.id=e.podcast_id WHERE e.id=?1",
                episode_fields(true)
            ),
            [id],
            episode_row,
        )
        .optional()?)
}

#[cfg(test)]
mod tests;
#[cfg(test)]
pub(crate) use tests::TestFile;
