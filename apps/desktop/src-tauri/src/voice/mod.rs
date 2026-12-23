mod download;
mod models;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::watch;
use transcribe_rs::SpeechModel;
#[cfg(onnx)]
use transcribe_rs::onnx::Quantization;
#[cfg(onnx)]
use transcribe_rs::onnx::parakeet::{ParakeetModel, ParakeetParams};
use transcribe_rs::whisper_cpp::{WhisperEngine, WhisperInferenceParams, WhisperLoadParams};

use crate::app::store;
use crate::error::{AppError, AppResult, blocking};
use download::{DownloadFailure, Downloader, Downloads, Stop, VoiceDownload};
use models::{Engine, MODELS, ModelSpec, is_available, is_installed, model_dir, spec, total_size};

const DOWNLOAD_EVENT: &str = "voice-download";
const WHISPER_SAMPLE_RATE: u32 = 16_000;
const SAMPLE_RATES: std::ops::RangeInclusive<u32> = 8_000..=192_000;
const MAX_RECORDING_SECONDS: usize = 10 * 60;
const SOUND_FRAME: usize = WHISPER_SAMPLE_RATE as usize / 50;
// A key click is loud in one or two frames, the shortest word in ten or more.
const MIN_SOUND_FRAMES: usize = 5;
// Speech sits above 0.01 even when quiet, a silent room below 0.002.
const MIN_SOUND_RMS: f32 = 0.003;

enum LoadedEngine {
    Whisper(WhisperEngine),
    #[cfg(onnx)]
    Parakeet(Box<ParakeetModel>),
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
    downloads: Arc<Downloads>,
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

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeOptions {
    model: String,
    language: Option<String>,
    use_gpu: bool,
    // None keeps the model loaded until the app quits.
    keep_loaded_minutes: Option<u32>,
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
            download::partial_size(models, spec)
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
    let Ok(client) = download::client() else {
        return failed(DownloadFailure::Connection);
    };
    let downloader = Downloader {
        client,
        models,
        spec,
        waits: &download::RETRY_WAITS,
        free_space: download::free_space,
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
    let engine = Arc::clone(&state.engine);
    blocking(move || {
        let mut slot = engine
            .lock()
            .map_err(|_| AppError::msg("The voice engine crashed. Restart Mood Code."))?;
        if slot.as_ref().is_some_and(|loaded| loaded.model == spec.id) {
            *slot = None;
        }
        drop(slot);
        remove_files(&models, spec)?;
        Ok(info(&models, spec))
    })
    .await
}

fn remove_files(models: &Path, spec: &ModelSpec) -> AppResult<()> {
    let dir = model_dir(models, spec);
    for file in spec.files {
        let path = dir.join(file.name);
        for target in [
            download::checked_path(&path),
            download::part_path(&path),
            path,
        ] {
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

// Files put there by hand or by an older version were never hashed, so the first load does it.
fn check_files(models: &Path, spec: &ModelSpec) -> AppResult<()> {
    let dir = model_dir(models, spec);
    for file in spec.files {
        let path = dir.join(file.name);
        if !download::is_checked(&path, file)? {
            std::fs::remove_file(&path)?;
            return Err(AppError::msg(
                "The speech model's file was damaged and has been deleted. Download the model again.",
            ));
        }
    }
    Ok(())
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
    let generation = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let keep = options.keep_loaded_minutes;
    let text = blocking({
        let engine = Arc::clone(&engine);
        move || transcribe_recording(&engine, &models, spec, &pcm, sample_rate, &options)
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

fn transcribe_recording(
    engine: &Mutex<Option<Loaded>>,
    models: &Path,
    spec: &'static ModelSpec,
    pcm: &str,
    sample_rate: u32,
    options: &TranscribeOptions,
) -> AppResult<String> {
    let samples = resample(
        &decode_pcm(pcm, max_samples(sample_rate)?)?,
        sample_rate,
        WHISPER_SAMPLE_RATE,
    );
    // The models invent words for silence and clicks: Whisper writes "Thank you.", Parakeet a random name.
    if !has_sound(&samples) {
        return Ok(String::new());
    }
    transcribe(engine, models, spec, &samples, options)
}

fn has_sound(samples: &[f32]) -> bool {
    samples
        .chunks(SOUND_FRAME)
        .filter(|frame| {
            let power = frame.iter().map(|sample| sample * sample).sum::<f32>();
            (power / frame.len() as f32).sqrt() >= MIN_SOUND_RMS
        })
        .nth(MIN_SOUND_FRAMES - 1)
        .is_some()
}

fn load(models: &Path, spec: &'static ModelSpec, use_gpu: bool) -> AppResult<Loaded> {
    if !is_installed(models, spec) {
        return Err(AppError::msg("The speech model is not downloaded yet."));
    }
    check_files(models, spec)?;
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
    fn silence_and_clicks_are_not_sent_to_a_model() {
        let tone = |level: f32, len: usize| -> Vec<f32> {
            (0..len)
                .map(|index| if index % 40 < 20 { level } else { -level })
                .collect()
        };
        assert!(!has_sound(&[]));
        assert!(!has_sound(&tone(0.5, 800)));
        assert!(!has_sound(&tone(0.002, 48_000)));
        assert!(has_sound(&tone(0.01, 48_000)));
        let mut click = vec![0.0; 16_000];
        click[8_000..8_016].copy_from_slice(&tone(0.5, 16));
        assert!(!has_sound(&click));
        // The same click across a frame border.
        click[8_000..8_016].fill(0.0);
        click[7_992..8_008].copy_from_slice(&tone(0.5, 16));
        assert!(!has_sound(&click));
        let mut word_after_quiet = vec![0.0; 160_000];
        word_after_quiet.extend(tone(0.05, 3_200));
        assert!(has_sound(&word_after_quiet));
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

    #[cfg(target_os = "macos")]
    fn speech(voice: &str, text: &str) -> Vec<i16> {
        let dir = tempfile::tempdir().unwrap();
        let spoken = dir.path().join("speech.aiff");
        let wav = dir.path().join("speech.wav");
        let run = |command: &mut std::process::Command| {
            assert!(command.status().unwrap().success(), "{command:?}");
        };
        run(std::process::Command::new("say")
            .args(["-v", voice, "-o"])
            .arg(&spoken)
            .arg(text));
        run(std::process::Command::new("afconvert")
            .args(["-f", "WAVE", "-d", "LEI16@16000", "-c", "1"])
            .arg(&spoken)
            .arg(&wav));
        let bytes = std::fs::read(&wav).unwrap();
        let data = bytes.windows(4).position(|name| name == b"data").unwrap() + 8;
        bytes[data..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| i16::from_le_bytes(*pair))
            .collect()
    }

    #[cfg(target_os = "macos")]
    fn normalised(text: &str) -> String {
        text.to_lowercase()
            .split(|letter: char| !letter.is_alphanumeric())
            .filter(|word| !word.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "speaks with the macOS voices"]
    fn short_words_count_as_sound_even_when_quiet() {
        for word in ["yes", "stop"] {
            let spoken: Vec<f32> = speech("Samantha", word)
                .iter()
                .map(|sample| f32::from(*sample) / 32768.0)
                .collect();
            for volume in [1.0, 0.3, 0.1, 0.05] {
                let quiet: Vec<f32> = spoken.iter().map(|sample| sample * volume).collect();
                assert!(has_sound(&quiet), "{word} at {volume}");
            }
        }
    }

    // One wrong word in ten is the model's own accuracy, not a broken install.
    #[cfg(target_os = "macos")]
    fn says(heard: &str, expected: &str) -> bool {
        let (heard, expected) = (normalised(heard), normalised(expected));
        let (heard, expected): (Vec<_>, Vec<_>) =
            (heard.split(' ').collect(), expected.split(' ').collect());
        let wrong = heard.iter().zip(&expected).filter(|(a, b)| a != b).count();
        heard.len() == expected.len() && wrong <= expected.len() / 10
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "needs the models from downloads_every_model"]
    fn transcribes_speech_with_every_installed_model() {
        const ENGLISH: &str = "Please add a button to the settings page and write a test for it.";
        const GERMAN: &str = "Bitte öffne die Einstellungen und ändere die Farbe der Schaltfläche.";
        let models = hand_run_models();
        let english = encode(&speech("Samantha", ENGLISH));
        let german = encode(&speech("Anna", GERMAN));
        let word = encode(&speech("Samantha", "Yes."));
        let click = encode(&vec![0i16; 800]);
        let silence: Vec<i16> = (0..48_000i32)
            .map(|index| ((index * 7919) % 61 - 30) as i16)
            .collect();
        let silence = encode(&silence);
        let mut wrong = Vec::new();
        let installed = MODELS.iter().filter(|spec| is_installed(&models, spec));
        for spec in installed {
            for use_gpu in [true, false] {
                let engine = Mutex::new(None);
                let mut hear = |case: &str, pcm: &str, language: Option<&str>, expected: &str| {
                    let options = TranscribeOptions {
                        model: spec.id.to_owned(),
                        language: language.map(str::to_owned),
                        use_gpu,
                        keep_loaded_minutes: None,
                    };
                    let started = std::time::Instant::now();
                    let heard = transcribe_recording(&engine, &models, spec, pcm, 16_000, &options);
                    let seconds = started.elapsed().as_secs_f32();
                    println!(
                        "{} | gpu {use_gpu} | {case} | {seconds:.2} | {heard:?}",
                        spec.id
                    );
                    if !heard.is_ok_and(|text| says(&text, expected)) {
                        wrong.push(format!("{} gpu {use_gpu} {case}", spec.id));
                    }
                };
                hear("English, first", &english, Some("en"), ENGLISH);
                hear("English, loaded", &english, Some("en"), ENGLISH);
                hear("English, detected", &english, None, ENGLISH);
                hear("one word", &word, Some("en"), "Yes");
                hear("50 ms click", &click, Some("en"), "");
                hear("3 s silence", &silence, Some("en"), "");
                if check_language(spec, Some("de")).is_ok() {
                    hear("German", &german, Some("de"), GERMAN);
                    hear("German, detected", &german, None, GERMAN);
                }
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }
}
