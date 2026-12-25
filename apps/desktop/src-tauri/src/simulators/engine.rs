use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine as _;
use serde::Serialize;
use tauri::AppHandle;
use tokio::process::Command;

use crate::error::{AppError, AppResult, blocking};
use crate::formatter::builtin::{is_executable, system_dirs};
use crate::lsp::resolve::node_candidates;
use crate::plugins::download::{self, Archive, Release};

// Checked against npm's published sha512 for the same tarball; bump version, url, size and sha256 together.
pub static ENGINE: Release = Release {
    name: "agent-device",
    version: "0.21.47",
    dir: "agent-device",
    binary: "bin/agent-device.mjs",
    url: "https://registry.npmjs.org/agent-device/-/agent-device-0.21.47.tgz",
    sha256: "41df30fd135618cdc47c55a64a251bbd055b96050883d62281ea082283e601d6",
    size: 2_083_283,
    archive: Archive::NpmPackage,
};

// The engine is shared: another Mood Code or an agent may still use it, and then it lists a session that is not ours.
#[cfg(unix)]
const LEAVE: &str = r#"node=$0; cli=$1; session=$2; shift 2
[ $# -eq 0 ] || "$node" "$cli" "$@"
list=$("$node" "$cli" session list --json | tr -d '[:space:]')
case $list in *'"sessions":['*) ;; *) exit ;; esac
printf '%s' "$list" | grep -o '"name":"[^"]*"' | grep -qvxF "\"name\":\"$session\"" ||
  exec "$node" "$cli" daemon stop --clean"#;

const PS_TIMEOUT: Duration = Duration::from_secs(15);
// agent-device's `engines.node`.
const NODE_MINIMUM: (u32, u32) = (22, 12);

pub fn agent_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("simulator-agent")
}

pub fn screenshot_dir(data_dir: &Path) -> PathBuf {
    agent_dir(data_dir).join("screenshots")
}

fn state_dir(data_dir: &Path) -> PathBuf {
    agent_dir(data_dir).join("state")
}

pub fn cli_path(data_dir: &Path) -> PathBuf {
    download::binary_path(&agent_dir(data_dir), &ENGINE)
}

fn node_version(text: &str) -> Option<(u32, u32)> {
    let mut parts = text.trim().trim_start_matches('v').split('.');
    Some((parts.next()?.parse().ok()?, parts.next()?.parse().ok()?))
}

fn node_is_recent(node: &Path) -> bool {
    let Ok(output) = std::process::Command::new(node).arg("--version").output() else {
        return false;
    };
    output.status.success()
        && node_version(&String::from_utf8_lossy(&output.stdout))
            .is_some_and(|version| version >= NODE_MINIMUM)
}

fn find_node() -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    node_candidates(&system_dirs(), home.as_deref())
        .into_iter()
        .filter(|candidate| is_executable(candidate))
        .find(|candidate| node_is_recent(candidate))
}

#[derive(Debug, Clone)]
pub struct Engine {
    node: PathBuf,
    cli: PathBuf,
    state_dir: PathBuf,
}

impl Engine {
    #[cfg(all(test, target_os = "macos"))]
    pub fn at(node: &Path, cli: &Path, state_dir: &Path) -> Self {
        Self {
            node: node.to_path_buf(),
            cli: cli.to_path_buf(),
            state_dir: state_dir.to_path_buf(),
        }
    }

    // The engine runs from its state folder, so nothing it writes lands in the agent's project.
    pub fn command(&self, args: &[String]) -> Command {
        let mut command = Command::new(&self.node);
        command.arg(&self.cli).args(args).kill_on_drop(true);
        self.at_home(command.as_std_mut());
        command
    }

    // Whether no command is running, by anyone who uses this engine.
    pub async fn is_idle(&self) -> AppResult<bool> {
        let mut list = Command::new("/bin/ps");
        list.args(["-Awwo", "command="]);
        let listed = crate::git::output(list, None, PS_TIMEOUT).await?;
        let running = format!("{} {} ", self.node.display(), self.cli.display());
        Ok(!String::from_utf8_lossy(&listed.stdout).contains(&running))
    }

    fn at_home(&self, command: &mut std::process::Command) {
        command
            .current_dir(&self.state_dir)
            .env("AGENT_DEVICE_STATE_DIR", &self.state_dir)
            .env("NO_COLOR", "1");
    }

    // Runs `close`, then stops the engine when nobody else has a session. For the app's exit: it outlives the app.
    #[cfg(unix)]
    pub fn leave(&self, session: &str, close: &[String]) -> std::process::Command {
        let mut command = std::process::Command::new("/bin/sh");
        command
            .args(["-c", LEAVE])
            .args([&self.node, &self.cli])
            .arg(session)
            .args(close);
        self.at_home(&mut command);
        command
    }

    #[cfg(not(unix))]
    pub fn leave(&self, _session: &str, close: &[String]) -> std::process::Command {
        let mut command = std::process::Command::new(&self.node);
        command.arg(&self.cli).args(close);
        self.at_home(&mut command);
        command
    }
}

pub async fn ensure(data_dir: &Path) -> AppResult<Engine> {
    let node = blocking(|| Ok(find_node())).await?.ok_or_else(|| {
        AppError::msg(
            "Simulator tools need Node.js 22.12 or newer. Install it (for example `brew install node`) and try again.",
        )
    })?;
    let managed = agent_dir(data_dir);
    let mut cli = cli_path(data_dir);
    if !cli.is_file() {
        cli = download::install(&managed, &ENGINE, |_| {}).await?;
    }
    let state_dir = state_dir(data_dir);
    tokio::fs::create_dir_all(&state_dir).await?;
    Ok(Engine {
        node,
        cli,
        state_dir,
    })
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatus {
    name: &'static str,
    version: &'static str,
    installed: bool,
}

#[tauri::command]
pub async fn simulator_engine(app: AppHandle) -> AppResult<EngineStatus> {
    let cli = cli_path(&crate::app::store::data_dir(&app)?);
    Ok(EngineStatus {
        name: ENGINE.name,
        version: ENGINE.version,
        installed: blocking(move || Ok(cli.is_file())).await?,
    })
}

const SCREENSHOT_MAX_BYTES: u64 = 20 * 1024 * 1024;

// Only files the simulator tools wrote: a path from chat output must not read anything else.
fn screenshot_file(data_dir: &Path, path: &Path) -> AppResult<PathBuf> {
    let dir = screenshot_dir(data_dir).canonicalize()?;
    let file = path.canonicalize()?;
    let is_png = file.extension().is_some_and(|extension| extension == "png");
    if !file.starts_with(&dir) || !is_png {
        return Err(AppError::msg("Not a simulator screenshot"));
    }
    if file.metadata()?.len() > SCREENSHOT_MAX_BYTES {
        return Err(AppError::msg("The screenshot is too large to show"));
    }
    Ok(file)
}

#[tauri::command]
pub async fn simulator_screenshot_url(app: AppHandle, path: String) -> AppResult<String> {
    let data_dir = crate::app::store::data_dir(&app)?;
    blocking(move || {
        let file = screenshot_file(&data_dir, Path::new(&path))?;
        let bytes = crate::system::guarded::read(file)?;
        Ok(format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_engine_is_a_pinned_npm_package() {
        assert_eq!(ENGINE.sha256.len(), 64);
        assert!(ENGINE.sha256.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(
            ENGINE.url,
            format!(
                "https://registry.npmjs.org/agent-device/-/agent-device-{}.tgz",
                ENGINE.version
            )
        );
        assert!(matches!(ENGINE.archive, Archive::NpmPackage));
        assert_eq!(
            cli_path(Path::new("/data")),
            Path::new("/data/simulator-agent/agent-device/0.21.47/bin/agent-device.mjs")
        );
    }

    #[test]
    fn only_screenshots_the_tools_wrote_are_served() {
        let data = tempfile::tempdir().unwrap();
        let dir = screenshot_dir(data.path());
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.png"), "PNG").unwrap();
        std::fs::write(dir.join("notes.txt"), "x").unwrap();
        std::fs::write(data.path().join("state.png"), "x").unwrap();
        assert!(screenshot_file(data.path(), &dir.join("a.png")).is_ok());
        assert!(screenshot_file(data.path(), &dir.join("notes.txt")).is_err());
        assert!(screenshot_file(data.path(), &dir.join("../../state.png")).is_err());
        assert!(screenshot_file(data.path(), &dir.join("missing.png")).is_err());
    }

    #[test]
    fn node_must_be_new_enough_for_the_engine() {
        assert_eq!(node_version("v24.23.0\n"), Some((24, 23)));
        assert!(node_version("v22.12.0").unwrap() >= NODE_MINIMUM);
        assert!(node_version("v22.11.9").unwrap() < NODE_MINIMUM);
        assert!(node_version("v20.19.1").unwrap() < NODE_MINIMUM);
        assert_eq!(node_version("garbage"), None);
    }
}
