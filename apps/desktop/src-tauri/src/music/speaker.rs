use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;
use std::time::{Duration, SystemTime};

use cpal::traits::{DeviceTrait, HostTrait};
use cpal::{BufferSize, ErrorKind};
use rodio::{Decoder, DeviceSinkBuilder, DeviceSinkError, MixerDeviceSink, Player, Source};

use super::engine::{LoadError, Message, Output, Problem};
use super::helper::Helper;

const SAMPLE: Duration = Duration::from_secs(2);

pub struct Speaker {
    messages: Sender<Message>,
    sink: Option<MixerDeviceSink>,
    device: Option<String>,
    player: Option<Player>,
    started_at: Duration,
    checked: Option<Checked>,
}

#[derive(PartialEq, Eq)]
struct Checked {
    path: PathBuf,
    size: u64,
    modified: Option<SystemTime>,
}

fn default_device() -> Option<String> {
    let device = cpal::default_host().default_output_device()?;
    Some(device.id().ok()?.to_string())
}

fn is_connected(id: &str) -> bool {
    cpal::default_host()
        .output_devices()
        .into_iter()
        .flatten()
        .any(|device| device.id().is_ok_and(|found| found.to_string() == id))
}

fn decoder(path: &Path) -> Result<Decoder<BufReader<File>>, LoadError> {
    let file = File::open(path).map_err(|_| LoadError::Track(Problem::Missing))?;
    let length = file.metadata().map_or(0, |metadata| metadata.len());
    let mut builder = Decoder::builder()
        .with_data(BufReader::new(file))
        .with_byte_len(length)
        .with_seekable(true);
    if let Some(extension) = path.extension().and_then(|extension| extension.to_str()) {
        builder = builder.with_hint(&extension.to_ascii_lowercase());
    }
    builder
        .build()
        .map_err(|_| LoadError::Track(Problem::Damaged))
}

// Decodes a piece at the start and one in the middle, as playing and seeking would.
pub fn check(path: &Path) -> Option<Problem> {
    let mut source = match decoder(path) {
        Ok(source) => source,
        Err(LoadError::Track(problem)) => return Some(problem),
        Err(LoadError::Device) => return None,
    };
    source.by_ref().take_duration(SAMPLE).for_each(drop);
    if let Some(length) = source.total_duration()
        && source.try_seek(length / 2).is_ok()
    {
        source.take_duration(SAMPLE).for_each(drop);
    }
    None
}

impl Speaker {
    fn check_once(&mut self, path: &Path) -> Result<(), LoadError> {
        let metadata = std::fs::metadata(path).map_err(|_| LoadError::Track(Problem::Missing))?;
        let file = Checked {
            path: path.to_owned(),
            size: metadata.len(),
            modified: metadata.modified().ok(),
        };
        if self.checked.as_ref() != Some(&file) {
            if let Some(problem) = Helper::default().check(path) {
                return Err(LoadError::Track(problem));
            }
            self.checked = Some(file);
        }
        Ok(())
    }

    pub const fn new(messages: Sender<Message>) -> Self {
        Self {
            messages,
            sink: None,
            device: None,
            player: None,
            started_at: Duration::ZERO,
            checked: None,
        }
    }

    fn open(&self, buffer: Option<BufferSize>) -> Result<MixerDeviceSink, DeviceSinkError> {
        let messages = self.messages.clone();
        let mut builder = DeviceSinkBuilder::from_default_device()?;
        if let Some(buffer) = buffer {
            builder = builder.with_buffer_size(buffer);
        }
        builder
            .with_error_callback(move |error: cpal::Error| {
                let message = match error.kind() {
                    ErrorKind::DeviceChanged => Message::DeviceChanged,
                    ErrorKind::DeviceNotAvailable | ErrorKind::HostUnavailable => {
                        Message::DeviceLost
                    }
                    ErrorKind::StreamInvalidated => Message::DeviceStale,
                    _ => return,
                };
                let _ = messages.send(message);
            })
            .open_stream()
    }

    fn sink(&mut self) -> Result<&MixerDeviceSink, LoadError> {
        if self.sink.is_none() {
            // Bluetooth headphones refuse rodio's own buffer size, but their default works.
            let mut sink = self
                .open(None)
                .or_else(|_| self.open(Some(BufferSize::Default)))
                .map_err(|error| {
                    eprintln!("Could not open the audio output: {error:?}");
                    LoadError::Device
                })?;
            sink.log_on_drop(false);
            self.device = default_device();
            self.sink = Some(sink);
        }
        self.sink.as_ref().ok_or(LoadError::Device)
    }
}

impl Output for Speaker {
    fn load(&mut self, path: &Path, at: Duration) -> Result<(), LoadError> {
        self.player = None;
        self.check_once(path)?;
        let mut source = decoder(path)?;
        // Not `Player::try_seek`: it waits for the audio callback, which never comes once a device is gone.
        self.started_at = if !at.is_zero() && source.try_seek(at).is_ok() {
            at
        } else {
            Duration::ZERO
        };
        let player = Player::connect_new(self.sink()?.mixer());
        player.pause();
        player.append(source);
        self.player = Some(player);
        Ok(())
    }

    fn is_loaded(&self) -> bool {
        self.player.is_some()
    }

    fn play(&self) {
        if let Some(player) = &self.player {
            player.play();
        }
    }

    fn pause(&self) {
        if let Some(player) = &self.player {
            player.pause();
        }
    }

    fn position(&self) -> Duration {
        self.player
            .as_ref()
            .map_or(Duration::ZERO, |player| self.started_at + player.get_pos())
    }

    fn is_over(&self) -> bool {
        self.player.as_ref().is_some_and(Player::empty)
    }

    fn set_gain(&self, gain: f32) {
        if let Some(player) = &self.player {
            player.set_volume(gain);
        }
    }

    fn unload(&mut self) {
        self.player = None;
    }

    fn release(&mut self) {
        self.player = None;
        self.sink = None;
        self.device = None;
    }

    fn lost_its_device(&mut self) -> bool {
        let is_gone = self.device.as_deref().is_some_and(|id| !is_connected(id));
        self.device = default_device();
        is_gone
    }
}
