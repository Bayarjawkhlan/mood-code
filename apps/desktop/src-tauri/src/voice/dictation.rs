use std::ops::Range;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use unicode_normalization::char::is_combining_mark;

use super::engine::{Choice, Engines, Heard, Hints, Sound};
use super::microphone::{self, Microphone, Refusal};
use super::models::{ModelSpec, is_installed, spec};
use super::resample::{Downsampler, SAMPLE_RATE};
use super::speech::{Splitter, detector, has_sound, rms};
use super::text::{Dictionary, Term, without_fillers};
use crate::error::{AppError, AppResult};
use crate::music::{Hold, Music};
use crate::system::permissions;

const LONGEST_TEST_SECONDS: usize = 15;
const LONGEST_RECORDING: usize = 10 * 60 * SAMPLE_RATE as usize;
// People let go of the key while the last word is still in the air.
const TAIL: usize = SAMPLE_RATE as usize / 4;
const TAIL_WAIT: Duration = Duration::from_millis(400);
// Some systems just stop sending sound when a microphone is unplugged. Bluetooth takes up to 2 s to start.
const STALLED: Duration = Duration::from_secs(5);
// Speech sits around 0.05 to 0.3; the gain spreads it over a 0 to 1 meter.
const LEVEL_GAIN: f32 = 4.0;
const LONGEST_STRETCH: usize = 29 * SAMPLE_RATE as usize;
const CONTEXT: usize = 8 * SAMPLE_RATE as usize;
const MIN_PEAK: f32 = 0.0005;
const MIN_LENGTH: usize = SAMPLE_RATE as usize / 2;

pub enum Input {
    Sound(Vec<f32>),
    Lost,
    Stop,
    Cancel,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictationOptions {
    microphone: String,
    silence_seconds: Option<u32>,
    model: String,
    language: Option<String>,
    use_gpu: bool,
    // None keeps the model loaded until the app quits.
    keep_loaded_minutes: Option<u32>,
    remove_fillers: bool,
    terms: Vec<Term>,
    projects: Vec<String>,
}

impl DictationOptions {
    pub fn model(&self) -> &str {
        &self.model
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Outcome {
    Text,
    TooShort,
    NoSound,
    NoSpeech,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DictationEvent {
    // Comes before the microphone opens, so that `stop` and `cancel` work from the start.
    Starting {
        id: u64,
    },
    Level {
        level: f32,
    },
    // `revised` takes the place of everything since the last piece without one, this piece included.
    Piece {
        text: String,
        revised: Option<String>,
    },
    // The microphone is off; the last pieces are still on their way.
    Stopped,
    Finished {
        outcome: Outcome,
    },
    Failed {
        message: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RecordingStart {
    // `fell_back`: the chosen microphone is gone and the system's default records.
    Recording { id: u64, fell_back: bool },
    Refused { reason: Refusal },
    // Stopped or cancelled before the microphone was open.
    Ended,
}

pub type Report = Arc<dyn Fn(DictationEvent) + Send + Sync>;

struct Session {
    id: u64,
    owner: Option<String>,
    is_test: bool,
    is_open: bool,
    is_recording: bool,
    inputs: Sender<Input>,
    is_cancelled: Arc<AtomicBool>,
    quiet: Option<Hold>,
}

impl Session {
    // Without an open microphone there is nothing to write down.
    fn stop(&mut self) {
        if self.is_open {
            let _ = self.inputs.send(Input::Stop);
        } else {
            self.cancel();
        }
    }

    fn cancel(&mut self) {
        self.is_recording = false;
        self.quiet = None;
        self.is_cancelled.store(true, Ordering::SeqCst);
        let _ = self.inputs.send(Input::Cancel);
    }
}

struct Begun {
    id: u64,
    sender: Sender<Input>,
    inputs: Receiver<Input>,
    is_cancelled: Arc<AtomicBool>,
}

// Every dictation from the first sound to the last word. At most one of them records.
#[derive(Clone, Default)]
pub struct Dictations {
    sessions: Arc<Mutex<Vec<Session>>>,
    next: Arc<AtomicU64>,
    music: Music,
}

impl Dictations {
    pub fn new(music: Music) -> Self {
        Self {
            music,
            ..Self::default()
        }
    }

    fn change<T>(&self, change: impl FnOnce(&mut Vec<Session>) -> T) -> T {
        let mut sessions = self
            .sessions
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        change(&mut sessions)
    }

    fn begin(&self, owner: Option<&str>, is_test: bool) -> Option<Begun> {
        self.change(|sessions| {
            if let Some(recording) = sessions.iter_mut().find(|session| session.is_recording) {
                if !recording.is_test {
                    return None;
                }
                recording.cancel();
            }
            let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
            let (sender, inputs) = mpsc::channel();
            let is_cancelled = Arc::new(AtomicBool::new(false));
            sessions.push(Session {
                id,
                owner: owner.map(str::to_owned),
                is_test,
                is_open: false,
                is_recording: true,
                inputs: sender.clone(),
                is_cancelled: Arc::clone(&is_cancelled),
                quiet: Some(self.music.hold()),
            });
            Some(Begun {
                id,
                sender,
                inputs,
                is_cancelled,
            })
        })
    }

    fn recorded(&self, id: u64) {
        self.change(|sessions| {
            for session in sessions.iter_mut().filter(|session| session.id == id) {
                session.is_recording = false;
                session.quiet = None;
            }
        });
    }

    fn end(&self, id: u64) {
        self.change(|sessions| sessions.retain(|session| session.id != id));
    }

    fn is_wanted(&self, id: u64) -> bool {
        self.change(|sessions| {
            sessions
                .iter()
                .any(|session| session.id == id && !session.is_cancelled.load(Ordering::SeqCst))
        })
    }

    fn opened(&self, id: u64) -> bool {
        self.change(|sessions| {
            let session = sessions
                .iter_mut()
                .find(|session| session.id == id && !session.is_cancelled.load(Ordering::SeqCst));
            session.map(|session| session.is_open = true).is_some()
        })
    }

    pub fn stop(&self, id: u64) {
        self.change(|sessions| {
            for session in sessions.iter_mut().filter(|session| session.id == id) {
                session.stop();
            }
        });
    }

    pub fn cancel(&self, id: u64) {
        self.change(|sessions| {
            for session in sessions.iter_mut().filter(|session| session.id == id) {
                session.cancel();
            }
        });
    }

    pub fn stop_owned_by(&self, owner: &str) {
        self.change(|sessions| owned(sessions, owner).for_each(Session::stop));
    }

    pub fn cancel_owned_by(&self, owner: &str) {
        self.change(|sessions| owned(sessions, owner).for_each(Session::cancel));
    }
}

fn owned<'a>(sessions: &'a mut [Session], owner: &'a str) -> impl Iterator<Item = &'a mut Session> {
    sessions
        .iter_mut()
        .filter(move |session| session.owner.as_deref() == Some(owner))
}

struct Meter<'a> {
    waiting: Vec<f32>,
    step: usize,
    report: &'a dyn Fn(f32),
}

impl<'a> Meter<'a> {
    fn new(sample_rate: u32, report: &'a dyn Fn(f32)) -> Self {
        Self {
            waiting: Vec::new(),
            step: sample_rate as usize / 10,
            report,
        }
    }

    fn push(&mut self, samples: &[f32]) {
        self.waiting.extend_from_slice(samples);
        if self.waiting.len() >= self.step {
            (self.report)((rms(&self.waiting) * LEVEL_GAIN).min(1.0));
            self.waiting.clear();
        }
    }
}

#[derive(Debug, Default)]
struct Recorded {
    samples: usize,
    peak: f32,
}

struct Listener<'a> {
    downsampler: Downsampler,
    splitter: Splitter,
    longest: usize,
    silence_seconds: Option<u32>,
    meter: Meter<'a>,
    on_piece: &'a dyn Fn(Vec<f32>),
    recorded: Recorded,
}

impl Listener<'_> {
    fn take(&mut self, samples: &[f32]) {
        self.recorded.samples += samples.len();
        self.recorded.peak = samples
            .iter()
            .fold(self.recorded.peak, |peak, sample| peak.max(sample.abs()));
        self.meter.push(samples);
        for piece in self.splitter.push(samples) {
            (self.on_piece)(piece);
        }
    }

    fn is_over(&self) -> bool {
        let quiet = self.splitter.quiet_milliseconds();
        self.recorded.samples >= self.longest
            || self
                .silence_seconds
                .is_some_and(|seconds| quiet >= seconds as usize * 1000)
    }

    fn run(mut self, inputs: &Receiver<Input>) -> AppResult<Recorded> {
        let mut tail: Option<usize> = None;
        loop {
            let wait = if tail.is_some() { TAIL_WAIT } else { STALLED };
            match inputs.recv_timeout(wait) {
                Ok(Input::Sound(samples)) => {
                    let mut samples = self.downsampler.push(&samples)?;
                    if let Some(left) = &mut tail {
                        samples.truncate(*left);
                        *left -= samples.len();
                    }
                    self.take(&samples);
                    if tail == Some(0) || self.is_over() {
                        break;
                    }
                }
                Ok(Input::Stop) => tail = tail.or(Some(TAIL)),
                Ok(Input::Cancel) => return Ok(self.recorded),
                Ok(Input::Lost) | Err(_) => break,
            }
        }
        if tail != Some(0) {
            let rest = self.downsampler.finish()?;
            self.take(&rest);
        }
        for piece in self.splitter.finish() {
            (self.on_piece)(piece);
        }
        Ok(self.recorded)
    }
}

struct Writer {
    engines: Engines,
    choice: Choice,
    hints: Hints,
    dictionary: Dictionary,
    remove_fillers: bool,
}

impl Writer {
    fn new(engines: Engines, choice: Choice, options: &DictationOptions) -> Self {
        let dictionary = Dictionary::new(&options.terms, &options.projects);
        Self {
            engines,
            hints: Hints {
                language: options
                    .language
                    .clone()
                    .or_else(|| only_language(choice.spec)),
                prompt: dictionary.prompt(),
            },
            choice,
            dictionary,
            remove_fillers: options.remove_fillers,
        }
    }

    fn clean(&self, text: &str) -> String {
        let language = self.hints.language.as_deref();
        let text = if self.remove_fillers {
            without_fillers(text, language)
        } else {
            text.trim().to_owned()
        };
        self.dictionary.correct(&text, language)
    }

    fn run(
        &self,
        pieces: &Receiver<Vec<f32>>,
        is_cancelled: &AtomicBool,
        report: &dyn Fn(DictationEvent),
    ) -> AppResult<bool> {
        self.engines.prepare(&self.choice)?;
        let mut stretch = Stretch::default();
        let mut has_text = false;
        let mut next = None;
        while let Some(piece) = next.take().or_else(|| pieces.recv().ok()) {
            if is_cancelled.load(Ordering::SeqCst) {
                break;
            }
            let (piece, rest) = with_waiting(piece, pieces);
            next = rest;
            // The models invent words for silence and clicks: Whisper writes "Thank you.", Parakeet a random name.
            if !has_sound(&piece) {
                continue;
            }
            stretch.make_room(piece.len());
            let sound = Sound {
                settled: &stretch.settled,
                open: &stretch.open,
                fresh: &piece,
            };
            let heard = self.engines.transcribe(&self.choice, sound, &self.hints)?;
            stretch.open.extend(piece);
            if let Some(event) = stretch.event(&heard, |text| self.clean(text))
                && !is_cancelled.load(Ordering::SeqCst)
            {
                has_text = true;
                report(event);
            }
        }
        Ok(has_text)
    }
}

// A model slower than the speaker takes everything that waits at once, so the text never falls far behind.
fn with_waiting(mut piece: Vec<f32>, pieces: &Receiver<Vec<f32>>) -> (Vec<f32>, Option<Vec<f32>>) {
    while let Ok(next) = pieces.try_recv() {
        if piece.len() + next.len() > LONGEST_STRETCH {
            return (piece, Some(next));
        }
        piece.extend(next);
    }
    (piece, None)
}

// Pieces cut in the middle of a sentence are heard again together with the next ones, so a pause to think costs no words.
#[derive(Default)]
struct Stretch {
    settled: Vec<f32>,
    open: Vec<f32>,
    text: String,
}

impl Stretch {
    fn make_room(&mut self, len: usize) {
        if self.open.is_empty() || self.open.len() + len <= LONGEST_STRETCH {
            return;
        }
        let context = self.open.len().saturating_sub(CONTEXT);
        self.settled = self.open.split_off(context);
        self.open.clear();
        self.text.clear();
    }

    fn event(&mut self, heard: &Heard, clean: impl Fn(&str) -> String) -> Option<DictationEvent> {
        let all = clean(&heard.all);
        if all.is_empty() {
            return None;
        }
        let before = std::mem::replace(&mut self.text, all.clone());
        if before.is_empty() {
            return Some(DictationEvent::Piece {
                text: all,
                revised: None,
            });
        }
        let text = heard
            .fresh
            .as_deref()
            .map_or_else(|| added(&before, &all), clean);
        Some(DictationEvent::Piece {
            text,
            revised: Some(all),
        })
    }
}

// The words of `all` that come after what `before` already said.
fn added(before: &str, all: &str) -> String {
    let (old, new) = (words(before), words(all));
    let key = |words: &[Range<usize>], text: &str| -> Vec<String> {
        words
            .iter()
            .map(|word| {
                text[word.clone()]
                    .trim_matches(|c: char| !c.is_alphanumeric())
                    .to_lowercase()
            })
            .collect()
    };
    let same = similar::capture_diff_slices(
        similar::Algorithm::Myers,
        &key(&old, before),
        &key(&new, all),
    )
    .into_iter()
    .rev()
    .find_map(|change| match change {
        similar::DiffOp::Equal {
            old_index,
            new_index,
            len,
        } => Some((old_index + len, new_index + len)),
        _ => None,
    });
    // Words after the last one that stayed the same were heard differently, but were said before.
    let (old_end, new_end) = same.unwrap_or_default();
    new.get(new_end + old.len() - old_end)
        .map(|first| all[first.start..].trim_end().to_owned())
        .unwrap_or_default()
}

// Chinese, Japanese, Thai and their neighbours put no spaces between words, so there every letter counts as one.
pub fn is_unspaced(letter: char) -> bool {
    matches!(letter,
        '\u{e00}'..='\u{eff}' | '\u{1000}'..='\u{109f}' | '\u{1780}'..='\u{17ff}'
        | '\u{3000}'..='\u{30ff}' | '\u{31f0}'..='\u{31ff}' | '\u{3400}'..='\u{4dbf}'
        | '\u{4e00}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{ff00}'..='\u{ffef}'
        | '\u{20000}'..='\u{3ffff}')
}

fn words(text: &str) -> Vec<Range<usize>> {
    let mut words: Vec<Range<usize>> = Vec::new();
    let mut is_open = false;
    for (at, letter) in text.char_indices() {
        let end = at + letter.len_utf8();
        if letter.is_whitespace() {
            is_open = false;
            continue;
        }
        let is_whole = is_unspaced(letter);
        match words.last_mut() {
            // A vowel sign belongs to the letter before it.
            Some(word) if word.end == at && is_combining_mark(letter) => word.end = end,
            Some(word) if is_open && !is_whole => word.end = end,
            _ => words.push(at..end),
        }
        is_open = !is_whole;
    }
    words
}

fn outcome(has_text: bool, recorded: &Recorded) -> Outcome {
    if has_text {
        Outcome::Text
    } else if recorded.samples < MIN_LENGTH {
        Outcome::TooShort
    } else if recorded.peak < MIN_PEAK {
        Outcome::NoSound
    } else {
        Outcome::NoSpeech
    }
}

struct Job {
    id: u64,
    inputs: Receiver<Input>,
    sender: Sender<Input>,
    is_cancelled: Arc<AtomicBool>,
    sample_rate: u32,
    silence_seconds: Option<u32>,
    writer: Writer,
    report: Report,
    dictations: Dictations,
}

impl Job {
    // `source` is whatever keeps the sound coming; dropping it turns the microphone off.
    fn run<S>(self, source: S) {
        let (piece_sender, pieces) = mpsc::channel();
        let report = |event| {
            if !self.is_cancelled.load(Ordering::SeqCst) {
                (self.report)(event);
            }
        };
        let (recorded, written) = std::thread::scope(|scope| {
            let report = &report;
            let sender = self.sender.clone();
            let is_cancelled = Arc::clone(&self.is_cancelled);
            let writer = &self.writer;
            let writing = scope.spawn(move || {
                let written = writer.run(&pieces, &is_cancelled, report);
                if written.is_err() {
                    let _ = sender.send(Input::Cancel);
                }
                written
            });
            let recorded = Downsampler::new(self.sample_rate).and_then(|downsampler| {
                Listener {
                    downsampler,
                    splitter: Splitter::new(detector()),
                    longest: LONGEST_RECORDING,
                    silence_seconds: self.silence_seconds,
                    meter: Meter::new(SAMPLE_RATE, &|level| {
                        report(DictationEvent::Level { level })
                    }),
                    on_piece: &|piece| {
                        let _ = piece_sender.send(piece);
                    },
                    recorded: Recorded::default(),
                }
                .run(&self.inputs)
            });
            drop(source);
            self.dictations.recorded(self.id);
            report(DictationEvent::Stopped);
            drop(piece_sender);
            let written = writing
                .join()
                .unwrap_or_else(|_| Err(AppError::msg("The voice engine crashed.")));
            (recorded, written)
        });
        self.dictations.end(self.id);
        report(match (recorded, written) {
            (Ok(recorded), Ok(has_text)) => DictationEvent::Finished {
                outcome: outcome(has_text, &recorded),
            },
            (Err(error), _) | (_, Err(error)) => DictationEvent::Failed {
                message: error.to_string(),
            },
        });
    }
}

fn only_language(spec: &ModelSpec) -> Option<String> {
    match spec.languages {
        Some([only]) => Some((*only).to_owned()),
        _ => None,
    }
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

pub struct Setup {
    pub models: PathBuf,
    pub engines: Engines,
    pub dictations: Dictations,
}

impl Setup {
    pub async fn start(
        self,
        options: DictationOptions,
        owner: Option<&str>,
        report: Report,
    ) -> AppResult<RecordingStart> {
        let spec = spec(&options.model)?;
        check_language(spec, options.language.as_deref())?;
        if !is_installed(&self.models, spec) {
            return Err(AppError::msg("The speech model is not downloaded yet."));
        }
        let choice = Choice {
            models: self.models,
            spec,
            use_gpu: options.use_gpu,
        };
        let (engines, dictations) = (self.engines, self.dictations);
        let starting = Arc::clone(&report);
        record(
            &dictations.clone(),
            owner,
            false,
            options.microphone.clone(),
            |id| starting(DictationEvent::Starting { id }),
            move |begun, microphone| {
                let keep = options.keep_loaded_minutes;
                Job {
                    id: begun.id,
                    inputs: begun.inputs,
                    sender: begun.sender,
                    is_cancelled: begun.is_cancelled,
                    sample_rate: microphone.sample_rate,
                    silence_seconds: options.silence_seconds,
                    writer: Writer::new(engines.clone(), choice, &options),
                    report,
                    dictations,
                }
                .run(microphone);
                if let Some(minutes) = keep {
                    engines.unload_after(minutes);
                }
            },
        )
        .await
    }
}

pub async fn test_microphone(
    dictations: Dictations,
    microphone: String,
    owner: Option<&str>,
    on_level: impl Fn(f32) + Send + 'static,
) -> AppResult<RecordingStart> {
    record(
        &dictations.clone(),
        owner,
        true,
        microphone,
        |_| {},
        move |begun, microphone| {
            measure(&begun.inputs, microphone.sample_rate, &on_level);
            drop(microphone);
            dictations.end(begun.id);
        },
    )
    .await
}

fn measure(inputs: &Receiver<Input>, sample_rate: u32, on_level: &dyn Fn(f32)) {
    let mut meter = Meter::new(sample_rate, on_level);
    let mut left = sample_rate as usize * LONGEST_TEST_SECONDS;
    while left > 0
        && let Ok(Input::Sound(samples)) = inputs.recv_timeout(STALLED)
    {
        left = left.saturating_sub(samples.len());
        meter.push(&samples);
    }
}

async fn record(
    dictations: &Dictations,
    owner: Option<&str>,
    is_test: bool,
    wanted: String,
    starting: impl FnOnce(u64),
    run: impl FnOnce(Begun, Microphone) + Send + 'static,
) -> AppResult<RecordingStart> {
    let refused = |reason| Ok(RecordingStart::Refused { reason });
    let Some(begun) = dictations.begin(owner, is_test) else {
        return refused(Refusal::AlreadyRecording);
    };
    let id = begun.id;
    starting(id);
    // macOS records silence, without an error, for an app that may not use the microphone.
    if !permissions::allow_microphone().await {
        dictations.end(id);
        return refused(Refusal::NotAllowed);
    }
    // macOS can ask for minutes, and the key was let go of long ago.
    if !dictations.is_wanted(id) {
        dictations.end(id);
        return Ok(RecordingStart::Ended);
    }
    let (answer, opened) = tokio::sync::oneshot::channel();
    let sessions = dictations.clone();
    std::thread::Builder::new()
        .name("dictation".to_owned())
        .spawn(move || {
            let microphone = match microphone::open(&wanted, &begun.sender) {
                Ok(microphone) => microphone,
                Err(reason) => {
                    sessions.end(id);
                    let _ = answer.send(RecordingStart::Refused { reason });
                    return;
                }
            };
            if !sessions.opened(id) {
                drop(microphone);
                sessions.end(id);
                let _ = answer.send(RecordingStart::Ended);
                return;
            }
            let fell_back = microphone.fell_back;
            let _ = answer.send(RecordingStart::Recording { id, fell_back });
            run(begun, microphone);
        })
        .inspect_err(|_| dictations.end(id))?;
    opened.await.or_else(|_| {
        dictations.end(id);
        refused(Refusal::MicrophoneBusy)
    })
}

#[cfg(test)]
mod tests {
    use super::super::speech::Level;
    use super::*;

    #[test]
    fn an_english_only_model_hears_english() {
        assert_eq!(
            only_language(spec("parakeet-tdt-v2").unwrap()),
            Some("en".to_owned())
        );
        assert_eq!(only_language(spec("parakeet-tdt-v3").unwrap()), None);
        assert_eq!(only_language(spec("whisper-small").unwrap()), None);
    }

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

    fn tone(level: f32, milliseconds: usize) -> Vec<f32> {
        (0..milliseconds * 48)
            .map(|index| if index % 120 < 60 { level } else { -level })
            .collect()
    }

    // Plays 48 kHz sound in the blocks a microphone sends, then what else happened.
    fn heard(
        sound: &[f32],
        then: Vec<Input>,
        silence_seconds: Option<u32>,
    ) -> (Recorded, Vec<usize>) {
        let (sender, inputs) = mpsc::channel();
        for block in sound.chunks(480) {
            sender.send(Input::Sound(block.to_vec())).unwrap();
        }
        for input in then {
            sender.send(input).unwrap();
        }
        drop(sender);
        let pieces = Mutex::new(Vec::new());
        let recorded = Listener {
            downsampler: Downsampler::new(48_000).unwrap(),
            splitter: Splitter::new(Box::new(Level::default())),
            longest: 60 * 16_000,
            silence_seconds,
            meter: Meter::new(SAMPLE_RATE, &|_| {}),
            on_piece: &|piece| pieces.lock().unwrap().push(piece.len()),
            recorded: Recorded::default(),
        }
        .run(&inputs)
        .unwrap();
        (recorded, pieces.into_inner().unwrap())
    }

    #[test]
    fn a_quarter_of_a_second_after_the_stop_is_kept() {
        let mut then = vec![Input::Stop];
        then.extend(
            tone(0.1, 1_000)
                .chunks(480)
                .map(|b| Input::Sound(b.to_vec())),
        );
        let (recorded, pieces) = heard(&tone(0.1, 2_000), then, None);
        let extra = recorded.samples as i64 - 2 * 16_000;
        assert!((3_500..=4_000).contains(&extra), "{extra}");
        assert_eq!(pieces.len(), 1);
    }

    #[test]
    fn an_unplugged_microphone_keeps_what_was_said() {
        let (recorded, pieces) = heard(&tone(0.1, 2_000), vec![Input::Lost], None);
        assert!(recorded.samples >= 31_900);
        assert_eq!(pieces.len(), 1);
    }

    #[test]
    fn a_cancel_drops_what_was_not_written_yet() {
        let (_, pieces) = heard(&tone(0.1, 2_000), vec![Input::Cancel], None);
        assert!(pieces.is_empty());
    }

    #[test]
    fn silence_ends_a_recording_after_the_chosen_time() {
        let sound = [tone(0.1, 1_000), tone(0.0, 20_000), tone(0.1, 1_000)].concat();
        let (recorded, pieces) = heard(&sound, vec![], Some(10));
        assert!((170_000..190_000).contains(&recorded.samples));
        assert_eq!(pieces.len(), 1);
        assert_eq!(heard(&sound, vec![], None).1.len(), 2);
    }

    #[test]
    fn a_recording_ends_at_the_limit() {
        let (recorded, pieces) = heard(&tone(0.1, 65_000), vec![], None);
        assert!((960_000..961_000).contains(&recorded.samples));
        assert_eq!(pieces.iter().sum::<usize>(), recorded.samples);
    }

    #[test]
    fn one_recording_at_a_time_across_windows() {
        let dictations = Dictations::default();
        let first = dictations.begin(Some("main"), false).unwrap();
        assert!(dictations.begin(Some("ide-1"), false).is_none());
        assert!(dictations.begin(Some("ide-1"), true).is_none());
        dictations.recorded(first.id);
        // The first one is still being written while the second records.
        let second = dictations.begin(Some("ide-1"), false).unwrap();
        dictations.cancel(first.id);
        assert!(first.is_cancelled.load(Ordering::SeqCst));
        assert!(!second.is_cancelled.load(Ordering::SeqCst));
        dictations.cancel_owned_by("ide-1");
        assert!(second.is_cancelled.load(Ordering::SeqCst));
        assert!(matches!(second.inputs.try_recv(), Ok(Input::Cancel)));
        assert!(dictations.begin(None, false).is_some());
    }

    #[test]
    fn a_dictation_ends_a_microphone_test() {
        let dictations = Dictations::default();
        let test = dictations.begin(Some("main"), true).unwrap();
        assert!(dictations.begin(None, false).is_some());
        assert!(test.is_cancelled.load(Ordering::SeqCst));
    }

    #[test]
    fn stop_before_the_microphone_opened_ends_the_dictation() {
        let dictations = Dictations::default();
        for end in [Dictations::stop, Dictations::cancel] {
            let begun = dictations.begin(None, false).unwrap();
            assert!(dictations.is_wanted(begun.id));
            end(&dictations, begun.id);
            assert!(!dictations.is_wanted(begun.id));
            // The microphone may be opening at this moment.
            assert!(!dictations.opened(begun.id));
        }
        let begun = dictations.begin(None, false).unwrap();
        assert!(dictations.opened(begun.id));
        dictations.stop(begun.id);
        assert!(matches!(begun.inputs.try_recv(), Ok(Input::Stop)));
        assert!(!begun.is_cancelled.load(Ordering::SeqCst));
    }

    #[test]
    fn a_closing_window_stops_only_its_own_dictation() {
        let dictations = Dictations::default();
        let main = dictations.begin(Some("main"), false).unwrap();
        dictations.opened(main.id);
        dictations.stop_owned_by("main");
        assert!(matches!(main.inputs.try_recv(), Ok(Input::Stop)));
        assert!(!main.is_cancelled.load(Ordering::SeqCst));
        dictations.recorded(main.id);
        let anywhere = dictations.begin(None, false).unwrap();
        dictations.opened(anywhere.id);
        dictations.stop_owned_by("main");
        assert!(anywhere.inputs.try_recv().is_err());
    }

    #[test]
    fn a_microphone_test_ends_after_15_seconds() {
        let (sender, inputs) = mpsc::channel();
        for _ in 0..20 {
            sender.send(Input::Sound(vec![0.1; 8_000])).unwrap();
        }
        measure(&inputs, 8_000, &|_| {});
        assert_eq!(inputs.try_iter().count(), 5);
    }

    #[test]
    fn a_dictation_without_text_says_why() {
        let recorded = |samples, peak| Recorded { samples, peak };
        assert_eq!(outcome(true, &recorded(10, 0.0)), Outcome::Text);
        assert_eq!(outcome(false, &recorded(4_000, 0.0)), Outcome::TooShort);
        assert_eq!(outcome(false, &recorded(40_000, 0.0)), Outcome::NoSound);
        assert_eq!(outcome(false, &recorded(40_000, 0.2)), Outcome::NoSpeech);
    }

    #[test]
    fn waiting_pieces_are_taken_together_up_to_the_limit() {
        let (sender, pieces) = mpsc::channel();
        for seconds in [10, 5, 20, 1] {
            sender.send(vec![0.0; seconds * 16_000]).unwrap();
        }
        let (piece, rest) = with_waiting(vec![0.0; 16_000], &pieces);
        assert_eq!(piece.len(), 16 * 16_000);
        let (piece, rest) = with_waiting(rest.unwrap(), &pieces);
        assert_eq!((piece.len(), rest), (21 * 16_000, None));
    }

    #[test]
    fn added_words_are_found_without_times() {
        for (before, all, new) in [
            ("Open the", "Open the file.", "file."),
            ("Open the.", "Open the file.", "file."),
            (
                "I like the code soup",
                "I like the cold soup, with dill",
                "with dill",
            ),
            ("Open the fire", "Open the file now", "now"),
            ("yes yes", "Yes, yes. Yes.", "Yes."),
            ("one two three", "one two", ""),
            ("something else", "a new text here", "text here"),
            (
                "今天天气很好。",
                "今天天气很好,我们去公园。",
                "我们去公园。",
            ),
            (
                "ファイルを開いて",
                "ファイルを開いて、閉じて。",
                "、閉じて。",
            ),
            ("เปิดไฟล์นี้", "เปิดไฟล์นี้แล้วปิด", "แล้วปิด"),
            (
                "打开 README 文件",
                "打开 README 文件 and close it",
                "and close it",
            ),
        ] {
            assert_eq!(added(before, all), new, "{before} / {all}");
        }
    }

    #[test]
    fn a_stretch_is_revised_until_it_is_full() {
        let clean = |text: &str| text.trim().to_owned();
        let heard = |fresh: Option<&str>, all: &str| Heard {
            fresh: fresh.map(str::to_owned),
            all: all.to_owned(),
        };
        let piece = |text: &str, revised: Option<&str>| {
            Some(DictationEvent::Piece {
                text: text.to_owned(),
                revised: revised.map(str::to_owned),
            })
        };
        let mut stretch = Stretch::default();
        stretch.make_room(16_000);
        assert_eq!(stretch.event(&heard(Some(" "), " "), clean), None);
        stretch.open.extend(vec![0.0; 16_000]);
        // Nothing was written yet, so there is nothing to revise.
        let event = stretch.event(&heard(Some(" b"), " a b"), clean);
        assert_eq!(event, piece("a b", None));
        let event = stretch.event(&heard(Some(" c"), " a b c"), clean);
        assert_eq!(event, piece("c", Some("a b c")));
        stretch.open.resize(LONGEST_STRETCH - 100, 0.0);
        stretch.make_room(100);
        assert!(stretch.settled.is_empty());
        stretch.make_room(101);
        assert_eq!((stretch.settled.len(), stretch.open.len()), (CONTEXT, 0));
        assert_eq!(stretch.event(&heard(None, " d"), clean), piece("d", None));
    }

    #[test]
    fn events_have_the_shape_the_web_view_reads() {
        let start = RecordingStart::Recording {
            id: 3,
            fell_back: true,
        };
        assert_eq!(
            serde_json::to_string(&start).unwrap(),
            r#"{"type":"recording","id":3,"fellBack":true}"#
        );
        let refused = RecordingStart::Refused {
            reason: Refusal::AlreadyRecording,
        };
        assert_eq!(
            serde_json::to_string(&refused).unwrap(),
            r#"{"type":"refused","reason":"alreadyRecording"}"#
        );
        let finished = DictationEvent::Finished {
            outcome: Outcome::NoSpeech,
        };
        assert_eq!(
            serde_json::to_string(&finished).unwrap(),
            r#"{"type":"finished","outcome":"noSpeech"}"#
        );
    }

    // The tests below run by hand. The models stay in this folder between runs, they are 3.6 GB.
    fn hand_run_models() -> PathBuf {
        std::env::var_os("MOOD_CODE_VOICE_TEST_DIR").map_or_else(
            || std::env::temp_dir().join("mood-code-voice-test"),
            PathBuf::from,
        )
    }

    fn options(spec: &ModelSpec, language: Option<&str>, use_gpu: bool) -> DictationOptions {
        DictationOptions {
            microphone: String::new(),
            silence_seconds: None,
            model: spec.id.to_owned(),
            language: language.map(str::to_owned),
            use_gpu,
            keep_loaded_minutes: None,
            remove_fillers: true,
            terms: Vec::new(),
            projects: Vec::new(),
        }
    }

    fn read_wav(path: &std::path::Path) -> (u32, Vec<f32>) {
        let bytes = std::fs::read(path).unwrap();
        let find = |name: &[u8]| bytes.windows(4).position(|at| at == name).unwrap() + 8;
        let format = find(b"fmt ");
        let rate = u32::from_le_bytes(bytes[format + 4..format + 8].try_into().unwrap());
        let samples = bytes[find(b"data")..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|pair| f32::from(i16::from_le_bytes(*pair)) / 32768.0)
            .collect();
        (rate, samples)
    }

    fn dictated(
        engines: &Engines,
        spec: &'static ModelSpec,
        options: &DictationOptions,
        rate: u32,
        sound: &[f32],
    ) -> Vec<DictationEvent> {
        let dictations = Dictations::default();
        let begun = dictations.begin(None, false).unwrap();
        for block in sound.chunks(rate as usize / 100) {
            begun.sender.send(Input::Sound(block.to_vec())).unwrap();
        }
        begun.sender.send(Input::Stop).unwrap();
        let choice = Choice {
            models: hand_run_models(),
            spec,
            use_gpu: options.use_gpu,
        };
        let events = Arc::new(Mutex::new(Vec::new()));
        Job {
            id: begun.id,
            inputs: begun.inputs,
            sender: begun.sender,
            is_cancelled: begun.is_cancelled,
            sample_rate: rate,
            silence_seconds: None,
            writer: Writer::new(engines.clone(), choice, options),
            report: {
                let events = Arc::clone(&events);
                Arc::new(move |event| events.lock().unwrap().push(event))
            },
            dictations,
        }
        .run(());
        Arc::try_unwrap(events).unwrap().into_inner().unwrap()
    }

    fn text_of(events: &[DictationEvent]) -> String {
        let mut settled: Vec<&str> = Vec::new();
        let mut open: Vec<&str> = Vec::new();
        for event in events {
            match event {
                DictationEvent::Piece {
                    revised: Some(revised),
                    ..
                } => open = vec![revised],
                DictationEvent::Piece { text, .. } => {
                    settled.append(&mut open);
                    open.push(text);
                }
                _ => {}
            }
        }
        [settled, open].concat().join(" ")
    }

    #[test]
    #[ignore = "needs recordings and an installed model"]
    fn writes_down_a_list_of_recordings() {
        let var = |name: &str| std::env::var(name).unwrap();
        let spec = spec(&var("MOOD_CODE_VOICE_TEST_MODEL")).unwrap();
        let mut options = options(spec, Some("en"), true);
        if let Ok(terms) = std::env::var("MOOD_CODE_VOICE_TEST_TERMS") {
            options.terms = serde_json::from_str(&terms).unwrap();
        }
        let engines = Engines::default();
        let list = std::fs::read_to_string(var("MOOD_CODE_VOICE_TEST_LIST")).unwrap();
        let mut out = String::new();
        for line in list.lines() {
            let (id, path) = line.split_once('\t').unwrap();
            let (rate, sound) = read_wav(std::path::Path::new(path));
            let started = std::time::Instant::now();
            let events = dictated(&engines, spec, &options, rate, &sound);
            let milliseconds = started.elapsed().as_millis() as u64;
            let line = serde_json::json!({
                "id": id,
                "text": text_of(&events),
                "pieces": events.iter().filter(|event| matches!(event, DictationEvent::Piece { .. })).count(),
                "ms": milliseconds,
            });
            out.push_str(&format!("{line}\n"));
        }
        std::fs::write(var("MOOD_CODE_VOICE_TEST_OUT"), out).unwrap();
    }

    #[test]
    #[ignore = "opens the microphone"]
    fn records_from_the_default_microphone() {
        println!("microphones: {:?}", microphone::names());
        let (sender, inputs) = mpsc::channel();
        let microphone = microphone::open("No such microphone", &sender).unwrap();
        assert!(microphone.fell_back);
        let started = std::time::Instant::now();
        let mut samples = 0;
        let mut peak = 0f32;
        while started.elapsed() < Duration::from_secs(2) {
            match inputs.recv_timeout(STALLED).unwrap() {
                Input::Sound(block) => {
                    samples += block.len();
                    peak = block
                        .iter()
                        .fold(peak, |peak, sample| peak.max(sample.abs()));
                }
                _ => panic!("the microphone stopped"),
            }
        }
        println!(
            "{} Hz, {samples} samples, peak {peak}",
            microphone.sample_rate
        );
        assert!(samples as f32 > microphone.sample_rate as f32 * 1.5);
    }

    #[test]
    #[ignore = "opens the microphone"]
    fn a_dictation_stopped_while_it_starts_never_records() {
        let dictations = Dictations::default();
        let started = |stops_early: bool| {
            let (ran, has_run) = mpsc::channel();
            let started = tauri::async_runtime::block_on(record(
                &dictations,
                None,
                false,
                String::new(),
                |id| {
                    if stops_early {
                        dictations.stop(id);
                    }
                },
                move |_, _| ran.send(()).unwrap(),
            ));
            (started.unwrap(), has_run.recv().is_ok())
        };
        assert_eq!(started(true), (RecordingStart::Ended, false));
        assert!(matches!(
            started(false),
            (RecordingStart::Recording { .. }, true)
        ));
    }

    #[cfg(target_os = "macos")]
    fn spoken(voice: &str, text: &str) -> Vec<f32> {
        let dir = tempfile::tempdir().unwrap();
        let wav = dir.path().join("speech.wav");
        let status = std::process::Command::new("say")
            .args(["-v", voice, "--data-format=LEI16@48000", "-o"])
            .arg(&wav)
            .arg(text)
            .status()
            .unwrap();
        assert!(status.success());
        let (rate, samples) = read_wav(&wav);
        assert_eq!(rate, 48_000);
        samples
    }

    // One wrong word in ten is the model's own accuracy, not a broken install.
    #[cfg(target_os = "macos")]
    fn says(heard: &str, expected: &str) -> bool {
        let words = |text: &str| -> Vec<String> {
            text.to_lowercase()
                .split(|letter: char| !letter.is_alphanumeric())
                .filter(|word| !word.is_empty())
                .map(str::to_owned)
                .collect()
        };
        let (heard, expected) = (words(heard), words(expected));
        let wrong = heard.iter().zip(&expected).filter(|(a, b)| a != b).count();
        heard.len() == expected.len() && wrong <= expected.len() / 10
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "needs the models from downloads_every_model"]
    fn writes_down_speech_with_every_installed_model() {
        const ENGLISH: &str = "Please add a button to the settings page and write a test for it.";
        const GERMAN: &str = "Bitte öffne die Einstellungen und ändere die Farbe der Schaltfläche.";
        let models = hand_run_models();
        let english = spoken("Samantha", ENGLISH);
        let two = [english.clone(), tone(0.0, 2_000), english.clone()].concat();
        let german = spoken("Anna", GERMAN);
        let word = spoken("Samantha", "Yes.");
        let silence: Vec<f32> = (0..144_000u32)
            .map(|index| ((index * 7919) % 61) as f32 / 32768.0)
            .collect();
        let mut wrong = Vec::new();
        for spec in crate::voice::models::MODELS
            .iter()
            .filter(|spec| is_installed(&models, spec))
        {
            for use_gpu in [true, false] {
                let engines = Engines::default();
                let mut hear =
                    |case: &str, sound: &[f32], language: Option<&str>, expected: &str| {
                        let started = std::time::Instant::now();
                        let options = options(spec, language, use_gpu);
                        let events = dictated(&engines, spec, &options, 48_000, sound);
                        let heard = text_of(&events);
                        println!(
                            "{} | gpu {use_gpu} | {case} | {:.2} | {heard:?}",
                            spec.id,
                            started.elapsed().as_secs_f32()
                        );
                        if !says(&heard, expected) {
                            wrong.push(format!("{} gpu {use_gpu} {case}", spec.id));
                        }
                    };
                hear("English, first", &english, Some("en"), ENGLISH);
                hear("English, loaded", &english, Some("en"), ENGLISH);
                hear("English, detected", &english, None, ENGLISH);
                hear(
                    "two sentences",
                    &two,
                    Some("en"),
                    &format!("{ENGLISH} {ENGLISH}"),
                );
                hear("one word", &word, Some("en"), "Yes");
                hear("50 ms click", &tone(0.5, 50), Some("en"), "");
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
