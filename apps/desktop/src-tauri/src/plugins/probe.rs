use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use tokio::process::Command;

use super::catalog::{self, Install, Needs, Plugin, Tool};
use super::npm;
use crate::formatter::builtin::{is_executable, parse_version, system_dirs};

const PROBE_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Found {
    Bundled,
    Managed {
        path: String,
        version: String,
        outdated: bool,
    },
    // `outdated`: a toolchain tool older than the version its pinned command installs.
    System {
        path: String,
        outdated: bool,
    },
    Missing,
}

pub struct Locator {
    pub plugins: PathBuf,
    pub dirs: Vec<PathBuf>,
    pub use_xcrun: bool,
}

// Gems install their executables beside the Ruby that ran `gem install`, which a GUI app's PATH rarely has.
fn ruby_dirs(home: Option<&Path>) -> Vec<PathBuf> {
    let versions_in = |parent: PathBuf| -> Vec<PathBuf> {
        let Ok(entries) = std::fs::read_dir(parent) else {
            return Vec::new();
        };
        let mut found: Vec<PathBuf> = entries
            .filter_map(Result::ok)
            .map(|entry| entry.path().join("bin"))
            .collect();
        found.sort();
        found.reverse();
        found
    };
    let mut dirs = Vec::new();
    if let Some(home) = home {
        dirs.extend(versions_in(home.join(".gem/ruby")));
        for shims in [".rbenv/shims", ".asdf/shims", ".local/share/mise/shims"] {
            dirs.push(home.join(shims));
        }
    }
    for brew in ["/opt/homebrew", "/usr/local"] {
        dirs.push(PathBuf::from(brew).join("opt/ruby/bin"));
        dirs.extend(versions_in(PathBuf::from(brew).join("lib/ruby/gems")));
    }
    dirs
}

// Where the Dart, Haskell and Scala installers put their tools: Flutter's documented folders, ghcup and Coursier.
fn sdk_dirs(home: &Path) -> Vec<PathBuf> {
    [
        "development/flutter/bin",
        "flutter/bin",
        ".ghcup/bin",
        "Library/Application Support/Coursier/bin",
        ".local/share/coursier/bin",
    ]
    .iter()
    .map(|dir| home.join(dir))
    .collect()
}

pub fn search_dirs() -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let mut dirs = system_dirs();
    dirs.extend(ruby_dirs(home.as_deref()));
    dirs.extend(home.as_deref().map(sdk_dirs).unwrap_or_default());
    dirs.push(PathBuf::from("/usr/local/share/dotnet"));
    dirs
}

impl Locator {
    pub fn new(plugins: PathBuf) -> Self {
        Self {
            plugins,
            dirs: search_dirs(),
            use_xcrun: cfg!(target_os = "macos"),
        }
    }

    pub fn tool_dir(&self, plugin: &Plugin, tool: &Tool) -> Option<PathBuf> {
        let root = self.plugins.join(plugin.id);
        match &tool.install {
            // Any release names the folder, so a copy left on a platform that lost its release can still be removed.
            Install::Download(download) => Some(root.join(download.releases().next()?.dir)),
            Install::Npm { .. } => Some(root.join(tool.id)),
            _ => None,
        }
    }

    // The pinned version first; an older version still works until the user updates it.
    pub fn managed(&self, plugin: &Plugin, tool: &Tool) -> Option<(PathBuf, String, bool)> {
        let dir = self.tool_dir(plugin, tool)?;
        let (pinned, inner) = match &tool.install {
            Install::Download(download) => {
                let release = download.release()?;
                (release.version.to_owned(), release.binary)
            }
            Install::Npm { lock, entry } => (npm::lock(lock)?.version.clone(), *entry),
            _ => return None,
        };
        let path = dir.join(&pinned).join(inner);
        if path.is_file() {
            return Some((path, pinned, false));
        }
        let mut others: Vec<String> = std::fs::read_dir(&dir)
            .ok()?
            .filter_map(Result::ok)
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| !name.starts_with('.'))
            .collect();
        others.sort();
        others.into_iter().rev().find_map(|version| {
            let path = dir.join(&version).join(inner);
            path.is_file().then_some((path, version, true))
        })
    }

    pub fn on_path(&self, binary: &str) -> Option<PathBuf> {
        if binary.is_empty() {
            return None;
        }
        self.dirs
            .iter()
            .map(|dir| dir.join(binary))
            .find(|file| is_executable(file))
    }

    pub fn system(&self, tool: &Tool) -> Option<PathBuf> {
        if let Some(path) = self.on_path(tool.binary) {
            return Some(path);
        }
        let in_xcode = matches!(tool.id, "swift-format" | "sourcekit-lsp");
        (in_xcode && self.use_xcrun)
            .then(|| xcrun_find(tool.binary))
            .flatten()
    }

    pub fn locate(&self, plugin: &Plugin, tool: &Tool) -> Found {
        if matches!(tool.install, Install::Bundled) {
            return Found::Bundled;
        }
        if let Some((path, version, outdated)) = self.managed(plugin, tool) {
            return Found::Managed {
                path: path.to_string_lossy().into_owned(),
                version,
                outdated,
            };
        }
        match self.system(tool) {
            Some(path) => Found::System {
                path: path.to_string_lossy().into_owned(),
                outdated: false,
            },
            None => Found::Missing,
        }
    }
}

fn quiet(program: &str, args: &[&str]) -> Option<std::process::Output> {
    std::process::Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .ok()
        .filter(|output| output.status.success())
}

// `xcrun` without developer tools opens an install dialog, so it is asked only when a developer folder is set.
pub fn xcrun_find(binary: &str) -> Option<PathBuf> {
    quiet("/usr/bin/xcode-select", &["-p"])?;
    let output = quiet("/usr/bin/xcrun", &["--find", binary])?;
    let path = PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
    is_executable(&path).then_some(path)
}

pub async fn run_probe(program: &Path, args: &[&str]) -> Option<String> {
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let output = tokio::time::timeout(PROBE_TIMEOUT, command.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    Some(text)
}

// Credo's version is the project's; Metals' launcher starts the server rather than print one.
fn version_args(tool: &Tool) -> Option<&'static [&'static str]> {
    match tool.id {
        "gopls" | "zig-fmt" => Some(&["version"]),
        "gofmt" | "sourcekit-lsp" | "jdtls" | "kotlin-lsp" | "credo" | "metals" => None,
        _ => Some(&["--version"]),
    }
}

// `mix --version` prints the Erlang banner first, whose erts version would be read instead of Mix's.
fn mix_version(banner: &str) -> Option<String> {
    banner
        .lines()
        .find_map(|line| line.strip_prefix("Mix "))
        .and_then(parse_version)
}

// gofmt has no version flag; the `go` binary beside it reports the toolchain's.
async fn system_version(tool: &Tool, path: &Path) -> Option<String> {
    if tool.id == "gofmt" {
        let go = path.parent()?.join("go");
        return run_probe(&go, &["version"])
            .await
            .as_deref()
            .and_then(parse_version);
    }
    let args = version_args(tool)?;
    let banner = run_probe(path, args).await?;
    if tool.binary == "mix" {
        return mix_version(&banner);
    }
    parse_version(&banner)
}

// Older only, never just different: the user's own newer copy is not downgraded.
fn is_older(installed: &str, pinned: &str) -> bool {
    let parts = |version: &str| -> Option<Vec<u64>> {
        version.split('.').map(|part| part.parse().ok()).collect()
    };
    match (parts(installed), parts(pinned)) {
        (Some(mut installed), Some(mut pinned)) => {
            let len = installed.len().max(pinned.len());
            installed.resize(len, 0);
            pinned.resize(len, 0);
            installed < pinned
        }
        _ => installed != pinned,
    }
}

fn is_behind_pin(tool: &Tool, installed: &str) -> bool {
    let Install::Toolchain { commands, .. } = tool.install else {
        return false;
    };
    catalog::pinned_version(commands).is_some_and(|pinned| is_older(installed, pinned))
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    pub id: &'static str,
    pub found: Found,
    pub version: Option<String>,
}

// rustup puts proxies for rustfmt and cargo-clippy in ~/.cargo/bin even when the component is not installed, so
// those count as found only when they run.
pub async fn tool_status(locator: &Locator, plugin: &Plugin, tool: &'static Tool) -> ToolStatus {
    let found = locator.locate(plugin, tool);
    let version = match &found {
        Found::Managed { version, .. } => Some(version.clone()),
        Found::System { path, .. } => system_version(tool, Path::new(path)).await,
        Found::Bundled | Found::Missing => None,
    };
    let is_proxy = matches!(tool.id, "rustfmt" | "clippy");
    let found = match found {
        Found::System { .. } if is_proxy && version.is_none() => Found::Missing,
        Found::System { path, .. } => Found::System {
            outdated: version
                .as_deref()
                .is_some_and(|installed| is_behind_pin(tool, installed)),
            path,
        },
        other => other,
    };
    ToolStatus {
        id: tool.id,
        found,
        version,
    }
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NeedStatus {
    pub needs: Needs,
    pub path: Option<String>,
    pub version: Option<String>,
}

fn java_major(banner: &str) -> Option<u32> {
    let start = banner.find('"')? + 1;
    let version = &banner[start..];
    let end = version.find('"')?;
    let version = &version[..end];
    let mut parts = version.split(['.', '-', '+']);
    let first: u32 = parts.next()?.parse().ok()?;
    if first == 1 {
        return parts.next()?.parse().ok();
    }
    Some(first)
}

// /usr/bin/java is a stub that opens a download dialog when no JDK is installed, so it is never run directly.
pub async fn find_java(minimum: u32) -> Option<(PathBuf, u32)> {
    let mut candidates = Vec::new();
    if let Some(output) = quiet("/usr/libexec/java_home", &["-v", &format!("{minimum}+")]) {
        candidates
            .push(PathBuf::from(String::from_utf8_lossy(&output.stdout).trim()).join("bin/java"));
    }
    for brew in ["/opt/homebrew/opt", "/usr/local/opt"] {
        for name in ["openjdk", "openjdk@25", "openjdk@21", "openjdk@17"] {
            candidates.push(PathBuf::from(brew).join(name).join("bin/java"));
        }
    }
    for java in candidates.into_iter().filter(|path| is_executable(path)) {
        let banner = run_probe(&java, &["-version"]).await;
        if let Some(major) = banner.as_deref().and_then(java_major)
            && major >= minimum
        {
            return Some((java, major));
        }
    }
    None
}

pub async fn need_status(locator: &Locator, needs: Needs) -> NeedStatus {
    let mut status = NeedStatus {
        needs,
        path: None,
        version: None,
    };
    let found = match needs {
        Needs::Jdk | Needs::Jdk21 => {
            let minimum = if needs == Needs::Jdk21 { 21 } else { 11 };
            if let Some((path, major)) = find_java(minimum).await {
                status.path = Some(path.to_string_lossy().into_owned());
                status.version = Some(major.to_string());
            }
            return status;
        }
        Needs::Node => crate::lsp::resolve::find_node(),
        Needs::Xcode => xcrun_find("swift"),
        Needs::Go => locator.on_path("go"),
        Needs::Rust => locator.on_path("rustup"),
        Needs::Dotnet => locator.on_path("dotnet"),
        // macOS's own Ruby is too old for these gems and installs only with sudo.
        Needs::Ruby => locator
            .on_path("gem")
            .filter(|path| !path.starts_with("/usr/bin")),
        Needs::Php => locator.on_path("php"),
        Needs::Dart => locator.on_path("dart"),
        Needs::Elixir => locator.on_path("elixir"),
        Needs::Zig => locator.on_path("zig"),
        Needs::Coursier => locator
            .on_path("cs")
            .or_else(|| locator.on_path("coursier")),
        Needs::Ghcup => locator.on_path("ghcup"),
        Needs::Terraform => locator.on_path("terraform"),
    };
    if let Some(path) = found {
        // `elixir --version` starts with the Erlang banner, whose erts version would be read instead.
        let args: &[&str] = match needs {
            Needs::Go | Needs::Zig | Needs::Coursier => &["version"],
            Needs::Elixir => &["--short-version"],
            Needs::Ghcup => &["--numeric-version"],
            _ => &["--version"],
        };
        status.version = run_probe(&path, args)
            .await
            .as_deref()
            .and_then(parse_version);
        status.path = Some(path.to_string_lossy().into_owned());
    }
    status
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::plugins::catalog;

    fn executable(path: &Path) {
        write_script(path, "#!/bin/sh\n");
    }

    // A child process writes it: a write handle open in this process leaks into other tests' forks, and Linux then
    // refuses to run the file ("Text file busy").
    fn write_script(path: &Path, script: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        #[cfg(unix)]
        {
            use std::io::Write;
            let mut child = std::process::Command::new("/bin/sh")
                .args(["-c", "cat > \"$1\" && chmod 755 \"$1\"", "sh"])
                .arg(path)
                .stdin(std::process::Stdio::piped())
                .spawn()
                .unwrap();
            child
                .stdin
                .take()
                .unwrap()
                .write_all(script.as_bytes())
                .unwrap();
            assert!(child.wait().unwrap().success());
        }
        #[cfg(not(unix))]
        std::fs::write(path, script).unwrap();
    }

    fn locator(root: &Path) -> Locator {
        Locator {
            plugins: root.join("plugins"),
            dirs: vec![root.join("bin")],
            use_xcrun: false,
        }
    }

    #[test]
    fn a_managed_copy_wins_and_an_old_version_is_outdated() {
        let temp = tempfile::tempdir().unwrap();
        let locator = locator(temp.path());
        let php = catalog::plugin("php").unwrap();
        let phpstan = php.tool("phpstan").unwrap();
        assert_eq!(locator.locate(php, phpstan), Found::Missing);

        executable(&temp.path().join("bin/phpstan"));
        assert!(matches!(locator.locate(php, phpstan), Found::System { .. }));

        executable(&temp.path().join("plugins/php/phpstan/2.0.0/phpstan"));
        assert_eq!(
            locator.locate(php, phpstan),
            Found::Managed {
                path: temp
                    .path()
                    .join("plugins/php/phpstan/2.0.0/phpstan")
                    .to_string_lossy()
                    .into_owned(),
                version: "2.0.0".into(),
                outdated: true
            }
        );
        executable(&temp.path().join("plugins/php/phpstan/2.4.0/phpstan"));
        assert!(matches!(
            locator.locate(php, phpstan),
            Found::Managed {
                outdated: false,
                ..
            }
        ));
    }

    #[test]
    fn npm_tools_are_found_by_their_entry_script() {
        let temp = tempfile::tempdir().unwrap();
        let locator = locator(temp.path());
        let python = catalog::plugin("python").unwrap();
        let pyright = python.tool("pyright").unwrap();
        assert_eq!(locator.locate(python, pyright), Found::Missing);
        let version = &npm::lock("pyright").unwrap().version;
        let entry = temp
            .path()
            .join("plugins/python/pyright")
            .join(version)
            .join("node_modules/pyright/langserver.index.js");
        std::fs::create_dir_all(entry.parent().unwrap()).unwrap();
        std::fs::write(&entry, "").unwrap();
        assert!(matches!(
            locator.locate(python, pyright),
            Found::Managed {
                outdated: false,
                ..
            }
        ));
    }

    #[test]
    fn bundled_tools_are_always_there() {
        let temp = tempfile::tempdir().unwrap();
        let typescript = catalog::plugin("typescript").unwrap();
        assert_eq!(
            locator(temp.path()).locate(typescript, typescript.tool("prettier").unwrap()),
            Found::Bundled
        );
    }

    #[test]
    fn versions_compare_by_number_and_only_older_counts() {
        assert!(is_older("0.23.0", "0.24.0"));
        assert!(is_older("0.9.9", "0.24.0"));
        assert!(is_older("1.4", "1.4.2"));
        assert!(!is_older("0.24.0", "0.24.0"));
        assert!(!is_older("0.29.0", "0.29.0.0"));
        assert!(!is_older("0.25.1", "0.24.0"));
        assert!(is_older("1.0.0", "1.0.0-beta"));
    }

    fn fake_tool(path: &Path, output: &str) {
        write_script(path, &format!("#!/bin/sh\necho '{output}'\n"));
    }

    async fn system_outdated(locator: &Locator, plugin: &str, tool: &str) -> Option<bool> {
        let plugin = catalog::plugin(plugin).unwrap();
        let status = tool_status(locator, plugin, plugin.tool(tool).unwrap()).await;
        match status.found {
            Found::System { outdated, .. } => Some(outdated),
            _ => None,
        }
    }

    #[tokio::test]
    async fn a_toolchain_tool_older_than_its_pin_is_outdated() {
        let temp = tempfile::tempdir().unwrap();
        let locator = locator(temp.path());
        let gopls = temp.path().join("bin/gopls");
        fake_tool(&gopls, "golang.org/x/tools/gopls v0.23.1");
        assert_eq!(system_outdated(&locator, "go", "gopls").await, Some(true));
        fake_tool(&gopls, "golang.org/x/tools/gopls v0.24.0");
        assert_eq!(system_outdated(&locator, "go", "gopls").await, Some(false));
        fake_tool(&gopls, "golang.org/x/tools/gopls v0.25.0");
        assert_eq!(system_outdated(&locator, "go", "gopls").await, Some(false));

        fake_tool(&temp.path().join("bin/rubocop"), "1.80.0");
        assert_eq!(
            system_outdated(&locator, "ruby", "rubocop").await,
            Some(true)
        );
    }

    #[tokio::test]
    async fn tools_without_a_pin_are_never_outdated() {
        let temp = tempfile::tempdir().unwrap();
        let locator = locator(temp.path());
        fake_tool(&temp.path().join("bin/rustfmt"), "rustfmt 1.0.0-stable");
        assert_eq!(
            system_outdated(&locator, "rust", "rustfmt").await,
            Some(false)
        );
        fake_tool(&temp.path().join("bin/shfmt"), "v3.0.0");
        assert_eq!(
            system_outdated(&locator, "shell", "shfmt").await,
            Some(false)
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn sdk_tools_are_found_with_their_sdks_version() {
        let temp = tempfile::tempdir().unwrap();
        let locator = locator(temp.path());
        let status = |plugin: &str, tool: &str| {
            let plugin = catalog::plugin(plugin).unwrap();
            tool_status(&locator, plugin, plugin.tool(tool).unwrap())
        };
        assert_eq!(status("zig", "zig-fmt").await.found, Found::Missing);
        fake_tool(&temp.path().join("bin/zig"), "0.17.0");
        let zig = status("zig", "zig-fmt").await;
        assert!(matches!(zig.found, Found::System { .. }));
        assert_eq!(zig.version.as_deref(), Some("0.17.0"));
        fake_tool(
            &temp.path().join("bin/mix"),
            "Erlang/OTP 27 [erts-15.2.1] [64-bit]\n\nMix 1.18.4 (compiled with Erlang/OTP 27)",
        );
        assert_eq!(
            status("elixir", "mix-format").await.version.as_deref(),
            Some("1.18.4")
        );
        assert_eq!(status("elixir", "credo").await.version, None);
        fake_tool(
            &temp.path().join("bin/dart"),
            "Dart SDK version: 3.11.2 (stable)",
        );
        assert_eq!(
            status("dart", "dart-analysis-server")
                .await
                .version
                .as_deref(),
            Some("3.11.2")
        );
    }

    #[test]
    fn mix_reports_its_own_version_not_erts() {
        let banner =
            "Erlang/OTP 28 [erts-16.0] [source]\n\nMix 1.19.1 (compiled with Erlang/OTP 28)\n";
        assert_eq!(mix_version(banner).as_deref(), Some("1.19.1"));
        assert_eq!(mix_version("Erlang/OTP 28 [erts-16.0]"), None);
    }

    #[test]
    fn java_versions_are_read_from_both_banner_styles() {
        assert_eq!(
            java_major("openjdk version \"21.0.4\" 2024-07-16"),
            Some(21)
        );
        assert_eq!(java_major("java version \"1.8.0_381\""), Some(8));
        assert_eq!(java_major("openjdk version \"25\" 2025-09-16"), Some(25));
        assert_eq!(java_major("nothing"), None);
    }

    #[test]
    fn gem_folders_are_searched_newest_first() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(temp.path().join(".gem/ruby/3.2.0")).unwrap();
        std::fs::create_dir_all(temp.path().join(".gem/ruby/3.4.0")).unwrap();
        let dirs = ruby_dirs(Some(temp.path()));
        assert_eq!(dirs[0], temp.path().join(".gem/ruby/3.4.0/bin"));
        assert_eq!(dirs[1], temp.path().join(".gem/ruby/3.2.0/bin"));
    }
}
