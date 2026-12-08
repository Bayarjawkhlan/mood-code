use tauri::window::Color;
use tauri::{AppHandle, Manager, WebviewWindowBuilder};

use crate::app::store;
use crate::error::AppResult;

const MAIN_WINDOW: &str = "main";
const HIDDEN_FLAG: &str = "--hidden";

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
const THEMES: [Theme; 18] = [
    theme("theme", (0x28, 0x2c, 0x34), true),
    theme("theme-darker", (0x23, 0x27, 0x2e), true),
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

fn is_name(value: &str, prefix: &str) -> bool {
    value.len() <= 64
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
    if !is_name(id, "user-") {
        return None;
    }
    let theme = state
        .get("settings")?
        .get("userThemes")?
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
        css: Some(format!(
            "[data-theme=\"{id}\"]{{color-scheme:{scheme};{declarations}}}"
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

// The web view only learns the theme from `load_state`, after its first paint, so the window starts in it instead.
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
    let mut builder = WebviewWindowBuilder::from_config(app, config)?;
    let state = store::state_file(app)
        .and_then(|path| store::read_state(&path))
        .ok()
        .flatten();
    // index.html ships the `dark` class for the default theme; a light theme drops it before the first paint.
    if let Some(saved) = state.as_ref().and_then(saved_theme) {
        builder = builder
            .background_color(saved.background)
            .initialization_script(init_script(&saved));
    }
    // Started over SSH as another desktop's environment: the web view runs, the window waits in the tray.
    if std::env::args().any(|arg| arg == HIDDEN_FLAG) {
        builder = builder.visible(false);
    }
    builder.build()?;
    Ok(())
}

// Goes through CloseRequested like the red button, so the window hides instead of closing.
#[tauri::command]
pub async fn window_close(app: AppHandle) -> AppResult<()> {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        window.close()?;
    }
    Ok(())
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
                "[data-theme=\"user-1a2b\"]{color-scheme:light;--background:#f5f7f8;--foreground:#241523;}"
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
}
