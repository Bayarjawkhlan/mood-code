use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{Manager, State};
use tokio::process::Command;
use tokio::sync::Mutex;

use crate::error::{AppError, AppResult};
use crate::formatter::builtin::{is_executable, system_dirs};
use crate::git::output;
use crate::providers::parse_version;

const PROBE_TIMEOUT: Duration = Duration::from_secs(15);
const XCODE_SELECT_TIMEOUT: Duration = Duration::from_secs(5);
const SYSTEM_GIT: &str = "/usr/bin/git";
const AZURE_EXTENSION: &str = "az extension add --name azure-devops";

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum ScmProvider {
    Github,
    Gitlab,
    Forgejo,
    AzureDevops,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ScmState {
    Missing,
    SignedOut,
    SignedIn { account: Option<String> },
    NeedsSetup { detail: String },
    Unknown { detail: String },
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScmProviderStatus {
    provider: ScmProvider,
    version: Option<String>,
    path: Option<String>,
    state: ScmState,
    // A shell command for a terminal tab; None when installed or when there is no Homebrew to run it with.
    install: Option<String>,
    sign_in: String,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum GitMissing {
    NotFound,
    CommandLineTools,
    Broken,
}

impl GitMissing {
    fn message(self) -> &'static str {
        match self {
            Self::NotFound => {
                "Git is not installed. Install it from the Git tab or Settings → Source control."
            }
            Self::CommandLineTools => {
                "Git needs Apple's Command Line Tools, which are not installed. Install them from the Git tab or \
                 Settings → Source control."
            }
            Self::Broken => "Git does not run on this Mac. See Settings → Source control.",
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum GitTool {
    Ready {
        version: String,
        path: String,
    },
    Missing {
        reason: GitMissing,
        detail: Option<String>,
        homebrew: bool,
    },
}

// The stub /usr/bin/git asks macOS to show the Command Line Tools installer each time it runs, so git commands
// check this cached answer before they spawn anything.
#[derive(Default)]
pub struct GitProbe(Mutex<Option<GitTool>>);

// For code without the managed state (the formatter); false until the first probe finds git.
static GIT_READY: AtomicBool = AtomicBool::new(false);

pub fn git_ready_cached() -> bool {
    GIT_READY.load(Ordering::Relaxed)
}

#[cfg(all(test, unix))]
pub fn assume_git_ready() {
    GIT_READY.store(true, Ordering::Relaxed);
}

impl GitProbe {
    // The lock is held across the probe so concurrent first callers wait for one probe instead of each spawning git.
    pub async fn status(&self, force: bool) -> GitTool {
        let mut slot = self.0.lock().await;
        if !force && let Some(tool) = slot.as_ref() {
            return tool.clone();
        }
        let tool = probe_git(&Lookup::system()).await;
        GIT_READY.store(matches!(tool, GitTool::Ready { .. }), Ordering::Relaxed);
        *slot = Some(tool.clone());
        tool
    }

    pub async fn require(&self) -> AppResult<()> {
        match self.status(false).await {
            GitTool::Ready { .. } => Ok(()),
            GitTool::Missing { reason, .. } => Err(AppError::msg(reason.message())),
        }
    }

    pub async fn is_ready(&self) -> bool {
        self.require().await.is_ok()
    }
}

// The formatter reads `git_ready_cached`, so the first probe runs at launch rather than on first use.
pub fn warm_git_probe(app: &tauri::AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        app.state::<GitProbe>().status(false).await;
    });
}

struct Spec {
    binary: &'static str,
    install: &'static str,
    sign_in: &'static str,
}

fn spec(provider: ScmProvider) -> Spec {
    match provider {
        ScmProvider::Github => Spec {
            binary: "gh",
            install: "brew install gh",
            sign_in: "gh auth login",
        },
        ScmProvider::Gitlab => Spec {
            binary: "glab",
            install: "brew install glab",
            sign_in: "glab auth login",
        },
        ScmProvider::Forgejo => Spec {
            binary: "fj",
            install: "brew install forgejo-cli",
            sign_in: "fj -H codeberg.org auth login",
        },
        ScmProvider::AzureDevops => Spec {
            binary: "az",
            install: "brew install azure-cli && az extension add --name azure-devops",
            sign_in: "az login",
        },
    }
}

struct Lookup {
    // Debug builds only: a folder searched first, whose install commands write fake CLIs.
    fake: Option<PathBuf>,
    dirs: Vec<PathBuf>,
}

impl Lookup {
    fn system() -> Self {
        Self {
            fake: debug_env("MOOD_CODE_FAKE_SCM_DIR").map(PathBuf::from),
            dirs: system_dirs(),
        }
    }

    fn find(&self, program: &str) -> Option<PathBuf> {
        self.fake
            .iter()
            .chain(&self.dirs)
            .map(|dir| dir.join(program))
            .find(|candidate| is_executable(candidate))
    }
}

fn debug_env(name: &str) -> Option<std::ffi::OsString> {
    if cfg!(debug_assertions) {
        std::env::var_os(name)
    } else {
        None
    }
}

fn shell_quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', r"'\''"))
}

fn fake_write(dir: &Path, binary: &str) -> String {
    let script = dir.join(binary);
    let marker = dir.join(format!("{binary}.signed-in"));
    let lines = [
        "#!/bin/sh".to_string(),
        format!(
            "case \"$1\" in --version|version) echo \"{binary} version 9.9.9 (fake)\"; exit 0;; extension) exit 0;; esac"
        ),
        format!(
            "[ -e \"{}\" ] && echo \"Logged in to fake.example as fake-user\" && exit 0",
            marker.display()
        ),
        "exit 1".to_string(),
    ];
    let lines: Vec<String> = lines.iter().map(|line| shell_quote(line)).collect();
    let script = shell_quote(&script.to_string_lossy());
    format!(
        "mkdir -p {} && printf '%s\\n' {} > {script} && chmod +x {script}",
        shell_quote(&dir.to_string_lossy()),
        lines.join(" ")
    )
}

fn fake_sign_in(dir: &Path, binary: &str) -> String {
    format!(
        "touch {}",
        shell_quote(&dir.join(format!("{binary}.signed-in")).to_string_lossy())
    )
}

fn commands(spec: &Spec, fake: Option<&Path>, homebrew: bool) -> (Option<String>, String) {
    match fake {
        Some(dir) => (
            Some(format!("sleep 3 && {}", fake_write(dir, spec.binary))),
            fake_sign_in(dir, spec.binary),
        ),
        None => (
            homebrew.then(|| spec.install.to_string()),
            spec.sign_in.to_string(),
        ),
    }
}

async fn run_probe(path: &Path, args: &[&str]) -> AppResult<Output> {
    let mut command = Command::new(path);
    command
        .args(args)
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GLAB_CHECK_UPDATE", "false")
        .env("NO_COLOR", "1")
        .kill_on_drop(true);
    output(command, None, PROBE_TIMEOUT).await
}

fn both_streams(result: &Output) -> String {
    format!(
        "{}\n{}",
        String::from_utf8_lossy(&result.stdout),
        String::from_utf8_lossy(&result.stderr)
    )
}

fn first_line(text: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(str::to_string)
}

// gh: "Logged in to github.com account NAME (keyring)"; older gh and glab: "Logged in to HOST as NAME (...)".
fn account_in(text: &str) -> Option<String> {
    text.lines()
        .filter(|line| line.contains("Logged in to"))
        .find_map(|line| {
            let words: Vec<&str> = line.split_whitespace().collect();
            let at = words
                .iter()
                .position(|word| *word == "account" || *word == "as")?;
            let name = words.get(at + 1)?.trim_matches(|c: char| {
                !(c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | '@'))
            });
            (!name.is_empty()).then(|| name.to_string())
        })
}

fn probe_failed(error: AppError) -> ScmState {
    ScmState::Unknown {
        detail: error.to_string(),
    }
}

async fn status_command_auth(path: &Path, args: &[&str]) -> ScmState {
    match run_probe(path, args).await {
        Ok(result) => match account_in(&both_streams(&result)) {
            Some(account) => ScmState::SignedIn {
                account: Some(account),
            },
            None if result.status.success() => ScmState::SignedIn { account: None },
            None => ScmState::SignedOut,
        },
        Err(error) => probe_failed(error),
    }
}

async fn auth_state(provider: ScmProvider, path: &Path) -> ScmState {
    match provider {
        ScmProvider::Github => {
            status_command_auth(path, &["auth", "status", "--hostname", "github.com"]).await
        }
        ScmProvider::Gitlab => status_command_auth(path, &["auth", "status"]).await,
        ScmProvider::Forgejo => match run_probe(path, &["auth", "list"]).await {
            Ok(result) if result.status.success() => {
                match first_line(&String::from_utf8_lossy(&result.stdout)) {
                    Some(line) => ScmState::SignedIn {
                        account: Some(account_in(&line).unwrap_or(line)),
                    },
                    None => ScmState::SignedOut,
                }
            }
            Ok(_) => ScmState::SignedOut,
            Err(error) => probe_failed(error),
        },
        ScmProvider::AzureDevops => {
            match run_probe(path, &["extension", "show", "--name", "azure-devops"]).await {
                Ok(result) if !result.status.success() => {
                    return ScmState::NeedsSetup {
                        detail: "Needs the Azure DevOps extension.".into(),
                    };
                }
                Err(error) => return probe_failed(error),
                Ok(_) => {}
            }
            match run_probe(
                path,
                &["account", "show", "--query", "user.name", "-o", "tsv"],
            )
            .await
            {
                Ok(result) if result.status.success() => ScmState::SignedIn {
                    account: first_line(&String::from_utf8_lossy(&result.stdout)),
                },
                Ok(_) => ScmState::SignedOut,
                Err(error) => probe_failed(error),
            }
        }
    }
}

async fn version_of(path: &Path) -> Option<String> {
    let result = run_probe(path, &["--version"]).await.ok()?;
    parse_version(&String::from_utf8_lossy(&result.stdout))
        .or_else(|| parse_version(&String::from_utf8_lossy(&result.stderr)))
}

async fn provider_status(provider: ScmProvider, lookup: &Lookup) -> ScmProviderStatus {
    let spec = spec(provider);
    let homebrew = lookup.find("brew").is_some();
    let (install, sign_in) = commands(&spec, lookup.fake.as_deref(), homebrew);
    let Some(path) = lookup.find(spec.binary) else {
        return ScmProviderStatus {
            provider,
            version: None,
            path: None,
            state: ScmState::Missing,
            install,
            sign_in,
        };
    };
    let (version, state) = tokio::join!(version_of(&path), auth_state(provider, &path));
    let install = matches!(state, ScmState::NeedsSetup { .. }).then(|| AZURE_EXTENSION.to_string());
    ScmProviderStatus {
        provider,
        version,
        path: Some(path.to_string_lossy().into_owned()),
        state,
        install,
        sign_in,
    }
}

fn developer_dir_exists(text: &str) -> bool {
    let dir = text.trim();
    !dir.is_empty() && Path::new(dir).is_dir()
}

async fn developer_dir_present() -> bool {
    let mut command = Command::new("/usr/bin/xcode-select");
    command.arg("-p").kill_on_drop(true);
    match output(command, None, XCODE_SELECT_TIMEOUT).await {
        Ok(result) if result.status.success() => {
            developer_dir_exists(&String::from_utf8_lossy(&result.stdout))
        }
        _ => false,
    }
}

fn is_command_line_tools_error(text: &str) -> bool {
    [
        "xcrun: error",
        "No developer tools were found",
        "invalid active developer path",
    ]
    .iter()
    .any(|needle| text.contains(needle))
}

fn classify_git(path: &Path, result: &Output, homebrew: bool) -> GitTool {
    let stdout = String::from_utf8_lossy(&result.stdout);
    let stderr = String::from_utf8_lossy(&result.stderr);
    if result.status.success()
        && let Some(version) = stdout.trim().strip_prefix("git version ")
    {
        return GitTool::Ready {
            version: version.trim().to_string(),
            path: path.to_string_lossy().into_owned(),
        };
    }
    let reason = if is_command_line_tools_error(&stderr) {
        GitMissing::CommandLineTools
    } else {
        GitMissing::Broken
    };
    GitTool::Missing {
        reason,
        detail: first_line(&stderr).or_else(|| first_line(&stdout)),
        homebrew,
    }
}

async fn probe_git(lookup: &Lookup) -> GitTool {
    let homebrew = lookup.find("brew").is_some();
    let missing = |reason, detail| GitTool::Missing {
        reason,
        detail,
        homebrew,
    };
    if debug_env("MOOD_CODE_SIMULATE_NO_GIT").is_some() {
        return missing(GitMissing::CommandLineTools, None);
    }
    let Some(path) = lookup.find("git") else {
        return missing(GitMissing::NotFound, None);
    };
    if cfg!(target_os = "macos") && path == Path::new(SYSTEM_GIT) && !developer_dir_present().await
    {
        return missing(GitMissing::CommandLineTools, None);
    }
    let mut command = Command::new(&path);
    command
        .arg("--version")
        .env_remove("GIT_DIR")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    match output(command, None, PROBE_TIMEOUT).await {
        Ok(result) => classify_git(&path, &result, homebrew),
        Err(error) => missing(GitMissing::Broken, Some(error.to_string())),
    }
}

#[tauri::command]
pub async fn git_tool_status(probe: State<'_, GitProbe>, force: bool) -> AppResult<GitTool> {
    Ok(probe.status(force).await)
}

#[tauri::command]
pub async fn scm_provider_status(provider: ScmProvider) -> ScmProviderStatus {
    provider_status(provider, &Lookup::system()).await
}

#[cfg(test)]
mod tests {
    #[cfg(unix)]
    use std::os::unix::process::ExitStatusExt;
    #[cfg(unix)]
    use std::process::ExitStatus;

    use super::*;

    #[cfg(unix)]
    fn finished(code: i32, stdout: &str, stderr: &str) -> Output {
        Output {
            status: ExitStatus::from_raw(code << 8),
            stdout: stdout.as_bytes().to_vec(),
            stderr: stderr.as_bytes().to_vec(),
        }
    }

    #[cfg(unix)]
    fn sh(command: &str) {
        let status = std::process::Command::new("/bin/sh")
            .args(["-c", command])
            .status()
            .unwrap();
        assert!(status.success(), "{command}");
    }

    #[test]
    fn accounts_from_cli_status_output() {
        let gh = "github.com\n  ✓ Logged in to github.com account Octo-Cat (keyring)\n  - Active account: true\n";
        assert_eq!(account_in(gh).as_deref(), Some("Octo-Cat"));
        let glab = "gitlab.com\n  ✓ Logged in to gitlab.com as jane.doe (/Users/j/.config/glab-cli/config.yml)\n";
        assert_eq!(account_in(glab).as_deref(), Some("jane.doe"));
        assert_eq!(
            account_in("You are not logged into any GitHub hosts. To log in, run: gh auth login"),
            None
        );
    }

    #[cfg(unix)]
    #[test]
    fn git_version_and_command_line_tools_errors() {
        let path = Path::new("/usr/bin/git");
        assert_eq!(
            classify_git(
                path,
                &finished(0, "git version 2.54.0 (Apple Git-157)\n", ""),
                true
            ),
            GitTool::Ready {
                version: "2.54.0 (Apple Git-157)".into(),
                path: "/usr/bin/git".into()
            }
        );
        let stub = "xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun at: /Library/Developer/CommandLineTools/usr/bin/xcrun\n";
        assert_eq!(
            classify_git(path, &finished(1, "", stub), false),
            GitTool::Missing {
                reason: GitMissing::CommandLineTools,
                detail: first_line(stub),
                homebrew: false
            }
        );
        let license = "You have not agreed to the Xcode license agreements.\n";
        assert!(matches!(
            classify_git(path, &finished(69, "", license), true),
            GitTool::Missing { reason: GitMissing::Broken, detail: Some(detail), homebrew: true }
                if detail.starts_with("You have not agreed")
        ));
    }

    #[test]
    fn developer_dir_must_exist() {
        let dir = tempfile::tempdir().unwrap();
        assert!(developer_dir_exists(&format!("{}\n", dir.path().display())));
        assert!(!developer_dir_exists("/no/such/developer/dir\n"));
        assert!(!developer_dir_exists("\n"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn missing_cli_offers_homebrew_only_when_present() {
        let empty = tempfile::tempdir().unwrap();
        let bare = Lookup {
            fake: None,
            dirs: vec![empty.path().to_path_buf()],
        };
        let status = provider_status(ScmProvider::Gitlab, &bare).await;
        assert_eq!(status.state, ScmState::Missing);
        assert_eq!(status.install, None);
        assert_eq!(status.sign_in, "glab auth login");

        let brew = tempfile::tempdir().unwrap();
        sh(&format!(
            "printf '#!/bin/sh\\n' > {0}/brew && chmod +x {0}/brew",
            brew.path().display()
        ));
        let with_brew = Lookup {
            fake: None,
            dirs: vec![empty.path().to_path_buf(), brew.path().to_path_buf()],
        };
        let status = provider_status(ScmProvider::AzureDevops, &with_brew).await;
        assert_eq!(
            status.install.as_deref(),
            Some("brew install azure-cli && az extension add --name azure-devops")
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn fake_install_then_sign_in() {
        let root = tempfile::tempdir().unwrap();
        let fake = root.path().join("fake bin's");
        let lookup = Lookup {
            fake: Some(fake.clone()),
            dirs: Vec::new(),
        };
        let status = provider_status(ScmProvider::Gitlab, &lookup).await;
        assert_eq!(status.state, ScmState::Missing);
        assert!(
            status
                .install
                .as_deref()
                .unwrap()
                .starts_with("sleep 3 && ")
        );

        sh(&fake_write(&fake, "glab"));
        let status = provider_status(ScmProvider::Gitlab, &lookup).await;
        assert_eq!(status.version.as_deref(), Some("9.9.9"));
        assert_eq!(status.state, ScmState::SignedOut);
        assert_eq!(status.install, None);

        sh(&status.sign_in);
        let status = provider_status(ScmProvider::Gitlab, &lookup).await;
        assert_eq!(
            status.state,
            ScmState::SignedIn {
                account: Some("fake-user".into())
            }
        );

        sh(&fake_write(&fake, "az"));
        let status = provider_status(ScmProvider::AzureDevops, &lookup).await;
        assert_eq!(status.state, ScmState::SignedOut);
    }
}
