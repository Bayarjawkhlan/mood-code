use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::window::Color;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Runtime, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Window, WindowEvent, Wry,
};

use crate::app::store;
use crate::error::{AppError, AppResult, blocking};
use crate::user_plugins::lockdown;
use crate::workspace::fs::write_atomic;

pub const MAIN_WINDOW: &str = "main";
const HIDDEN_FLAG: &str = "--hidden";
// Set by the SSH start script when it runs the app under xvfb.
pub const NO_DISPLAY_ENV: &str = "MOOD_CODE_NO_DISPLAY";
const IDE_PREFIX: &str = "ide-";
const IDE_BOUNDS_FILE: &str = "ide-window.json";
const IDE_SIZE: (f64, f64) = (1200.0, 800.0);
const IDE_MIN_SIZE: (f64, f64) = (640.0, 420.0);

struct Theme {
    id: &'static str,
    background: Color,
    dark: bool,
}

const fn theme(id: &'static str, (r, g, b): (u8, u8, u8), dark: bool) -> Theme {
    Theme {
        id,
        background: Color(r, g, b, 0xff),
        dark,
    }
}

// Each theme's `--background` and `color-scheme` in src/styles/themes.css; a test keeps the two equal.
const THEMES: [Theme; 19] = [
    theme("theme", (0x1a, 0x1a, 0x18), true),
    theme("theme-darker", (0x12, 0x12, 0x11), true),
    theme("mood-light", (0xec, 0xe9, 0xe2), false),
    theme("github-dark-default", (0x0d, 0x11, 0x17), true),
    theme("github-dark-dimmed", (0x22, 0x27, 0x2e), true),
    theme("github-dark-high-contrast", (0x0a, 0x0c, 0x10), true),
    theme("github-light-default", (0xff, 0xff, 0xff), false),
    theme("github-light-high-contrast", (0xff, 0xff, 0xff), false),
    theme("dark-modern", (0x1f, 0x1f, 0x1f), true),
    theme("light-modern", (0xff, 0xff, 0xff), false),
    theme("monokai", (0x27, 0x28, 0x22), true),
    theme("ocean-dark", (0x17, 0x21, 0x2b), true),
    theme("ocean-light", (0xf5, 0xf7, 0xf8), false),
    theme("grove-dark", (0x1b, 0x28, 0x21), true),
    theme("grove-light", (0xf3, 0xf7, 0xf4), false),
    theme("iris-dark", (0x1d, 0x19, 0x29), true),
    theme("iris-light", (0xf8, 0xf7, 0xf9), false),
    theme("ember-dark", (0x29, 0x1e, 0x1a), true),
    theme("ember-light", (0xf9, 0xf7, 0xf5), false),
];

struct Saved {
    id: String,
    background: Color,
    dark: bool,
    // A user theme's `[data-theme]` block; built-in themes are in themes.css already.
    css: Option<String>,
}

fn is_hex(value: &str) -> bool {
    value.strip_prefix('#').is_some_and(|digits| {
        matches!(digits.len(), 3 | 4 | 6 | 8) && digits.chars().all(|char| char.is_ascii_hexdigit())
    })
}

// A plugin's theme is `plugin-<plugin>--<theme>`, two ids of up to 64 characters each.
const MAX_THEME_ID: usize = 160;

fn is_name(value: &str, prefix: &str) -> bool {
    value.len() <= MAX_THEME_ID
        && value.strip_prefix(prefix).is_some_and(|rest| {
            !rest.is_empty()
                && rest
                    .chars()
                    .all(|char| char.is_ascii_lowercase() || char.is_ascii_digit() || char == '-')
        })
}

fn rgb(hex: &str) -> Option<Color> {
    let digits = hex.strip_prefix('#')?;
    let full: String = if digits.len() <= 4 {
        digits.chars().flat_map(|char| [char, char]).collect()
    } else {
        digits.to_owned()
    };
    let channel = |index: usize| u8::from_str_radix(full.get(index * 2..index * 2 + 2)?, 16).ok();
    Some(Color(channel(0)?, channel(1)?, channel(2)?, 0xff))
}

// Mirrors userThemeCss in src/features/themes/utils.ts; every name and value is checked before it reaches CSS.
fn user_theme(state: &serde_json::Value, id: &str) -> Option<Saved> {
    let list = if is_name(id, "user-") {
        "userThemes"
    } else if is_name(id, "plugin-") {
        "pluginThemes"
    } else {
        return None;
    };
    let theme = state
        .get("settings")?
        .get(list)?
        .as_array()?
        .iter()
        .find(|theme| theme.get("id").and_then(serde_json::Value::as_str) == Some(id))?;
    let dark = match theme.get("scheme")?.as_str()? {
        "dark" => true,
        "light" => false,
        _ => return None,
    };
    let tokens = theme.get("tokens")?.as_object()?;
    let background = tokens
        .get("--background")?
        .as_str()
        .filter(|value| is_hex(value))?;
    let declarations: String = tokens
        .iter()
        .filter_map(|(name, value)| {
            let value = value.as_str()?;
            (is_name(name, "--") && is_hex(value)).then(|| format!("{name}:{value};"))
        })
        .collect();
    let scheme = if dark { "dark" } else { "light" };
    Some(Saved {
        id: id.to_owned(),
        background: rgb(background)?,
        dark,
        // `:root` makes it win over the app's own CSS, which comes later in the page.
        css: Some(format!(
            ":root[data-theme=\"{id}\"]{{color-scheme:{scheme};{declarations}}}"
        )),
    })
}

fn saved_theme(state: &serde_json::Value) -> Option<Saved> {
    let id = state.get("settings")?.get("theme")?.as_str()?;
    if let Some(theme) = THEMES.iter().find(|theme| theme.id == id) {
        return Some(Saved {
            id: theme.id.to_owned(),
            background: theme.background,
            dark: theme.dark,
            css: None,
        });
    }
    user_theme(state, id)
}

fn init_script(saved: &Saved) -> String {
    let id = serde_json::to_string(&saved.id).unwrap_or_default();
    let dark = saved.dark;
    let mut script = format!(
        "document.documentElement.dataset.theme = {id}; \
         document.documentElement.classList.toggle('dark', {dark});"
    );
    if let Some(css) = &saved.css {
        let css = serde_json::to_string(css).unwrap_or_default();
        script.push_str(&format!(
            " const style = document.createElement('style'); style.id = 'user-themes'; \
             style.textContent = {css}; document.documentElement.appendChild(style);"
        ));
    }
    script
}

// The web view only learns the theme from `load_state`, after its first paint, so a window starts in it instead.
// index.html ships the `dark` class for the default theme; a light theme drops it before the first paint.
fn in_saved_theme<'a>(
    app: &AppHandle,
    builder: WebviewWindowBuilder<'a, Wry, AppHandle>,
) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    let state = store::state_file(app)
        .and_then(|path| store::read_state(&path))
        .ok()
        .flatten();
    match state.as_ref().and_then(saved_theme) {
        Some(saved) => builder
            .background_color(saved.background)
            .initialization_script(init_script(&saved)),
        None => builder,
    }
}

pub fn create_main(app: &AppHandle) -> tauri::Result<()> {
    let Some(config) = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW)
    else {
        return Ok(());
    };
    let mut builder = in_saved_theme(app, WebviewWindowBuilder::from_config(app, config)?);
    // Started over SSH as another desktop's environment: the web view runs, the window waits in the tray.
    if std::env::args().any(|arg| arg == HIDDEN_FLAG) {
        builder = builder.visible(false);
    }
    let window = builder
        .initialization_script_for_all_frames(lockdown::FRAME_SCRIPT)
        .build()?;
    lockdown::install(&window);
    Ok(())
}

// Goes through CloseRequested like the red button, so the main window hides instead of closing.
#[tauri::command]
pub async fn window_close(window: Window) -> AppResult<()> {
    window.close()?;
    Ok(())
}

pub fn is_ide_window(label: &str) -> bool {
    label.starts_with(IDE_PREFIX)
}

// A location key is a project id or a folder path, neither of which is a valid window label.
fn ide_label(key: &str) -> String {
    let hash = key.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x0100_0000_01b3)
    });
    format!("{IDE_PREFIX}{hash:016x}")
}

fn bring_forward(window: &WebviewWindow) -> tauri::Result<()> {
    window.unminimize()?;
    window.show()?;
    window.set_focus()
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

// The last place an IDE window was moved or sized to; it is written to disk when an IDE window closes or the app quits.
#[derive(Default)]
pub struct IdeBounds(Mutex<Option<Bounds>>);

fn bounds_file(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(store::data_dir(app)?.join(IDE_BOUNDS_FILE))
}

fn read_bounds(app: &AppHandle) -> Option<Bounds> {
    let bytes = std::fs::read(bounds_file(app).ok()?).ok()?;
    serde_json::from_slice::<Bounds>(&bytes)
        .ok()
        .filter(|bounds| bounds.width >= IDE_MIN_SIZE.0 && bounds.height >= IDE_MIN_SIZE.1)
}

pub fn save_ide_bounds(app: &AppHandle) {
    let bounds = app
        .state::<IdeBounds>()
        .0
        .lock()
        .ok()
        .and_then(|bounds| *bounds);
    let (Some(bounds), Ok(path)) = (bounds, bounds_file(app)) else {
        return;
    };
    let written = serde_json::to_vec(&bounds)
        .map_err(AppError::from)
        .and_then(|bytes| write_atomic(&path, &bytes));
    if let Err(error) = written {
        eprintln!("Could not save the IDE window's size: {error}");
    }
}

fn current_bounds<R: Runtime>(window: &Window<R>) -> Option<Bounds> {
    if window.is_minimized().unwrap_or(true) || window.is_fullscreen().unwrap_or(true) {
        return None;
    }
    let scale = window.scale_factor().ok()?;
    let position = window.outer_position().ok()?.to_logical::<f64>(scale);
    let size = window.inner_size().ok()?.to_logical::<f64>(scale);
    (size.width > 0.0 && size.height > 0.0).then_some(Bounds {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
    })
}

pub fn on_window_event(window: &Window<Wry>, event: &WindowEvent) {
    if !is_ide_window(window.label()) {
        return;
    }
    match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
            if let (Some(bounds), Ok(mut saved)) =
                (current_bounds(window), window.state::<IdeBounds>().0.lock())
            {
                *saved = Some(bounds);
            }
        }
        WindowEvent::Destroyed => save_ide_bounds(window.app_handle()),
        _ => {}
    }
}

#[tauri::command]
pub async fn ide_window_open(app: AppHandle, key: String, title: String) -> AppResult<()> {
    let label = ide_label(&key);
    if let Some(window) = app.get_webview_window(&label) {
        bring_forward(&window)?;
        return Ok(());
    }
    let bounds = {
        let app = app.clone();
        blocking(move || Ok(read_bounds(&app))).await?
    };
    let key = serde_json::to_string(&key)?;
    let mut builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("ide".into()))
        .title(title)
        .inner_size(IDE_SIZE.0, IDE_SIZE.1)
        .min_inner_size(IDE_MIN_SIZE.0, IDE_MIN_SIZE.1)
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .initialization_script(format!("window.__MOOD_IDE_KEY__ = {key};"));
    builder = in_saved_theme(&app, builder);
    let window = builder
        .initialization_script_for_all_frames(lockdown::FRAME_SCRIPT)
        .build()?;
    lockdown::install(&window);
    if let Some(bounds) = bounds {
        window.set_size(LogicalSize::new(bounds.width, bounds.height))?;
        window.set_position(LogicalPosition::new(bounds.x, bounds.y))?;
    }
    Ok(())
}

#[derive(Serialize, Clone)]
pub struct IdeReveal {
    path: String,
    line: Option<u32>,
    column: Option<u32>,
}

// Returns false when no IDE window shows that project, so the caller opens the file where it is.
#[tauri::command]
pub async fn ide_window_reveal(
    app: AppHandle,
    key: String,
    path: String,
    line: Option<u32>,
    column: Option<u32>,
) -> AppResult<bool> {
    let label = ide_label(&key);
    let Some(window) = app.get_webview_window(&label) else {
        return Ok(false);
    };
    bring_forward(&window)?;
    app.emit_to(
        label.as_str(),
        "ide-reveal",
        IdeReveal { path, line, column },
    )?;
    Ok(true)
}

// Settings live in the main window, which owns the saved state; an IDE window asks it to open them.
#[tauri::command]
pub async fn window_show_settings(app: AppHandle, section: Option<String>) -> AppResult<()> {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        bring_forward(&window)?;
    }
    app.emit_to(MAIN_WINDOW, "open-settings", section)?;
    Ok(())
}

// Pages live in the main window; an IDE window's Go menu asks it to come forward and switch.
#[tauri::command]
pub async fn window_show_page(app: AppHandle, page: String) -> AppResult<()> {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        bring_forward(&window)?;
    }
    app.emit_to(MAIN_WINDOW, "open-page", page)?;
    Ok(())
}

pub fn on_second_launch<R: Runtime>(app: &AppHandle<R>, args: &[String]) {
    if args.iter().any(|arg| arg == HIDDEN_FLAG) {
        return;
    }
    // This copy's window is on a virtual display nobody sees. It makes way, and the next launch opens a real one.
    if std::env::var_os(NO_DISPLAY_ENV).is_some() {
        app.exit(0);
        return;
    }
    super::tray::show_main(app);
}

// Brings back a hidden or minimized window, as a click on a notification does.
#[tauri::command]
pub fn window_show(app: AppHandle) {
    super::tray::show_main(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn css_value(css: &str, theme: &str, property: &str) -> Option<String> {
        let block = css.split(&format!("[data-theme=\"{theme}\"] {{")).nth(1)?;
        let block = block.split('}').next()?;
        let value = block
            .split(&format!("{property}:"))
            .nth(1)?
            .split(';')
            .next()?;
        Some(value.trim().to_owned())
    }

    #[test]
    fn ide_labels_are_valid_and_one_per_location() {
        let label = ide_label("/Users/me/my project");
        assert!(is_ide_window(&label));
        assert!(
            label
                .chars()
                .all(|char| char.is_ascii_alphanumeric() || char == '-')
        );
        assert_eq!(label, ide_label("/Users/me/my project"));
        assert_ne!(label, ide_label("/Users/me/other"));
        assert!(!is_ide_window(MAIN_WINDOW));
    }

    #[test]
    fn window_themes_match_the_generated_themes() {
        let css = include_str!("../../../src/styles/themes.css");
        for Theme {
            id,
            background: Color(r, g, b, _),
            dark,
        } in THEMES
        {
            assert_eq!(
                css_value(css, id, "--background"),
                Some(format!("#{r:02x}{g:02x}{b:02x}")),
                "{id}"
            );
            let scheme = if dark { "dark" } else { "light" };
            assert_eq!(
                css_value(css, id, "color-scheme").as_deref(),
                Some(scheme),
                "{id}"
            );
        }
    }

    #[test]
    fn only_a_known_saved_theme_is_used() {
        let state = |theme: &str| serde_json::json!({ "settings": { "theme": theme } });
        assert_eq!(
            saved_theme(&state("theme-darker")).map(|theme| theme.id),
            Some("theme-darker".to_owned())
        );
        assert_eq!(
            saved_theme(&state("light-modern")).map(|theme| theme.dark),
            Some(false)
        );
        assert!(saved_theme(&state("theme-flat")).is_none());
        assert!(saved_theme(&state("theme-mix")).is_none());
        assert!(saved_theme(&state("x'; alert(1); '")).is_none());
        assert!(saved_theme(&serde_json::json!({})).is_none());
    }

    #[test]
    fn a_saved_user_theme_is_checked_before_it_reaches_css() {
        let state = serde_json::json!({ "settings": { "theme": "user-1a2b", "userThemes": [{
            "id": "user-1a2b",
            "scheme": "light",
            "tokens": {
                "--background": "#f5f7f8",
                "--foreground": "#241523",
                "--ring": "red; } body { display: none",
                "--x}": "#000000"
            }
        }] } });
        let saved = saved_theme(&state).unwrap();
        assert!(!saved.dark);
        assert_eq!(saved.background, Color(0xf5, 0xf7, 0xf8, 0xff));
        assert_eq!(
            saved.css.as_deref(),
            Some(
                ":root[data-theme=\"user-1a2b\"]{color-scheme:light;--background:#f5f7f8;--foreground:#241523;}"
            )
        );
        assert!(init_script(&saved).contains("style.id = 'user-themes'"));
        let missing = serde_json::json!({ "settings": { "theme": "user-gone", "userThemes": [] } });
        assert!(saved_theme(&missing).is_none());
        let unsafe_id = serde_json::json!({ "settings": { "theme": "user-\"x", "userThemes": [{
            "id": "user-\"x", "scheme": "dark", "tokens": { "--background": "#000000" }
        }] } });
        assert!(saved_theme(&unsafe_id).is_none());
    }

    #[test]
    fn a_plugin_theme_comes_only_from_the_plugin_list() {
        let id = "plugin-quiet-dark--quiet-dark";
        let theme = serde_json::json!([{
            "id": id, "scheme": "dark", "tokens": { "--background": "#101010" }
        }]);
        let state = serde_json::json!({ "settings": { "theme": id, "pluginThemes": theme } });
        assert_eq!(
            saved_theme(&state).unwrap().background,
            Color(0x10, 0x10, 0x10, 0xff)
        );
        let wrong = serde_json::json!({ "settings": { "theme": id, "userThemes": theme } });
        assert!(saved_theme(&wrong).is_none());
    }
}
