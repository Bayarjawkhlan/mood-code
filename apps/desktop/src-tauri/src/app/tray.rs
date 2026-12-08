use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, RunEvent, Runtime, Window, WindowEvent};

const MAIN_WINDOW: &str = "main";
const OPEN_ID: &str = "tray-open";
const QUIT_ID: &str = "tray-quit";

#[derive(Debug, PartialEq, Eq)]
enum CloseAction {
    Hide,
    Close,
}

// Hiding instead of closing keeps the web view, and with it the schedule runs it drives, alive.
fn close_action(label: &str) -> CloseAction {
    if label == MAIN_WINDOW {
        CloseAction::Hide
    } else {
        CloseAction::Close
    }
}

pub fn setup<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let open = MenuItemBuilder::with_id(OPEN_ID, "Open Mood Code").build(app)?;
    let quit = MenuItemBuilder::with_id(QUIT_ID, "Quit").build(app)?;
    let menu = MenuBuilder::new(app).items(&[&open, &quit]).build()?;
    let mut tray = TrayIconBuilder::with_id("main")
        .menu(&menu)
        .tooltip("Mood Code")
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            OPEN_ID => show_main(app),
            QUIT_ID => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

pub fn show_main<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
}

// ⌘Q and the tray's Quit end the app without a CloseRequested, so only closing the window is caught here.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event
        && close_action(window.label()) == CloseAction::Hide
    {
        api.prevent_close();
        let _ = window.hide();
    }
}

pub fn on_run_event<R: Runtime>(app: &AppHandle<R>, event: RunEvent) {
    #[cfg(target_os = "macos")]
    if let RunEvent::Reopen { .. } = event {
        show_main(app);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, event);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn closing_the_main_window_hides_it() {
        assert_eq!(close_action("main"), CloseAction::Hide);
    }

    #[test]
    fn other_windows_close_normally() {
        assert_eq!(close_action("settings"), CloseAction::Close);
    }
}
