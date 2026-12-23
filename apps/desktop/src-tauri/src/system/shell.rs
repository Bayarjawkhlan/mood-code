use std::collections::VecDeque;
use std::future::Future;
use std::path::PathBuf;
use std::process::{ExitStatus, Stdio};
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::Command;

use super::process::{in_own_group, kill_group};
use crate::error::{AppError, AppResult};

// A background job the command left behind can hold the pipe open after it has ended.
const DRAIN: Duration = Duration::from_millis(500);

// What a build or a test run needs to find its tools. Everything else in the app's environment (API keys of providers,
// tokens, agent sockets) stays out of a command the user is not watching.
const CLEAN_ENV: [&str; 38] = [
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "LANG",
    "TMPDIR",
    "TZ",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
    "XDG_DATA_HOME",
    "XDG_RUNTIME_DIR",
    "CARGO_HOME",
    "RUSTUP_HOME",
    "GOPATH",
    "GOROOT",
    "GOCACHE",
    "GOMODCACHE",
    "JAVA_HOME",
    "GRADLE_USER_HOME",
    "ANDROID_HOME",
    "ANDROID_SDK_ROOT",
    "NVM_DIR",
    "FNM_DIR",
    "VOLTA_HOME",
    "PNPM_HOME",
    "BUN_INSTALL",
    "DENO_DIR",
    "PYENV_ROOT",
    "RBENV_ROOT",
    "GEM_HOME",
    "GEM_PATH",
    "DEVELOPER_DIR",
    "SDKROOT",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "HOMEBREW_PREFIX",
];
// Without them test runners go into watch mode and tools draw progress bars.
const QUIET_ENV: [(&str, &str); 3] = [("CI", "1"), ("NO_COLOR", "1"), ("TERM", "dumb")];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ShellEnv {
    App,
    Clean,
}

// How much of the output stays: its start, and its end where a failure usually is.
#[derive(Clone, Copy, Debug)]
pub struct Keep {
    pub head: usize,
    pub tail: usize,
}

pub struct ShellRun {
    pub folder: PathBuf,
    pub command: String,
    pub limit: Duration,
    pub keep: Keep,
    pub env: ShellEnv,
}

#[derive(Debug)]
pub enum ShellEnd {
    Exited(ExitStatus),
    TimedOut,
    Stopped,
}

#[derive(Debug)]
pub struct ShellResult {
    pub end: ShellEnd,
    pub output: String,
    pub is_cut: bool,
}

struct Kept {
    keep: Keep,
    head: Vec<u8>,
    tail: VecDeque<u8>,
    lost: usize,
}

impl Kept {
    fn new(keep: Keep) -> Self {
        Self {
            keep,
            head: Vec::new(),
            tail: VecDeque::new(),
            lost: 0,
        }
    }

    fn push(&mut self, bytes: &[u8]) {
        let room = self.keep.head.saturating_sub(self.head.len());
        let (first, rest) = bytes.split_at(bytes.len().min(room));
        self.head.extend_from_slice(first);
        self.tail.extend(rest);
        let over = self.tail.len().saturating_sub(self.keep.tail);
        self.tail.drain(..over);
        self.lost += over;
    }

    fn into_text(mut self) -> String {
        if self.lost > 0 && self.keep.tail > 0 {
            self.head
                .extend_from_slice(format!("\n[… {} bytes left out …]\n", self.lost).as_bytes());
        }
        self.head.extend(self.tail);
        String::from_utf8_lossy(&self.head).into_owned()
    }
}

async fn read_into(stream: Option<impl AsyncRead + Unpin>, kept: &mut Kept) {
    let Some(mut stream) = stream else { return };
    let mut chunk = [0; 8192];
    while let Ok(read @ 1..) = stream.read(&mut chunk).await {
        kept.push(&chunk[..read]);
    }
}

// Ends everything the command started, also when the caller goes away in the middle of it.
struct GroupGuard(Option<u32>);

impl Drop for GroupGuard {
    fn drop(&mut self) {
        kill_group(self.0);
    }
}

pub fn clean_env() -> Vec<(String, String)> {
    let locale = |name: &str| name.starts_with("LC_");
    std::env::vars_os()
        .filter_map(|(name, value)| Some((name.into_string().ok()?, value.into_string().ok()?)))
        .filter(|(name, _)| CLEAN_ENV.contains(&name.as_str()) || locale(name))
        .chain(QUIET_ENV.map(|(name, value)| (name.to_string(), value.to_string())))
        .collect()
}

// Runs the text as it was written with `/bin/sh -c`. `on_start` gets the process group's id.
pub async fn run(
    ShellRun {
        folder,
        command,
        limit,
        keep,
        env,
    }: ShellRun,
    on_start: impl FnOnce(Option<u32>),
    stop: impl Future<Output = ()>,
) -> AppResult<ShellResult> {
    if !folder.is_dir() {
        return Err(AppError::msg(format!(
            "The folder {} is not there",
            folder.display()
        )));
    }
    let mut shell = Command::new("/bin/sh");
    shell
        .args(["-c", &command])
        .current_dir(folder)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if env == ShellEnv::Clean {
        shell.env_clear().envs(clean_env());
    }
    in_own_group(&mut shell);
    let mut child = shell.spawn()?;
    let group = GroupGuard(child.id());
    on_start(child.id());
    let (stdout, stderr) = (child.stdout.take(), child.stderr.take());
    let (mut out, mut err) = (Kept::new(keep), Kept::new(keep));
    let ended = {
        let reading =
            async { tokio::join!(read_into(stdout, &mut out), read_into(stderr, &mut err)) };
        tokio::pin!(reading, stop);
        let deadline = tokio::time::sleep(limit);
        tokio::pin!(deadline);
        let mut is_read = false;
        let ended = loop {
            tokio::select! {
                status = child.wait() => {
                    if !is_read {
                        let _ = tokio::time::timeout(DRAIN, &mut reading).await;
                    }
                    break Some(ShellEnd::Exited(status?));
                }
                _ = &mut deadline => break Some(ShellEnd::TimedOut),
                () = &mut stop => break None,
                _ = &mut reading, if !is_read => is_read = true,
            }
        };
        drop(group);
        ended.unwrap_or(ShellEnd::Stopped)
    };
    if !matches!(ended, ShellEnd::Exited(_)) {
        let _ = child.wait().await;
    }
    let is_cut = out.lost + err.lost > 0;
    let output = format!("{}{}", out.into_text(), err.into_text());
    Ok(ShellResult {
        end: ended,
        output: output.trim().to_string(),
        is_cut,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shell_run(folder: &std::path::Path, command: &str, env: ShellEnv) -> ShellRun {
        ShellRun {
            folder: folder.into(),
            command: command.into(),
            limit: Duration::from_secs(10),
            keep: Keep { head: 20, tail: 20 },
            env,
        }
    }

    #[tokio::test]
    async fn long_output_keeps_its_start_and_its_end() {
        let dir = tempfile::tempdir().unwrap();
        let command = "echo first; yes 2>/dev/null | head -c 5000; echo last";
        let result = run(
            shell_run(dir.path(), command, ShellEnv::App),
            |_| {},
            std::future::pending(),
        )
        .await
        .unwrap();
        assert!(result.is_cut);
        assert!(result.output.starts_with("first") && result.output.ends_with("last"));
        assert!(result.output.contains("bytes left out"));
        assert!(result.output.len() < 100);
    }

    #[tokio::test]
    async fn a_clean_environment_has_the_path_and_nothing_secret() {
        let dir = tempfile::tempdir().unwrap();
        let mut run_env = shell_run(dir.path(), "env", ShellEnv::Clean);
        run_env.keep = Keep {
            head: 100_000,
            tail: 0,
        };
        let result = run(run_env, |_| {}, std::future::pending()).await.unwrap();
        let names: Vec<&str> = result
            .output
            .lines()
            .filter_map(|line| line.split_once('=').map(|(name, _)| name))
            .collect();
        assert!(names.contains(&"PATH") && names.contains(&"CI"));
        // Cargo sets this one for every test, and it stands for whatever else the app was started with.
        assert!(std::env::var_os("CARGO_MANIFEST_DIR").is_some());
        assert!(!names.contains(&"CARGO_MANIFEST_DIR"));
        for name in CLEAN_ENV {
            for part in ["TOKEN", "KEY", "SECRET", "PASSWORD", "AUTH"] {
                assert!(!name.contains(part));
            }
        }
    }

    #[tokio::test]
    async fn a_caller_that_goes_away_takes_the_whole_group_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let work = run(
            shell_run(
                dir.path(),
                "(sleep 1; touch late) & sleep 30",
                ShellEnv::App,
            ),
            |_| {},
            std::future::pending(),
        );
        assert!(
            tokio::time::timeout(Duration::from_millis(200), work)
                .await
                .is_err()
        );
        tokio::time::sleep(Duration::from_millis(1_300)).await;
        assert!(!dir.path().join("late").exists());
    }
}
