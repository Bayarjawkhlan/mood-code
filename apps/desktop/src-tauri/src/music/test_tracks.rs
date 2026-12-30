use std::f64::consts::TAU;
use std::path::Path;

use super::tracks::DefaultTrack;

const RATE: u32 = 22_050;
const SECONDS: u32 = 24;
const HEADER: u32 = 44;
const DATA: u32 = RATE * SECONDS * 2;

struct Tone {
    id: &'static str,
    title: &'static str,
    file: &'static str,
    chord: [f64; 3],
}

const TONES: [Tone; 4] = [
    Tone {
        id: "test-1",
        title: "Test tone in A",
        file: "test-1.wav",
        chord: [220.0, 261.63, 329.63],
    },
    Tone {
        id: "test-2",
        title: "Test tone in F",
        file: "test-2.wav",
        chord: [174.61, 220.0, 261.63],
    },
    Tone {
        id: "test-3",
        title: "Test tone in C",
        file: "test-3.wav",
        chord: [130.81, 164.81, 196.0],
    },
    Tone {
        id: "test-4",
        title: "Test tone in G",
        file: "test-4.wav",
        chord: [196.0, 246.94, 293.66],
    },
];

pub fn all() -> Vec<DefaultTrack> {
    TONES
        .iter()
        .map(|tone| {
            DefaultTrack::test(
                tone.id,
                tone.title,
                tone.file,
                f64::from(SECONDS),
                u64::from(HEADER + DATA),
            )
        })
        .collect()
}

pub fn write(dir: &Path, file: &str) -> std::io::Result<()> {
    let tone = TONES
        .iter()
        .find(|tone| tone.file == file)
        .ok_or(std::io::ErrorKind::NotFound)?;
    std::fs::create_dir_all(dir)?;
    let part = dir.join(format!(".{file}.part"));
    std::fs::write(&part, wav(tone))?;
    std::fs::rename(part, dir.join(file))
}

fn wav(tone: &Tone) -> Vec<u8> {
    let mut bytes = Vec::with_capacity((HEADER + DATA) as usize);
    bytes.extend(b"RIFF");
    bytes.extend((HEADER - 8 + DATA).to_le_bytes());
    bytes.extend(b"WAVEfmt ");
    bytes.extend(16u32.to_le_bytes());
    bytes.extend(1u16.to_le_bytes());
    bytes.extend(1u16.to_le_bytes());
    bytes.extend(RATE.to_le_bytes());
    bytes.extend((RATE * 2).to_le_bytes());
    bytes.extend(2u16.to_le_bytes());
    bytes.extend(16u16.to_le_bytes());
    bytes.extend(b"data");
    bytes.extend(DATA.to_le_bytes());
    for index in 0..RATE * SECONDS {
        let time = f64::from(index) / f64::from(RATE);
        let ends = time.min(f64::from(SECONDS) - time).clamp(0.0, 1.0);
        let swell = 0.25f64.mul_add((TAU * time / 6.0).sin(), 0.75);
        let sound: f64 = tone
            .chord
            .iter()
            .map(|hertz| (TAU * hertz * time).sin())
            .sum();
        #[allow(clippy::cast_possible_truncation, reason = "clamped to an i16")]
        let sample = (sound / 3.0 * swell * ends * 9_000.0).clamp(-32_000.0, 32_000.0) as i16;
        bytes.extend(sample.to_le_bytes());
    }
    bytes
}
