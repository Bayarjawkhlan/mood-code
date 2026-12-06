use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "macos")]
use std::time::{Duration, Instant};

use serde::Deserialize;
#[cfg(target_os = "macos")]
use tauri::menu::{AboutMetadata, Menu, MenuBuilder, MenuEvent, MenuItemBuilder, SubmenuBuilder};
use tauri::{AppHandle, Runtime, State};
#[cfg(target_os = "macos")]
use tauri::{Emitter, Manager};

use crate::error::{AppError, AppResult};

#[cfg(target_os = "macos")]
const QUIT_ID: &str = "quit";
#[cfg(target_os = "macos")]
const HOLD_TO_QUIT: Duration = Duration::from_secs(1);
#[cfg(target_os = "macos")]
const HOLD_POLL: Duration = Duration::from_millis(40);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum QuitMode {
    Immediately,
    #[default]
    Hold,
    Ask,
}

#[derive(Default)]
pub struct QuitState {
    mode: Mutex<QuitMode>,
    holding: AtomicBool,
}

impl QuitState {
    #[cfg(target_os = "macos")]
    fn mode(&self) -> QuitMode {
        self.mode.lock().map(|mode| *mode).unwrap_or_default()
    }
}

// Tauri's default macOS menu binds ⌘W to Close Window, and closing the only window quits the app.
// This one keeps the standard items but leaves ⌘W to the web view, where it closes an editor tab.
#[cfg(target_os = "macos")]
pub fn app_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let package = app.package_info();
    let about = AboutMetadata {
        name: Some(package.name.clone()),
        version: Some(package.version.to_string()),
        ..Default::default()
    };
    // A custom item instead of the predefined Quit, so ⌘Q can honour the quit setting.
    let quit = MenuItemBuilder::with_id(QUIT_ID, format!("Quit {}", package.name))
        .accelerator("CmdOrCtrl+Q")
        .build(app)?;

    let app_submenu = SubmenuBuilder::new(app, package.name.clone())
        .about(Some(about))
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
        .build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let view = SubmenuBuilder::new(app, "View").fullscreen().build()?;
    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .build()?;

    MenuBuilder::new(app)
        .items(&[&app_submenu, &edit, &view, &window])
        .build()
}

// ⌘Q always really quits (exit code 0), even when closing the window only hides it.
#[cfg(target_os = "macos")]
pub fn on_menu_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    if event.id() != QUIT_ID {
        return;
    }
    let state = app.state::<QuitState>();
    match state.mode() {
        QuitMode::Immediately => app.exit(0),
        QuitMode::Ask => notify_window(app, "quit-requested"),
        QuitMode::Hold => {
            // Key repeat fires the item again while ⌘Q is held; one hold is enough.
            if state.holding.swap(true, Ordering::SeqCst) {
                return;
            }
            let app = app.clone();
            std::thread::spawn(move || {
                let held = keys::held_for(HOLD_TO_QUIT, HOLD_POLL);
                app.state::<QuitState>()
                    .holding
                    .store(false, Ordering::SeqCst);
                if held {
                    app.exit(0);
                } else {
                    notify_window(&app, "quit-hold-released");
                }
            });
        }
    }
}

// The window may be hidden to the tray; the question or hint must be seen.
#[cfg(target_os = "macos")]
fn notify_window<R: Runtime>(app: &AppHandle<R>, event: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
    let _ = app.emit(event, ());
}

#[cfg(target_os = "macos")]
mod keys {
    use super::{Duration, Instant};

    const COMBINED_SESSION_STATE: i32 = 0;
    const KEY_Q: u16 = 12;
    const FLAG_COMMAND: u64 = 0x0010_0000;

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventSourceKeyState(state_id: i32, key: u16) -> bool;
        fn CGEventSourceFlagsState(state_id: i32) -> u64;
    }

    fn command_down() -> bool {
        unsafe { CGEventSourceFlagsState(COMBINED_SESSION_STATE) & FLAG_COMMAND != 0 }
    }

    fn q_down() -> bool {
        unsafe { CGEventSourceKeyState(COMBINED_SESSION_STATE, KEY_Q) }
    }

    // Q is read by its ANSI position; when it reads up while ⌘Q just fired (another layout, or no access to
    // key state), only ⌘ is watched, so quitting can never become impossible.
    pub fn held_for(duration: Duration, poll: Duration) -> bool {
        let watch_q = q_down();
        let deadline = Instant::now() + duration;
        while Instant::now() < deadline {
            if !command_down() || (watch_q && !q_down()) {
                return false;
            }
            std::thread::sleep(poll);
        }
        true
    }
}

#[tauri::command]
pub async fn app_set_quit_mode(state: State<'_, QuitState>, mode: QuitMode) -> AppResult<()> {
    *state
        .mode
        .lock()
        .map_err(|_| AppError::msg("The quit setting is unavailable."))? = mode;
    Ok(())
}

#[tauri::command]
pub async fn app_quit<R: Runtime>(app: AppHandle<R>) -> AppResult<()> {
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quit_mode_reads_the_setting_values() {
        let parse = |value: &str| serde_json::from_str::<QuitMode>(&format!("\"{value}\"")).ok();
        assert_eq!(parse("immediately"), Some(QuitMode::Immediately));
        assert_eq!(parse("hold"), Some(QuitMode::Hold));
        assert_eq!(parse("ask"), Some(QuitMode::Ask));
        assert_eq!(parse("never"), None);
        assert_eq!(QuitMode::default(), QuitMode::Hold);
    }
}
