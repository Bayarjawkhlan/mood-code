use std::fs::File;
use std::io::BufReader;
use std::path::Path;
use std::sync::mpsc::Sender;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait};
use cpal::{BufferSize, ErrorKind};
use rodio::{Decoder, DeviceSinkBuilder, DeviceSinkError, MixerDeviceSink, Player};

use super::engine::{LoadError, Message, Output, Problem};
use super::stream::Stream;

pub struct Speaker {
    messages: Sender<Message>,
    sink: Option<MixerDeviceSink>,
    device: Option<String>,
    playing: Option<(Player, Stream)>,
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

pub fn decoder(path: &Path) -> Result<Decoder<BufReader<File>>, Problem> {
    let file = File::open(path).map_err(|_| Problem::Missing)?;
    let length = file.metadata().map_or(0, |metadata| metadata.len());
    let mut builder = Decoder::builder()
        .with_data(BufReader::new(file))
        .with_byte_len(length)
        .with_seekable(true);
    if let Some(extension) = path.extension().and_then(|extension| extension.to_str()) {
        builder = builder.with_hint(&extension.to_ascii_lowercase());
    }
    builder.build().map_err(|_| Problem::Damaged)
}

impl Speaker {
    pub const fn new(messages: Sender<Message>) -> Self {
        Self {
            messages,
            sink: None,
            device: None,
            playing: None,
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
        self.playing = None;
        let config = self.sink()?.config();
        let (channels, rate) = (config.channel_count(), config.sample_rate());
        let (stream, samples) = Stream::start(path, at, channels, rate, self.messages.clone())
            .map_err(|error| {
                eprintln!("Could not start the music helper: {error}");
                LoadError::Track(Problem::Damaged)
            })?;
        let player = Player::connect_new(self.sink()?.mixer());
        player.pause();
        player.append(samples);
        self.playing = Some((player, stream));
        Ok(())
    }

    fn is_loaded(&self) -> bool {
        self.playing.is_some()
    }

    fn play(&self) {
        if let Some((player, _)) = &self.playing {
            player.play();
        }
    }

    fn pause(&self) {
        if let Some((player, _)) = &self.playing {
            player.pause();
        }
    }

    fn position(&self) -> Duration {
        self.playing
            .as_ref()
            .map_or(Duration::ZERO, |(_, stream)| stream.position())
    }

    fn is_over(&self) -> bool {
        self.playing
            .as_ref()
            .is_some_and(|(_, stream)| stream.is_over())
    }

    fn problem(&self) -> Option<Problem> {
        self.playing
            .as_ref()
            .and_then(|(_, stream)| stream.problem())
    }

    fn set_gain(&self, gain: f32) {
        if let Some((player, _)) = &self.playing {
            player.set_volume(gain);
        }
    }

    fn unload(&mut self) {
        self.playing = None;
    }

    fn release(&mut self) {
        self.playing = None;
        self.sink = None;
        self.device = None;
    }

    fn lost_its_device(&mut self) -> bool {
        let is_gone = self.device.as_deref().is_some_and(|id| !is_connected(id));
        self.device = default_device();
        is_gone
    }
}
