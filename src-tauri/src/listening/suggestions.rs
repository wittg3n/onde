use super::{SHOW_FIELDS, show_row};
use crate::{catalog::Error, catalog_commands::with_catalog, directory::ShowItem};
use rusqlite::Connection;
use std::collections::{HashMap, HashSet};
use tauri::AppHandle;

fn categories(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_lowercase)
}

fn suggested(db: &mut Connection) -> Result<Vec<ShowItem>, Error> {
    let tx = db.transaction()?;
    let mut languages = HashSet::from(["en".to_string()]);
    {
        let mut stmt = tx.prepare("SELECT DISTINCT p.language FROM listening_activity a JOIN episodes e ON e.id=a.episode_id JOIN podcasts p ON p.id=e.podcast_id WHERE a.played IS NOT NULL")?;
        for row in stmt.query_map([], |r| r.get::<_, String>(0))? {
            if let Some(language) = crate::home::language_base(&row?) { languages.insert(language); }
        }
    }
    let mut genres = HashMap::<String, i64>::new();
    let mut creators = HashMap::<String, i64>::new();
    let mut preferences=tx.prepare("WITH signals(podcast_id,weight) AS (
        SELECT podcast_id,6 FROM subscriptions UNION ALL
        SELECT e.podcast_id,(CASE WHEN a.liked IS NULL THEN 0 ELSE 4 END)+(a.played IS NOT NULL)
        FROM listening_activity a JOIN episodes e ON e.id=a.episode_id)
        SELECT p.category,p.creator,min(16,sum(weight)) FROM signals s JOIN podcasts p ON p.id=s.podcast_id GROUP BY p.id")?;
    let mut rows = preferences.query([])?;
    while let Some(row) = rows.next()? {
        let weight: i64 = row.get(2)?;
        for genre in categories(&row.get::<_, String>(0)?) {
            *genres.entry(genre).or_default() += weight;
        }
        let creator: String = row.get(1)?;
        if !creator.is_empty() {
            *creators.entry(creator.to_lowercase()).or_default() += weight;
        }
    }
    let mut candidates=tx.prepare(&format!("SELECT {SHOW_FIELDS},p.language FROM podcasts p
        WHERE NOT EXISTS(SELECT 1 FROM subscriptions s WHERE s.podcast_id=p.id)
        AND NOT EXISTS(SELECT 1 FROM listening_activity a JOIN episodes e ON e.id=a.episode_id WHERE e.podcast_id=p.id)
        ORDER BY p.title COLLATE NOCASE,p.id"))?
        .query_map([],|row| Ok((show_row(row)?, row.get::<_, String>(5)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?
        .into_iter().filter_map(|(show, language)| {
            crate::home::language_base(&language).filter(|lang| languages.contains(lang)).map(|_| show)
        }).collect::<Vec<_>>();
    let score = |s: &ShowItem| {
        categories(&s.category)
            .map(|g| genres.get(&g).copied().unwrap_or_default())
            .sum::<i64>()
            + creators
                .get(&s.creator.to_lowercase())
                .copied()
                .unwrap_or_default()
    };
    candidates.sort_by_cached_key(|s| std::cmp::Reverse(score(s)));
    if genres.is_empty() && creators.is_empty() {
        // Give a first-time listener different subjects before repeating a genre.
        let mut seen = HashSet::new();
        let (mut first, rest): (Vec<_>, Vec<_>) = candidates
            .into_iter()
            .partition(|s| seen.insert(categories(&s.category).next().unwrap_or_default()));
        first.extend(rest);
        candidates = first;
    }
    candidates.truncate(24);
    Ok(candidates)
}

#[tauri::command]
pub(crate) async fn get_suggested_podcasts(app: AppHandle) -> Result<Vec<ShowItem>, String> {
    with_catalog(app, suggested).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn following_a_genre_prioritizes_other_shows_in_that_genre() {
        let file = crate::catalog::TestFile::new();
        let mut db = crate::catalog::open(&file.0).unwrap();
        db.execute_batch("INSERT INTO podcasts(id,feed_url,title,category,language) VALUES
         (1,'https://radio.example.org/a','A show','News','en'),(2,'https://radio.example.org/b','Birds','Nature','en'),
         (3,'https://radio.example.org/c','Woods','Science, Nature','en');").unwrap();
        crate::listening::follow(&mut db, 2, true).unwrap();
        let result = suggested(&mut db).unwrap();
        assert_eq!(
            result.iter().map(|s| s.title.as_str()).collect::<Vec<_>>(),
            ["Woods", "A show"]
        );
    }
    #[test]
    fn additional_languages_require_playback_not_just_a_subscription() {
        let file = crate::catalog::TestFile::new();
        let mut db = crate::catalog::open(&file.0).unwrap();
        let feed: crate::catalog::FeedInput = serde_json::from_value(serde_json::json!({
            "feedUrl":"https://example.org/listened", "title":"Listened", "language":"fr-CA",
            "episodes":[{"guid":"a", "title":"An episode"}]
        })).unwrap();
        let id = crate::catalog::cache_feed(&mut db, &feed).unwrap();
        db.execute_batch("INSERT INTO podcasts(feed_url,title,language) VALUES
            ('https://example.org/en','English','en-US'),
            ('https://example.org/fr','French','fr'),
            ('https://example.org/de','German','de'),
            ('https://example.org/unknown','Unknown','');").unwrap();
        crate::listening::follow(&mut db, id, true).unwrap();
        let before = suggested(&mut db).unwrap();
        assert_eq!(before.iter().map(|s| s.title.as_str()).collect::<Vec<_>>(), ["English"]);
        let episode: i64 = db.query_row("SELECT id FROM episodes WHERE podcast_id=?1", [id], |r| r.get(0)).unwrap();
        super::super::update(&mut db, &format!("local:{episode}"), super::super::Change::Play).unwrap();
        let after = suggested(&mut db).unwrap();
        assert!(after.iter().any(|s| s.title == "English"));
        assert!(after.iter().any(|s| s.title == "French"));
        assert_eq!(after.len(), 2);
    }

}
