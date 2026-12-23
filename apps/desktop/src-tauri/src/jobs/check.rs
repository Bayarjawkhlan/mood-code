use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use regex::Regex;
use serde::Serialize;
use tauri::State;
use tokio::sync::Notify;

use crate::error::{AppError, AppResult};
use crate::system::process::kill_group;
use crate::system::shell::{self, Keep, ShellEnd, ShellEnv, ShellRun};

const MIN_SECS: u64 = 10;
const MAX_SECS: u64 = 2 * 60 * 60;
// It goes to an agent and is saved with the job, so it is a page and not a log.
const KEEP: Keep = Keep {
    head: 3 * 1024,
    tail: 9 * 1024,
};

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum JobCheckOutcome {
    Passed,
    Failed,
    TimedOut,
    Stopped,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct JobCheckResult {
    outcome: JobCheckOutcome,
    code: Option<i32>,
    output: String,
    is_cut: bool,
    duration_ms: u64,
}

#[derive(Default)]
struct Running {
    group: Option<u32>,
    stop: Arc<Notify>,
}

#[derive(Clone, Default)]
pub struct JobChecks(Arc<Mutex<HashMap<String, Running>>>);

impl JobChecks {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Running>> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    // Called when the app exits, when no async task runs any more.
    pub fn kill_all_now(&self) {
        for running in self.lock().values() {
            kill_group(running.group);
        }
    }

    async fn run(&self, id: &str, run: ShellRun) -> AppResult<JobCheckResult> {
        let stop = Arc::new(Notify::new());
        {
            let mut all = self.lock();
            if all.contains_key(id) {
                return Err(AppError::msg("This check is already running"));
            }
            all.insert(
                id.to_string(),
                Running {
                    group: None,
                    stop: stop.clone(),
                },
            );
        }
        let entry = Entry { checks: self, id };
        let started = Instant::now();
        let result = shell::run(
            run,
            |group| {
                if let Some(running) = self.lock().get_mut(id) {
                    running.group = group;
                }
            },
            stop.notified(),
        )
        .await;
        drop(entry);
        let result = result?;
        let (outcome, code) = match result.end {
            ShellEnd::Exited(status) if status.success() => {
                (JobCheckOutcome::Passed, status.code())
            }
            ShellEnd::Exited(status) => (JobCheckOutcome::Failed, status.code()),
            ShellEnd::TimedOut => (JobCheckOutcome::TimedOut, None),
            ShellEnd::Stopped => (JobCheckOutcome::Stopped, None),
        };
        Ok(JobCheckResult {
            outcome,
            code,
            output: plain(&result.output),
            is_cut: result.is_cut,
            duration_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        })
    }

    fn stop(&self, id: &str) {
        if let Some(running) = self.lock().get(id) {
            running.stop.notify_one();
        }
    }
}

struct Entry<'a> {
    checks: &'a JobChecks,
    id: &'a str,
}

impl Drop for Entry<'_> {
    fn drop(&mut self) {
        self.checks.lock().remove(self.id);
    }
}

static ESCAPES: LazyLock<Regex> = LazyLock::new(|| {
    #[allow(clippy::expect_used)]
    Regex::new(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-_])")
        .expect("a fixed pattern")
});

// Colors go, and of a line that was drawn over again only what it showed last stays.
fn plain(text: &str) -> String {
    ESCAPES
        .replace_all(text, "")
        .lines()
        .map(|line| {
            line.trim_end_matches('\r')
                .rsplit('\r')
                .next()
                .unwrap_or_default()
                .trim_end()
        })
        .collect::<Vec<_>>()
        .join("\n")
        .replace(|c: char| c.is_control() && c != '\n' && c != '\t', "")
}

// The page sends the text the user confirmed for the project. Nothing here reads it from the worktree.
#[tauri::command]
pub async fn job_check_run(
    checks: State<'_, JobChecks>,
    run_id: String,
    folder: String,
    command: String,
    limit_secs: u64,
) -> AppResult<JobCheckResult> {
    if command.trim().is_empty() {
        return Err(AppError::msg("There is no check command"));
    }
    let run = ShellRun {
        folder: PathBuf::from(folder),
        // One stream, so an error stands where it happened.
        command: format!("exec 2>&1\n{command}"),
        limit: Duration::from_secs(limit_secs.clamp(MIN_SECS, MAX_SECS)),
        keep: KEEP,
        env: ShellEnv::Clean,
    };
    checks.run(&run_id, run).await
}

#[tauri::command]
pub async fn job_check_stop(checks: State<'_, JobChecks>, run_id: String) -> AppResult<()> {
    checks.stop(&run_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shell_run(folder: &std::path::Path, command: &str) -> ShellRun {
        ShellRun {
            folder: folder.into(),
            command: command.into(),
            limit: Duration::from_secs(20),
            keep: KEEP,
            env: ShellEnv::Clean,
        }
    }

    #[tokio::test]
    async fn a_stopped_check_ends_with_everything_it_started() {
        let dir = tempfile::tempdir().unwrap();
        let checks = JobChecks::default();
        let started = Instant::now();
        let command = "echo begun; (sleep 1; touch late) & sleep 30";
        let (result, ()) = tokio::join!(checks.run("job", shell_run(dir.path(), command)), async {
            tokio::time::sleep(Duration::from_millis(300)).await;
            assert!(
                checks
                    .run("job", shell_run(dir.path(), "true"))
                    .await
                    .is_err()
            );
            checks.stop("job");
        });
        let result = result.unwrap();
        assert_eq!(result.outcome, JobCheckOutcome::Stopped);
        assert_eq!(result.output, "begun");
        assert!(started.elapsed() < Duration::from_secs(5));
        tokio::time::sleep(Duration::from_millis(1_200)).await;
        assert!(!dir.path().join("late").exists());
        assert!(checks.lock().is_empty());
        let next = checks.run("job", shell_run(dir.path(), "exit 4")).await;
        assert_eq!(next.unwrap().code, Some(4));
    }

    #[tokio::test]
    async fn an_exit_of_the_app_ends_the_checks() {
        let dir = tempfile::tempdir().unwrap();
        let checks = JobChecks::default();
        let (result, ()) = tokio::join!(
            checks.run("job", shell_run(dir.path(), "sleep 30")),
            async {
                tokio::time::sleep(Duration::from_millis(200)).await;
                checks.kill_all_now();
            }
        );
        assert_eq!(result.unwrap().outcome, JobCheckOutcome::Failed);
    }

    #[test]
    fn output_loses_colors_and_redrawn_lines() {
        assert_eq!(
            plain("\u{1b}[31mFAIL\u{1b}[0m a.ts\r\n10%\r50%\r100%\nend \u{7}"),
            "FAIL a.ts\n100%\nend "
        );
    }
}
