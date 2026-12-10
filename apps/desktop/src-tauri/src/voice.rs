use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tokio::io::AsyncWriteExt;
use transcribe_rs::SpeechModel;
#[cfg(onnx)]
use transcribe_rs::onnx::Quantization;
#[cfg(onnx)]
use transcribe_rs::onnx::parakeet::{ParakeetModel, ParakeetParams};
use transcribe_rs::whisper_cpp::{WhisperEngine, WhisperInferenceParams, WhisperLoadParams};

use crate::app::store;
use crate::error::{AppError, AppResult, blocking};

const WHISPER_SAMPLE_RATE: u32 = 16_000;
const PROGRESS_STEP: u64 = 1024 * 1024;
const SAMPLE_RATES: std::ops::RangeInclusive<u32> = 8_000..=192_000;
const MAX_RECORDING_SECONDS: usize = 10 * 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Engine {
    Whisper,
    Parakeet,
}

struct ModelFile {
    name: &'static str,
    url: &'static str,
    // Hugging Face's LFS oid and size; vocab files are plain git blobs, hashed once by hand.
    sha256: &'static str,
    size: u64,
}

struct ModelSpec {
    id: &'static str,
    engine: Engine,
    // Parakeet's files load from one folder; Whisper's single file sits directly in `models/`.
    folder: Option<&'static str>,
    files: &'static [ModelFile],
    // None hears Whisper's ~100 languages.
    languages: Option<&'static [&'static str]>,
}

const PARAKEET_V3_LANGUAGES: &[&str] = &[
    "bg", "hr", "cs", "da", "nl", "en", "et", "fi", "fr", "de", "el", "hu", "it", "lv", "lt", "mt",
    "pl", "pt", "ro", "sk", "sl", "es", "sv", "ru", "uk",
];

const MODELS: &[ModelSpec] = &[
    ModelSpec {
        id: "whisper-base",
        engine: Engine::Whisper,
        folder: None,
        files: &[ModelFile {
            name: "ggml-base.bin",
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin",
            sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
            size: 147_951_465,
        }],
        languages: None,
    },
    ModelSpec {
        id: "whisper-small",
        engine: Engine::Whisper,
        folder: None,
        files: &[ModelFile {
            name: "ggml-small.bin",
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.bin",
            sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
            size: 487_601_967,
        }],
        languages: None,
    },
    ModelSpec {
        id: "whisper-large-v3-turbo",
        engine: Engine::Whisper,
        folder: None,
        files: &[ModelFile {
            name: "ggml-large-v3-turbo.bin",
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo.bin",
            sha256: "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69",
            size: 1_624_555_275,
        }],
        languages: None,
    },
    ModelSpec {
        id: "parakeet-tdt-v2",
        engine: Engine::Parakeet,
        folder: Some("parakeet-tdt-0.6b-v2"),
        files: &[
            ModelFile {
                name: "encoder-model.int8.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/0bbb45a3365852604aef28b538a8f066f4ccaa85/encoder-model.int8.onnx",
                sha256: "3e0581fda6ab843888b51e56d7ee78b6d5bc3237ec113af1f732d1d5286aa155",
                size: 652_184_014,
            },
            ModelFile {
                name: "decoder_joint-model.int8.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/0bbb45a3365852604aef28b538a8f066f4ccaa85/decoder_joint-model.int8.onnx",
                sha256: "a449f49acd68979d418651dd2dcb737cc0f1bf0225e009e29ee326354edbf7d3",
                size: 8_998_286,
            },
            ModelFile {
                name: "nemo128.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/0bbb45a3365852604aef28b538a8f066f4ccaa85/nemo128.onnx",
                sha256: "a9fde1486ebfcc08f328d75ad4610c67835fea58c73ba57e3209a6f6cf019e9f",
                size: 139_764,
            },
            ModelFile {
                name: "vocab.txt",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/0bbb45a3365852604aef28b538a8f066f4ccaa85/vocab.txt",
                sha256: "ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d",
                size: 9_384,
            },
        ],
        languages: Some(&["en"]),
    },
    ModelSpec {
        id: "parakeet-tdt-v3",
        engine: Engine::Parakeet,
        folder: Some("parakeet-tdt-0.6b-v3"),
        files: &[
            ModelFile {
                name: "encoder-model.int8.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/8f23f0c03c8761650bdb5b40aaf3e40d2c15f1ce/encoder-model.int8.onnx",
                sha256: "6139d2fa7e1b086097b277c7149725edbab89cc7c7ae64b23c741be4055aff09",
                size: 652_183_999,
            },
            ModelFile {
                name: "decoder_joint-model.int8.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/8f23f0c03c8761650bdb5b40aaf3e40d2c15f1ce/decoder_joint-model.int8.onnx",
                sha256: "eea7483ee3d1a30375daedc8ed83e3960c91b098812127a0d99d1c8977667a70",
                size: 18_202_004,
            },
            ModelFile {
                name: "nemo128.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/8f23f0c03c8761650bdb5b40aaf3e40d2c15f1ce/nemo128.onnx",
                sha256: "a9fde1486ebfcc08f328d75ad4610c67835fea58c73ba57e3209a6f6cf019e9f",
                size: 139_764,
            },
            ModelFile {
                name: "vocab.txt",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/8f23f0c03c8761650bdb5b40aaf3e40d2c15f1ce/vocab.txt",
                sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
                size: 93_939,
            },
        ],
        languages: Some(PARAKEET_V3_LANGUAGES),
    },
];

enum LoadedEngine {
    Whisper(WhisperEngine),
    #[cfg(onnx)]
    Parakeet(Box<ParakeetModel>),
}

// Without the `onnx` cfg (Intel Macs, see build.rs) Parakeet can't load, so it is hidden there.
fn is_available(spec: &ModelSpec) -> bool {
    cfg!(onnx) || spec.engine == Engine::Whisper
}

struct Loaded {
    model: &'static str,
    use_gpu: bool,
    engine: LoadedEngine,
}

#[derive(Default)]
pub struct VoiceState {
    engine: Arc<Mutex<Option<Loaded>>>,
    // Bumped on every transcription, so an unload timer from an earlier one does nothing.
    generation: Arc<AtomicU64>,
    downloading: AtomicBool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VoiceModelInfo {
    id: &'static str,
    installed: bool,
    size_bytes: u64,
    languages: Option<&'static [&'static str]>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    downloaded: u64,
    total: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeOptions {
    model: String,
    language: Option<String>,
    use_gpu: bool,
    // None keeps the model loaded until the app quits.
    keep_loaded_minutes: Option<u32>,
}

fn spec(id: &str) -> AppResult<&'static ModelSpec> {
    MODELS
        .iter()
        .find(|model| model.id == id && is_available(model))
        .ok_or_else(|| AppError::msg(format!("There is no speech model called {id}.")))
}

fn models_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(store::data_dir(app)?.join("models"))
}

fn model_dir(models: &Path, spec: &ModelSpec) -> PathBuf {
    spec.folder
        .map_or_else(|| models.to_path_buf(), |folder| models.join(folder))
}

fn is_installed(models: &Path, spec: &ModelSpec) -> bool {
    let dir = model_dir(models, spec);
    spec.files.iter().all(|file| {
        std::fs::metadata(dir.join(file.name)).is_ok_and(|metadata| metadata.len() == file.size)
    })
}

fn total_size(spec: &ModelSpec) -> u64 {
    spec.files.iter().map(|file| file.size).sum()
}

fn info(models: &Path, spec: &'static ModelSpec) -> VoiceModelInfo {
    VoiceModelInfo {
        id: spec.id,
        installed: is_installed(models, spec),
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

struct DownloadGuard<'a>(&'a AtomicBool);

impl Drop for DownloadGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[tauri::command]
pub async fn voice_model_download(
    app: AppHandle,
    state: State<'_, VoiceState>,
    id: String,
    on_progress: Channel<DownloadProgress>,
) -> AppResult<VoiceModelInfo> {
    let spec = spec(&id)?;
    let models = models_dir(&app)?;
    if is_installed(&models, spec) {
        return Ok(info(&models, spec));
    }
    if state.downloading.swap(true, Ordering::SeqCst) {
        return Err(AppError::msg(
            "Another speech model is downloading. Wait for it to finish.",
        ));
    }
    let _guard = DownloadGuard(&state.downloading);
    let dir = model_dir(&models, spec);
    tokio::fs::create_dir_all(&dir).await?;
    let total = total_size(spec);
    let mut done = 0u64;
    for file in spec.files {
        let path = dir.join(file.name);
        let complete = tokio::fs::metadata(&path)
            .await
            .is_ok_and(|metadata| metadata.len() == file.size);
        if !complete {
            download_file(&path, file, |downloaded| {
                on_progress
                    .send(DownloadProgress {
                        downloaded: done + downloaded,
                        total,
                    })
                    .map_err(AppError::from)
            })
            .await?;
        }
        done += file.size;
    }
    on_progress.send(DownloadProgress {
        downloaded: total,
        total,
    })?;
    Ok(info(&models, spec))
}

#[tauri::command]
pub async fn voice_model_remove(
    app: AppHandle,
    state: State<'_, VoiceState>,
    id: String,
) -> AppResult<VoiceModelInfo> {
    let spec = spec(&id)?;
    let models = models_dir(&app)?;
    let engine = Arc::clone(&state.engine);
    blocking(move || {
        let mut slot = engine
            .lock()
            .map_err(|_| AppError::msg("The voice engine crashed. Restart Mood Code."))?;
        if slot.as_ref().is_some_and(|loaded| loaded.model == spec.id) {
            *slot = None;
        }
        drop(slot);
        let dir = model_dir(&models, spec);
        for file in spec.files {
            match std::fs::remove_file(dir.join(file.name)) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.into());
                }
                _ => {}
            }
        }
        if spec.folder.is_some() {
            let _ = std::fs::remove_dir(&dir);
        }
        Ok(info(&models, spec))
    })
    .await
}

async fn download_file(
    path: &Path,
    file: &ModelFile,
    mut on_progress: impl FnMut(u64) -> AppResult<()>,
) -> AppResult<()> {
    let dir = path
        .parent()
        .ok_or_else(|| AppError::msg("Model path has no parent folder"))?;
    let temp = dir.join(format!(".{}.part", file.name));
    let result = stream_to(&temp, file, &mut on_progress).await;
    match result {
        Ok(()) => Ok(tokio::fs::rename(&temp, path).await?),
        Err(error) => {
            let _ = tokio::fs::remove_file(&temp).await;
            Err(error)
        }
    }
}

async fn stream_to(
    temp: &Path,
    file: &ModelFile,
    on_progress: &mut impl FnMut(u64) -> AppResult<()>,
) -> AppResult<()> {
    let network = |error: reqwest::Error| {
        AppError::msg(format!("Could not download the speech model: {error}"))
    };
    let mut response = reqwest::get(file.url)
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(network)?;
    let mismatch = || {
        AppError::msg(
            "The downloaded speech model did not match its published checksum. Try again.",
        )
    };
    if response
        .content_length()
        .is_some_and(|length| length != file.size)
    {
        return Err(mismatch());
    }
    let mut out = tokio::fs::File::create(temp).await?;
    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let mut reported = 0u64;
    on_progress(downloaded)?;
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        downloaded += chunk.len() as u64;
        if downloaded > file.size {
            return Err(mismatch());
        }
        hasher.update(&chunk);
        out.write_all(&chunk).await?;
        if downloaded - reported >= PROGRESS_STEP {
            reported = downloaded;
            on_progress(downloaded)?;
        }
    }
    out.sync_all().await?;
    on_progress(downloaded)?;
    let digest = to_hex(&hasher.finalize());
    if downloaded != file.size || digest != file.sha256 {
        return Err(mismatch());
    }
    Ok(())
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[tauri::command]
pub async fn voice_transcribe(
    app: AppHandle,
    state: State<'_, VoiceState>,
    pcm: String,
    sample_rate: u32,
    options: TranscribeOptions,
) -> AppResult<String> {
    let spec = spec(&options.model)?;
    let models = models_dir(&app)?;
    let engine = Arc::clone(&state.engine);
    let max_samples = max_samples(sample_rate)?;
    let generation = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let keep = options.keep_loaded_minutes;
    let text = blocking({
        let engine = Arc::clone(&engine);
        move || {
            let samples = resample(
                &decode_pcm(&pcm, max_samples)?,
                sample_rate,
                WHISPER_SAMPLE_RATE,
            );
            transcribe(&engine, &models, spec, &samples, &options)
        }
    })
    .await;
    if let Some(minutes) = keep {
        let counter = Arc::clone(&state.generation);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(u64::from(minutes) * 60)).await;
            if counter.load(Ordering::SeqCst) == generation
                && let Ok(mut slot) = engine.lock()
            {
                *slot = None;
            }
        });
    }
    text
}

fn load(models: &Path, spec: &'static ModelSpec, use_gpu: bool) -> AppResult<Loaded> {
    if !is_installed(models, spec) {
        return Err(AppError::msg("The speech model is not downloaded yet."));
    }
    let failed = |error: transcribe_rs::TranscribeError| {
        AppError::msg(format!("Could not load the speech model: {error}"))
    };
    let dir = model_dir(models, spec);
    let engine = match spec.engine {
        Engine::Whisper => {
            let file = spec
                .files
                .first()
                .ok_or_else(|| AppError::msg("The speech model has no files."))?;
            let params = WhisperLoadParams {
                use_gpu,
                ..Default::default()
            };
            LoadedEngine::Whisper(
                WhisperEngine::load_with_params(&dir.join(file.name), params).map_err(failed)?,
            )
        }
        #[cfg(onnx)]
        Engine::Parakeet => LoadedEngine::Parakeet(Box::new(
            ParakeetModel::load(&dir, &Quantization::Int8).map_err(failed)?,
        )),
        #[cfg(not(onnx))]
        Engine::Parakeet => {
            return Err(AppError::msg(
                "Parakeet models aren't available on Intel Macs.",
            ));
        }
    };
    Ok(Loaded {
        model: spec.id,
        use_gpu,
        engine,
    })
}

fn check_language(spec: &ModelSpec, language: Option<&str>) -> AppResult<()> {
    if let (Some(code), Some(languages)) = (language, spec.languages)
        && !languages.contains(&code)
    {
        return Err(AppError::msg(format!(
            "This speech model can't hear the language “{code}”. Pick another model in Settings → Voice."
        )));
    }
    Ok(())
}

fn transcribe(
    engine: &Mutex<Option<Loaded>>,
    models: &Path,
    spec: &'static ModelSpec,
    samples: &[f32],
    options: &TranscribeOptions,
) -> AppResult<String> {
    if samples.is_empty() {
        return Ok(String::new());
    }
    let language = options.language.as_deref().and_then(whisper_language);
    check_language(spec, language.as_deref())?;
    let mut slot = engine
        .lock()
        .map_err(|_| AppError::msg("The voice engine crashed. Restart Mood Code."))?;
    let is_current = slot
        .as_ref()
        .is_some_and(|loaded| loaded.model == spec.id && loaded.use_gpu == options.use_gpu);
    if !is_current {
        *slot = None;
        *slot = Some(load(models, spec, options.use_gpu)?);
    }
    let loaded = slot
        .as_mut()
        .ok_or_else(|| AppError::msg("The speech model did not load."))?;
    let failed = |error: transcribe_rs::TranscribeError| {
        AppError::msg(format!("Could not transcribe the recording: {error}"))
    };
    let text = match &mut loaded.engine {
        LoadedEngine::Whisper(whisper) => {
            if let Some(code) = &language
                && !whisper.capabilities().languages.contains(&code.as_str())
            {
                return Err(AppError::msg(format!(
                    "Dictation does not support the language “{code}”."
                )));
            }
            let params = WhisperInferenceParams {
                language,
                ..Default::default()
            };
            whisper
                .transcribe_with(samples, &params)
                .map_err(failed)?
                .text
        }
        #[cfg(onnx)]
        LoadedEngine::Parakeet(parakeet) => {
            parakeet
                .transcribe_with(samples, &ParakeetParams::default())
                .map_err(failed)?
                .text
        }
    };
    Ok(text.trim().to_string())
}

fn whisper_language(tag: &str) -> Option<String> {
    let primary = tag.split(['-', '_']).next()?.trim().to_ascii_lowercase();
    match primary.as_str() {
        "" | "auto" | "system" => None,
        _ => Some(primary),
    }
}

// The rate sets the resample factor, so a caller-chosen rate could otherwise ask for an unbounded buffer.
fn max_samples(sample_rate: u32) -> AppResult<usize> {
    if !SAMPLE_RATES.contains(&sample_rate) {
        return Err(AppError::msg(format!(
            "The recording's sample rate ({sample_rate} Hz) is not supported."
        )));
    }
    Ok(sample_rate as usize * MAX_RECORDING_SECONDS)
}

fn decode_pcm(base64: &str, max_samples: usize) -> AppResult<Vec<f32>> {
    // Base64 carries 3 bytes in 4 characters, 2 bytes a sample.
    if base64.len() / 4 * 3 / 2 > max_samples + 1 {
        return Err(too_long());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64)
        .map_err(|error| AppError::msg(format!("The recording was not valid base64: {error}")))?;
    if bytes.len() % 2 != 0 {
        return Err(AppError::msg(
            "The recording has an odd number of bytes for 16-bit PCM.",
        ));
    }
    if bytes.len() / 2 > max_samples {
        return Err(too_long());
    }
    Ok(bytes
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| f32::from(i16::from_le_bytes(*pair)) / 32768.0)
        .collect())
}

fn too_long() -> AppError {
    AppError::msg("The recording is longer than 10 minutes. Dictate it in shorter parts.")
}

fn resample(samples: &[f32], from: u32, to: u32) -> Vec<f32> {
    if from == to || from == 0 || samples.is_empty() {
        return samples.to_vec();
    }
    let ratio = f64::from(from) / f64::from(to);
    let len = (samples.len() as f64 / ratio).round() as usize;
    let last = samples.len() - 1;
    (0..len)
        .map(|index| {
            let position = index as f64 * ratio;
            let left = (position.floor() as usize).min(last);
            let right = (left + 1).min(last);
            let fraction = (position - left as f64) as f32;
            samples[left] + (samples[right] - samples[left]) * fraction
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encode(samples: &[i16]) -> String {
        let bytes: Vec<u8> = samples
            .iter()
            .flat_map(|sample| sample.to_le_bytes())
            .collect();
        base64::engine::general_purpose::STANDARD.encode(bytes)
    }

    #[test]
    fn decodes_little_endian_i16_into_unit_range() {
        let samples = decode_pcm(&encode(&[0, 16384, -32768, 32767]), 4).unwrap();
        assert_eq!(samples[0], 0.0);
        assert_eq!(samples[1], 0.5);
        assert_eq!(samples[2], -1.0);
        assert!((samples[3] - 1.0).abs() < 1e-4);
    }

    #[test]
    fn rejects_odd_byte_counts_and_bad_base64() {
        let odd = base64::engine::general_purpose::STANDARD.encode([1u8, 2, 3]);
        assert!(decode_pcm(&odd, 100).is_err());
        assert!(decode_pcm("not base64!", 100).is_err());
    }

    #[test]
    fn sample_rates_outside_8k_to_192k_are_rejected() {
        for rate in [0, 1, 7_999, 192_001, u32::MAX] {
            assert!(max_samples(rate).is_err(), "{rate}");
        }
        assert_eq!(max_samples(8_000).unwrap(), 8_000 * 600);
        assert_eq!(max_samples(192_000).unwrap(), 192_000 * 600);
    }

    #[test]
    fn recordings_over_the_sample_cap_are_rejected() {
        for len in 1..=8 {
            let samples = vec![0i16; len];
            assert_eq!(decode_pcm(&encode(&samples), 5).is_ok(), len <= 5, "{len}");
        }
    }

    #[test]
    fn resamples_48k_to_16k_by_length_and_value() {
        let ramp: Vec<f32> = (0..48_000).map(|index| index as f32).collect();
        let out = resample(&ramp, 48_000, 16_000);
        assert_eq!(out.len(), 16_000);
        assert_eq!(out[1], 3.0);
        assert_eq!(out[100], 300.0);
    }

    #[test]
    fn resample_interpolates_when_upsampling() {
        let out = resample(&[0.0, 1.0], 8_000, 16_000);
        assert_eq!(out, vec![0.0, 0.5, 1.0, 1.0]);
    }

    #[test]
    fn same_rate_is_unchanged() {
        assert_eq!(resample(&[0.1, 0.2], 16_000, 16_000), vec![0.1, 0.2]);
    }

    #[test]
    fn maps_locale_tags_to_whisper_codes() {
        assert_eq!(whisper_language("en-US").as_deref(), Some("en"));
        assert_eq!(whisper_language("mn_MN").as_deref(), Some("mn"));
        assert_eq!(whisper_language("DE").as_deref(), Some("de"));
        assert_eq!(whisper_language("auto"), None);
        assert_eq!(whisper_language(""), None);
    }

    #[test]
    fn hex_matches_known_digest() {
        let digest = Sha256::digest(b"abc");
        assert_eq!(
            to_hex(&digest),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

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
        assert_eq!(spec("whisper-base").unwrap().files[0].name, "ggml-base.bin");
        assert!(spec("whisper-base").unwrap().folder.is_none());
        for model in MODELS {
            for file in model.files {
                assert_eq!(file.sha256.len(), 64, "{}", file.name);
                assert!(file.url.ends_with(file.name), "{}", file.url);
                if model.engine == Engine::Whisper {
                    assert!(file.url.contains(WHISPER_REVISION), "{}", file.url);
                }
            }
        }
    }

    #[cfg(onnx)]
    #[test]
    fn parakeet_refuses_languages_it_cannot_hear() {
        let v2 = spec("parakeet-tdt-v2").unwrap();
        let v3 = spec("parakeet-tdt-v3").unwrap();
        assert!(check_language(v2, Some("en")).is_ok());
        assert!(check_language(v2, Some("de")).is_err());
        assert!(check_language(v3, Some("de")).is_ok());
        assert!(check_language(v3, Some("mn")).is_err());
        assert!(check_language(v3, None).is_ok());
        assert!(check_language(spec("whisper-small").unwrap(), Some("mn")).is_ok());
    }
}
