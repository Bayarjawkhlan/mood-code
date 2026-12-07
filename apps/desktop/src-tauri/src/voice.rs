use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use base64::Engine as _;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tokio::io::AsyncWriteExt;
use transcribe_rs::SpeechModel;
use transcribe_rs::whisper_cpp::{WhisperEngine, WhisperInferenceParams};

use crate::app::store;
use crate::error::{AppError, AppResult, blocking};

const MODEL_FILE: &str = "ggml-base.bin";
const MODEL_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin";
// Hugging Face publishes these as the LFS object's oid and size for ggml-base.bin.
const MODEL_SHA256: &str = "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe";
const MODEL_SIZE: u64 = 147_951_465;
const WHISPER_SAMPLE_RATE: u32 = 16_000;
const PROGRESS_STEP: u64 = 1024 * 1024;
const SAMPLE_RATES: std::ops::RangeInclusive<u32> = 8_000..=192_000;
const MAX_RECORDING_SECONDS: usize = 10 * 60;

#[derive(Default)]
pub struct VoiceState {
    engine: Arc<Mutex<Option<WhisperEngine>>>,
    downloading: AtomicBool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VoiceModelStatus {
    installed: bool,
    size_bytes: Option<u64>,
    path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    downloaded: u64,
    total: u64,
}

fn model_path(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(store::data_dir(app)?.join("models").join(MODEL_FILE))
}

fn model_status(path: &Path) -> VoiceModelStatus {
    match std::fs::metadata(path) {
        Ok(metadata) if metadata.len() == MODEL_SIZE => VoiceModelStatus {
            installed: true,
            size_bytes: Some(metadata.len()),
            path: Some(path.to_string_lossy().into_owned()),
        },
        _ => VoiceModelStatus {
            installed: false,
            size_bytes: None,
            path: None,
        },
    }
}

#[tauri::command]
pub async fn voice_model_status(app: AppHandle) -> AppResult<VoiceModelStatus> {
    let path = model_path(&app)?;
    blocking(move || Ok(model_status(&path))).await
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
    on_progress: Channel<DownloadProgress>,
) -> AppResult<VoiceModelStatus> {
    let path = model_path(&app)?;
    if model_status(&path).installed {
        return Ok(model_status(&path));
    }
    if state.downloading.swap(true, Ordering::SeqCst) {
        return Err(AppError::msg("The voice model is already downloading."));
    }
    let _guard = DownloadGuard(&state.downloading);
    download_model(&path, |progress| {
        on_progress.send(progress).map_err(AppError::from)
    })
    .await?;
    Ok(model_status(&path))
}

async fn download_model(
    path: &Path,
    mut on_progress: impl FnMut(DownloadProgress) -> AppResult<()>,
) -> AppResult<()> {
    let dir = path
        .parent()
        .ok_or_else(|| AppError::msg("Model path has no parent folder"))?;
    tokio::fs::create_dir_all(dir).await?;
    let temp = dir.join(format!(".{MODEL_FILE}.part"));
    let result = stream_to(&temp, &mut on_progress).await;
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
    on_progress: &mut impl FnMut(DownloadProgress) -> AppResult<()>,
) -> AppResult<()> {
    let network = |error: reqwest::Error| {
        AppError::msg(format!("Could not download the voice model: {error}"))
    };
    let mut response = reqwest::get(MODEL_URL)
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(network)?;
    let mismatch = || {
        AppError::msg("The downloaded voice model did not match its published checksum. Try again.")
    };
    if response
        .content_length()
        .is_some_and(|length| length != MODEL_SIZE)
    {
        return Err(mismatch());
    }
    let total = MODEL_SIZE;
    let mut file = tokio::fs::File::create(temp).await?;
    let mut hasher = Sha256::new();
    let mut downloaded = 0u64;
    let mut reported = 0u64;
    on_progress(DownloadProgress { downloaded, total })?;
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        downloaded += chunk.len() as u64;
        if downloaded > MODEL_SIZE {
            return Err(mismatch());
        }
        hasher.update(&chunk);
        file.write_all(&chunk).await?;
        if downloaded - reported >= PROGRESS_STEP {
            reported = downloaded;
            on_progress(DownloadProgress { downloaded, total })?;
        }
    }
    file.sync_all().await?;
    on_progress(DownloadProgress { downloaded, total })?;
    let digest = to_hex(&hasher.finalize());
    if downloaded != MODEL_SIZE || digest != MODEL_SHA256 {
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
    language: Option<String>,
) -> AppResult<String> {
    let path = model_path(&app)?;
    let engine = Arc::clone(&state.engine);
    let max_samples = max_samples(sample_rate)?;
    blocking(move || {
        let samples = resample(
            &decode_pcm(&pcm, max_samples)?,
            sample_rate,
            WHISPER_SAMPLE_RATE,
        );
        transcribe(&engine, &path, &samples, language.as_deref())
    })
    .await
}

fn transcribe(
    engine: &Mutex<Option<WhisperEngine>>,
    model: &Path,
    samples: &[f32],
    language: Option<&str>,
) -> AppResult<String> {
    if samples.is_empty() {
        return Ok(String::new());
    }
    let mut slot = engine
        .lock()
        .map_err(|_| AppError::msg("The voice engine crashed. Restart Mood Code."))?;
    let engine = match slot.as_mut() {
        Some(engine) => engine,
        None => {
            if !model_status(model).installed {
                return Err(AppError::msg("The voice model is not downloaded yet."));
            }
            let loaded = WhisperEngine::load(model).map_err(|error| {
                AppError::msg(format!("Could not load the voice model: {error}"))
            })?;
            slot.insert(loaded)
        }
    };
    let language = language.and_then(whisper_language);
    if let Some(code) = &language
        && !engine.capabilities().languages.contains(&code.as_str())
    {
        return Err(AppError::msg(format!(
            "Dictation does not support the language “{code}”."
        )));
    }
    let params = WhisperInferenceParams {
        language,
        ..Default::default()
    };
    let result = engine
        .transcribe_with(samples, &params)
        .map_err(|error| AppError::msg(format!("Could not transcribe the recording: {error}")))?;
    Ok(result.text)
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
        let path = dir.join(MODEL_FILE);
        assert!(!model_status(&path).installed);
        std::fs::write(&path, b"partial").unwrap();
        assert!(!model_status(&path).installed);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
