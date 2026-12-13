use crate::catalog::{self, CatalogPage, Episode, FeedInput, PodcastDetail};
use rusqlite::Connection;
use tauri::{AppHandle, Manager};

pub(crate) fn open_catalog(app: &AppHandle) -> Result<Connection, String> {
    catalog::open(&catalog_path(app)?).map_err(|e| e.message())
}

pub(crate) fn catalog_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "The app data folder is unavailable.")?;
    std::fs::create_dir_all(&dir).map_err(|_| "Couldn’t create the app data folder.")?;
    Ok(dir.join("onde.sqlite3"))
}

pub(crate) async fn with_catalog<T: Send + 'static>(
    app: AppHandle,
    work: impl FnOnce(&mut Connection) -> Result<T, catalog::Error> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut db = open_catalog(&app)?;
        work(&mut db).map_err(|e| e.message())
    })
    .await
    .map_err(|_| "The local catalog operation was interrupted. Try again.".to_string())?
}

#[tauri::command]
pub async fn cache_catalog_feed(app: AppHandle, feed: FeedInput) -> Result<String, String> {
    with_catalog(app, move |db| {
        catalog::cache_feed(db, &feed).map(|id| id.to_string())
    })
    .await
}

#[tauri::command]
pub async fn search_local_catalog(app: AppHandle, query: String) -> Result<CatalogPage, String> {
    with_catalog(app, move |db| catalog::search(db, &query)).await
}

#[tauri::command]
pub async fn get_local_podcast(
    app: AppHandle,
    id: String,
) -> Result<Option<PodcastDetail>, String> {
    let id = id
        .parse()
        .map_err(|_| "Invalid local podcast identifier.")?;
    with_catalog(app, move |db| catalog::podcast(db, id)).await
}

#[tauri::command]
pub async fn get_local_episode(app: AppHandle, id: String) -> Result<Option<Episode>, String> {
    let id = id
        .parse()
        .map_err(|_| "Invalid local episode identifier.")?;
    with_catalog(app, move |db| catalog::episode(db, id)).await
}
