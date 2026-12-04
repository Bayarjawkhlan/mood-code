use std::ffi::OsString;
use std::path::PathBuf;

use tauri::{AppHandle, Manager};

use crate::error::{AppResult, blocking};
use crate::fs::write_atomic;

const DATA_DIR_ENV: &str = "MOOD_CODE_DATA_DIR";

fn data_dir_override(value: Option<OsString>) -> Option<PathBuf> {
    value.filter(|dir| !dir.is_empty()).map(PathBuf::from)
}

pub fn data_dir(app: &AppHandle) -> AppResult<PathBuf> {
    match data_dir_override(std::env::var_os(DATA_DIR_ENV)) {
        Some(dir) => Ok(dir),
        None => Ok(app.path().app_data_dir()?),
    }
}

fn state_file(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = data_dir(app)?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join("state.json"))
}

#[tauri::command]
pub async fn load_state(app: AppHandle) -> AppResult<Option<serde_json::Value>> {
    let path = state_file(&app)?;
    blocking(move || match std::fs::read(&path) {
        Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    })
    .await
}

#[tauri::command]
pub async fn save_state(app: AppHandle, state: serde_json::Value) -> AppResult<()> {
    let path = state_file(&app)?;
    blocking(move || write_atomic(&path, &serde_json::to_vec_pretty(&state)?)).await
}

#[cfg(test)]
mod tests {
    use super::*;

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
