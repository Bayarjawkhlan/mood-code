use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;

use crate::error::{AppError, AppResult};
use crate::system::process::{in_own_group, kill_group};

const MAX_SECS: u64 = 600;
const OUTPUT_MAX_BYTES: usize = 64 * 1024;
// A background job the command left behind can hold the pipe open after it has ended.
const DRAIN: Duration = Duration::from_millis(500);

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum CheckOutcome {
    Passed,
    Failed,
    TimedOut,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    outcome: CheckOutcome,
    code: Option<i32>,
    output: String,
}

async fn read_capped(stream: Option<impl AsyncRead + Unpin>, kept: &mut Vec<u8>) {
    let Some(mut stream) = stream else { return };
    let mut chunk = [0; 8192];
    while let Ok(read @ 1..) = stream.read(&mut chunk).await {
        let room = OUTPUT_MAX_BYTES.saturating_sub(kept.len());
        kept.extend_from_slice(&chunk[..read.min(room)]);
    }
}

async fn run(folder: PathBuf, command: &str, limit: Duration) -> AppResult<CheckResult> {
    if !folder.is_dir() {
        return Err(AppError::msg(format!(
            "The folder {} is not there",
            folder.display()
        )));
    }
    let mut shell = Command::new("/bin/sh");
    shell
        .args(["-c", command])
        .current_dir(folder)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    in_own_group(&mut shell);
    let mut child = shell.spawn()?;
    let pid = child.id();
    let (stdout, stderr) = (child.stdout.take(), child.stderr.take());
    let (mut out, mut err) = (Vec::new(), Vec::new());
    let status = {
        let reading =
            async { tokio::join!(read_capped(stdout, &mut out), read_capped(stderr, &mut err)) };
        tokio::pin!(reading);
        let ended = tokio::time::timeout(limit, async {
            let mut done = false;
            loop {
                tokio::select! {
                    status = child.wait() => {
                        if !done {
                            let _ = tokio::time::timeout(DRAIN, &mut reading).await;
                        }
                        return status;
                    }
                    _ = &mut reading, if !done => done = true,
                }
            }
        })
        .await;
        kill_group(pid);
        ended
    };
    let mut output = String::from_utf8_lossy(&out).into_owned();
    if !err.is_empty() {
        output.push_str(&String::from_utf8_lossy(&err));
    }
    let output = output.trim().to_string();
    Ok(match status {
        Ok(status) => {
            let status = status?;
            CheckResult {
                outcome: if status.success() {
                    CheckOutcome::Passed
                } else {
                    CheckOutcome::Failed
                },
                code: status.code(),
                output,
            }
        }
        Err(_) => {
            let _ = child.wait().await;
            CheckResult {
                outcome: CheckOutcome::TimedOut,
                code: None,
                output,
            }
        }
    })
}

// The command is the owner's text, run as it was written: nothing from an event is ever put into it or its environment.
#[tauri::command]
pub async fn automation_check(
    folder: String,
    command: String,
    timeout_secs: u64,
) -> AppResult<CheckResult> {
    let limit = Duration::from_secs(timeout_secs.clamp(1, MAX_SECS));
    run(PathBuf::from(folder), &command, limit).await
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use super::*;

    async fn check(command: &str, millis: u64) -> CheckResult {
        let dir = tempfile::tempdir().unwrap();
        run(dir.path().into(), command, Duration::from_millis(millis))
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn the_exit_code_decides_and_the_output_is_kept() {
        let passed = check("echo three; echo note >&2", 5_000).await;
        assert_eq!(passed.outcome, CheckOutcome::Passed);
        assert_eq!(passed.output, "three\nnote");
        let failed = check("echo nothing; exit 3", 5_000).await;
        assert_eq!(failed.outcome, CheckOutcome::Failed);
        assert_eq!(failed.code, Some(3));
        assert!(
            run("/nowhere/at/all".into(), "true", Duration::from_secs(1))
                .await
                .is_err()
        );
    }

    #[tokio::test]
    async fn a_command_over_its_time_is_stopped_with_its_children() {
        let dir = tempfile::tempdir().unwrap();
        let started = Instant::now();
        let result = run(
            dir.path().into(),
            "echo first; (sleep 2; touch late) & sleep 30",
            Duration::from_millis(400),
        )
        .await
        .unwrap();
        assert_eq!(result.outcome, CheckOutcome::TimedOut);
        assert_eq!(result.output, "first");
        assert!(started.elapsed() < Duration::from_secs(5));
        tokio::time::sleep(Duration::from_millis(2_300)).await;
        assert!(!dir.path().join("late").exists());
    }

    #[tokio::test]
    async fn a_job_left_behind_does_not_hold_the_check_and_long_output_is_cut() {
        let started = Instant::now();
        let result = check("echo done; sleep 20 &", 10_000).await;
        assert_eq!(result.outcome, CheckOutcome::Passed);
        assert_eq!(result.output, "done");
        assert!(started.elapsed() < Duration::from_secs(5));
        let long = check("yes 2>/dev/null | head -c 300000", 10_000).await;
        assert_eq!(long.outcome, CheckOutcome::Passed);
        assert!(long.output.len() <= OUTPUT_MAX_BYTES);
    }
}
