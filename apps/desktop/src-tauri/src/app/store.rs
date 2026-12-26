use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult, blocking};
use crate::workspace::fs::write_atomic;

const DATA_DIR_ENV: &str = "MOOD_CODE_DATA_DIR";
const DEV_SUFFIX: &str = ".dev";

pub const fn is_dev_build() -> bool {
    tauri::is_dev() || cfg!(debug_assertions)
}

// A dev build saves formats the installed app can't read yet, so it must never open the installed app's folders.
pub fn separate_dev_build(config: &mut tauri::Config) {
    if is_dev_build() && !config.identifier.ends_with(DEV_SUFFIX) {
        config.identifier.push_str(DEV_SUFFIX);
    }
}

const fn user_folder(is_dev: bool) -> &'static str {
    if is_dev {
        ".mood-code-dev"
    } else {
        ".mood-code"
    }
}

fn data_dir_override(value: Option<OsString>) -> Option<PathBuf> {
    value.filter(|dir| !dir.is_empty()).map(PathBuf::from)
}

pub fn data_dir_overridden() -> bool {
    data_dir_override(std::env::var_os(DATA_DIR_ENV)).is_some()
}

pub fn uses_installed_app_data() -> bool {
    !is_dev_build() && !data_dir_overridden()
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
        None => Ok(app.path().home_dir()?.join(user_folder(is_dev_build()))),
    }
}

pub struct OwnFile<T> {
    pub value: Option<T>,
    // Why the file on disk must not be saved over: it still holds what the user had.
    pub blocked: Option<String>,
}

// Only a file that is broken for good is set aside. A read error or a newer version leaves it where it is.
pub fn read_own_file<T: serde::de::DeserializeOwned>(path: &Path, newest: u32) -> OwnFile<T> {
    let name = path
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let blocked = |reason: String| {
        eprintln!("{reason}");
        OwnFile {
            value: None,
            blocked: Some(reason),
        }
    };
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return OwnFile {
                value: None,
                blocked: None,
            };
        }
        Err(error) => {
            return blocked(format!(
                "{name} could not be read, so changes to it are not saved. Restart Mood Code to try again. {error}"
            ));
        }
    };
    let parsed = serde_json::from_slice::<serde_json::Value>(&bytes).and_then(|value| {
        let is_newer = value["version"]
            .as_u64()
            .is_some_and(|version| version > u64::from(newest));
        if is_newer {
            Ok(None)
        } else {
            serde_json::from_value(value).map(Some)
        }
    });
    match parsed {
        Ok(Some(value)) => OwnFile {
            value: Some(value),
            blocked: None,
        },
        Ok(None) => blocked(format!(
            "{name} was written by a newer Mood Code. Update the app to make changes."
        )),
        Err(error) => {
            let backup = path.with_file_name(format!("{name}.bad-{}", crate::remote::now_millis()));
            match std::fs::rename(path, &backup) {
                Ok(()) => {
                    eprintln!(
                        "{name} could not be read ({error}); moved it to {}",
                        backup.display()
                    );
                    OwnFile {
                        value: None,
                        blocked: None,
                    }
                }
                Err(rename) => blocked(format!(
                    "{name} could not be read ({error}) or set aside ({rename})"
                )),
            }
        }
    }
}

#[cfg(test)]
pub fn was_set_aside(dir: &Path, name: &str) -> bool {
    std::fs::read_dir(dir).unwrap().any(|entry| {
        let file = entry.unwrap().file_name();
        file.to_string_lossy().starts_with(&format!("{name}.bad-"))
    })
}

pub fn check_not_blocked(blocked: Option<&String>) -> AppResult<()> {
    blocked.map_or(Ok(()), |reason| Err(AppError::msg(reason.clone())))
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
        // Text instead of an object tells the page to set the file aside; an error tells it to leave the file alone.
        Ok(bytes) => Ok(Some(
            serde_json::from_slice(&bytes)
                .unwrap_or_else(|error| serde_json::Value::String(error.to_string())),
        )),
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

    fn names_in(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn only_a_broken_file_is_set_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("own.json");
        let read = || read_own_file::<serde_json::Value>(&path, 1);

        let missing = read();
        assert!(missing.value.is_none() && missing.blocked.is_none());

        std::fs::write(&path, r#"{"version":1,"a":1}"#).unwrap();
        assert_eq!(read().value.unwrap()["a"], 1);

        std::fs::write(&path, r#"{"version":2}"#).unwrap();
        let newer = read();
        assert!(newer.value.is_none());
        assert!(check_not_blocked(newer.blocked.as_ref()).is_err());
        assert_eq!(names_in(dir.path()), ["own.json"]);

        std::fs::write(&path, "{ broken").unwrap();
        let broken = read();
        assert!(broken.value.is_none() && broken.blocked.is_none());
        let names = names_in(dir.path());
        assert!(names.len() == 1 && names[0].starts_with("own.json.bad-"));

        // A folder in its place fails to read, as a permission or disk error does.
        std::fs::create_dir(&path).unwrap();
        assert!(read().blocked.is_some());
        assert!(path.is_dir());
    }

    #[test]
    fn a_state_that_is_not_json_reads_as_text() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("state.json");
        std::fs::write(&path, "{ broken").unwrap();
        assert!(read_state(&path).unwrap().unwrap().is_string());
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(read_state(&path).is_err());
    }

    #[test]
    fn a_dev_build_never_shares_the_installed_apps_folders() {
        let mut config: tauri::Config =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let installed = config.identifier.clone();
        separate_dev_build(&mut config);
        let dev = config.identifier.clone();
        assert_eq!(dev, format!("{installed}.dev"));
        separate_dev_build(&mut config);
        assert_eq!(config.identifier, dev);
        assert_ne!(user_folder(true), user_folder(false));

        let bundle: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.dev.conf.json")).unwrap();
        assert_eq!(bundle["identifier"], dev);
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
