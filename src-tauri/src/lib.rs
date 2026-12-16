mod archive;
mod catalog;
mod catalog_commands;
mod charts;
mod desktop_lifecycle;
mod directory;
mod diagnostics;
mod home;
mod listening;
mod media;
mod production_config;
mod regional;

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

fn app_builder(
    media_server: media::MediaServer,
    feeds: archive::PublisherFeeds,
) -> tauri::Builder<tauri::Wry> {
    let builder = tauri::Builder::default();
    // Register the single-instance plugin before all other plugins.
    #[cfg(target_os = "windows")]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        desktop_lifecycle::show_main_window(app);
    }));

    builder
        .manage(media_server)
        .manage(feeds)
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            diagnostics::initialize(app);
            production_config::initialize(app);
            desktop_lifecycle::setup(app);
            Ok(())
        })
        .on_window_event(desktop_lifecycle::on_window_event)
        .invoke_handler(tauri::generate_handler![
            greet,
            desktop_lifecycle::finish_application_quit,
            catalog_commands::cache_catalog_feed,
            catalog_commands::search_local_catalog,
            catalog_commands::get_local_podcast,
            catalog_commands::get_local_episode,
            archive::get_podcast_episode_page,
            archive::queue::get_queue_successors,
            directory::query_directory,
            media::get_media_origin,
            listening::get_listening_state,
            listening::suggestions::get_suggested_podcasts,
            listening::update_episode_activity,
            listening::set_subscription,
            listening::get_release_notifications,
            listening::get_subscription_episodes,
            home::get_home_english_catalog,
            charts::get_home_english_chart,
            charts::get_home_chart_episodes,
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
