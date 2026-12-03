use std::path::PathBuf;

use tauri::{AppHandle, Manager};

use crate::error::{AppResult, blocking};
use crate::fs::write_atomic;

fn state_file(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_data_dir()?;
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
