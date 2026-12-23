use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

use super::manifest::{FILE_PLACEHOLDER, PLUGIN_PLACEHOLDER};
use super::paths;
use crate::error::{AppError, AppResult};
use crate::plugins::probe::Locator;
use crate::system::process;

#[derive(Debug)]
pub struct Output {
    pub code: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

enum Unread {
    TooLarge,
    Io(std::io::Error),
}

// Both streams share one limit, counted as they arrive, so a program that floods is stopped, not buffered.
async fn read_counted(
    mut reader: impl AsyncRead + Unpin,
    total: &AtomicUsize,
    limit: usize,
) -> Result<Vec<u8>, Unread> {
    let mut bytes = Vec::new();
    let mut chunk = vec![0u8; 16 * 1024];
    loop {
        let read = reader.read(&mut chunk).await.map_err(Unread::Io)?;
        if read == 0 {
            return Ok(bytes);
        }
        if total.fetch_add(read, Ordering::Relaxed) + read > limit {
            return Err(Unread::TooLarge);
        }
        bytes.extend_from_slice(&chunk[..read]);
    }
}

struct KillOnDrop(Option<u32>);

impl Drop for KillOnDrop {
    fn drop(&mut self) {
        process::kill_group(self.0);
    }
}

pub async fn capped(
    mut command: Command,
    stdin: Vec<u8>,
    timeout: Duration,
    limit: usize,
) -> AppResult<Output> {
    let name = Path::new(command.as_std().get_program())
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = process::in_own_group(&mut command)
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not start {name}: {error}")))?;
    let mut group = KillOnDrop(child.id());
    let (Some(mut input), Some(stdout), Some(stderr)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err(AppError::msg(format!("Could not connect to {name}.")));
    };
    let total = AtomicUsize::new(0);
    let work = async {
        let write = async move {
            // A program that does not read its input ends the pipe; its exit code tells the rest.
            let _ = input.write_all(&stdin).await;
            Ok(())
        };
        let (_, stdout, stderr) = tokio::try_join!(
            write,
            read_counted(stdout, &total, limit),
            read_counted(stderr, &total, limit)
        )?;
        let status = child.wait().await.map_err(Unread::Io)?;
        Ok(Output {
            code: status.code(),
            stdout,
            stderr,
        })
    };
    match tokio::time::timeout(timeout, work).await {
        Ok(Ok(output)) => {
            // Reaped: its id may already belong to another program.
            group.0 = None;
            Ok(output)
        }
        Ok(Err(Unread::TooLarge)) => {
            let size = if limit >= 1024 * 1024 {
                format!("{} MB", limit / 1024 / 1024)
            } else {
                format!("{} KB", limit / 1024)
            };
            Err(AppError::msg(format!(
                "{name} printed more than {size}, so it was stopped."
            )))
        }
        Ok(Err(Unread::Io(error))) => Err(AppError::msg(format!("{name} failed: {error}"))),
        Err(_) => Err(AppError::msg(format!(
            "{name} did not finish within {} seconds, so it was stopped.",
            timeout.as_secs()
        ))),
    }
}

#[derive(Debug, PartialEq)]
pub struct Launch {
    pub program: PathBuf,
    pub args: Vec<String>,
}

fn fill(arg: &str, root: &str, file: Option<&str>) -> String {
    // One pass, so a file name that spells a placeholder is left as it is.
    let mut filled = String::with_capacity(arg.len());
    let mut rest = arg;
    while let Some(start) = rest.find('{') {
        filled.push_str(&rest[..start]);
        rest = &rest[start..];
        if let Some(after) = rest.strip_prefix(PLUGIN_PLACEHOLDER) {
            filled.push_str(root);
            rest = after;
        } else if let Some((after, file)) = rest.strip_prefix(FILE_PLACEHOLDER).zip(file) {
            filled.push_str(file);
            rest = after;
        } else {
            filled.push('{');
            rest = &rest[1..];
        }
    }
    filled.push_str(rest);
    filled
}

// Relative PATH entries are skipped: they would find a program inside the open project.
fn on_path(name: &str) -> Option<PathBuf> {
    let mut locator = Locator::new(PathBuf::new());
    locator.dirs.retain(|dir| dir.is_absolute());
    locator.on_path(name)
}

pub fn launch(command: &[String], root: &Path, file: Option<&Path>) -> AppResult<Launch> {
    let (program, args) = command
        .split_first()
        .ok_or_else(|| AppError::msg("The plugin names no program to run."))?;
    let program = match program.strip_prefix(&format!("{PLUGIN_PLACEHOLDER}/")) {
        Some(inside) => {
            paths::open_inside(root, inside)
                .map_err(|error| AppError::msg(format!("Could not run {inside}: {error}")))?
                .path
        }
        None => on_path(program)
            .ok_or_else(|| AppError::msg(format!("{program} was not found on this computer.")))?,
    };
    let root = root.to_string_lossy();
    let file = file.map(|file| file.to_string_lossy());
    Ok(Launch {
        program,
        args: args
            .iter()
            .map(|arg| fill(arg, &root, file.as_deref()))
            .collect(),
    })
}

impl Launch {
    pub fn command(&self, cwd: &Path) -> Command {
        let mut command = Command::new(&self.program);
        command.args(&self.args).current_dir(cwd);
        command
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn sh(script: &str) -> Command {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]);
        command
    }

    #[tokio::test]
    async fn output_and_the_exit_code_are_returned() {
        let output = capped(
            sh("cat; echo no >&2; exit 3"),
            b"hi".to_vec(),
            Duration::from_secs(5),
            1024,
        )
        .await
        .unwrap();
        assert_eq!(output.code, Some(3));
        assert_eq!(output.stdout, b"hi");
        assert_eq!(output.stderr, b"no\n");
    }

    #[tokio::test]
    async fn a_flood_on_either_stream_is_stopped() {
        for script in ["yes", "yes >&2", "yes & yes >&2"] {
            let error = capped(sh(script), Vec::new(), Duration::from_secs(20), 64 * 1024)
                .await
                .unwrap_err();
            assert!(error.to_string().contains("more than 64 KB"), "{error}");
        }
    }

    #[tokio::test]
    async fn a_slow_program_is_stopped_with_everything_it_started() {
        let temp = tempfile::tempdir().unwrap();
        let file = temp.path().join("late");
        let script = format!("(sleep 2; touch {}) & sleep 30", file.display());
        let error = capped(sh(&script), Vec::new(), Duration::from_millis(300), 1024)
            .await
            .unwrap_err();
        assert!(error.to_string().contains("did not finish"), "{error}");
        tokio::time::sleep(Duration::from_millis(2300)).await;
        assert!(!file.exists());
    }

    #[test]
    fn placeholders_are_filled_once() {
        assert_eq!(fill("{plugin}/x", "/p", None), "/p/x");
        assert_eq!(
            fill("--f={file}", "/p", Some("/a {plugin}")),
            "--f=/a {plugin}"
        );
        assert_eq!(fill("{file}", "/p", None), "{file}");
        assert_eq!(fill("{a}{{plugin}}", "/p", None), "{a}{/p}");
    }

    #[test]
    fn programs_come_from_the_path_or_the_plugin() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        std::fs::write(root.join("run"), "#!/bin/sh").unwrap();
        std::os::unix::fs::symlink("/bin/sh", root.join("out")).unwrap();
        let run = |program: &str| launch(&[program.to_owned()], &root, None);
        assert_eq!(run("{plugin}/run").unwrap().program, root.join("run"));
        assert!(run("{plugin}/out").is_err());
        assert!(run("sh").unwrap().program.is_absolute());
        assert!(run("no-such-program-here").is_err());
    }
}
