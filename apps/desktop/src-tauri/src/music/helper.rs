use std::io::{BufRead, BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::mpsc::{Receiver, channel};
use std::time::Duration;

use rodio::source::UniformSourceIterator;
use rodio::{ChannelCount, SampleRate, Source};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use super::engine::Problem;
use super::speaker;
use super::tags::{self, Tags};

const FLAG: &str = "--read-music";
const READY: &str = "music-helper-ready";
const PATIENCE: Duration = Duration::from_secs(10);
pub const MISSING: i32 = 2;
const DAMAGED: i32 = 1;

#[derive(Serialize, Deserialize)]
enum Job {
    Tags(PathBuf),
    Cover(PathBuf),
    Play {
        path: PathBuf,
        at: Duration,
        channels: ChannelCount,
        rate: SampleRate,
    },
}

#[derive(Debug, PartialEq, Eq)]
pub enum Silence {
    // It crashed or hung on this file.
    Died,
    Unavailable,
}

struct Running {
    child: Child,
    input: ChildStdin,
    lines: Receiver<String>,
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

// The decoders panic on some damaged files and a release build aborts on a panic, so files are opened in a process that may die.
#[derive(Default)]
pub struct Helper(Option<Running>);

impl Helper {
    pub fn tags(&mut self, path: &Path) -> Tags {
        self.ask(&Job::Tags(path.to_owned())).unwrap_or_default()
    }

    pub fn cover(&mut self, path: &Path) -> Option<String> {
        self.ask(&Job::Cover(path.to_owned())).ok().flatten()
    }

    fn ask<T: DeserializeOwned>(&mut self, job: &Job) -> Result<T, Silence> {
        let line = serde_json::to_string(job).map_err(|_| Silence::Unavailable)?;
        let mut running = match self.0.take() {
            Some(running) => running,
            None => start().map_err(|error| {
                eprintln!("Could not start the music helper: {error}");
                Silence::Unavailable
            })?,
        };
        writeln!(running.input, "{line}").map_err(|_| Silence::Died)?;
        let answer = running
            .lines
            .recv_timeout(PATIENCE)
            .map_err(|_| Silence::Died)?;
        self.0 = Some(running);
        serde_json::from_str(&answer).map_err(|_| Silence::Unavailable)
    }
}

pub fn play(
    path: &Path,
    at: Duration,
    channels: ChannelCount,
    rate: SampleRate,
) -> std::io::Result<(Child, ChildStdout)> {
    let job = serde_json::to_string(&Job::Play {
        path: path.to_owned(),
        at,
        channels,
        rate,
    })?;
    let (mut child, mut input, output) = launch()?;
    if let Err(error) = writeln!(input, "{job}") {
        let _ = child.kill();
        let _ = child.wait();
        return Err(error);
    }
    Ok((child, output))
}

// Read in bytes: what follows the line can be sound.
pub fn wait_until_ready(output: &mut impl BufRead) -> std::io::Result<bool> {
    let mut line = Vec::new();
    while output.read_until(b'\n', &mut line)? > 0 {
        if line.trim_ascii_end().ends_with(READY.as_bytes()) {
            return Ok(true);
        }
        line.clear();
    }
    Ok(false)
}

fn launch() -> std::io::Result<(Child, ChildStdin, ChildStdout)> {
    let mut command = Command::new(std::env::current_exe()?);
    #[cfg(not(test))]
    command.arg(FLAG);
    #[cfg(test)]
    command
        .args(["music::helper::tests::serves", "--exact", "--nocapture"])
        .env(FLAG, "1");
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let (Some(input), Some(output)) = (child.stdin.take(), child.stdout.take()) else {
        return Err(std::io::ErrorKind::BrokenPipe.into());
    };
    Ok((child, input, output))
}

fn start() -> std::io::Result<Running> {
    let (child, input, output) = launch()?;
    let (sender, lines) = channel();
    let running = Running {
        child,
        input,
        lines,
    };
    std::thread::Builder::new()
        .name("music-helper".to_owned())
        .spawn(move || {
            for line in BufReader::new(output).lines().map_while(Result::ok) {
                if sender.send(line).is_err() {
                    return;
                }
            }
        })?;
    while let Ok(line) = running.lines.recv_timeout(PATIENCE) {
        if line.ends_with(READY) {
            return Ok(running);
        }
    }
    Err(std::io::ErrorKind::TimedOut.into())
}

pub fn serve_if_asked() -> Option<i32> {
    std::env::args_os()
        .nth(1)
        .is_some_and(|argument| argument == FLAG)
        .then(serve)
}

fn serve() -> i32 {
    // Left to abort, macOS would tell the user that Mood Code quit unexpectedly.
    std::panic::set_hook(Box::new(|_| std::process::exit(1)));
    let mut output = std::io::stdout();
    if writeln!(output, "{READY}").is_err() {
        return 1;
    }
    for line in std::io::stdin().lines().map_while(Result::ok) {
        let answer = match serde_json::from_str(&line) {
            Ok(Job::Tags(path)) => serde_json::to_string(&tags::read(&path)),
            Ok(Job::Cover(path)) => serde_json::to_string(&tags::cover(&path)),
            Ok(Job::Play {
                path,
                at,
                channels,
                rate,
            }) => return stream(&path, at, channels, rate),
            Err(_) => return 1,
        };
        if !answer.is_ok_and(|answer| writeln!(output, "{answer}").is_ok()) {
            return 1;
        }
    }
    0
}

fn stream(path: &Path, at: Duration, channels: ChannelCount, rate: SampleRate) -> i32 {
    let mut source = match speaker::decoder(path) {
        Ok(source) => source,
        Err(Problem::Missing) => return MISSING,
        Err(_) => return DAMAGED,
    };
    let from = if !at.is_zero() && source.try_seek(at).is_ok() {
        at
    } else {
        Duration::ZERO
    };
    let mut output = BufWriter::with_capacity(1 << 16, std::io::stdout().lock());
    let write = || {
        writeln!(output, "{}", from.as_micros())?;
        for sample in UniformSourceIterator::new(source, channels, rate) {
            output.write_all(&sample.to_le_bytes())?;
        }
        output.flush()
    };
    // An error means that the app stopped listening.
    let _ = write();
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    // Not a test of its own: `start` runs this binary again with only this name.
    #[test]
    fn serves() {
        if std::env::var_os(FLAG).is_some() {
            std::process::exit(serve());
        }
    }

    fn wav(rate: u32) -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend(b"RIFF");
        bytes.extend((36 + 32_000u32).to_le_bytes());
        bytes.extend(b"WAVEfmt ");
        bytes.extend(16u32.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(1u16.to_le_bytes());
        bytes.extend(rate.to_le_bytes());
        bytes.extend((rate * 2).to_le_bytes());
        bytes.extend(2u16.to_le_bytes());
        bytes.extend(16u16.to_le_bytes());
        bytes.extend(b"data");
        bytes.extend(32_000u32.to_le_bytes());
        bytes.resize(44 + 32_000, 0);
        bytes
    }

    #[test]
    fn a_file_that_crashes_the_decoder_only_ends_the_helper() {
        let dir = tempfile::tempdir().unwrap();
        let (bad, good) = (dir.path().join("bad.wav"), dir.path().join("good.wav"));
        std::fs::write(&bad, wav(0)).unwrap();
        std::fs::write(&good, wav(8_000)).unwrap();
        let mut helper = Helper::default();
        assert_eq!(
            helper.ask::<Tags>(&Job::Tags(bad.clone())),
            Err(Silence::Died)
        );
        assert_eq!(helper.tags(&good).seconds, Some(2.0));
        assert_eq!(helper.cover(&bad), None);
    }
}
