use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use transcribe_rs::SpeechModel as _;
#[cfg(onnx)]
use transcribe_rs::TranscriptionSegment;
#[cfg(onnx)]
use transcribe_rs::onnx::Quantization;
#[cfg(onnx)]
use transcribe_rs::onnx::parakeet::{ParakeetModel, ParakeetParams};
use transcribe_rs::whisper_cpp::{WhisperEngine, WhisperInferenceParams, WhisperLoadParams};

use super::models::{Engine, ModelSpec, is_installed, model_dir};
use super::resample::SAMPLE_RATE;
use crate::error::{AppError, AppResult};
use crate::system::download;

#[derive(Default)]
pub struct Hints {
    // An ISO 639-1 code; None lets the model find out.
    pub language: Option<String>,
    // Only for models that read a text before they listen.
    pub prompt: Option<String>,
}

// 16 kHz mono sound, one after the other. Only `fresh` is new.
#[derive(Clone, Copy)]
pub struct Sound<'a> {
    // Its text is final; a model that knows when a word was said listens to it for the context.
    pub settled: &'a [f32],
    // Its text may still change.
    pub open: &'a [f32],
    pub fresh: &'a [f32],
}

#[derive(Debug, PartialEq, Eq)]
pub struct Heard {
    // `open` and `fresh` as one text.
    pub all: String,
    // Only from a model that knows when a word was said.
    pub fresh: Option<String>,
}

// The only place that knows which library runs the models.
trait SpeechEngine: Send {
    fn transcribe(&mut self, sound: Sound, hints: &Hints) -> AppResult<Heard>;
}

fn not_transcribed(error: transcribe_rs::TranscribeError) -> AppError {
    AppError::msg(format!("Could not transcribe the recording: {error}"))
}

impl SpeechEngine for WhisperEngine {
    fn transcribe(&mut self, sound: Sound, hints: &Hints) -> AppResult<Heard> {
        if let Some(code) = &hints.language
            && !self.capabilities().languages.contains(&code.as_str())
        {
            return Err(AppError::msg(format!(
                "Dictation does not support the language “{code}”."
            )));
        }
        let params = WhisperInferenceParams {
            language: hints.language.clone(),
            initial_prompt: hints.prompt.clone(),
            ..Default::default()
        };
        let heard = self
            .transcribe_with(&[sound.open, sound.fresh].concat(), &params)
            .map_err(not_transcribed)?;
        Ok(Heard {
            all: heard.text,
            fresh: None,
        })
    }
}

#[cfg(onnx)]
impl SpeechEngine for ParakeetModel {
    fn transcribe(&mut self, sound: Sound, _hints: &Hints) -> AppResult<Heard> {
        let all = [sound.settled, sound.open, sound.fresh].concat();
        // The default parameters give one segment for each token.
        let tokens = self
            .transcribe_with(&all, &ParakeetParams::default())
            .map_err(not_transcribed)?
            .segments
            .unwrap_or_default();
        let settled = sound.settled.len();
        Ok(Heard {
            all: said_from(&tokens, settled),
            fresh: Some(said_from(&tokens, settled + sound.open.len())),
        })
    }
}

// Whole words only: the first token of a word starts with a space.
#[cfg(onnx)]
fn said_from(tokens: &[TranscriptionSegment], sample: usize) -> String {
    let start = sample as f32 / SAMPLE_RATE as f32;
    tokens
        .iter()
        .skip_while(|token| sample > 0 && (token.start < start || !token.text.starts_with(' ')))
        .map(|token| token.text.as_str())
        .collect()
}

fn load(
    models: &Path,
    spec: &'static ModelSpec,
    use_gpu: bool,
) -> AppResult<Box<dyn SpeechEngine>> {
    if !is_installed(models, spec) {
        return Err(AppError::msg("The speech model is not downloaded yet."));
    }
    check_files(models, spec)?;
    let failed = |error: transcribe_rs::TranscribeError| {
        AppError::msg(format!("Could not load the speech model: {error}"))
    };
    let dir = model_dir(models, spec);
    match spec.engine {
        Engine::Whisper => {
            let file = spec
                .files
                .first()
                .ok_or_else(|| AppError::msg("The speech model has no files."))?;
            let params = WhisperLoadParams {
                use_gpu,
                ..Default::default()
            };
            Ok(Box::new(
                WhisperEngine::load_with_params(&dir.join(file.name), params).map_err(failed)?,
            ))
        }
        #[cfg(onnx)]
        Engine::Parakeet => Ok(Box::new(
            ParakeetModel::load(&dir, &Quantization::Int8).map_err(failed)?,
        )),
        #[cfg(not(onnx))]
        Engine::Parakeet => Err(AppError::msg(
            "Parakeet models aren't available on Intel Macs.",
        )),
    }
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

struct Loaded {
    model: &'static str,
    use_gpu: bool,
    engine: Box<dyn SpeechEngine>,
}

#[derive(Clone)]
pub struct Choice {
    pub models: PathBuf,
    pub spec: &'static ModelSpec,
    pub use_gpu: bool,
}

#[derive(Clone, Default)]
pub struct Engines {
    loaded: Arc<Mutex<Option<Loaded>>>,
    // Bumped on every use, so an unload timer from an earlier one does nothing.
    uses: Arc<AtomicU64>,
}

impl Engines {
    fn slot(&self) -> AppResult<MutexGuard<'_, Option<Loaded>>> {
        self.loaded
            .lock()
            .map_err(|_| AppError::msg("The voice engine crashed. Restart Mood Code."))
    }

    fn with<T>(
        &self,
        choice: &Choice,
        run: impl FnOnce(&mut dyn SpeechEngine) -> AppResult<T>,
    ) -> AppResult<T> {
        self.uses.fetch_add(1, Ordering::SeqCst);
        let mut slot = self.slot()?;
        let is_current = slot.as_ref().is_some_and(|loaded| {
            loaded.model == choice.spec.id && loaded.use_gpu == choice.use_gpu
        });
        if !is_current {
            // The old model goes first: two at once may not fit in memory.
            *slot = None;
            *slot = Some(Loaded {
                model: choice.spec.id,
                use_gpu: choice.use_gpu,
                engine: load(&choice.models, choice.spec, choice.use_gpu)?,
            });
        }
        let loaded = slot
            .as_mut()
            .ok_or_else(|| AppError::msg("The speech model did not load."))?;
        run(loaded.engine.as_mut())
    }

    pub fn prepare(&self, choice: &Choice) -> AppResult<()> {
        self.with(choice, |_| Ok(()))
    }

    pub fn transcribe(&self, choice: &Choice, sound: Sound, hints: &Hints) -> AppResult<Heard> {
        self.with(choice, |engine| engine.transcribe(sound, hints))
    }

    pub fn unload_after(&self, minutes: u32) {
        let engines = self.clone();
        let uses = self.uses.load(Ordering::SeqCst);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(u64::from(minutes) * 60)).await;
            if engines.uses.load(Ordering::SeqCst) == uses
                && let Ok(mut slot) = engines.loaded.lock()
            {
                *slot = None;
            }
        });
    }

    pub fn forget(&self, spec: &ModelSpec) -> AppResult<()> {
        let mut slot = self.slot()?;
        if slot.as_ref().is_some_and(|loaded| loaded.model == spec.id) {
            *slot = None;
        }
        Ok(())
    }
}

#[cfg(all(test, onnx))]
mod tests {
    use super::*;

    #[test]
    fn words_said_before_are_left_out_whole() {
        let token = |start: f32, text: &str| TranscriptionSegment {
            start,
            end: start + 0.1,
            text: text.to_owned(),
        };
        let tokens = [
            token(0.2, " Open"),
            token(0.9, " the"),
            // The end of a word that began before the cut.
            token(1.1, "me"),
            token(1.2, "."),
            token(1.8, " Close"),
            token(1.9, "d"),
        ];
        assert_eq!(said_from(&tokens, 0), " Open theme. Closed");
        assert_eq!(said_from(&tokens, 16_000), " Closed");
        assert_eq!(said_from(&tokens, 48_000), "");
        assert_eq!(said_from(&[token(0.0, "Yes")], 0), "Yes");
    }
}
