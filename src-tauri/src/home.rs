use crate::{catalog::Error, catalog_commands::with_catalog};
use rusqlite::Connection;
use serde::Serialize;
use tauri::AppHandle;

// RSS/PodcastIndex language tags, not a guess from the title or IP address.
pub(crate) fn language_base(value: &str) -> Option<String> {
    let normalized: String = value.trim().to_ascii_lowercase().replace('_', "-");
    let base = normalized.split('-').next()?;
    let base = match base {
        "eng" | "english" => "en",
        "fra" | "fre" => "fr",
        "deu" | "ger" => "de",
        "fas" | "per" => "fa",
        "spa" => "es", "ita" => "it", "por" => "pt", "ara" => "ar",
        "rus" => "ru", "tur" => "tr", "jpn" => "ja", "kor" => "ko",
        "zho" | "chi" => "zh", "hin" => "hi",
        "und" | "mul" | "zxx" => return None,
        other => other,
    };
    ((2..=3).contains(&base.len()) && base.bytes().all(|b| b.is_ascii_alphabetic()))
        .then(|| base.to_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EnglishCatalog {
    local_ids: Vec<String>,
    directory_ids: Vec<String>,
}

fn english_catalog(db: &mut Connection) -> Result<EnglishCatalog, Error> {
    let mut result = EnglishCatalog { local_ids: vec![], directory_ids: vec![] };
    let mut stmt = db.prepare("SELECT id,provider_id,language FROM podcasts")?;
    let mut rows = stmt.query([])?;
    while let Some(row) = rows.next()? {
        if language_base(&row.get::<_, String>(2)?).as_deref() != Some("en") { continue; }
        result.local_ids.push(row.get::<_, i64>(0)?.to_string());
        if let Some(id) = row.get::<_, Option<i64>>(1)? { result.directory_ids.push(id.to_string()); }
    }
    Ok(result)
}

#[tauri::command]
pub(crate) async fn get_home_english_catalog(app: AppHandle) -> Result<EnglishCatalog, String> {
    with_catalog(app, english_catalog).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn language_codes_are_normalized_and_unknown_excluded() {
        for code in ["en", "EN-us", "en_GB", " eng ", "English"] { assert_eq!(language_base(code).as_deref(), Some("en")); }
        for code in ["", "unknown", "und", "mul", "zxx", "?", "french"] { assert_eq!(language_base(code), None); }
        assert_eq!(language_base("fr-CA").as_deref(), Some("fr"));
        assert_eq!(language_base("fas").as_deref(), Some("fa"));
    }
    #[test]
    fn english_index_does_not_mix_local_and_provider_ids() {
        let file = crate::catalog::TestFile::new();
        let mut db = crate::catalog::open(&file.0).unwrap();
        db.execute_batch("INSERT INTO podcasts(id,provider_id,feed_url,title,language) VALUES
            (1,42,'https://example.org/a','English','en-GB'),
            (42,1,'https://example.org/b','French','fr'),
            (3,3,'https://example.org/c','Unknown','');").unwrap();
        let result = english_catalog(&mut db).unwrap();
        assert_eq!(result.local_ids, ["1"]);
        assert_eq!(result.directory_ids, ["42"]);
    }
}
