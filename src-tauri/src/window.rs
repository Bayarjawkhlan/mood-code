use tauri::window::Color;
use tauri::{AppHandle, Manager, WebviewWindowBuilder};

use crate::error::AppResult;
use crate::store;

const MAIN_WINDOW: &str = "main";

// Each theme's `--background` in src/styles/themes.css; a test keeps the two equal.
const THEMES: [(&str, Color); 4] = [
    ("theme", Color(0x28, 0x2c, 0x34, 0xff)),
    ("theme-flat", Color(0x28, 0x2c, 0x34, 0xff)),
    ("theme-mix", Color(0x28, 0x2c, 0x34, 0xff)),
    ("theme-darker", Color(0x23, 0x27, 0x2e, 0xff)),
];

fn saved_theme(state: &serde_json::Value) -> Option<(&'static str, Color)> {
    let id = state.get("settings")?.get("theme")?.as_str()?;
    THEMES.into_iter().find(|(theme, _)| *theme == id)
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
    if let Some((theme, background)) = state.as_ref().and_then(saved_theme) {
        builder = builder
            .background_color(background)
            .initialization_script(format!(
                "document.documentElement.dataset.theme = '{theme}'"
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

    fn css_background(css: &str, theme: &str) -> Option<String> {
        let block = css.split(&format!("[data-theme=\"{theme}\"] {{")).nth(1)?;
        let block = block.split('}').next()?;
        let value = block.split("--background:").nth(1)?.split(';').next()?;
        Some(value.trim().to_owned())
    }

    #[test]
    fn window_backgrounds_match_the_generated_themes() {
        let css = include_str!("../../src/styles/themes.css");
        for (theme, Color(r, g, b, _)) in THEMES {
            assert_eq!(
                css_background(css, theme),
                Some(format!("#{r:02x}{g:02x}{b:02x}")),
                "{theme}"
            );
        }
    }

    #[test]
    fn only_a_known_saved_theme_is_used() {
        let state = |theme: &str| serde_json::json!({ "settings": { "theme": theme } });
        assert_eq!(
            saved_theme(&state("theme-darker")).map(|(id, _)| id),
            Some("theme-darker")
        );
        assert!(saved_theme(&state("x'; alert(1); '")).is_none());
        assert!(saved_theme(&serde_json::json!({})).is_none());
    }
}
