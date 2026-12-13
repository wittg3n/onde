mod archive;
mod catalog;
mod catalog_commands;
mod directory;
mod home;
mod listening;
mod media;
mod regional;

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

fn app_builder(
    media_server: media::MediaServer,
    feeds: archive::PublisherFeeds,
) -> tauri::Builder<tauri::Wry> {
    tauri::Builder::default()
        .manage(media_server)
        .manage(feeds)
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            greet,
            catalog_commands::cache_catalog_feed,
            catalog_commands::search_local_catalog,
            catalog_commands::get_local_podcast,
            catalog_commands::get_local_episode,
            archive::get_podcast_episode_page,
            directory::query_directory,
            media::get_media_origin,
            listening::get_listening_state,
            listening::suggestions::get_suggested_podcasts,
            listening::update_episode_activity,
            listening::set_subscription,
            listening::get_release_notifications,
            listening::get_subscription_episodes,
            home::get_home_english_catalog,
            listening::mark_release_notifications,
            archive::subscriptions::refresh_subscription,
            regional::get_regional_podcasts,
        ])
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    app_builder(
        media::MediaServer::default(),
        archive::PublisherFeeds::default(),
    )
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
