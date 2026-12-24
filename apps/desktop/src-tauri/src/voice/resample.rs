use rubato::audioadapter_buffers::direct::InterleavedSlice;
use rubato::{Fft, FixedSync, Indexing, Resampler};

use crate::error::{AppError, AppResult};

pub const SAMPLE_RATE: u32 = 16_000;
const CHUNK_FRAMES: usize = 1024;

pub struct Downsampler {
    // None when the microphone already records at 16 kHz.
    resampler: Option<Fft<f32>>,
    waiting: Vec<f32>,
    // The filter's delay comes out first as silence that was never recorded.
    skip: usize,
    // How much of the sound taken in has not come out yet, in output samples.
    owed: f64,
}

fn failed(error: impl std::fmt::Display) -> AppError {
    AppError::msg(format!("Could not convert the recording: {error}"))
}

impl Downsampler {
    pub fn new(from: u32) -> AppResult<Self> {
        let resampler = (from != SAMPLE_RATE)
            .then(|| {
                let (from, to) = (from as usize, SAMPLE_RATE as usize);
                Fft::new(from, to, CHUNK_FRAMES, 1, FixedSync::Both).map_err(failed)
            })
            .transpose()?;
        Ok(Self {
            skip: resampler.as_ref().map_or(0, Resampler::output_delay),
            resampler,
            waiting: Vec::new(),
            owed: 0.0,
        })
    }

    pub fn push(&mut self, samples: &[f32]) -> AppResult<Vec<f32>> {
        let Some(resampler) = &self.resampler else {
            return Ok(samples.to_vec());
        };
        let needed = resampler.input_frames_next();
        self.owed += samples.len() as f64 * resampler.resample_ratio();
        self.waiting.extend_from_slice(samples);
        let mut out = Vec::new();
        while self.waiting.len() >= needed {
            let chunk: Vec<f32> = self.waiting.drain(..needed).collect();
            out.extend(self.convert(&chunk, None)?);
        }
        Ok(out)
    }

    pub fn finish(&mut self) -> AppResult<Vec<f32>> {
        let mut out = Vec::new();
        while self.resampler.is_some() && self.owed >= 1.0 {
            let mut chunk = std::mem::take(&mut self.waiting);
            let len = chunk.len();
            chunk.resize(len.max(1), 0.0);
            out.extend(self.convert(&chunk, Some(len))?);
        }
        Ok(out)
    }

    fn convert(&mut self, chunk: &[f32], partial_len: Option<usize>) -> AppResult<Vec<f32>> {
        let Some(resampler) = &mut self.resampler else {
            return Ok(Vec::new());
        };
        let mut indexing = Indexing::new();
        indexing.partial_len = partial_len;
        let input = InterleavedSlice::new(chunk, 1, chunk.len()).map_err(failed)?;
        let mut out = resampler
            .process(&input, Some(&indexing))
            .map_err(failed)?
            .take_data();
        let skipped = self.skip.min(out.len());
        self.skip -= skipped;
        out.drain(..skipped);
        out.truncate(self.owed.round() as usize);
        self.owed -= out.len() as f64;
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(hertz: f32, rate: u32, seconds: f32) -> Vec<f32> {
        (0..(rate as f32 * seconds) as usize)
            .map(|index| (index as f32 * hertz * std::f32::consts::TAU / rate as f32).sin() * 0.5)
            .collect()
    }

    fn converted(samples: &[f32], rate: u32, piece: usize) -> Vec<f32> {
        let mut downsampler = Downsampler::new(rate).unwrap();
        let mut out = Vec::new();
        for part in samples.chunks(piece) {
            out.extend(downsampler.push(part).unwrap());
        }
        out.extend(downsampler.finish().unwrap());
        out
    }

    fn level(samples: &[f32]) -> f32 {
        let middle = &samples[samples.len() / 4..samples.len() * 3 / 4];
        (middle.iter().map(|sample| sample * sample).sum::<f32>() / middle.len() as f32).sqrt()
    }

    #[test]
    fn sound_above_8_khz_does_not_fold_into_speech() {
        for rate in [44_100, 48_000, 96_000] {
            let voice = level(&converted(&tone(1_000.0, rate, 1.0), rate, 480));
            let hiss = level(&converted(&tone(11_000.0, rate, 1.0), rate, 480));
            assert!((voice - 0.3535).abs() < 0.01, "{rate}: {voice}");
            assert!(hiss < 0.0005, "{rate}: {hiss}");
        }
    }

    #[test]
    fn nothing_is_lost_or_moved_whatever_the_piece_size() {
        for (rate, piece) in [
            (48_000, 480),
            (48_000, 5_000),
            (44_100, 441),
            (8_000, 80),
            (16_000, 7),
        ] {
            let mut samples = vec![0.0; rate as usize];
            let at = rate as usize * 9 / 10;
            samples[at..].copy_from_slice(&tone(300.0, rate, 0.1)[..rate as usize - at]);
            let out = converted(&samples, rate, piece);
            assert!(
                (15_999..=16_000).contains(&out.len()),
                "{rate}/{piece}: {}",
                out.len()
            );
            let start = out
                .iter()
                .position(|sample| sample.abs() > 0.05)
                .unwrap_or_default();
            assert!((14_300..14_500).contains(&start), "{rate}/{piece}: {start}");
            assert!(level(&out[14_450..15_900]) > 0.3, "{rate}/{piece}");
        }
    }
}
