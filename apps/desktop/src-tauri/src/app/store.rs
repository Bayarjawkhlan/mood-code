use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult, blocking};
use crate::workspace::fs::write_atomic;

const DATA_DIR_ENV: &str = "MOOD_CODE_DATA_DIR";

fn data_dir_override(value: Option<OsString>) -> Option<PathBuf> {
    value.filter(|dir| !dir.is_empty()).map(PathBuf::from)
}

pub fn data_dir_overridden() -> bool {
    data_dir_override(std::env::var_os(DATA_DIR_ENV)).is_some()
}

pub fn data_dir(app: &AppHandle) -> AppResult<PathBuf> {
    match data_dir_override(std::env::var_os(DATA_DIR_ENV)) {
        Some(dir) => Ok(dir),
        None => Ok(app.path().app_data_dir()?),
    }
}

// Folders the user opens and edits (schedules) live in ~/.mood-code; a test data dir moves them along with the rest.
pub fn user_dir(app: &AppHandle) -> AppResult<PathBuf> {
    match data_dir_override(std::env::var_os(DATA_DIR_ENV)) {
        Some(dir) => Ok(dir),
        None => Ok(app.path().home_dir()?.join(".mood-code")),
    }
}

pub fn state_file(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = data_dir(app)?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join("state.json"))
}

#[tauri::command]
pub async fn load_state(app: AppHandle) -> AppResult<Option<serde_json::Value>> {
    let path = state_file(&app)?;
    blocking(move || read_state(&path)).await
}

pub fn read_state(path: &Path) -> AppResult<Option<serde_json::Value>> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

// Only the main window owns the saved state; an IDE window holds a read-only copy of it.
#[tauri::command]
pub async fn save_state(
    app: AppHandle,
    window: tauri::Window,
    state: serde_json::Value,
) -> AppResult<()> {
    if window.label() != crate::app::window::MAIN_WINDOW {
        return Err(AppError::msg("Only the main window saves the app state."));
    }
    let path = state_file(&app)?;
    blocking(move || write_atomic(&path, &serde_json::to_vec_pretty(&state)?)).await
}

fn move_aside(path: &Path, timestamp: u64) -> AppResult<Option<PathBuf>> {
    let mut backup_name = path
        .file_name()
        .ok_or_else(|| AppError::msg("The state file has no name."))?
        .to_os_string();
    backup_name.push(format!(".bak-{timestamp}"));
    let backup = path.with_file_name(backup_name);
    match std::fs::rename(path, &backup) {
        Ok(()) => Ok(Some(backup)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

#[tauri::command]
pub async fn backup_state(app: AppHandle) -> AppResult<Option<String>> {
    let path = state_file(&app)?;
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| AppError::msg(error.to_string()))?
        .as_secs();
    let backup = blocking(move || move_aside(&path, timestamp)).await?;
    Ok(backup.map(|path| path.to_string_lossy().into_owned()))
}

// A damaged state that was set aside, or the copy of an older version's.
fn has_kept_state(dir: &Path) -> AppResult<bool> {
    for entry in std::fs::read_dir(dir)? {
        let name = entry?.file_name();
        let name = name.to_string_lossy();
        if name.starts_with("state.json.bak-")
            || (name.starts_with("state.v") && name.ends_with(".json"))
        {
            return Ok(true);
        }
    }
    Ok(false)
}

// Tells a new install from one whose state is gone: both have no state.json.
#[tauri::command]
pub async fn state_was_kept(app: AppHandle) -> AppResult<bool> {
    let path = state_file(&app)?;
    blocking(move || has_kept_state(path.parent().unwrap_or(&path))).await
}

// Copies state.json to state.v<version>.json, so going back to an older app only takes renaming it. The first copy of a
// version stays.
fn keep_version(path: &Path) -> AppResult<()> {
    let Some(state) = read_state(path)? else {
        return Ok(());
    };
    let Some(version) = state["version"].as_u64() else {
        return Ok(());
    };
    let kept = path.with_file_name(format!("state.v{version}.json"));
    if !kept.exists() {
        write_atomic(&kept, &std::fs::read(path)?)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn keep_old_state(app: AppHandle) -> AppResult<()> {
    let path = state_file(&app)?;
    blocking(move || keep_version(&path)).await
}

// Never overwrites: a file the user already has (an earlier export, or their own) keeps its name.
fn write_new(dir: &Path, stem: &str, contents: &str) -> AppResult<PathBuf> {
    use std::io::Write;
    std::fs::create_dir_all(dir)?;
    for index in 1..1000 {
        let name = if index == 1 {
            format!("{stem}.md")
        } else {
            format!("{stem}-{index}.md")
        };
        let path = dir.join(name);
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut file) => {
                file.write_all(contents.as_bytes())?;
                file.sync_all()?;
                return Ok(path);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error.into()),
        }
    }
    Err(AppError::msg(format!(
        "Could not find a free name for {stem}.md"
    )))
}

#[tauri::command]
pub async fn saved_prompts_export(app: AppHandle, markdown: String) -> AppResult<String> {
    let dir = data_dir(&app)?;
    let path = blocking(move || write_new(&dir, "saved-prompts", &markdown)).await?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_state_of_an_older_version_is_kept_once() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("state.json");
        keep_version(&path).unwrap();
        std::fs::write(&path, r#"{"version":7,"a":1}"#).unwrap();
        keep_version(&path).unwrap();
        std::fs::write(&path, r#"{"version":7,"a":2}"#).unwrap();
        keep_version(&path).unwrap();
        let kept = std::fs::read_to_string(dir.path().join("state.v7.json")).unwrap();
        assert_eq!(kept, r#"{"version":7,"a":1}"#);
        assert!(path.exists());
    }

    #[test]
    fn a_state_set_aside_or_copied_shows_that_the_app_was_used() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("providers.json"), "{}").unwrap();
        assert!(!has_kept_state(dir.path()).unwrap());

        let state = dir.path().join("state.json");
        std::fs::write(&state, "{broken").unwrap();
        move_aside(&state, 1_700_000_000).unwrap();
        assert!(has_kept_state(dir.path()).unwrap());

        let copied = tempfile::tempdir().unwrap();
        let state = copied.path().join("state.json");
        std::fs::write(&state, r#"{"version":7}"#).unwrap();
        keep_version(&state).unwrap();
        std::fs::remove_file(&state).unwrap();
        assert!(has_kept_state(copied.path()).unwrap());
    }

    #[test]
    fn write_new_keeps_an_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("saved-prompts.md"), "mine").unwrap();

        let path = write_new(dir.path(), "saved-prompts", "exported").unwrap();

        assert_eq!(path, dir.path().join("saved-prompts-2.md"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "exported");
        assert_eq!(
            std::fs::read_to_string(dir.path().join("saved-prompts.md")).unwrap(),
            "mine"
        );
    }

    #[test]
    fn move_aside_renames_the_file_with_the_timestamp() {
        let dir = std::env::temp_dir().join(format!("mood-code-store-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let state = dir.join("state.json");
        std::fs::write(&state, "{broken").unwrap();

        let backup = move_aside(&state, 1_700_000_000).unwrap();

        let expected = dir.join("state.json.bak-1700000000");
        assert_eq!(backup, Some(expected.clone()));
        assert!(!state.exists());
        assert_eq!(std::fs::read_to_string(&expected).unwrap(), "{broken");
        assert_eq!(move_aside(&state, 1_700_000_001).unwrap(), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn data_dir_override_uses_a_set_value_and_ignores_an_empty_one() {
        assert_eq!(
            data_dir_override(Some(OsString::from("/tmp/mood-data"))),
            Some(PathBuf::from("/tmp/mood-data"))
        );
        assert_eq!(data_dir_override(Some(OsString::new())), None);
        assert_eq!(data_dir_override(None), None);
    }
}
