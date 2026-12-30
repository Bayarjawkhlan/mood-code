use serde::Deserialize;
use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, RunEvent, Runtime, Window, WindowEvent};

use crate::error::AppResult;
use crate::music::Music;

const MAIN_WINDOW: &str = "main";
const TRAY_ID: &str = "main";
const OPEN_ID: &str = "tray-open";
const INBOX_ID: &str = "tray-inbox";
const QUIT_ID: &str = "tray-quit";
const MUSIC_TOGGLE_ID: &str = "tray-music-toggle";
const MUSIC_NEXT_ID: &str = "tray-music-next";
const THREAD_PREFIX: &str = "tray-thread:";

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

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraySpec {
    count: u32,
    heading: String,
    threads: Vec<TrayThread>,
    music: Option<TrayMusic>,
    inbox: String,
    open: String,
    quit: String,
}

#[derive(Debug, Deserialize)]
pub struct TrayMusic {
    title: String,
    toggle: String,
    next: String,
}

#[derive(Debug, Deserialize)]
pub struct TrayThread {
    id: String,
    title: String,
}

// Until the web view sends its spec the labels are English; it sends one as soon as it loads.
fn default_spec() -> TraySpec {
    TraySpec {
        count: 0,
        heading: String::new(),
        threads: Vec::new(),
        music: None,
        inbox: "Open Inbox".into(),
        open: "Open Mood Code".into(),
        quit: "Quit".into(),
    }
}

fn count_title(count: u32) -> Option<String> {
    (count > 0).then(|| count.to_string())
}

fn tray_menu<R: Runtime>(app: &AppHandle<R>, spec: &TraySpec) -> tauri::Result<Menu<R>> {
    let mut menu = MenuBuilder::new(app);
    if !spec.threads.is_empty() {
        let heading = MenuItemBuilder::new(format!("{} ({})", spec.heading, spec.count))
            .enabled(false)
            .build(app)?;
        menu = menu.item(&heading);
        for thread in &spec.threads {
            let item =
                MenuItemBuilder::with_id(format!("{THREAD_PREFIX}{}", thread.id), &thread.title)
                    .build(app)?;
            menu = menu.item(&item);
        }
        menu = menu.separator();
    }
    if let Some(music) = &spec.music {
        let title = MenuItemBuilder::new(&music.title)
            .enabled(false)
            .build(app)?;
        let toggle = MenuItemBuilder::with_id(MUSIC_TOGGLE_ID, &music.toggle).build(app)?;
        let next = MenuItemBuilder::with_id(MUSIC_NEXT_ID, &music.next).build(app)?;
        menu = menu.items(&[&title, &toggle, &next]).separator();
    }
    let inbox = MenuItemBuilder::with_id(INBOX_ID, &spec.inbox).build(app)?;
    let open = MenuItemBuilder::with_id(OPEN_ID, &spec.open).build(app)?;
    let quit = MenuItemBuilder::with_id(QUIT_ID, &spec.quit).build(app)?;
    menu.items(&[&inbox, &open]).separator().item(&quit).build()
}

fn open_in_main<R: Runtime>(app: &AppHandle<R>, thread_id: Option<&str>) {
    show_main(app);
    let _ = app.emit_to(MAIN_WINDOW, "tray-open", thread_id);
}

pub fn setup<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let menu = tray_menu(app, &default_spec())?;
    let mut tray = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("Mood Code")
        .show_menu_on_left_click(true)
        .on_menu_event(|app, event| match event.id().as_ref() {
            OPEN_ID => show_main(app),
            INBOX_ID => open_in_main(app, None),
            MUSIC_TOGGLE_ID => app.state::<Music>().toggle(),
            MUSIC_NEXT_ID => app.state::<Music>().next(),
            QUIT_ID => app.exit(0),
            id => {
                if let Some(thread_id) = id.strip_prefix(THREAD_PREFIX) {
                    open_in_main(app, Some(thread_id));
                }
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

#[tauri::command]
pub async fn tray_set<R: Runtime>(app: AppHandle<R>, spec: TraySpec) -> AppResult<()> {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return Ok(());
    };
    tray.set_menu(Some(tray_menu(&app, &spec)?))?;
    tray.set_title(count_title(spec.count))?;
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

    #[test]
    fn the_icon_shows_a_count_only_when_threads_need_you() {
        assert_eq!(count_title(0), None);
        assert_eq!(count_title(3), Some("3".into()));
    }
}
