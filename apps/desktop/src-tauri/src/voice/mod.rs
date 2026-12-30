pub mod anywhere;
mod dictation;
mod download;
mod engine;
mod microphone;
mod models;
mod resample;
mod speech;
mod text;

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tokio::sync::watch;

use crate::app::store;
use crate::error::{AppError, AppResult, blocking};
use crate::music::Music;
use crate::system::download::{
    DownloadFailure, Downloader, RETRY_WAITS, Stop, checked_path, client, free_space, part_path,
    partial_size,
};
use dictation::{DictationEvent, DictationOptions, Dictations, RecordingStart, Setup};
use download::{Downloads, VoiceDownload};
use engine::Engines;
use models::{MODELS, ModelSpec, is_available, is_installed, model_dir, spec, total_size};

const DOWNLOAD_EVENT: &str = "voice-download";

pub struct VoiceState {
    engines: Engines,
    dictations: Dictations,
    downloads: Arc<Downloads>,
}

impl VoiceState {
    pub fn new(music: Music) -> Self {
        Self {
            engines: Engines::default(),
            dictations: Dictations::new(music),
            downloads: Arc::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VoiceModelInfo {
    id: &'static str,
    installed: bool,
    size_bytes: u64,
    // What a cancelled or dropped download left on disk; 0 once the model is installed.
    partial_bytes: u64,
    languages: Option<&'static [&'static str]>,
}

fn models_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(store::data_dir(app)?.join("models"))
}

fn info(models: &Path, spec: &'static ModelSpec) -> VoiceModelInfo {
    let installed = is_installed(models, spec);
    VoiceModelInfo {
        id: spec.id,
        installed,
        partial_bytes: if installed {
            0
        } else {
            partial_size(&model_dir(models, spec), spec.files)
        },
        size_bytes: total_size(spec),
        languages: spec.languages,
    }
}

#[tauri::command]
pub async fn voice_models(app: AppHandle) -> AppResult<Vec<VoiceModelInfo>> {
    let models = models_dir(&app)?;
    blocking(move || {
        Ok(MODELS
            .iter()
            .filter(|spec| is_available(spec))
            .map(|spec| info(&models, spec))
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn voice_download_status(state: State<'_, VoiceState>) -> AppResult<VoiceDownload> {
    Ok(state.downloads.status())
}

#[tauri::command]
pub async fn voice_model_download(
    app: AppHandle,
    state: State<'_, VoiceState>,
    id: String,
) -> AppResult<()> {
    let spec = spec(&id)?;
    let models = models_dir(&app)?;
    let Some(cancel) = state.downloads.begin(spec)? else {
        return Ok(());
    };
    let downloads = Arc::clone(&state.downloads);
    let _ = app.emit(DOWNLOAD_EVENT, downloads.status());
    tauri::async_runtime::spawn(async move {
        let publish = |status: VoiceDownload| {
            downloads.set(status.clone());
            let _ = app.emit(DOWNLOAD_EVENT, status);
        };
        let status = run_download(&models, spec, cancel, &publish).await;
        publish(status);
    });
    Ok(())
}

async fn run_download(
    models: &Path,
    spec: &'static ModelSpec,
    mut cancel: watch::Receiver<bool>,
    publish: &(dyn Fn(VoiceDownload) + Send + Sync),
) -> VoiceDownload {
    let failed = |failure| VoiceDownload::Failed {
        model: spec.id,
        failure,
    };
    let Ok(client) = client() else {
        return failed(DownloadFailure::Connection);
    };
    let dir = model_dir(models, spec);
    let downloader = Downloader {
        client,
        dir: &dir,
        files: spec.files,
        waits: &RETRY_WAITS,
        free_space,
        report: &|downloaded, phase| {
            publish(VoiceDownload::Running {
                model: spec.id,
                downloaded,
                total: total_size(spec),
                phase,
            });
        },
    };
    match downloader.run(&mut cancel).await {
        Ok(()) | Err(Stop::Cancelled) => VoiceDownload::Idle,
        Err(Stop::Failed(failure)) => failed(failure),
    }
}

#[tauri::command]
pub async fn voice_download_cancel(app: AppHandle, state: State<'_, VoiceState>) -> AppResult<()> {
    state.downloads.cancel();
    let _ = app.emit(DOWNLOAD_EVENT, state.downloads.status());
    Ok(())
}

#[tauri::command]
pub async fn voice_model_remove(
    app: AppHandle,
    state: State<'_, VoiceState>,
    id: String,
) -> AppResult<VoiceModelInfo> {
    let spec = spec(&id)?;
    let models = models_dir(&app)?;
    if state.downloads.is_running(spec.id) {
        return Err(AppError::msg(
            "This speech model is downloading. Cancel the download first.",
        ));
    }
    let engines = state.engines.clone();
    blocking(move || {
        engines.forget(spec)?;
        remove_files(&models, spec)?;
        Ok(info(&models, spec))
    })
    .await
}

fn remove_files(models: &Path, spec: &ModelSpec) -> AppResult<()> {
    let dir = model_dir(models, spec);
    for file in spec.files {
        let path = dir.join(file.name);
        for target in [checked_path(&path), part_path(&path), path] {
            match std::fs::remove_file(target) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.into());
                }
                _ => {}
            }
        }
    }
    if spec.folder.is_some() {
        let _ = std::fs::remove_dir(&dir);
    }
    Ok(())
}

#[tauri::command]
pub async fn voice_microphones() -> AppResult<Vec<String>> {
    blocking(|| Ok(microphone::names())).await
}

#[tauri::command]
pub async fn voice_microphone_test(
    window: WebviewWindow,
    state: State<'_, VoiceState>,
    microphone: String,
    levels: Channel<f32>,
) -> AppResult<RecordingStart> {
    let dictations = state.dictations.clone();
    dictation::test_microphone(dictations, microphone, Some(window.label()), move |level| {
        let _ = levels.send(level);
    })
    .await
}

#[tauri::command]
pub async fn voice_dictation_start(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, VoiceState>,
    options: DictationOptions,
    events: Channel<DictationEvent>,
) -> AppResult<RecordingStart> {
    let setup = Setup {
        models: models_dir(&app)?,
        engines: state.engines.clone(),
        dictations: state.dictations.clone(),
    };
    let report = Arc::new(move |event| {
        if !matches!(event, DictationEvent::Level { .. }) {
            let _ = events.send(event);
        }
    });
    setup.start(options, Some(window.label()), report).await
}

#[tauri::command]
pub async fn voice_dictation_stop(state: State<'_, VoiceState>, id: u64) -> AppResult<()> {
    state.dictations.stop(id);
    Ok(())
}

// Also ends a microphone test.
#[tauri::command]
pub async fn voice_dictation_cancel(state: State<'_, VoiceState>, id: u64) -> AppResult<()> {
    state.dictations.cancel(id);
    Ok(())
}

pub fn on_window_event<R: tauri::Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    let state = window.state::<VoiceState>();
    match event {
        // The main window is only hidden, so its page lives on and gets the last words.
        tauri::WindowEvent::CloseRequested { .. } => {
            state.dictations.stop_owned_by(window.label());
        }
        // Nobody could stop a recording whose page is gone.
        tauri::WindowEvent::Destroyed => state.dictations.cancel_owned_by(window.label()),
        _ => {}
    }
}

pub fn on_page_load<R: tauri::Runtime>(
    webview: &tauri::Webview<R>,
    payload: &tauri::webview::PageLoadPayload<'_>,
) {
    if payload.event() == tauri::webview::PageLoadEvent::Started {
        webview
            .state::<VoiceState>()
            .dictations
            .cancel_owned_by(webview.label());
    }
}

#[cfg(test)]
mod tests {
    use super::models::Engine;
    use super::*;

    #[test]
    fn missing_or_partial_model_is_not_installed() {
        let dir = std::env::temp_dir().join(format!("mood-voice-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let base = spec("whisper-base").unwrap();
        assert!(!is_installed(&dir, base));
        std::fs::write(dir.join("ggml-base.bin"), b"partial").unwrap();
        assert!(!is_installed(&dir, base));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    const WHISPER_REVISION: &str = "5359861c739e955e79d9a303bcbc70fb988958b1";

    #[test]
    fn every_model_has_pinned_files_and_existing_users_keep_whisper_base() {
        assert_eq!(MODELS.len(), 5);
        let revisions = [
            "adf8a747f5575a5305f17542fba5c695b2adea18",
            "96a516af41686ac16739edcdf3f3292d8cab5789",
        ];
        assert_eq!(spec("whisper-base").unwrap().files[0].name, "ggml-base.bin");
        assert!(spec("whisper-base").unwrap().folder.is_none());
        for model in MODELS {
            for file in model.files {
                assert_eq!(file.sha256.len(), 64, "{}", file.name);
                assert!(file.url.ends_with(file.name), "{}", file.url);
                if model.engine == Engine::Whisper {
                    assert!(file.url.contains(WHISPER_REVISION), "{}", file.url);
                } else {
                    assert!(revisions.iter().any(|revision| file.url.contains(revision)));
                }
            }
        }
    }

    #[cfg(onnx)]
    // Kept between runs because the models are 3.6 GB; delete the folder when you are done.
    fn hand_run_models() -> PathBuf {
        std::env::var_os("MOOD_CODE_VOICE_TEST_DIR").map_or_else(
            || std::env::temp_dir().join("mood-code-voice-test"),
            PathBuf::from,
        )
    }

    #[tokio::test]
    #[ignore = "downloads 3.6 GB from Hugging Face"]
    async fn downloads_every_model() {
        let models = hand_run_models();
        for spec in MODELS {
            let started = std::time::Instant::now();
            let (_sender, cancel) = watch::channel(false);
            let status = run_download(&models, spec, cancel, &|_| {}).await;
            println!("{}: {status:?} in {:?}", spec.id, started.elapsed());
            assert_eq!(status, VoiceDownload::Idle, "{}", spec.id);
            assert!(is_installed(&models, spec), "{}", spec.id);
        }
    }
}
