use std::sync::mpsc::Sender;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{Data, Device, ErrorKind, FromSample, Sample, SampleFormat, SizedSample, Stream};
use serde::Serialize;

use super::dictation::Input;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Refusal {
    NotAllowed,
    NoMicrophone,
    MicrophoneBusy,
    AlreadyRecording,
}

pub struct Microphone {
    // Recording ends when this is dropped.
    _stream: Stream,
    pub sample_rate: u32,
    pub fell_back: bool,
}

fn name(device: &Device) -> Option<String> {
    Some(device.description().ok()?.name().to_owned())
}

pub fn names() -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    for device in cpal::default_host().input_devices().into_iter().flatten() {
        if let Some(name) = name(&device)
            && !names.contains(&name)
        {
            names.push(name);
        }
    }
    names
}

fn refusal(error: &cpal::Error) -> Refusal {
    match error.kind() {
        ErrorKind::PermissionDenied => Refusal::NotAllowed,
        ErrorKind::DeviceNotAvailable | ErrorKind::HostUnavailable => Refusal::NoMicrophone,
        _ => Refusal::MicrophoneBusy,
    }
}

// An empty `wanted` is the system's default microphone.
pub fn open(wanted: &str, sound: &Sender<Input>) -> Result<Microphone, Refusal> {
    let host = cpal::default_host();
    let chosen = (!wanted.is_empty())
        .then(|| {
            host.input_devices()
                .into_iter()
                .flatten()
                .find(|device| name(device).as_deref() == Some(wanted))
        })
        .flatten();
    let fell_back = chosen.is_none() && !wanted.is_empty();
    let device = chosen
        .or_else(|| host.default_input_device())
        .ok_or(Refusal::NoMicrophone)?;
    let config = device
        .default_input_config()
        .map_err(|error| refusal(&error))?;
    let channels = usize::from(config.channels()).max(1);
    let format = config.sample_format();
    let mut loudest = Loudest::new(channels, config.sample_rate());
    let on_sound = sound.clone();
    let on_error = sound.clone();
    let stream = device
        .build_input_stream_raw(
            config.config(),
            format,
            move |data, _| {
                if let Some(samples) = mono(data, &mut loudest) {
                    let _ = on_sound.send(Input::Sound(samples));
                }
            },
            move |error| match error.kind() {
                ErrorKind::DeviceChanged | ErrorKind::Xrun | ErrorKind::RealtimeDenied => {}
                _ => {
                    eprintln!("The microphone stopped: {error}");
                    let _ = on_error.send(Input::Lost);
                }
            },
            None,
        )
        .map_err(|error| {
            eprintln!("Could not open the microphone: {error}");
            refusal(&error)
        })?;
    stream.play().map_err(|error| refusal(&error))?;
    Ok(Microphone {
        _stream: stream,
        sample_rate: config.sample_rate(),
        fell_back,
    })
}

fn mono(data: &Data, loudest: &mut Loudest) -> Option<Vec<f32>> {
    match data.sample_format() {
        SampleFormat::I8 => picked::<i8>(data, loudest),
        SampleFormat::I16 => picked::<i16>(data, loudest),
        SampleFormat::I24 => picked::<cpal::I24>(data, loudest),
        SampleFormat::I32 => picked::<i32>(data, loudest),
        SampleFormat::U8 => picked::<u8>(data, loudest),
        SampleFormat::U16 => picked::<u16>(data, loudest),
        SampleFormat::U32 => picked::<u32>(data, loudest),
        SampleFormat::F32 => picked::<f32>(data, loudest),
        SampleFormat::F64 => picked::<f64>(data, loudest),
        _ => None,
    }
}

fn picked<T: SizedSample>(data: &Data, loudest: &mut Loudest) -> Option<Vec<f32>>
where
    f32: FromSample<T>,
{
    Some(loudest.pick(data.as_slice::<T>()?))
}

// An interface with many inputs mostly has one microphone in use, and an average would bury it in the empty ones.
struct Loudest {
    channels: usize,
    sample_rate: f32,
    energies: Vec<f32>,
    chosen: usize,
}

const ENERGY_SECONDS: f32 = 0.5;
// 6 dB, so two microphones that hear the same voice don't take turns.
const CLEARLY_LOUDER: f32 = 4.0;

impl Loudest {
    fn new(channels: usize, sample_rate: u32) -> Self {
        Self {
            channels,
            sample_rate: sample_rate as f32,
            energies: vec![0.0; channels],
            chosen: 0,
        }
    }

    fn pick<T: Sample>(&mut self, samples: &[T]) -> Vec<f32>
    where
        f32: FromSample<T>,
    {
        let channels = self.channels;
        let frames = samples.len() / channels;
        let channel = |at: usize| {
            samples
                .iter()
                .skip(at)
                .step_by(channels)
                .map(|sample| f32::from_sample(*sample))
        };
        if channels > 1 && frames > 0 {
            let keep = (-(frames as f32) / (self.sample_rate * ENERGY_SECONDS)).exp();
            for (at, energy) in self.energies.iter_mut().enumerate() {
                let (sum, squares) = channel(at).fold((0.0, 0.0), |(sum, squares), sample| {
                    (sum + sample, squares + sample * sample)
                });
                let mean = sum / frames as f32;
                // An empty input can rest beside zero, which is not a sound.
                let heard = (squares / frames as f32 - mean * mean).max(0.0);
                *energy = *energy * keep + heard * (1.0 - keep);
            }
            let loudest = (0..channels)
                .max_by(|&a, &b| self.energies[a].total_cmp(&self.energies[b]))
                .unwrap_or_default();
            if self.energies[loudest] > self.energies[self.chosen] * CLEARLY_LOUDER {
                self.chosen = loudest;
            }
        }
        channel(self.chosen).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 48_000;
    const BLOCK: usize = 480;

    // One block with a tone of the given loudness on every channel.
    fn block(levels: &[f32]) -> Vec<f32> {
        (0..BLOCK)
            .flat_map(|at| {
                let wave = (at as f32 * std::f32::consts::TAU / 48.0).sin();
                levels.iter().map(move |level| wave * level)
            })
            .collect()
    }

    fn peak(samples: &[f32]) -> f32 {
        samples
            .iter()
            .fold(0.0, |peak, sample| peak.max(sample.abs()))
    }

    #[test]
    fn one_channel_stays_as_it_is() {
        let mut one = Loudest::new(1, RATE);
        assert_eq!(one.pick(&[i16::MIN, 0, 16_384]), vec![-1.0, 0.0, 0.5]);
        assert_eq!(one.pick(&[128u8]), vec![0.0]);
        assert!(one.pick::<f32>(&[]).is_empty());
    }

    #[test]
    fn one_live_microphone_among_many_inputs_keeps_its_loudness() {
        let mut levels = [0.0; 18];
        levels[7] = 0.4;
        let mut interface = Loudest::new(18, RATE);
        let heard = interface.pick(&block(&levels));
        assert_eq!(heard.len(), BLOCK);
        assert!((peak(&heard) - 0.4).abs() < 0.01);
    }

    #[test]
    fn a_quiet_moment_does_not_change_the_channel() {
        let mut pair = Loudest::new(2, RATE);
        for _ in 0..50 {
            pair.pick(&block(&[0.3, 0.2]));
        }
        assert_eq!(pair.chosen, 0);
        for turn in 0..100 {
            let levels = if turn % 2 == 0 {
                [0.1, 0.2]
            } else {
                [0.2, 0.1]
            };
            pair.pick(&block(&levels));
            assert_eq!(pair.chosen, 0);
        }
    }

    #[test]
    fn a_noisy_input_gives_way_to_the_voice() {
        let mut interface = Loudest::new(4, RATE);
        for _ in 0..50 {
            interface.pick(&block(&[0.0, 0.01, 0.0, 0.0]));
        }
        assert_eq!(interface.chosen, 1);
        interface.pick(&block(&[0.0, 0.01, 0.0, 0.3]));
        assert_eq!(interface.chosen, 3);
    }

    #[test]
    fn an_input_that_rests_beside_zero_is_not_loud() {
        let mut pair = Loudest::new(2, RATE);
        let mut sound = block(&[0.0, 0.1]);
        sound.iter_mut().step_by(2).for_each(|sample| *sample = 0.5);
        pair.pick(&sound);
        assert_eq!(pair.chosen, 1);
    }
}
