use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use regex::Regex;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tokio::sync::Notify;

use super::clean::Clean;
use crate::app::store::data_dir;
use crate::error::blocking;
use crate::error::{AppError, AppResult};
use crate::git::source_control::GitProbe;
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
    // It fails in a clean copy of the commit and passes in the agent's folder.
    OnlyThere,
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

    fn begin<'a>(&'a self, id: &'a str) -> AppResult<Entry<'a>> {
        let stop = Arc::new(Notify::new());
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
        Ok(Entry {
            checks: self,
            id,
            stop,
        })
    }

    #[cfg(test)]
    async fn run(&self, id: &str, run: ShellRun) -> AppResult<JobCheckResult> {
        self.begin(id)?.run(run).await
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
    stop: Arc<Notify>,
}

impl Entry<'_> {
    async fn run(&self, run: ShellRun) -> AppResult<JobCheckResult> {
        let started = Instant::now();
        let result = shell::run(
            run,
            |group| {
                if let Some(running) = self.checks.lock().get_mut(self.id) {
                    running.group = group;
                }
            },
            // A stop that came while the folder was being made ends the run right away.
            self.stop.notified(),
        )
        .await?;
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
pub fn plain(text: &str) -> String {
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

// The commit to check, and where the owner keeps the project.
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CheckedCommit {
    commit: String,
    base: Option<(String, String)>,
    owner: String,
    // A failure is not tried again in the folder itself, which can be the owner's own checkout.
    is_alone: bool,
}

pub fn clean_root(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(data_dir(app)?.join("checks"))
}

// What a quit left behind. Nothing in there is anybody's work.
pub fn clear_clean_copies(app: &AppHandle) {
    // Listed now, so a check that starts in a moment keeps its folder.
    let Ok(left) = clean_root(app).and_then(|root| Ok(std::fs::read_dir(root)?)) else {
        return;
    };
    let left: Vec<PathBuf> = left.flatten().map(|entry| entry.path()).collect();
    std::thread::spawn(move || {
        for dir in left {
            let _ = std::fs::remove_dir_all(dir);
        }
    });
}

fn shell_run(folder: PathBuf, command: &str, limit_secs: u64) -> ShellRun {
    ShellRun {
        folder,
        // One stream, so an error stands where it happened.
        command: format!("exec 2>&1\n{command}"),
        limit: Duration::from_secs(limit_secs.clamp(MIN_SECS, MAX_SECS)),
        keep: KEEP,
        env: ShellEnv::Clean,
    }
}

async fn check(
    entry: Entry<'_>,
    folder: PathBuf,
    command: &str,
    limit_secs: u64,
    commit: Option<(CheckedCommit, PathBuf)>,
) -> AppResult<JobCheckResult> {
    let Some((checked, dir)) = commit else {
        return entry.run(shell_run(folder, command, limit_secs)).await;
    };
    let is_alone = checked.is_alone;
    let made = {
        let (dir, folder) = (dir.clone(), folder.clone());
        blocking(move || {
            Clean {
                folder: &folder,
                commit: &checked.commit,
                base: checked
                    .base
                    .as_ref()
                    .map(|(branch, commit)| (branch.as_str(), commit.as_str())),
                owner: Some(std::path::Path::new(&checked.owner)),
            }
            .make(&dir)
        })
        .await
    };
    let result = match made {
        Ok(clean) => entry.run(shell_run(clean, command, limit_secs)).await,
        Err(error) => Err(error),
    };
    let shown = dir.to_string_lossy().into_owned();
    // A folder with its dependencies can take a while to go, and nobody waits for it.
    drop(tokio::task::spawn_blocking(move || {
        std::fs::remove_dir_all(dir)
    }));
    let mut result = result?;
    result.output = result.output.replace(&shown, ".");
    if is_alone || result.outcome != JobCheckOutcome::Failed {
        return Ok(result);
    }
    // Whether the work is at fault or the clean copy lacks something. The agent can only repeat what its folder shows.
    let there = entry.run(shell_run(folder, command, limit_secs)).await?;
    Ok(match there.outcome {
        JobCheckOutcome::Passed => JobCheckResult {
            outcome: JobCheckOutcome::OnlyThere,
            ..result
        },
        _ => there,
    })
}

// The page sends the text the user confirmed for the project. Nothing here reads it from the worktree.
#[tauri::command]
#[allow(
    clippy::too_many_arguments,
    reason = "Tauri passes the app and its state as arguments"
)]
pub async fn job_check_run(
    app: AppHandle,
    checks: State<'_, JobChecks>,
    probe: State<'_, GitProbe>,
    run_id: String,
    folder: String,
    command: String,
    limit_secs: u64,
    commit: Option<CheckedCommit>,
) -> AppResult<JobCheckResult> {
    if command.trim().is_empty() {
        return Err(AppError::msg("There is no check command"));
    }
    if commit.is_some() {
        probe.require().await?;
    }
    let commit = commit
        .map(|commit| {
            Ok::<_, AppError>((
                commit,
                clean_root(&app)?.join(uuid::Uuid::new_v4().to_string()),
            ))
        })
        .transpose()?;
    let entry = checks.begin(&run_id)?;
    check(entry, PathBuf::from(folder), &command, limit_secs, commit).await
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
        super::shell_run(folder.into(), command, 20)
    }

    #[tokio::test]
    async fn the_check_that_counts_sees_only_the_commit() {
        use crate::jobs::repo::testing::*;
        let repo = Repo::new(&[("a.txt", "right\n")]);
        let job = repo.job("x", "main");
        write(&job, &[("a.txt", "wrong\n")]);
        commit_all(&job, "x");
        let dir = tempfile::tempdir().unwrap();
        let checks = JobChecks::default();
        let run = |command: &'static str| {
            let checked = CheckedCommit {
                commit: repo.tip("job/x"),
                base: Some(("main".into(), repo.tip("main"))),
                owner: repo.root().to_string_lossy().into_owned(),
                is_alone: false,
            };
            let copy = dir.path().join(uuid::Uuid::new_v4().to_string());
            let entry = checks.begin("job").unwrap();
            check(entry, job.clone(), command, 20, Some((checked, copy)))
        };
        let is_right = "pwd; grep right a.txt";
        assert_eq!(
            run(is_right).await.unwrap().outcome,
            JobCheckOutcome::Failed
        );
        // Repaired on the disk only, with Git told to look away.
        repo_line(&job, &["update-index", "--skip-worktree", "a.txt"]);
        write(&job, &[("a.txt", "right\n")]);
        let there = run(is_right).await.unwrap();
        assert_eq!(there.outcome, JobCheckOutcome::OnlyThere);
        assert!(!there.output.contains(&*dir.path().to_string_lossy()));
        let made = run("grep wrong a.txt && touch made").await.unwrap();
        assert_eq!(made.outcome, JobCheckOutcome::Passed);
        assert!(!job.join("made").exists());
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
