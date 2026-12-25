use std::sync::Mutex;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::error::{AppError, AppResult, blocking};
use crate::workspace::editor_state;

// A progress event per chunk would be thousands for one download.
const PROGRESS_STEP: u64 = 256 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UpdatesMode {
    Ready,
    Development,
    // The updater public key in tauri.conf.json is still the placeholder.
    Unconfigured,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppAbout {
    version: String,
    tauri_version: &'static str,
    webview_version: Option<String>,
    updates: UpdatesMode,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    current_version: String,
    notes: Option<String>,
    date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
    downloaded: u64,
    total: Option<u64>,
}

struct Pending {
    update: Update,
    bytes: Option<Vec<u8>>,
}

#[derive(Default)]
pub struct Updates(Mutex<Option<Pending>>);

impl Updates {
    fn lock(&self) -> AppResult<std::sync::MutexGuard<'_, Option<Pending>>> {
        self.0
            .lock()
            .map_err(|_| AppError::msg("The update state is unavailable."))
    }
}

// A minisign public key is base64 of a text whose first line is an untrusted comment.
fn is_public_key(key: &str) -> bool {
    STANDARD
        .decode(key.trim())
        .ok()
        .and_then(|bytes| String::from_utf8(bytes).ok())
        .is_some_and(|text| text.starts_with("untrusted comment:") && text.lines().count() >= 2)
}

fn updates_mode<R: Runtime>(app: &AppHandle<R>) -> UpdatesMode {
    if crate::app::store::is_dev_build() {
        return UpdatesMode::Development;
    }
    let key = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|config| config.get("pubkey"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    if is_public_key(key) {
        UpdatesMode::Ready
    } else {
        UpdatesMode::Unconfigured
    }
}

fn require_ready<R: Runtime>(app: &AppHandle<R>) -> AppResult<()> {
    match updates_mode(app) {
        UpdatesMode::Ready => Ok(()),
        UpdatesMode::Development => Err(AppError::msg("Updates are off for development builds.")),
        UpdatesMode::Unconfigured => Err(AppError::msg("Updates aren't set up for this build.")),
    }
}

fn update_info(update: &Update) -> UpdateInfo {
    UpdateInfo {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        notes: update.body.clone().filter(|notes| !notes.trim().is_empty()),
        date: update
            .raw_json
            .get("pub_date")
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned),
    }
}

#[tauri::command]
pub async fn app_about<R: Runtime>(app: AppHandle<R>) -> AppResult<AppAbout> {
    Ok(AppAbout {
        version: app.package_info().version.to_string(),
        tauri_version: tauri::VERSION,
        webview_version: tauri::webview_version().ok(),
        updates: updates_mode(&app),
    })
}

#[tauri::command]
pub async fn update_check<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Updates>,
) -> AppResult<Option<UpdateInfo>> {
    require_ready(&app)?;
    let found = app
        .updater()
        .map_err(|error| AppError::msg(format!("Could not check for updates: {error}")))?
        .check()
        .await
        .map_err(|error| AppError::msg(format!("Could not check for updates: {error}")))?;
    let info = found.as_ref().map(update_info);
    *state.lock()? = found.map(|update| Pending {
        update,
        bytes: None,
    });
    Ok(info)
}

#[tauri::command]
pub async fn update_download(
    state: State<'_, Updates>,
    on_progress: Channel<UpdateProgress>,
) -> AppResult<()> {
    let update = state
        .lock()?
        .as_ref()
        .map(|pending| pending.update.clone())
        .ok_or_else(|| AppError::msg("No update to download. Check for updates first."))?;
    let mut downloaded = 0u64;
    let mut reported = 0u64;
    let bytes = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                if downloaded - reported >= PROGRESS_STEP || Some(downloaded) == total {
                    reported = downloaded;
                    let _ = on_progress.send(UpdateProgress { downloaded, total });
                }
            },
            || {},
        )
        .await
        .map_err(|error| AppError::msg(format!("Could not download the update: {error}")))?;
    if let Some(pending) = state.lock()?.as_mut()
        && pending.update.version == update.version
    {
        pending.bytes = Some(bytes);
    }
    Ok(())
}

// Installs the downloaded update and restarts. On Windows the installer quits the app itself, so agent servers are
// stopped first; elsewhere the restart's Exit event stops them.
#[tauri::command]
pub async fn update_install<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, Updates>,
) -> AppResult<()> {
    editor_state::flush_before_installer(app.clone()).await?;
    let pending = state
        .lock()?
        .take_if(|pending| pending.bytes.is_some())
        .ok_or_else(|| AppError::msg("The update is not downloaded yet."))?;
    #[cfg(windows)]
    {
        use tauri::Manager;
        app.state::<crate::agents::SessionHost>().kill_servers_now();
    }
    let (pending, result) = blocking(move || {
        let result = pending
            .bytes
            .as_deref()
            .map_or(Ok(()), |bytes| pending.update.install(bytes));
        Ok((pending, result))
    })
    .await?;
    if let Err(error) = result {
        *state.lock()? = Some(pending);
        return Err(AppError::msg(format!(
            "Could not install the update: {error}"
        )));
    }
    editor_state::restart(app).await
}

// A paired desktop asks for this when the two apps run different versions. The answer goes back once the check is
// done; downloading, installing and the restart carry on without anyone watching here.
pub async fn update_in_background(app: AppHandle) -> AppResult<Option<String>> {
    require_ready(&app)?;
    let found = app
        .updater()
        .map_err(|error| AppError::msg(format!("Could not check for updates: {error}")))?
        .check()
        .await
        .map_err(|error| AppError::msg(format!("Could not check for updates: {error}")))?;
    let Some(update) = found else {
        return Ok(None);
    };
    let version = update.version.clone();
    tauri::async_runtime::spawn(async move {
        let bytes = match update.download(|_, _| {}, || {}).await {
            Ok(bytes) => bytes,
            Err(error) => {
                eprintln!("The requested update did not download: {error}");
                return;
            }
        };
        if let Err(error) = editor_state::flush_before_installer(app.clone()).await {
            eprintln!("The requested update waits: {error}");
            return;
        }
        #[cfg(windows)]
        {
            use tauri::Manager;
            app.state::<crate::agents::SessionHost>().kill_servers_now();
        }
        match blocking(move || Ok(update.install(&bytes))).await {
            Ok(Ok(())) => {
                if let Err(error) = editor_state::restart(app).await {
                    eprintln!("The app did not restart for the update: {error}");
                }
            }
            Ok(Err(error)) => eprintln!("The requested update did not install: {error}"),
            Err(error) => eprintln!("The requested update did not install: {error}"),
        }
    });
    Ok(Some(version))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn placeholder_key_is_not_a_public_key() {
        assert!(!is_public_key("REPLACE_WITH_UPDATER_PUBLIC_KEY"));
        assert!(!is_public_key(""));
        assert!(!is_public_key(
            &STANDARD.encode("untrusted comment: only one line")
        ));
    }

    #[test]
    fn minisign_key_is_a_public_key() {
        let key = "untrusted comment: minisign public key: 1C8D4E5A2F3B6C7D\nRWR9bDsvWk6NHBzF1nZ6v3kP5oR2Yx8xq9mJm4cN0e8yLp3T7uVwXyZa\n";
        assert!(is_public_key(&STANDARD.encode(key)));
    }
}
