use tauri::window::Color;
use tauri::{AppHandle, Manager, WebviewWindowBuilder};

use crate::error::AppResult;
use crate::store;

const MAIN_WINDOW: &str = "main";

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
const THEMES: [Theme; 10] = [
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
];

fn saved_theme(state: &serde_json::Value) -> Option<&'static Theme> {
    let id = state.get("settings")?.get("theme")?.as_str()?;
    THEMES.iter().find(|theme| theme.id == id)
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
    if let Some(Theme {
        id,
        background,
        dark,
    }) = state.as_ref().and_then(saved_theme)
    {
        builder = builder
            .background_color(*background)
            .initialization_script(format!(
                "document.documentElement.dataset.theme = '{id}'; \
                 document.documentElement.classList.toggle('dark', {dark})"
            ));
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
        let css = include_str!("../../src/styles/themes.css");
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
            Some("theme-darker")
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
}
