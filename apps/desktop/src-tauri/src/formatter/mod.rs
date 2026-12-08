pub(crate) mod builtin;
mod custom;
pub mod download;
pub mod prettier;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

use crate::app::store;
use crate::error::{AppError, AppResult, blocking};
use crate::system::process;

pub use builtin::Tool;
use builtin::{Locator, Source, TOOLS, ToolKind};
use custom::CustomFormatter;
use download::DownloadProgress;
use prettier::ProjectFormatter;

const FORMAT_TIMEOUT: Duration = Duration::from_secs(10);
const CUSTOM_TIMEOUT: Duration = Duration::from_secs(20);
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
// macOS checks a freshly downloaded binary on its first run, which can take far longer than a normal probe.
const FIRST_RUN_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_OUTPUT_BYTES: u64 = 32 * 1024 * 1024;
const MAX_ERROR_CHARS: usize = 300;

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct FormatterConfig {
    custom: Vec<CustomFormatter>,
    disabled: Vec<Tool>,
    use_project: bool,
}

#[derive(Debug, PartialEq)]
enum Route {
    Project(ProjectFormatter),
    Custom(CustomFormatter),
    Builtin(Tool),
    None,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(
    tag = "source",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RouteInfo {
    Project { name: &'static str },
    Custom { name: String },
    Builtin { tool: Tool },
    None,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum FormatError {
    Unsupported,
    Missing {
        tool: Tool,
        download: Option<DownloadInfo>,
    },
    Failed {
        name: String,
        message: String,
    },
    TimedOut {
        name: String,
        seconds: u64,
    },
}

pub fn extension(path: &Path) -> String {
    path.extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn route(root: &Path, path: &Path, config: &FormatterConfig) -> Route {
    let extension = extension(path);
    if config.use_project
        && let Some(project) = prettier::project_formatter(root, path, &extension)
    {
        return Route::Project(project);
    }
    if let Some(found) = config
        .custom
        .iter()
        .find(|formatter| formatter.enabled && custom::matches(&formatter.file_types, path))
    {
        return Route::Custom(found.clone());
    }
    match Tool::for_extension(&extension) {
        Some(tool) if !config.disabled.contains(&tool) => Route::Builtin(tool),
        _ => Route::None,
    }
}

fn route_info(route: &Route) -> RouteInfo {
    match route {
        Route::Project(project) => RouteInfo::Project {
            name: project.name(),
        },
        Route::Custom(formatter) => RouteInfo::Custom {
            name: formatter.name.clone(),
        },
        Route::Builtin(tool) => RouteInfo::Builtin { tool: *tool },
        Route::None => RouteInfo::None,
    }
}

#[tauri::command]
pub async fn format_resolve(
    root: String,
    path: String,
    config: FormatterConfig,
) -> AppResult<RouteInfo> {
    blocking(move || {
        Ok(route_info(&route(
            Path::new(&root),
            Path::new(&path),
            &config,
        )))
    })
    .await
}

fn working_dir(root: &Path, path: &Path) -> PathBuf {
    if !root.as_os_str().is_empty() && path.starts_with(root) {
        return root.to_path_buf();
    }
    path.parent()
        .map_or_else(|| root.to_path_buf(), Path::to_path_buf)
}

// Formatters print code frames meant for a terminal; a toast keeps the first error line and its location.
fn failure_message(output: &str, path: &Path) -> String {
    let path = path.to_string_lossy();
    let lines: Vec<&str> = output
        .lines()
        .map(|line| line.trim_start_matches("[error]").trim())
        .filter(|line| !line.is_empty())
        .collect();
    let Some(first) = lines.first() else {
        return String::new();
    };
    let mut message = first
        .replace(&format!("{path}: "), "")
        .replace("<standard input>:", "");
    if let Some(location) = lines.iter().find_map(|line| line.strip_prefix("--> ")) {
        message.push_str(&format!(
            " (at {})",
            location.trim_start_matches("<stdin>:")
        ));
    }
    truncate(message)
}

fn truncate(message: String) -> String {
    match message.char_indices().nth(MAX_ERROR_CHARS) {
        Some((cut, _)) => format!("{}…", &message[..cut]),
        None => message,
    }
}

struct Run<'a> {
    name: String,
    path: &'a Path,
    timeout: Duration,
    is_custom: bool,
    succeeded: &'a (dyn Fn(Option<i32>) -> bool + Sync),
}

enum Unread {
    TooLarge,
    Io(std::io::Error),
}

async fn read_capped(reader: impl AsyncRead + Unpin) -> Result<Vec<u8>, Unread> {
    let mut bytes = Vec::new();
    reader
        .take(MAX_OUTPUT_BYTES + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(Unread::Io)?;
    if bytes.len() as u64 > MAX_OUTPUT_BYTES {
        return Err(Unread::TooLarge);
    }
    Ok(bytes)
}

async fn run(mut command: Command, run: Run<'_>, text: String) -> Result<String, FormatError> {
    let name = run.name.clone();
    let failed = |message: String| FormatError::Failed {
        name: name.clone(),
        message,
    };
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = process::in_own_group(&mut command)
        .spawn()
        .map_err(|error| failed(format!("Could not start the formatter: {error}")))?;
    let pid = child.id();
    let (Some(mut stdin), Some(stdout), Some(stderr)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err(failed("Could not connect to the formatter".into()));
    };
    let is_blank = text.trim().is_empty();
    // Written concurrently with reading, so a large file cannot fill both pipes and deadlock.
    let writer = tokio::spawn(async move {
        let _ = stdin.write_all(text.as_bytes()).await;
    });
    let collect = async {
        let (stdout, stderr) = tokio::try_join!(read_capped(stdout), read_capped(stderr))?;
        let status = child.wait().await.map_err(Unread::Io)?;
        Ok::<_, Unread>((status, stdout, stderr))
    };
    let (status, stdout, stderr) = match tokio::time::timeout(run.timeout, collect).await {
        Ok(Ok(output)) => output,
        Ok(Err(unread)) => {
            process::kill_group(pid);
            return Err(failed(match unread {
                Unread::TooLarge => format!(
                    "The formatter printed more than {} MB, so it was stopped.",
                    MAX_OUTPUT_BYTES / 1024 / 1024
                ),
                Unread::Io(error) => error.to_string(),
            }));
        }
        Err(_) => {
            process::kill_group(pid);
            return Err(FormatError::TimedOut {
                name: run.name,
                seconds: run.timeout.as_secs(),
            });
        }
    };
    let _ = writer.await;
    let stderr = String::from_utf8_lossy(&stderr);
    if !(run.succeeded)(status.code()) {
        let printed = if run.is_custom {
            Some(truncate(stderr.trim().to_owned())).filter(|message| !message.is_empty())
        } else {
            [stderr.as_ref(), &String::from_utf8_lossy(&stdout)]
                .into_iter()
                .map(|text| failure_message(text, run.path))
                .find(|message| !message.is_empty())
        };
        let code = status
            .code()
            .map_or("a signal".into(), |code| format!("code {code}"));
        return Err(failed(
            printed.unwrap_or_else(|| format!("The formatter exited with {code}")),
        ));
    }
    if stdout.is_empty() && !is_blank {
        let detail = truncate(stderr.trim().to_owned());
        return Err(failed(if detail.is_empty() {
            "The formatter printed nothing, so the file was left as it was.".into()
        } else {
            detail
        }));
    }
    String::from_utf8(stdout)
        .map_err(|_| failed("The formatter returned text that is not UTF-8".into()))
}

#[derive(Debug, PartialEq)]
enum Probe {
    Printed(String),
    Failed,
    TimedOut,
}

async fn run_probe(program: &Path, args: &[&str], timeout: Duration) -> Probe {
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let output = match tokio::time::timeout(timeout, command.output()).await {
        Ok(Ok(output)) if output.status.success() => output,
        Ok(_) => return Probe::Failed,
        Err(_) => return Probe::TimedOut,
    };
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    Probe::Printed(text)
}

async fn probe(program: &Path, args: &[&str]) -> Option<String> {
    match run_probe(program, args, PROBE_TIMEOUT).await {
        Probe::Printed(text) => Some(text),
        Probe::Failed | Probe::TimedOut => None,
    }
}

async fn format_with(
    locator: Locator,
    root: PathBuf,
    path: PathBuf,
    text: String,
    config: FormatterConfig,
) -> Result<String, FormatError> {
    let (route, locator) = {
        let (root, path) = (root.clone(), path.clone());
        blocking(move || Ok((route(&root, &path, &config), locator)))
            .await
            .map_err(|error| FormatError::Failed {
                name: "Formatter".into(),
                message: error.to_string(),
            })?
    };
    let cwd = working_dir(&root, &path);
    match route {
        Route::None | Route::Builtin(Tool::Prettier) => Err(FormatError::Unsupported),
        Route::Project(project) => {
            let mut command = Command::new(project.program());
            match project {
                ProjectFormatter::Prettier(_) => {
                    command.arg("--stdin-filepath").arg(&path);
                }
                ProjectFormatter::Biome(_) => {
                    let mut flag = std::ffi::OsString::from("--stdin-file-path=");
                    flag.push(&path);
                    command.arg("format").arg(flag);
                }
            }
            command.current_dir(&cwd);
            let settings = Run {
                name: project.name().into(),
                path: &path,
                timeout: FORMAT_TIMEOUT,
                is_custom: false,
                succeeded: &|code| code == Some(0),
            };
            run(command, settings, text).await
        }
        Route::Custom(formatter) => {
            let command =
                custom::command(&formatter, &path, &cwd).map_err(|error| FormatError::Failed {
                    name: formatter.name.clone(),
                    message: error.to_string(),
                })?;
            let settings = Run {
                name: formatter.name.clone(),
                path: &path,
                timeout: CUSTOM_TIMEOUT,
                is_custom: true,
                succeeded: &|code| code == Some(0),
            };
            run(command, settings, text).await
        }
        Route::Builtin(tool) => {
            let found = blocking(move || Ok(locator.locate(tool)))
                .await
                .ok()
                .flatten()
                .ok_or_else(|| missing(tool))?;
            // ~/.cargo/bin/rustfmt is a rustup proxy that exists even when the rustfmt component is not installed.
            if tool == Tool::Rustfmt && probe(&found.path, &["--version"]).await.is_none() {
                return Err(missing(tool));
            }
            let mut command = Command::new(&found.path);
            command.args(tool.args(&root, &path)).current_dir(&cwd);
            let settings = Run {
                name: tool.name().into(),
                path: &path,
                timeout: FORMAT_TIMEOUT,
                is_custom: false,
                succeeded: &|code| tool.succeeded(code),
            };
            run(command, settings, text).await
        }
    }
}

fn managed_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(store::data_dir(app)?.join("formatters"))
}

#[tauri::command]
pub async fn format_text(
    app: AppHandle,
    root: String,
    path: String,
    text: String,
    config: FormatterConfig,
) -> Result<String, FormatError> {
    let managed = managed_dir(&app).map_err(|error| FormatError::Failed {
        name: "Formatter".into(),
        message: error.to_string(),
    })?;
    format_with(
        Locator::new(managed),
        PathBuf::from(root),
        PathBuf::from(path),
        text,
        config,
    )
    .await
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DownloadInfo {
    version: &'static str,
    size: u64,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ToolStatus {
    tool: Tool,
    name: &'static str,
    kind: ToolKind,
    source: Option<Source>,
    path: Option<String>,
    version: Option<String>,
    download: Option<DownloadInfo>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFormatterInfo {
    name: &'static str,
    path: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct FormattersStatus {
    tools: Vec<ToolStatus>,
    project: Vec<ProjectFormatterInfo>,
}

fn download_info(tool: Tool) -> Option<DownloadInfo> {
    download::release(tool).map(|release| DownloadInfo {
        version: release.version,
        size: release.size,
    })
}

fn missing(tool: Tool) -> FormatError {
    FormatError::Missing {
        tool,
        download: download_info(tool),
    }
}

async fn tool_status(tool: Tool, found: Option<builtin::Found>) -> ToolStatus {
    let banner = match &found {
        Some(found) => {
            let (program, args) = builtin::version_command(tool, &found.path);
            probe(&program, &args).await
        }
        None => None,
    };
    status_of(tool, found, banner)
}

fn status_of(tool: Tool, found: Option<builtin::Found>, banner: Option<String>) -> ToolStatus {
    let download = download_info(tool);
    let mut status = ToolStatus {
        tool,
        name: tool.name(),
        kind: tool.kind(),
        source: None,
        path: None,
        version: None,
        download,
    };
    let Some(found) = found else {
        return status;
    };
    if tool == Tool::Rustfmt && banner.is_none() {
        return status;
    }
    status.version = banner.as_deref().and_then(builtin::parse_version);
    status.source = Some(found.source);
    status.path = Some(found.path.to_string_lossy().into_owned());
    status
}

#[tauri::command]
pub async fn formatters_status(
    app: AppHandle,
    root: Option<String>,
) -> AppResult<FormattersStatus> {
    let locator = Locator::new(managed_dir(&app)?);
    let (located, project) = blocking(move || {
        let located: Vec<_> = TOOLS
            .iter()
            .map(|&tool| {
                (
                    tool,
                    (tool != Tool::Prettier)
                        .then(|| locator.locate(tool))
                        .flatten(),
                )
            })
            .collect();
        let project = root
            .filter(|root| !root.is_empty())
            .map(|root| prettier::project_formatters_at(Path::new(&root)))
            .unwrap_or_default()
            .into_iter()
            .map(|found| ProjectFormatterInfo {
                name: found.name(),
                path: found.program().to_string_lossy().into_owned(),
            })
            .collect();
        Ok((located, project))
    })
    .await?;
    let mut probes = tokio::task::JoinSet::new();
    for (index, (tool, found)) in located.into_iter().enumerate() {
        probes.spawn(async move { (index, tool_status(tool, found).await) });
    }
    let mut tools: Vec<(usize, ToolStatus)> = probes.join_all().await;
    tools.sort_by_key(|(index, _)| *index);
    Ok(FormattersStatus {
        tools: tools.into_iter().map(|(_, status)| status).collect(),
        project,
    })
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Busy {
    Downloading,
    Uninstalling,
}

#[derive(Default)]
pub struct FormatterDownloads(Mutex<HashMap<Tool, Busy>>);

struct DownloadGuard<'a>(&'a FormatterDownloads, Tool);

impl Drop for DownloadGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut running) = self.0.0.lock() {
            running.remove(&self.1);
        }
    }
}

impl FormatterDownloads {
    fn claim(&self, tool: Tool, work: Busy) -> AppResult<DownloadGuard<'_>> {
        let mut running = self
            .0
            .lock()
            .map_err(|_| AppError::msg("The download list is unavailable. Restart Mood Code."))?;
        if let Some(busy) = running.get(&tool) {
            return Err(AppError::msg(match busy {
                Busy::Downloading => format!(
                    "{} is downloading. Try again when it finishes.",
                    tool.name()
                ),
                Busy::Uninstalling => format!("{} is being uninstalled.", tool.name()),
            }));
        }
        running.insert(tool, work);
        Ok(DownloadGuard(self, tool))
    }
}

fn downloadable(tool: Tool) -> AppResult<&'static download::Release> {
    if tool.kind() != ToolKind::Download {
        return Err(AppError::msg(format!(
            "{} is not downloaded by Mood Code.",
            tool.name()
        )));
    }
    download::release(tool).ok_or_else(|| {
        AppError::msg(format!(
            "{} has no download for this Mac. Add it as a custom formatter instead.",
            tool.name()
        ))
    })
}

#[tauri::command]
pub async fn formatter_download(
    app: AppHandle,
    downloads: State<'_, FormatterDownloads>,
    tool: Tool,
    on_progress: Channel<DownloadProgress>,
) -> AppResult<ToolStatus> {
    let release = downloadable(tool)?;
    let managed = managed_dir(&app)?;
    let _guard = downloads.claim(tool, Busy::Downloading)?;
    let path = download::install(&managed, release, |progress| {
        let _ = on_progress.send(progress);
    })
    .await?;
    let (program, args) = builtin::version_command(tool, &path);
    let found = builtin::Found {
        path,
        source: Source::Managed,
    };
    // A probe that is only slow keeps the install; the next status check reads the version.
    match run_probe(&program, &args, FIRST_RUN_TIMEOUT).await {
        Probe::Printed(banner) => Ok(status_of(tool, Some(found), Some(banner))),
        Probe::TimedOut => Ok(status_of(tool, Some(found), None)),
        Probe::Failed => {
            download::uninstall(&managed, release).await?;
            Err(AppError::msg(format!(
                "{} downloaded, but macOS would not run it, so it was removed.",
                tool.name()
            )))
        }
    }
}

#[tauri::command]
pub async fn formatter_uninstall(
    app: AppHandle,
    downloads: State<'_, FormatterDownloads>,
    tool: Tool,
) -> AppResult<ToolStatus> {
    let release = downloadable(tool)?;
    let managed = managed_dir(&app)?;
    let _guard = downloads.claim(tool, Busy::Uninstalling)?;
    download::uninstall(&managed, release).await?;
    let locator = Locator::new(managed);
    let found = blocking(move || Ok(locator.locate(tool))).await?;
    Ok(tool_status(tool, found).await)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub struct Project(tempfile::TempDir);

    impl Project {
        pub fn new() -> Self {
            Self(tempfile::tempdir().unwrap())
        }

        pub fn root(&self) -> &Path {
            self.0.path()
        }

        pub fn write(&self, relative: &str, text: &str) -> PathBuf {
            let path = self.root().join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, text).unwrap();
            path
        }

        #[cfg(unix)]
        pub fn executable(&self, relative: &str) -> PathBuf {
            use std::os::unix::fs::PermissionsExt;
            let path = self.write(relative, "#!/bin/sh\n");
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            path
        }

        #[cfg(unix)]
        pub fn link(&self, relative: &str, target: &str) {
            let link = self.root().join(relative);
            std::fs::create_dir_all(link.parent().unwrap()).unwrap();
            std::os::unix::fs::symlink(target, link).unwrap();
        }

        // npm's layout: `.bin/<name>` links into the package.
        #[cfg(unix)]
        pub fn install(&self, bin: &str) {
            self.write(&format!("node_modules/{bin}/bin/{bin}.js"), "");
            self.link(
                &format!("node_modules/.bin/{bin}"),
                &format!("../{bin}/bin/{bin}.js"),
            );
        }

        #[cfg(unix)]
        pub fn git(&self, args: &[&str]) {
            let status = std::process::Command::new("git")
                .args(args)
                .current_dir(self.root())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .unwrap();
            assert!(status.success(), "git {args:?}");
        }

        #[cfg(unix)]
        fn route(&self, relative: &str, config: &FormatterConfig) -> RouteInfo {
            route_info(&route(self.root(), &self.root().join(relative), config))
        }

        fn locator(&self) -> Locator {
            Locator {
                managed: self.root().join(".data/formatters"),
                dirs: vec![self.root().join(".bin")],
                use_xcrun: false,
            }
        }

        async fn format(
            &self,
            root: &Path,
            relative: &str,
            text: &str,
            config: FormatterConfig,
        ) -> Result<String, FormatError> {
            let path = self.root().join(relative);
            format_with(
                self.locator(),
                root.to_path_buf(),
                path,
                text.into(),
                config,
            )
            .await
        }
    }

    fn custom(name: &str, types: &[&str], command: &str) -> CustomFormatter {
        CustomFormatter {
            id: name.to_lowercase(),
            name: name.into(),
            file_types: types.iter().map(|entry| (*entry).to_owned()).collect(),
            command: command.into(),
            enabled: true,
        }
    }

    fn config(custom: Vec<CustomFormatter>) -> FormatterConfig {
        FormatterConfig {
            custom,
            disabled: Vec::new(),
            use_project: true,
        }
    }

    #[cfg(unix)]
    #[test]
    fn project_formatter_then_custom_then_builtin() {
        let project = Project::new();
        let mut config = config(vec![
            custom("Black", &[".py"], "black -q -"),
            custom("Dprint", &[".ts", ".md"], "dprint fmt --stdin {file}"),
            custom("Other", &[".ts"], "other"),
        ]);
        assert_eq!(
            project.route("app.py", &config),
            RouteInfo::Custom {
                name: "Black".into()
            }
        );
        assert_eq!(
            project.route("src/app.ts", &config),
            RouteInfo::Custom {
                name: "Dprint".into()
            }
        );
        project.install("prettier");
        assert_eq!(
            project.route("src/app.ts", &config),
            RouteInfo::Project { name: "Prettier" }
        );
        config.use_project = false;
        assert_eq!(
            project.route("src/app.ts", &config),
            RouteInfo::Custom {
                name: "Dprint".into()
            }
        );
        config.custom[1].enabled = false;
        assert_eq!(
            project.route("src/app.ts", &config),
            RouteInfo::Custom {
                name: "Other".into()
            }
        );
        config.custom.clear();
        assert_eq!(
            project.route("src/app.ts", &config),
            RouteInfo::Builtin {
                tool: Tool::Prettier
            }
        );
        assert_eq!(
            project.route("run.sh", &config),
            RouteInfo::Builtin { tool: Tool::Shfmt }
        );
        config.disabled = vec![Tool::Prettier, Tool::Shfmt];
        assert_eq!(project.route("src/app.ts", &config), RouteInfo::None);
        assert_eq!(project.route("run.sh", &config), RouteInfo::None);
        assert_eq!(project.route("notes.txt", &config), RouteInfo::None);
    }

    #[tokio::test]
    async fn custom_commands_read_stdin_and_print_stdout() {
        let project = Project::new();
        let formatted = project
            .format(
                project.root(),
                "a.txt",
                "hello\n",
                config(vec![custom("Upper", &[".txt"], "tr a-z A-Z")]),
            )
            .await
            .unwrap();
        assert_eq!(formatted, "HELLO\n");
    }

    #[tokio::test]
    async fn file_paths_with_spaces_and_quotes_reach_the_command_whole() {
        let project = Project::new();
        let relative = "dir with space/it's a \"file\"; rm -rf x.txt";
        project.write(relative, "");
        let formatted = project
            .format(
                project.root(),
                relative,
                "text",
                config(vec![custom("Echo", &[".txt"], "printf '%s' '{file}'")]),
            )
            .await
            .unwrap();
        assert_eq!(formatted, project.root().join(relative).to_string_lossy());
    }

    #[tokio::test]
    async fn commands_run_in_the_project_root_or_the_files_folder() {
        let project = Project::new();
        let config = config(vec![custom("Pwd", &[".txt"], "pwd -P")]);
        let root = project.root().canonicalize().unwrap();
        let inside = project
            .format(project.root(), "sub/a.txt", "x", config.clone())
            .await
            .unwrap();
        assert_eq!(inside.trim(), root.to_string_lossy());
        std::fs::create_dir_all(project.root().join("sub")).unwrap();
        let outside = project
            .format(Path::new(""), "sub/a.txt", "x", config)
            .await
            .unwrap();
        assert_eq!(outside.trim(), root.join("sub").to_string_lossy());
    }

    #[tokio::test]
    async fn a_failing_command_reports_its_stderr() {
        let project = Project::new();
        let failed = project
            .format(
                project.root(),
                "a.txt",
                "x",
                config(vec![custom(
                    "Bad",
                    &[".txt"],
                    "echo 'line 3: boom' >&2; exit 2",
                )]),
            )
            .await;
        match failed {
            Err(FormatError::Failed { name, message }) => {
                assert_eq!(name, "Bad");
                assert_eq!(message, "line 3: boom");
            }
            other => panic!("{other:?}"),
        }
    }

    #[tokio::test]
    async fn empty_output_never_replaces_the_text() {
        let project = Project::new();
        let result = project
            .format(
                project.root(),
                "a.txt",
                "keep me",
                config(vec![custom("Quiet", &[".txt"], "cat > /dev/null")]),
            )
            .await;
        assert!(matches!(result, Err(FormatError::Failed { .. })));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_timeout_kills_the_whole_process_group() {
        let project = Project::new();
        let pid_file = project.root().join("pid");
        let path = project.root().join("a.txt");
        let mut command = Command::new("/bin/sh");
        command.args([
            "-c",
            &format!("sleep 30 & echo $! > '{}'; wait", pid_file.display()),
        ]);
        let settings = Run {
            name: "Slow".into(),
            path: &path,
            timeout: Duration::from_millis(500),
            is_custom: true,
            succeeded: &|code| code == Some(0),
        };
        let result = run(command, settings, "x".into()).await;
        assert!(matches!(result, Err(FormatError::TimedOut { .. })));
        let grandchild: libc::pid_t = std::fs::read_to_string(&pid_file)
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        let gone = (0..50).any(|_| {
            std::thread::sleep(Duration::from_millis(50));
            // SAFETY: signal 0 only checks that the process exists.
            unsafe { libc::kill(grandchild, 0) != 0 }
        });
        assert!(gone, "sleep {grandchild} outlived the timeout");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn endless_output_stops_the_formatter_before_the_timeout() {
        let project = Project::new();
        let path = project.root().join("a.txt");
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "yes"]);
        let settings = Run {
            name: "Loud".into(),
            path: &path,
            timeout: Duration::from_secs(60),
            is_custom: true,
            succeeded: &|code| code == Some(0),
        };
        let started = std::time::Instant::now();
        let result = run(command, settings, "x".into()).await;
        assert!(started.elapsed() < Duration::from_secs(30));
        match result {
            Err(FormatError::Failed { message, .. }) => {
                assert!(message.contains("32 MB"), "{message}")
            }
            other => panic!("{other:?}"),
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn probes_tell_a_slow_tool_from_a_broken_one() {
        let project = Project::new();
        let tool = |relative: &str, body: &str| {
            use std::os::unix::fs::PermissionsExt;
            let path = project.write(relative, body);
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            path
        };
        let good = tool("good", "#!/bin/sh\necho 'tool 1.2.3'\n");
        let bad = tool("bad", "#!/bin/sh\nexit 3\n");
        let slow = tool("slow", "#!/bin/sh\nsleep 5\n");
        let (long, short) = (Duration::from_secs(10), Duration::from_millis(300));
        assert_eq!(
            run_probe(&good, &["--version"], long).await,
            Probe::Printed("tool 1.2.3\n".into())
        );
        assert_eq!(run_probe(&bad, &[], long).await, Probe::Failed);
        assert_eq!(
            run_probe(&project.root().join("none"), &[], long).await,
            Probe::Failed
        );
        assert_eq!(run_probe(&slow, &[], short).await, Probe::TimedOut);
    }

    #[test]
    fn a_tool_cannot_be_uninstalled_while_it_downloads() {
        let downloads = FormatterDownloads::default();
        let download = downloads.claim(Tool::Shfmt, Busy::Downloading).unwrap();
        assert!(downloads.claim(Tool::Shfmt, Busy::Uninstalling).is_err());
        assert!(downloads.claim(Tool::Shfmt, Busy::Downloading).is_err());
        let other = downloads.claim(Tool::Ruff, Busy::Uninstalling).unwrap();
        drop(download);
        assert!(downloads.claim(Tool::Shfmt, Busy::Uninstalling).is_ok());
        drop(other);
    }

    #[tokio::test]
    async fn a_missing_builtin_tool_is_reported_by_tool() {
        let project = Project::new();
        let result = project
            .format(project.root(), "run.sh", "echo  hi", config(Vec::new()))
            .await;
        assert!(matches!(
            result,
            Err(FormatError::Missing {
                tool: Tool::Shfmt,
                ..
            })
        ));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_builtin_tool_on_the_path_formats_from_stdin() {
        let project = Project::new();
        let shfmt = project.write(".bin/shfmt", "#!/bin/sh\ntr a-z A-Z\n");
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&shfmt, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let formatted = project
            .format(project.root(), "run.sh", "echo hi\n", config(Vec::new()))
            .await
            .unwrap();
        assert_eq!(formatted, "ECHO HI\n");
    }

    #[test]
    fn failure_message_keeps_the_first_error_and_its_location() {
        let rustfmt = "error: this file contains an unclosed delimiter\n --> <stdin>:1:11\n  |\n1 | fn main( {\n";
        assert_eq!(
            failure_message(rustfmt, Path::new("/p/main.rs")),
            "error: this file contains an unclosed delimiter (at 1:11)"
        );
        let prettier =
            "[error] /p/a.ts: SyntaxError: '}' expected. (1:13)\n[error] > 1 | function f({\n";
        assert_eq!(
            failure_message(prettier, Path::new("/p/a.ts")),
            "SyntaxError: '}' expected. (1:13)"
        );
        let gofmt = "<standard input>:2:13: expected ';', found 'EOF'\n";
        assert_eq!(
            failure_message(gofmt, Path::new("/p/main.go")),
            "2:13: expected ';', found 'EOF'"
        );
    }

    #[tokio::test]
    async fn rustfmt_runs_with_the_project_edition() {
        let system = Locator {
            managed: PathBuf::from("/nonexistent"),
            dirs: builtin::system_dirs(),
            use_xcrun: false,
        };
        if system.locate(Tool::Rustfmt).is_none() {
            return;
        }
        let project = Project::new();
        project.write(
            "Cargo.toml",
            "[package]\nname = \"a\"\nedition = \"2024\"\n",
        );
        let path = project.root().join("src/main.rs");
        let format = |text: &str| {
            let locator = Locator {
                managed: PathBuf::from("/nonexistent"),
                dirs: builtin::system_dirs(),
                use_xcrun: false,
            };
            format_with(
                locator,
                project.root().to_path_buf(),
                path.clone(),
                text.into(),
                config(Vec::new()),
            )
        };
        assert_eq!(
            format("fn main(){let x=1;}").await.unwrap(),
            "fn main() {\n    let x = 1;\n}\n"
        );
        assert!(matches!(
            format("fn main( {").await,
            Err(FormatError::Failed { .. })
        ));
    }
}
