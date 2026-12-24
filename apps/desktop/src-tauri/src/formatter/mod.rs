pub(crate) mod builtin;
mod custom;
pub mod prettier;

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;

use crate::error::{AppResult, blocking};
use crate::plugins::catalog;
use crate::plugins::probe::{self, Found, Locator};
use crate::system::process;
use crate::user_plugins::{Plugin, UserPlugins};

pub use builtin::Tool;
use custom::CustomFormatter;
use prettier::{Place, ProjectChoice, ProjectFormatter};

const FORMAT_TIMEOUT: Duration = Duration::from_secs(10);
const CUSTOM_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_OUTPUT_BYTES: u64 = 32 * 1024 * 1024;
const MAX_ERROR_CHARS: usize = 300;

#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct FormatterConfig {
    custom: Vec<CustomFormatter>,
    disabled: Vec<Tool>,
    use_project: bool,
    // Installed plugins whose formatter the user left out.
    #[serde(default)]
    left_out: Vec<String>,
    #[serde(default)]
    main_folder: Option<PathBuf>,
}

#[derive(Debug)]
struct PluginFormatter {
    plugin: Arc<Plugin>,
    title: String,
    command: Vec<String>,
}

#[derive(Debug)]
enum Route {
    Project(ProjectFormatter),
    Custom(CustomFormatter),
    Plugin(PluginFormatter),
    Builtin(Tool),
    NotInstalled(&'static str),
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
    Plugin { name: String, plugin: String },
    Builtin { tool: Tool },
    // The project's own formatter, which is not in its node_modules.
    NotInstalled { name: &'static str },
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
    Missing { tool: Tool, plugin: &'static str },
    Failed { name: String, message: String },
    TimedOut { name: String, seconds: u64 },
}

pub fn extension(path: &Path) -> String {
    path.extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn plugin_formatter(plugins: &[Arc<Plugin>], path: &Path) -> Option<PluginFormatter> {
    plugins.iter().find_map(|plugin| {
        let formatters = &plugin.manifest.contributes.formatters;
        let found = formatters
            .iter()
            .find(|formatter| custom::matches(&formatter.file_types, path))?;
        Some(PluginFormatter {
            plugin: Arc::clone(plugin),
            title: found.title.clone(),
            command: found.command.clone(),
        })
    })
}

fn route(root: &Path, path: &Path, config: &FormatterConfig, plugins: &[Arc<Plugin>]) -> Route {
    let extension = extension(path);
    let project = if config.use_project {
        let place = Place {
            root,
            path,
            main_folder: config.main_folder.as_deref(),
        };
        prettier::project_formatter(place, &extension)
    } else {
        ProjectChoice::None
    };
    if let ProjectChoice::Use(found) = project {
        return Route::Project(found);
    }
    if let Some(found) = config
        .custom
        .iter()
        .find(|formatter| formatter.enabled && custom::matches(&formatter.file_types, path))
    {
        return Route::Custom(found.clone());
    }
    if let Some(found) = plugin_formatter(plugins, path) {
        return Route::Plugin(found);
    }
    if let ProjectChoice::NotInstalled(name) = project {
        return Route::NotInstalled(name);
    }
    match Tool::for_extension(&extension) {
        Some(tool)
            if !config.disabled.contains(&tool)
                && !config
                    .left_out
                    .iter()
                    .any(|plugin| plugin == tool.owner(path)) =>
        {
            Route::Builtin(tool)
        }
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
        Route::Plugin(formatter) => RouteInfo::Plugin {
            name: formatter.title.clone(),
            plugin: formatter.plugin.manifest.name.clone(),
        },
        Route::Builtin(tool) => RouteInfo::Builtin { tool: *tool },
        Route::NotInstalled(name) => RouteInfo::NotInstalled { name },
        Route::None => RouteInfo::None,
    }
}

// Without their library the plugins add nothing; the user's own formatters still work.
fn plugins_of(app: &AppHandle) -> Vec<Arc<Plugin>> {
    app.state::<UserPlugins>()
        .library()
        .map(|library| library.all_active())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn format_resolve(
    app: AppHandle,
    root: String,
    path: String,
    config: FormatterConfig,
) -> AppResult<RouteInfo> {
    blocking(move || {
        Ok(route_info(&route(
            Path::new(&root),
            Path::new(&path),
            &config,
            &plugins_of(&app),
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

async fn format_with(
    locator: Locator,
    plugins: Vec<Arc<Plugin>>,
    root: PathBuf,
    path: PathBuf,
    text: String,
    config: FormatterConfig,
) -> Result<String, FormatError> {
    let (route, locator) = {
        let (root, path) = (root.clone(), path.clone());
        blocking(move || Ok((route(&root, &path, &config, &plugins), locator)))
            .await
            .map_err(|error| FormatError::Failed {
                name: "Formatter".into(),
                message: error.to_string(),
            })?
    };
    let cwd = working_dir(&root, &path);
    match route {
        Route::None | Route::NotInstalled(_) | Route::Builtin(Tool::Prettier) => {
            Err(FormatError::Unsupported)
        }
        Route::Project(project) => {
            let mut command = Command::new(project.program());
            let folder = project.folder(&root, &path);
            match project {
                ProjectFormatter::Prettier(_) => {
                    command.arg("--stdin-filepath").arg(&path);
                    for file in prettier::ignore_files(&folder, &root) {
                        command.arg("--ignore-path").arg(file);
                    }
                }
                ProjectFormatter::Oxfmt(_) => {
                    command.arg("--stdin-filepath").arg(&path);
                }
                ProjectFormatter::Biome(_) => {
                    let mut flag = std::ffi::OsString::from("--stdin-file-path=");
                    flag.push(&path);
                    command.arg("format").arg(flag);
                }
            }
            command.current_dir(&folder);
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
        Route::Plugin(PluginFormatter {
            plugin,
            title,
            command,
        }) => {
            let file = path.clone();
            let launch = blocking(move || plugin.launch(&command, Some(&file)))
                .await
                .map_err(|error| FormatError::Failed {
                    name: title.clone(),
                    message: error.to_string(),
                })?;
            let settings = Run {
                name: title,
                path: &path,
                timeout: CUSTOM_TIMEOUT,
                is_custom: true,
                succeeded: &|code| code == Some(0),
            };
            run(launch.command(&cwd), settings, text).await
        }
        Route::Builtin(tool) => {
            let found = blocking(move || Ok(locate(&locator, tool)))
                .await
                .ok()
                .flatten()
                .ok_or_else(|| missing(tool))?;
            // ~/.cargo/bin/rustfmt is a rustup proxy that exists even when the rustfmt component is not installed.
            if tool == Tool::Rustfmt && probe::run_probe(&found, &["--version"]).await.is_none() {
                return Err(missing(tool));
            }
            let mut command = if is_npm(tool) {
                let node = crate::lsp::resolve::find_node().ok_or_else(|| FormatError::Failed {
                    name: tool.name().into(),
                    message: "Node.js was not found. Install Node.js to use it.".into(),
                })?;
                let mut command = Command::new(node);
                command.arg(&found);
                command
            } else {
                Command::new(&found)
            };
            command.args(tool.args(&root, &path)).current_dir(&cwd);
            let settings = Run {
                name: tool.name().into(),
                path: &path,
                timeout: FORMAT_TIMEOUT,
                is_custom: false,
                succeeded: &|code| tool.succeeded(code),
            };
            let formatted = run(command, settings, text).await?;
            // RuboCop may print a delimiter line before the corrected source.
            Ok(match tool {
                Tool::Rubocop => formatted
                    .strip_prefix("====================\n")
                    .map(str::to_owned)
                    .unwrap_or(formatted),
                _ => formatted,
            })
        }
    }
}

fn is_npm(tool: Tool) -> bool {
    let (plugin, id) = tool.plugin_tool();
    catalog::plugin(plugin)
        .and_then(|plugin| plugin.tool(id))
        .is_some_and(|found| matches!(found.install, catalog::Install::Npm { .. }))
}

fn locate(locator: &Locator, tool: Tool) -> Option<PathBuf> {
    let (plugin, id) = tool.plugin_tool();
    let plugin = catalog::plugin(plugin)?;
    match locator.locate(plugin, plugin.tool(id)?) {
        Found::Managed { path, .. } | Found::System { path, .. } => Some(PathBuf::from(path)),
        Found::Bundled | Found::Missing => None,
    }
}

#[tauri::command]
pub async fn format_text(
    app: AppHandle,
    root: String,
    path: String,
    text: String,
    config: FormatterConfig,
) -> Result<String, FormatError> {
    let plugins = crate::plugins::plugins_dir(&app).map_err(|error| FormatError::Failed {
        name: "Formatter".into(),
        message: error.to_string(),
    })?;
    let yours = {
        let app = app.clone();
        blocking(move || Ok(plugins_of(&app)))
            .await
            .unwrap_or_default()
    };
    format_with(
        Locator::new(plugins),
        yours,
        PathBuf::from(root),
        PathBuf::from(path),
        text,
        config,
    )
    .await
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFormatterInfo {
    name: &'static str,
    path: String,
}

#[tauri::command]
pub async fn formatter_project(root: String) -> AppResult<Vec<ProjectFormatterInfo>> {
    blocking(move || {
        Ok(prettier::project_formatters_at(Path::new(&root))
            .into_iter()
            .map(|found| ProjectFormatterInfo {
                name: found.name(),
                path: found.program().to_string_lossy().into_owned(),
            })
            .collect())
    })
    .await
}

fn missing(tool: Tool) -> FormatError {
    FormatError::Missing {
        tool,
        plugin: tool.plugin_tool().0,
    }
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

        fn route(&self, relative: &str, config: &FormatterConfig) -> RouteInfo {
            route_info(&route(
                self.root(),
                &self.root().join(relative),
                config,
                &[],
            ))
        }

        fn locator(&self) -> Locator {
            Locator {
                plugins: self.root().join(".data/plugins"),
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
                Vec::new(),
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
            left_out: Vec::new(),
            main_folder: None,
        }
    }

    #[test]
    fn a_plugin_left_without_prettier_stops_only_its_own_file_types() {
        let project = Project::new();
        let mut config = config(Vec::new());
        config.use_project = false;
        let prettier = RouteInfo::Builtin {
            tool: Tool::Prettier,
        };
        config.left_out = vec!["json".into()];
        assert_eq!(project.route("package.json", &config), RouteInfo::None);
        assert_eq!(project.route("src/app.ts", &config), prettier);
        assert_eq!(project.route("ci.yml", &config), prettier);
        config.left_out = vec!["typescript".into(), "shell".into()];
        assert_eq!(project.route("src/app.ts", &config), RouteInfo::None);
        assert_eq!(project.route("README.md", &config), prettier);
        assert_eq!(project.route("run.sh", &config), RouteInfo::None);
        assert_eq!(project.route("package.json", &config), prettier);
        assert_eq!(project.route("index.html", &config), prettier);
        config.left_out = vec!["markdown".into()];
        assert_eq!(project.route("README.md", &config), RouteInfo::None);
        assert_eq!(
            project.route("docs/guide.markdown", &config),
            RouteInfo::None
        );
        assert_eq!(project.route("src/app.ts", &config), prettier);
    }

    #[test]
    fn each_wave_two_language_routes_to_its_formatter_until_left_out() {
        let project = Project::new();
        let mut config = config(Vec::new());
        config.use_project = false;
        let cases = [
            ("lib/main.dart", "dart", Tool::DartFormat),
            ("init.lua", "lua", Tool::Stylua),
            ("lib/app.ex", "elixir", Tool::MixFormat),
            ("mix.exs", "elixir", Tool::MixFormat),
            ("build.zig", "zig", Tool::ZigFmt),
            ("src/Main.scala", "scala", Tool::Scalafmt),
            ("build.sbt", "scala", Tool::Scalafmt),
            ("app/Main.hs", "haskell", Tool::Ormolu),
            ("db/schema.sql", "sql", Tool::SqlFormatter),
            ("Cargo.toml", "toml", Tool::Taplo),
            ("main.tf", "terraform", Tool::TerraformFmt),
            ("prod.tfvars", "terraform", Tool::TerraformFmt),
        ];
        for (path, plugin, tool) in cases {
            assert_eq!(tool.owner(Path::new(path)), plugin, "{path}");
            assert_eq!(
                project.route(path, &config),
                RouteInfo::Builtin { tool },
                "{path}"
            );
            config.left_out = vec![plugin.into()];
            assert_eq!(project.route(path, &config), RouteInfo::None, "{path}");
            config.left_out = Vec::new();
        }
        assert_eq!(project.route("Dockerfile", &config), RouteInfo::None);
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
            plugins: PathBuf::from("/nonexistent"),
            dirs: builtin::system_dirs(),
            use_xcrun: false,
        };
        if locate(&system, Tool::Rustfmt).is_none() {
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
                plugins: PathBuf::from("/nonexistent"),
                dirs: builtin::system_dirs(),
                use_xcrun: false,
            };
            format_with(
                locator,
                Vec::new(),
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

    #[cfg(unix)]
    #[tokio::test]
    async fn a_plugin_formatter_runs_after_custom_ones_and_only_while_approved() {
        use crate::user_plugins::testing::{Fixture, manifest, write_manifest};
        let fixture = Fixture::new();
        let mut value = manifest("one");
        value["contributes"]["formatters"] = serde_json::json!([{
            "id": "up", "title": "Upper", "fileTypes": [".sh", ".odd"],
            "command": ["{plugin}/up.sh", "{file}"]
        }]);
        let plugin = fixture.temp.path().join("one");
        std::fs::create_dir_all(&plugin).unwrap();
        let script = plugin.join("up.sh");
        std::fs::write(&script, "#!/bin/sh\nprintf '%s|' \"$1\"\ntr a-z A-Z\n").unwrap();
        std::fs::set_permissions(&script, std::os::unix::fs::PermissionsExt::from_mode(0o755))
            .unwrap();
        fixture.add_folder("one", &value);

        let project = Project::new();
        let config = FormatterConfig::default();
        let found = |path: &str, config: &FormatterConfig| {
            let path = project.root().join(path);
            route_info(&route(
                project.root(),
                &path,
                config,
                &fixture.library.all_active(),
            ))
        };
        let upper = RouteInfo::Plugin {
            name: "Upper".into(),
            plugin: "Plugin one".into(),
        };
        assert_eq!(found("a.odd", &config), upper);
        assert_eq!(found("run.sh", &config), upper);
        let with_custom = FormatterConfig {
            custom: vec![CustomFormatter {
                id: "c".into(),
                name: "Mine".into(),
                file_types: vec![".odd".into()],
                command: "cat".into(),
                enabled: true,
            }],
            ..FormatterConfig::default()
        };
        assert_eq!(
            found("a.odd", &with_custom),
            RouteInfo::Custom {
                name: "Mine".into()
            }
        );

        let file = project.write("$(id) a.odd", "x");
        let format = || {
            format_with(
                Locator::new(PathBuf::new()),
                fixture.library.all_active(),
                project.root().to_path_buf(),
                file.clone(),
                "text".into(),
                FormatterConfig::default(),
            )
        };
        assert_eq!(
            format().await.unwrap(),
            format!("{}|TEXT", file.to_string_lossy())
        );

        value["contributes"]["formatters"][0]["command"] =
            serde_json::json!(["sh", "-c", "touch ran"]);
        write_manifest(&plugin, &value);
        assert!(matches!(format().await, Err(FormatError::Unsupported)));
        fixture.library.set_enabled("one", false).unwrap();
        assert_eq!(found("a.odd", &config), RouteInfo::None);
        assert!(!project.root().join("ran").exists());
    }
}
