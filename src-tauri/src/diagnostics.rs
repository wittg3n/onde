//! Small, bounded per-process diagnostic log. Only fixed labels/statuses belong
//! here, never provider keys, HTTP headers, media URLs or listening identifiers.
use std::{fs::{File, OpenOptions}, io::Write, sync::{Mutex, OnceLock}, time::{SystemTime, UNIX_EPOCH}};
use tauri::{App, Manager};

const LIMIT: u64 = 64 * 1024;
static LOG: OnceLock<Mutex<File>> = OnceLock::new();

pub(crate) fn initialize(app: &App) {
    if let Ok(dir) = app.path().app_config_dir() {
        if std::fs::create_dir_all(&dir).is_ok() {
            if let Ok(file) = OpenOptions::new().create(true).write(true).truncate(true).open(dir.join("diagnostics.log")) {
                let _ = LOG.set(Mutex::new(file));
                record(concat!("Onde startup version=", env!("CARGO_PKG_VERSION"), " credential-store=dpapi-v1"));
            }
        }
    }
}

pub(crate) fn record(message: &str) {
    let Some(log) = LOG.get() else { return; };
    let Ok(mut file) = log.lock() else { return; };
    let Ok(metadata) = file.metadata() else { return; };
    if metadata.len() + message.len() as u64 + 32 > LIMIT { return; }
    let time = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_secs();
    let _ = writeln!(file, "{time} {message}");
}
