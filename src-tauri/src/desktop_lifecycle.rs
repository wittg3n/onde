//! The native window is hidden, not destroyed, while Onde is in the tray.
//! Only a real Quit requests the final playback checkpoint and exits.

use std::{
    sync::atomic::{AtomicU8, Ordering},
    time::Duration,
};
use tauri::{App, AppHandle, Emitter, Manager, WebviewWindow, Window, WindowEvent};

const MAIN_WINDOW: &str = "main";
const QUIT_EVENT: &str = "onde-quit-requested";
const QUIT_DEADLINE: Duration = Duration::from_secs(4);
const RUNNING: u8 = 0;
const QUIT_REQUESTED: u8 = 1;
const EXIT_COMMITTED: u8 = 2;
static QUIT_PHASE: AtomicU8 = AtomicU8::new(RUNNING);

#[cfg(target_os = "windows")]
const TRAY_ID: &str = "onde-tray";

pub(crate) fn setup(_app: &mut App) {
    #[cfg(target_os = "windows")]
    if let Err(error) = install_tray(_app) {
        // Do not hide a window that has no working way to restore it.
        eprintln!("[onde] Could not initialize the Windows tray: {error}");
    }
}

#[cfg(target_os = "windows")]
fn install_tray(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    use tauri::{
        menu::{Menu, MenuItem, PredefinedMenuItem},
        tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    };

    let icon = app.default_window_icon().cloned().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::NotFound, "Onde application icon is missing")
    })?;
    let open = MenuItem::with_id(app, "onde-open", "Open Onde", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "onde-quit", "Quit Onde", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &separator, &quit])?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("Onde")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "onde-open" => show_main_window(app),
            "onde-quit" => request_quit(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[cfg(target_os = "windows")]
pub(crate) fn show_main_window(app: &AppHandle) {
    if QUIT_PHASE.load(Ordering::Acquire) != RUNNING {
        return;
    }
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        // Restore the existing WebView, React state, player and queue.
        if let Err(error) = window.unminimize() {
            eprintln!("[onde] Could not restore the window: {error}");
        }
        if let Err(error) = window.show() {
            eprintln!("[onde] Could not show the window: {error}");
            return;
        }
        if let Err(error) = window.set_focus() {
            eprintln!("[onde] Could not focus the window: {error}");
        }
    }
}

pub(crate) fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() != MAIN_WINDOW {
        return;
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        if QUIT_PHASE.load(Ordering::Acquire) != RUNNING {
            return;
        }
        #[cfg(target_os = "windows")]
        if window.app_handle().tray_by_id(TRAY_ID).is_some() {
            // No pause, no final checkpoint shutdown flag, and no destroy.
            if let Err(error) = window.hide() {
                eprintln!("[onde] Could not hide the window: {error}");
            }
            return;
        }
        // Preserve actual close on non-Windows, or if tray creation failed.
        request_quit(window.app_handle());
    }
}

fn request_quit(app: &AppHandle) {
    if QUIT_PHASE
        .compare_exchange(RUNNING, QUIT_REQUESTED, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }

    // A hidden or unresponsive WebView must never trap the process in the tray.
    // The frontend normally acknowledges after flushing the existing SQLite writes.
    let watchdog = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(QUIT_DEADLINE);
        if commit_exit(&watchdog) {
            eprintln!("[onde] Quit deadline reached; final checkpoint may be incomplete.");
        }
    });
    if let Err(error) = app.emit(QUIT_EVENT, ()) {
        eprintln!("[onde] Could not request the final playback checkpoint: {error}");
        // The watchdog still guarantees a bounded shutdown.
    }
}

fn commit_exit(app: &AppHandle) -> bool {
    if QUIT_PHASE
        .compare_exchange(QUIT_REQUESTED, EXIT_COMMITTED, Ordering::AcqRel, Ordering::Acquire)
        .is_ok()
    {
        app.exit(0);
        true
    } else {
        false
    }
}

#[tauri::command]
pub(crate) fn finish_application_quit(window: WebviewWindow) -> Result<(), String> {
    if window.label() != MAIN_WINDOW {
        return Err("Only the main Onde window can acknowledge a quit request.".into());
    }
    match QUIT_PHASE.load(Ordering::Acquire) {
        QUIT_REQUESTED => {
            commit_exit(window.app_handle());
            Ok(())
        }
        EXIT_COMMITTED => Ok(()),
        _ => Err("No application quit is pending.".into()),
    }
}
