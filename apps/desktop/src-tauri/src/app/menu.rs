#[cfg(target_os = "macos")]
use std::ptr::NonNull;
#[cfg(target_os = "macos")]
use std::sync::Arc;
use std::sync::Mutex;
#[cfg(target_os = "macos")]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(target_os = "macos")]
use std::time::{Duration, Instant};

use serde::Deserialize;
#[cfg(target_os = "macos")]
use serde::Serialize;
#[cfg(target_os = "macos")]
use tauri::menu::{
    AboutMetadata, IsMenuItem, Menu, MenuBuilder, MenuEvent, MenuItem, MenuItemBuilder,
    PredefinedMenuItem, Submenu, SubmenuBuilder,
};
use tauri::{AppHandle, Runtime, State};
#[cfg(target_os = "macos")]
use tauri::{Emitter, Manager};

use crate::error::{AppError, AppResult};

#[cfg(target_os = "macos")]
const QUIT_ID: &str = "quit";
#[cfg(target_os = "macos")]
const COMMAND_PREFIX: &str = "command:";
#[cfg(all(target_os = "macos", debug_assertions))]
const RELOAD_ID: &str = "reload";
#[cfg(all(target_os = "macos", debug_assertions))]
const DEVTOOLS_ID: &str = "devtools";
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
    #[cfg(target_os = "macos")]
    holding: AtomicBool,
}

impl QuitState {
    #[cfg(target_os = "macos")]
    fn mode(&self) -> QuitMode {
        self.mode.lock().map(|mode| *mode).unwrap_or_default()
    }
}

// `app` items go right after About in the app menu, before Services.
#[cfg(target_os = "macos")]
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MenuSpec {
    app: Vec<MenuEntry>,
    menus: Vec<TopMenu>,
}

#[cfg(target_os = "macos")]
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TopMenu {
    title: String,
    role: Option<MenuRole>,
    items: Vec<MenuEntry>,
}

#[cfg(target_os = "macos")]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MenuRole {
    Window,
    Help,
}

#[cfg(target_os = "macos")]
#[derive(Debug, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum MenuEntry {
    Command {
        id: String,
        title: String,
        accelerator: Option<String>,
    },
    // `title` is the translated label; macOS shows the English one when it is missing.
    Native {
        item: NativeItem,
        #[serde(default)]
        title: Option<String>,
    },
    Separator,
    Submenu {
        title: String,
        items: Vec<MenuEntry>,
    },
}

#[cfg(target_os = "macos")]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NativeItem {
    Undo,
    Redo,
    Cut,
    Copy,
    Paste,
    SelectAll,
    Minimize,
    Zoom,
    Fullscreen,
    BringAllToFront,
    Reload,
    Devtools,
}

#[cfg(target_os = "macos")]
type RoleMenus<R> = Vec<(MenuRole, Submenu<R>)>;

#[cfg(target_os = "macos")]
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MenuCommand {
    id: String,
    repeat: bool,
}

#[cfg(target_os = "macos")]
fn app_submenu<R: Runtime>(app: &AppHandle<R>, entries: &[MenuEntry]) -> tauri::Result<Submenu<R>> {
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

    let submenu = SubmenuBuilder::new(app, package.name.clone())
        .about(Some(about))
        .build()?;
    append_entries(app, &submenu, entries)?;
    for item in [
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::services(app, None)?,
        PredefinedMenuItem::separator(app)?,
        PredefinedMenuItem::hide(app, None)?,
        PredefinedMenuItem::hide_others(app, None)?,
        PredefinedMenuItem::show_all(app, None)?,
        PredefinedMenuItem::separator(app)?,
    ] {
        submenu.append(&item)?;
    }
    submenu.append(&quit)?;
    Ok(submenu)
}

// Tauri's default macOS menu binds ⌘W to Close Window, and closing the only window quits the app.
// Until the web view sends its own menu, this one keeps the standard items and leaves ⌘W to the web view.
#[cfg(target_os = "macos")]
pub fn app_menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let app_submenu = app_submenu(app, &[])?;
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

#[cfg(target_os = "macos")]
fn spec_menu<R: Runtime>(
    app: &AppHandle<R>,
    spec: &MenuSpec,
) -> tauri::Result<(Menu<R>, RoleMenus<R>)> {
    let menu = Menu::new(app)?;
    menu.append(&app_submenu(app, &spec.app)?)?;
    let mut roles = Vec::new();
    for top in &spec.menus {
        let submenu = Submenu::new(app, &top.title, true)?;
        append_entries(app, &submenu, &top.items)?;
        menu.append(&submenu)?;
        if let Some(role) = top.role {
            roles.push((role, submenu));
        }
    }
    Ok((menu, roles))
}

#[cfg(target_os = "macos")]
fn append_entries<R: Runtime>(
    app: &AppHandle<R>,
    submenu: &Submenu<R>,
    entries: &[MenuEntry],
) -> tauri::Result<()> {
    for entry in entries {
        match entry {
            // An accelerator muda cannot parse is dropped, so the item still shows, without keys.
            MenuEntry::Command {
                id,
                title,
                accelerator,
            } => submenu.append(&MenuItem::with_id(
                app,
                format!("{COMMAND_PREFIX}{id}"),
                title,
                true,
                accelerator.as_deref(),
            )?)?,
            MenuEntry::Native { item, title } => {
                if let Some(item) = native_item(app, *item, title.as_deref())? {
                    submenu.append(item.as_ref())?;
                }
            }
            MenuEntry::Separator => submenu.append(&PredefinedMenuItem::separator(app)?)?,
            MenuEntry::Submenu { title, items } => {
                let child = Submenu::new(app, title, true)?;
                append_entries(app, &child, items)?;
                submenu.append(&child)?;
            }
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn native_item<R: Runtime>(
    app: &AppHandle<R>,
    item: NativeItem,
    title: Option<&str>,
) -> tauri::Result<Option<Box<dyn IsMenuItem<R>>>> {
    let predefined = match item {
        NativeItem::Undo => PredefinedMenuItem::undo(app, title)?,
        NativeItem::Redo => PredefinedMenuItem::redo(app, title)?,
        NativeItem::Cut => PredefinedMenuItem::cut(app, title)?,
        NativeItem::Copy => PredefinedMenuItem::copy(app, title)?,
        NativeItem::Paste => PredefinedMenuItem::paste(app, title)?,
        NativeItem::SelectAll => PredefinedMenuItem::select_all(app, title)?,
        NativeItem::Minimize => PredefinedMenuItem::minimize(app, title)?,
        NativeItem::Zoom => PredefinedMenuItem::maximize(app, title)?,
        NativeItem::Fullscreen => PredefinedMenuItem::fullscreen(app, title)?,
        NativeItem::BringAllToFront => PredefinedMenuItem::bring_all_to_front(app, title)?,
        NativeItem::Reload | NativeItem::Devtools => return debug_item(app, item),
    };
    Ok(Some(Box::new(predefined)))
}

#[cfg(all(target_os = "macos", debug_assertions))]
fn debug_item<R: Runtime>(
    app: &AppHandle<R>,
    item: NativeItem,
) -> tauri::Result<Option<Box<dyn IsMenuItem<R>>>> {
    let (id, title, accelerator) = match item {
        NativeItem::Reload => (RELOAD_ID, "Reload", "Shift+CmdOrCtrl+R"),
        _ => (DEVTOOLS_ID, "Toggle Developer Tools", "Alt+CmdOrCtrl+I"),
    };
    Ok(Some(Box::new(MenuItem::with_id(
        app,
        id,
        title,
        true,
        Some(accelerator),
    )?)))
}

#[cfg(all(target_os = "macos", not(debug_assertions)))]
fn debug_item<R: Runtime>(
    _app: &AppHandle<R>,
    _item: NativeItem,
) -> tauri::Result<Option<Box<dyn IsMenuItem<R>>>> {
    Ok(None)
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn menu_set<R: Runtime>(app: AppHandle<R>, spec: MenuSpec) -> AppResult<()> {
    let (menu, roles) = spec_menu(&app, &spec)?;
    app.set_menu(menu)?;
    for (role, submenu) in roles {
        match role {
            MenuRole::Window => submenu.set_as_windows_menu_for_nsapp()?,
            MenuRole::Help => submenu.set_as_help_menu_for_nsapp()?,
        }
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub async fn menu_set(spec: serde::de::IgnoredAny) -> AppResult<()> {
    let _ = spec;
    Ok(())
}

// A held key equivalent fires its item on every key repeat, and the menu event comes too late to read the key event,
// so a monitor notes whether the key held now is repeating. The web view ignores repeats; replayed keys carry the flag.
#[cfg(target_os = "macos")]
#[derive(Default)]
pub struct KeyRepeat(Arc<AtomicBool>);

#[cfg(target_os = "macos")]
pub fn watch_key_repeat<R: Runtime>(app: &AppHandle<R>) {
    use block2::RcBlock;
    use objc2_app_kit::{NSEvent, NSEventMask, NSEventType};

    let repeat = app.state::<KeyRepeat>().0.clone();
    let block = RcBlock::new(move |event: NonNull<NSEvent>| -> *mut NSEvent {
        // SAFETY: AppKit passes a valid event that outlives the handler call.
        let key = unsafe { event.as_ref() };
        let is_repeat = key.r#type() == NSEventType::KeyDown && key.isARepeat();
        repeat.store(is_repeat, Ordering::Relaxed);
        event.as_ptr()
    });
    // SAFETY: the handler returns the event it was given, so every key event is still delivered.
    let monitor = unsafe {
        NSEvent::addLocalMonitorForEventsMatchingMask_handler(
            NSEventMask::KeyDown | NSEventMask::KeyUp,
            &block,
        )
    };
    // The monitor lives as long as the app; removing it would need the main thread at exit.
    std::mem::forget(monitor);
}

#[cfg(target_os = "macos")]
pub fn on_menu_event<R: Runtime>(app: &AppHandle<R>, event: MenuEvent) {
    let id = event.id().as_ref();
    if let Some(command) = id.strip_prefix(COMMAND_PREFIX) {
        let payload = MenuCommand {
            id: command.to_owned(),
            repeat: app.state::<KeyRepeat>().0.load(Ordering::Relaxed),
        };
        if let Some(window) = focused_window(app) {
            let _ = app.emit_to(window.label(), "menu-command", payload);
        }
        return;
    }
    match id {
        QUIT_ID => quit(app),
        #[cfg(debug_assertions)]
        RELOAD_ID => {
            if let Some(window) = focused_window(app) {
                let _ = window.reload();
            }
        }
        #[cfg(debug_assertions)]
        DEVTOOLS_ID => {
            if let Some(window) = focused_window(app) {
                if window.is_devtools_open() {
                    window.close_devtools();
                } else {
                    window.open_devtools();
                }
            }
        }
        _ => {}
    }
}

// The menu bar is the app's, so its keys go to the window in front, or the main window when none is.
#[cfg(target_os = "macos")]
fn focused_window<R: Runtime>(app: &AppHandle<R>) -> Option<tauri::WebviewWindow<R>> {
    let windows = app.webview_windows();
    windows
        .values()
        .find(|window| window.is_focused().unwrap_or(false))
        .or_else(|| windows.get(crate::app::window::MAIN_WINDOW))
        .cloned()
}

// ⌘Q always really quits (exit code 0), even when closing the window only hides it.
#[cfg(target_os = "macos")]
fn quit<R: Runtime>(app: &AppHandle<R>) {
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

    #[cfg(target_os = "macos")]
    #[test]
    fn menu_spec_reads_the_web_view_shape() {
        let spec: MenuSpec = serde_json::from_value(serde_json::json!({
            "app": [{ "type": "command", "id": "general.settings", "title": "Settings…", "accelerator": "Meta+Comma" }],
            "menus": [
                {
                    "title": "Go",
                    "role": null,
                    "items": [
                        { "type": "submenu", "title": "Go to Thread", "items": [
                            { "type": "command", "id": "thread.jump1", "title": "Thread 1", "accelerator": null }
                        ] },
                        { "type": "separator" }
                    ]
                },
                { "title": "Window", "role": "window", "items": [
                    { "type": "native", "item": "bringAllToFront" },
                    { "type": "native", "item": "minimize", "title": "Im Dock ablegen" }
                ] }
            ]
        }))
        .expect("spec");
        assert!(matches!(
            &spec.app[0],
            MenuEntry::Command { accelerator: Some(keys), .. } if keys == "Meta+Comma"
        ));
        assert!(
            matches!(&spec.menus[0].items[0], MenuEntry::Submenu { items, .. } if items.len() == 1)
        );
        assert_eq!(spec.menus[1].role, Some(MenuRole::Window));
        assert!(matches!(
            spec.menus[1].items[0],
            MenuEntry::Native {
                item: NativeItem::BringAllToFront,
                title: None
            }
        ));
        assert!(matches!(
            &spec.menus[1].items[1],
            MenuEntry::Native { title: Some(title), .. } if title == "Im Dock ablegen"
        ));
    }
}
