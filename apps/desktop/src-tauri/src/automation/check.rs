use std::path::PathBuf;
use std::time::Duration;

use serde::Serialize;

use crate::error::AppResult;
use crate::system::shell::{self, Keep, ShellEnd, ShellEnv, ShellResult, ShellRun};

const MAX_SECS: u64 = 600;
const OUTPUT_MAX_BYTES: usize = 64 * 1024;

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

async fn run(folder: PathBuf, command: &str, limit: Duration) -> AppResult<CheckResult> {
    let run = ShellRun {
        folder,
        command: command.to_string(),
        limit,
        keep: Keep {
            head: OUTPUT_MAX_BYTES,
            tail: 0,
        },
        env: ShellEnv::App,
    };
    let ShellResult { end, output, .. } = shell::run(run, |_| {}, std::future::pending()).await?;
    let (outcome, code) = match end {
        ShellEnd::Exited(status) if status.success() => (CheckOutcome::Passed, status.code()),
        ShellEnd::Exited(status) => (CheckOutcome::Failed, status.code()),
        ShellEnd::TimedOut | ShellEnd::Stopped => (CheckOutcome::TimedOut, None),
    };
    Ok(CheckResult {
        outcome,
        code,
        output,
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
