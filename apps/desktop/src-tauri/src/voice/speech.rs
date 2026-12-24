use std::collections::VecDeque;

use super::resample::SAMPLE_RATE;

const RATE: usize = SAMPLE_RATE as usize;
// Silero scores exactly this many samples at a time.
const FRAME: usize = 512;
const STARTS_AT: f32 = 0.5;
const GOES_ON_AT: f32 = 0.35;
const PAUSE: usize = frames(600);
const PADDING: usize = frames(400);
const LONGEST: usize = frames(29_000);
// A key click fills one or two frames, "yes" six or more.
const SHORTEST: usize = 3;
const STEP: usize = frames(320);
const ROOM: usize = frames(3_000);

const SOUND_FRAME: usize = RATE / 50;
const MIN_SOUND_FRAMES: usize = 5;
// Speech sits above 0.01 even when quiet, a silent room below 0.002.
const MIN_SOUND_RMS: f32 = 0.003;

const fn frames(milliseconds: usize) -> usize {
    (milliseconds * RATE / 1000).div_ceil(FRAME)
}

pub fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|sample| sample * sample).sum::<f32>() / samples.len() as f32).sqrt()
}

pub fn has_sound(samples: &[f32]) -> bool {
    samples
        .chunks(SOUND_FRAME)
        .filter(|frame| rms(frame) >= MIN_SOUND_RMS)
        .nth(MIN_SOUND_FRAMES - 1)
        .is_some()
}

pub trait Detector: Send {
    // How likely each FRAME of the next `sound` is speech, 0 to 1. None when the detector failed.
    fn chances(&mut self, sound: &[f32]) -> Option<Vec<f32>>;
}

#[cfg(onnx)]
const CONTEXT: usize = 64;
#[cfg(onnx)]
const STATE: [usize; 3] = [2, 1, 128];

#[cfg(onnx)]
pub struct Silero {
    session: ort::session::Session,
    state: Vec<f32>,
    // The end of the frame before, which the model reads again in front of each frame.
    context: [f32; CONTEXT],
}

#[cfg(onnx)]
impl Silero {
    pub fn load() -> ort::Result<Self> {
        Ok(Self {
            session: ort::session::Session::builder()?
                .with_intra_threads(1)?
                .with_inter_threads(1)?
                .commit_from_memory(include_bytes!("../../resources/voice/silero-v6.2-16k.onnx"))?,
            state: vec![0.0; STATE.iter().product()],
            context: [0.0; CONTEXT],
        })
    }

    fn chance(&mut self, frame: &[f32]) -> ort::Result<f32> {
        use ort::value::Tensor;
        let input = [&self.context[..], frame].concat();
        let outputs = self.session.run(ort::inputs![
            "input" => Tensor::from_array(([1, input.len()], input))?,
            "state" => Tensor::from_array((STATE, std::mem::take(&mut self.state)))?,
            "sr" => Tensor::from_array(([0usize; 0], vec![i64::from(SAMPLE_RATE)]))?,
        ])?;
        self.state = outputs["stateN"].try_extract_tensor::<f32>()?.1.to_vec();
        self.context.copy_from_slice(&frame[FRAME - CONTEXT..]);
        let (_, chance) = outputs["output"].try_extract_tensor::<f32>()?;
        Ok(chance.first().copied().unwrap_or_default())
    }
}

#[cfg(onnx)]
impl Detector for Silero {
    fn chances(&mut self, sound: &[f32]) -> Option<Vec<f32>> {
        sound
            .as_chunks::<FRAME>()
            .0
            .iter()
            .map(|frame| self.chance(frame).ok())
            .collect()
    }
}

#[derive(Default)]
pub struct Level {
    levels: VecDeque<f32>,
}

impl Detector for Level {
    fn chances(&mut self, sound: &[f32]) -> Option<Vec<f32>> {
        let fresh: Vec<f32> = sound
            .as_chunks::<FRAME>()
            .0
            .iter()
            .map(|frame| rms(frame))
            .collect();
        self.levels.extend(&fresh);
        let old = self.levels.len().saturating_sub(ROOM);
        self.levels.drain(..old);
        let mut sorted: Vec<f32> = self.levels.iter().copied().collect();
        sorted.sort_by(f32::total_cmp);
        let room = sorted.get(sorted.len() / 10).copied().unwrap_or_default();
        // The upper limit keeps a sentence without gaps from being taken for the noise of the room.
        let threshold = (room * 3.0).clamp(MIN_SOUND_RMS, 0.02);
        Some(
            fresh
                .into_iter()
                .map(|level| if level >= threshold { 1.0 } else { 0.0 })
                .collect(),
        )
    }
}

// Intel Macs have no ONNX Runtime and go by the sound level.
pub fn detector() -> Box<dyn Detector> {
    #[cfg(onnx)]
    match Silero::load() {
        Ok(silero) => return Box::new(silero),
        Err(error) => eprintln!("Speech detection goes by the sound level: {error}"),
    }
    Box::new(Level::default())
}

struct Speech {
    from: usize,
    until: usize,
    voiced: usize,
}

// Cuts a recording into pieces at pauses. Frame numbers count from the start of `sound`.
pub struct Splitter {
    detector: Box<dyn Detector>,
    sound: Vec<f32>,
    chances: Vec<f32>,
    // Sound before this frame already went out in a piece.
    unused: usize,
    speech: Option<Speech>,
    quiet: usize,
}

impl Splitter {
    pub fn new(detector: Box<dyn Detector>) -> Self {
        Self {
            detector,
            sound: Vec::new(),
            chances: Vec::new(),
            unused: 0,
            speech: None,
            quiet: 0,
        }
    }

    pub fn quiet_milliseconds(&self) -> usize {
        self.quiet * FRAME * 1000 / RATE
    }

    pub fn push(&mut self, samples: &[f32]) -> Vec<Vec<f32>> {
        self.sound.extend_from_slice(samples);
        let mut pieces = Vec::new();
        while self.sound.len() / FRAME >= self.chances.len() + STEP {
            pieces.extend(self.step(self.chances.len() + STEP));
        }
        pieces
    }

    pub fn finish(&mut self) -> Vec<Vec<f32>> {
        let padding = self.sound.len().next_multiple_of(FRAME) - self.sound.len();
        self.sound.resize(self.sound.len() + padding, 0.0);
        let mut pieces = self.step(self.sound.len() / FRAME);
        self.sound.truncate(self.sound.len() - padding);
        if let Some(speech) = self.speech.take()
            && speech.voiced >= SHORTEST
        {
            pieces.push(self.piece(speech.from, speech.until + PADDING));
        }
        pieces
    }

    fn step(&mut self, end: usize) -> Vec<Vec<f32>> {
        let known = self.chances.len();
        if end == known {
            return Vec::new();
        }
        let sound = &self.sound[known * FRAME..end * FRAME];
        let chances = self.detector.chances(sound).unwrap_or_else(|| {
            eprintln!("Speech detection failed and now goes by the sound level.");
            self.detector = Box::new(Level::default());
            self.detector.chances(sound).unwrap_or_default()
        });
        self.chances.extend(chances);
        let pieces = (known..end)
            .filter_map(|frame| self.advance(frame))
            .collect();
        self.forget();
        pieces
    }

    fn advance(&mut self, frame: usize) -> Option<Vec<f32>> {
        let chance = self.chances[frame];
        let Some(speech) = &mut self.speech else {
            if chance >= STARTS_AT {
                self.quiet = 0;
                self.speech = Some(Speech {
                    from: frame.saturating_sub(PADDING).max(self.unused),
                    until: frame + 1,
                    voiced: 1,
                });
            } else {
                self.quiet += 1;
            }
            return None;
        };
        if chance >= GOES_ON_AT {
            speech.until = frame + 1;
            self.quiet = 0;
        } else {
            self.quiet += 1;
        }
        if chance >= STARTS_AT {
            speech.voiced += 1;
        }
        let (from, until, voiced) = (speech.from, speech.until, speech.voiced);
        if frame + 1 - until >= PAUSE {
            self.speech = None;
            return (voiced >= SHORTEST).then(|| self.piece(from, until + PADDING));
        }
        if frame + 1 - from >= LONGEST {
            let cut = self.quietest(from + LONGEST / 2, frame + 1);
            self.speech = Some(Speech {
                from: cut,
                until: until.max(cut),
                voiced: self.chances[cut..=frame]
                    .iter()
                    .filter(|chance| **chance >= STARTS_AT)
                    .count(),
            });
            return Some(self.piece(from, cut));
        }
        None
    }

    fn quietest(&self, from: usize, to: usize) -> usize {
        const WIDTH: usize = 5;
        (from..to - WIDTH)
            .min_by(|a, b| {
                let level = |frame: usize| rms(&self.sound[frame * FRAME..(frame + WIDTH) * FRAME]);
                level(*a).total_cmp(&level(*b))
            })
            .map_or(to, |frame| frame + WIDTH / 2)
    }

    fn piece(&mut self, from: usize, to: usize) -> Vec<f32> {
        self.unused = to;
        let end = (to * FRAME).min(self.sound.len());
        self.sound[(from * FRAME).min(end)..end].to_vec()
    }

    fn forget(&mut self) {
        let known = self.chances.len();
        let needed = self
            .speech
            .as_ref()
            .map_or(known, |speech| speech.from)
            .min(known.saturating_sub(PADDING));
        self.sound.drain(..needed * FRAME);
        self.chances.drain(..needed);
        self.unused = self.unused.saturating_sub(needed);
        if let Some(speech) = &mut self.speech {
            speech.from -= needed;
            speech.until -= needed;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(level: f32, milliseconds: usize) -> Vec<f32> {
        (0..milliseconds * RATE / 1000)
            .map(|index| if index % 40 < 20 { level } else { -level })
            .collect()
    }

    fn pieces_of(sound: &[f32], step: usize) -> Vec<Vec<f32>> {
        let mut splitter = Splitter::new(Box::new(Level::default()));
        let mut pieces: Vec<_> = sound
            .chunks(step)
            .flat_map(|part| splitter.push(part))
            .collect();
        pieces.extend(splitter.finish());
        pieces
    }

    fn seconds(piece: &[f32]) -> f32 {
        piece.len() as f32 / RATE as f32
    }

    fn loud(piece: &[f32]) -> usize {
        piece.iter().filter(|sample| sample.abs() > 0.05).count()
    }

    #[test]
    fn a_pause_ends_a_piece_and_a_breath_does_not() {
        let sound = [
            tone(0.0, 1_000),
            tone(0.1, 2_000),
            tone(0.0, 300),
            tone(0.1, 1_000),
            tone(0.0, 1_500),
            tone(0.1, 1_000),
            tone(0.0, 200),
        ]
        .concat();
        for step in [160, 4_096, 200_000] {
            let pieces = pieces_of(&sound, step);
            assert_eq!(pieces.len(), 2, "{step}");
            // 0.4 s of quiet before and after 3.3 s of speech.
            assert!((4.0..4.3).contains(&seconds(&pieces[0])));
            assert_eq!(loud(&pieces[0]), 3 * RATE);
            assert_eq!(loud(&pieces[1]), RATE);
        }
    }

    #[test]
    fn a_long_sentence_is_cut_at_its_quietest_point_and_loses_nothing() {
        let sound = [
            tone(0.1, 20_000),
            tone(0.03, 300),
            tone(0.1, 20_000),
            tone(0.03, 300),
            tone(0.1, 9_000),
        ]
        .concat();
        let pieces = pieces_of(&sound, 1_600);
        assert_eq!(pieces.len(), 3);
        assert!(pieces.iter().all(|piece| seconds(piece) <= 29.1));
        assert!((20.0..20.4).contains(&seconds(&pieces[0])));
        assert_eq!(pieces.concat(), sound);
    }

    #[test]
    fn silence_and_clicks_make_no_piece() {
        let mut sound = tone(0.0, 3_000);
        sound[20_000..20_400].copy_from_slice(&tone(0.5, 25));
        assert!(pieces_of(&sound, 1_600).is_empty());
        assert!(pieces_of(&[], 1_600).is_empty());
    }

    #[test]
    fn speech_until_the_stop_is_kept() {
        let pieces = pieces_of(&[tone(0.0, 500), tone(0.1, 1_010)].concat(), 1_600);
        assert_eq!(pieces.len(), 1);
        assert_eq!(loud(&pieces[0]), 1_010 * RATE / 1000);
    }

    #[test]
    fn quiet_time_starts_again_with_each_word() {
        let mut splitter = Splitter::new(Box::new(Level::default()));
        splitter.push(&tone(0.0, 5_000));
        assert!((4_600..=5_000).contains(&splitter.quiet_milliseconds()));
        splitter.push(&tone(0.1, 1_000));
        splitter.push(&tone(0.0, 2_000));
        assert!((1_600..=2_100).contains(&splitter.quiet_milliseconds()));
    }

    #[test]
    fn a_failing_detector_falls_back_to_the_level() {
        struct Broken;
        impl Detector for Broken {
            fn chances(&mut self, _samples: &[f32]) -> Option<Vec<f32>> {
                None
            }
        }
        let mut splitter = Splitter::new(Box::new(Broken));
        let mut pieces = splitter.push(&[tone(0.0, 1_000), tone(0.1, 1_000)].concat());
        pieces.extend(splitter.finish());
        assert_eq!(pieces.len(), 1);
    }

    #[cfg(onnx)]
    #[test]
    fn the_shipped_model_loads_and_hears_nothing_in_silence_or_a_tone() {
        for sound in [tone(0.0, 1_600), tone(0.1, 1_600)] {
            let chances = Silero::load().unwrap().chances(&sound).unwrap();
            assert_eq!(chances.len(), 50);
            assert!(
                chances.iter().all(|chance| *chance < STARTS_AT),
                "{chances:?}"
            );
        }
    }

    #[test]
    fn silence_and_clicks_are_not_sent_to_a_model() {
        assert!(!has_sound(&[]));
        assert!(!has_sound(&tone(0.5, 50)));
        assert!(!has_sound(&tone(0.002, 3_000)));
        assert!(has_sound(&tone(0.01, 3_000)));
        let mut word_after_quiet = vec![0.0; 160_000];
        word_after_quiet.extend(tone(0.05, 200));
        assert!(has_sound(&word_after_quiet));
    }
}
