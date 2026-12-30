use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Child, ChildStdout};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, Sender, SyncSender, TryRecvError, sync_channel};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use rodio::{ChannelCount, Sample, SampleRate, Source};

use super::engine::{Message, Problem};
use super::helper::{self, MISSING};

const SAMPLE_BYTES: usize = size_of::<f32>();
const CHUNK_FRAMES: usize = 4_096;
const CHUNKS: usize = 24;
// A drive that has to wake up takes several seconds.
const STUCK_AFTER: Duration = Duration::from_secs(15);

struct Shared {
    began: Instant,
    from_micros: AtomicU64,
    received: AtomicU64,
    played: AtomicU64,
    // Milliseconds after `began`.
    heard_at: AtomicU64,
    end: OnceLock<Option<Problem>>,
}

// The helper decodes and the app only plays its samples, so a damaged file or a slow drive can't stop the app.
pub struct Stream {
    shared: Arc<Shared>,
    child: Arc<Mutex<Child>>,
    rate: SampleRate,
}

impl Drop for Stream {
    fn drop(&mut self) {
        let _ = self
            .child
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .kill();
    }
}

impl Stream {
    pub fn start(
        path: &Path,
        at: Duration,
        channels: ChannelCount,
        rate: SampleRate,
        messages: Sender<Message>,
    ) -> std::io::Result<(Self, Samples)> {
        let (child, output) = helper::play(path, at, channels, rate)?;
        let child = Arc::new(Mutex::new(child));
        let shared = Arc::new(Shared {
            began: Instant::now(),
            from_micros: AtomicU64::new(micros(at)),
            received: AtomicU64::new(0),
            played: AtomicU64::new(0),
            heard_at: AtomicU64::new(0),
            end: OnceLock::new(),
        });
        let stream = Self {
            shared: shared.clone(),
            child: child.clone(),
            rate,
        };
        let (sender, chunks) = sync_channel(CHUNKS);
        let state = shared.clone();
        std::thread::Builder::new()
            .name("music-stream".to_owned())
            .spawn(move || {
                let _ = receive(output, &state, &sender, usize::from(channels.get()));
                let code = child
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .wait()
                    .ok()
                    .and_then(|status| status.code());
                let _ = state.end.set(match code {
                    Some(0) => None,
                    Some(MISSING) => Some(Problem::Missing),
                    _ => Some(Problem::Damaged),
                });
                if state.received.load(Ordering::Relaxed) == 0 {
                    let _ = messages.send(Message::Look);
                }
            })?;
        let samples = Samples {
            shared,
            chunks,
            chunk: Vec::new(),
            at: 0,
            silent: 0,
            channels,
            rate,
        };
        Ok((stream, samples))
    }

    pub fn position(&self) -> Duration {
        let played = self.shared.played.load(Ordering::Relaxed);
        Duration::from_micros(
            self.shared.from_micros.load(Ordering::Relaxed)
                + played * 1_000_000 / u64::from(self.rate.get()),
        )
    }

    pub fn is_over(&self) -> bool {
        let shared = &self.shared;
        let is_drained =
            shared.played.load(Ordering::Relaxed) >= shared.received.load(Ordering::Relaxed);
        let heard_at = Duration::from_millis(shared.heard_at.load(Ordering::Relaxed));
        is_drained
            && (shared.end.get().is_some()
                || shared.began.elapsed().saturating_sub(heard_at) > STUCK_AFTER)
    }

    pub fn problem(&self) -> Option<Problem> {
        let is_silent = self.shared.received.load(Ordering::Relaxed) == 0;
        self.shared
            .end
            .get()
            .copied()
            .flatten()
            .filter(|_| is_silent)
    }
}

fn micros(time: Duration) -> u64 {
    u64::try_from(time.as_micros()).unwrap_or(u64::MAX / 2)
}

fn receive(
    output: ChildStdout,
    shared: &Shared,
    chunks: &SyncSender<Vec<Sample>>,
    channels: usize,
) -> std::io::Result<()> {
    let mut output = BufReader::new(output);
    if !helper::wait_until_ready(&mut output)? {
        return Ok(());
    }
    let mut from = String::new();
    output.read_line(&mut from)?;
    let Ok(from) = from.trim().parse() else {
        return Ok(());
    };
    shared.from_micros.store(from, Ordering::Relaxed);
    let frame = channels * SAMPLE_BYTES;
    loop {
        let mut bytes = Vec::with_capacity(CHUNK_FRAMES * frame);
        output
            .by_ref()
            .take((CHUNK_FRAMES * frame) as u64)
            .read_to_end(&mut bytes)?;
        let frames = bytes.len() / frame;
        if frames == 0 {
            return Ok(());
        }
        let chunk = bytes[..frames * frame]
            .as_chunks::<SAMPLE_BYTES>()
            .0
            .iter()
            .map(|sample| f32::from_le_bytes(*sample))
            .collect();
        shared.received.fetch_add(frames as u64, Ordering::Relaxed);
        let heard_at = u64::try_from(shared.began.elapsed().as_millis()).unwrap_or(u64::MAX);
        shared.heard_at.store(heard_at, Ordering::Relaxed);
        if chunks.send(chunk).is_err() {
            return Ok(());
        }
    }
}

pub struct Samples {
    shared: Arc<Shared>,
    chunks: Receiver<Vec<Sample>>,
    chunk: Vec<Sample>,
    at: usize,
    silent: u16,
    channels: ChannelCount,
    rate: SampleRate,
}

impl Iterator for Samples {
    type Item = Sample;

    // Runs on the audio device's thread, so it never waits: silence fills a gap, always for a whole frame.
    fn next(&mut self) -> Option<Sample> {
        if self.silent > 0 {
            self.silent -= 1;
            return Some(0.0);
        }
        if self.at == self.chunk.len() {
            match self.chunks.try_recv() {
                Ok(chunk) => {
                    self.chunk = chunk;
                    self.at = 0;
                }
                Err(TryRecvError::Empty) => {
                    self.silent = self.channels.get() - 1;
                    return Some(0.0);
                }
                Err(TryRecvError::Disconnected) => return None,
            }
        }
        let sample = *self.chunk.get(self.at)?;
        self.at += 1;
        if self.at.is_multiple_of(usize::from(self.channels.get())) {
            self.shared.played.fetch_add(1, Ordering::Relaxed);
        }
        Some(sample)
    }
}

impl Source for Samples {
    fn current_span_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> ChannelCount {
        self.channels
    }

    fn sample_rate(&self) -> SampleRate {
        self.rate
    }

    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::channel;

    use super::*;

    const RATE: u32 = 8_000;

    fn wav(rate: u32, seconds: u32) -> Vec<u8> {
        let data = RATE * seconds * 2;
        let mut bytes = Vec::new();
        bytes.extend(b"RIFF");
        bytes.extend((36 + data).to_le_bytes());
        bytes.extend(b"WAVEfmt ");
        bytes.extend(16u32.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(rate.to_le_bytes());
        bytes.extend((rate * 2).to_le_bytes());
        bytes.extend(2u16.to_le_bytes());
        bytes.extend(16u16.to_le_bytes());
        bytes.extend(b"data");
        bytes.extend(data.to_le_bytes());
        for _ in 0..data / 2 {
            bytes.extend(8_192i16.to_le_bytes());
        }
        bytes
    }

    fn play(path: &Path, at: Duration) -> (Stream, Vec<Sample>) {
        let (messages, _keep) = channel();
        let channels = ChannelCount::new(2).unwrap();
        let rate = SampleRate::new(RATE).unwrap();
        let (stream, samples) = Stream::start(path, at, channels, rate, messages).unwrap();
        let mut heard = Vec::new();
        for sample in samples {
            if sample == 0.0 {
                std::thread::sleep(Duration::from_micros(200));
            } else {
                heard.push(sample);
            }
        }
        while !stream.is_over() {
            std::thread::sleep(Duration::from_millis(5));
        }
        (stream, heard)
    }

    #[test]
    fn a_file_is_decoded_by_the_helper_to_its_end() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("good.wav");
        std::fs::write(&path, wav(RATE, 2)).unwrap();

        let (stream, heard) = play(&path, Duration::ZERO);
        assert_eq!(heard.len(), 2 * 2 * RATE as usize);
        assert!(heard.iter().all(|sample| (sample - 0.25).abs() < 0.001));
        assert_eq!(stream.position(), Duration::from_secs(2));
        assert_eq!(stream.problem(), None);

        let (stream, heard) = play(&path, Duration::from_secs(1));
        assert_eq!(heard.len(), 2 * RATE as usize);
        assert_eq!(stream.position(), Duration::from_secs(2));
    }

    #[test]
    fn a_file_that_cannot_play_says_why() {
        let dir = tempfile::tempdir().unwrap();
        let crashing = dir.path().join("crashing.wav");
        std::fs::write(&crashing, wav(0, 1)).unwrap();
        let (stream, heard) = play(&crashing, Duration::from_secs(9));
        assert!(heard.is_empty());
        assert_eq!(stream.problem(), Some(Problem::Damaged));

        let (stream, _) = play(&dir.path().join("gone.wav"), Duration::ZERO);
        assert_eq!(stream.problem(), Some(Problem::Missing));
    }
}
