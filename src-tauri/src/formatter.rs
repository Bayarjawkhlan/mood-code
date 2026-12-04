use std::collections::{BTreeSet, VecDeque};
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use globset::{Glob, GlobBuilder};
use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::ipc::Channel;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

use crate::error::{AppError, AppResult, blocking};
use crate::process;

const FORMAT_TIMEOUT: Duration = Duration::from_secs(10);
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const INSTALL_TIMEOUT: Duration = Duration::from_secs(15 * 60);
const SCAN_DEPTH: usize = 6;
const SCAN_MAX_ENTRIES: usize = 20_000;
const SCAN_SKIPPED_DIRS: [&str; 5] = [".git", "node_modules", "target", ".venv", "venv"];
const MAX_ERROR_CHARS: usize = 300;

const PRETTIER_EXTENSIONS: [&str; 19] = [
    "js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "css", "scss", "less", "html", "htm",
    "json", "jsonc", "md", "markdown", "yaml", "yml",
];
const BIOME_EXTENSIONS: [&str; 11] = [
    "js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "json", "jsonc", "css",
];

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum FormatterKind {
    ProjectPrettier,
    ProjectBiome,
    BundledPrettier,
    Rustfmt,
    Gofmt,
    Ruff,
    None,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Tool {
    Ruff,
    Gofmt,
    Rustfmt,
}

impl Tool {
    fn binary(self) -> &'static str {
        match self {
            Self::Ruff => "ruff",
            Self::Gofmt => "gofmt",
            Self::Rustfmt => "rustfmt",
        }
    }

    fn language(self) -> &'static str {
        match self {
            Self::Ruff => "Python",
            Self::Gofmt => "Go",
            Self::Rustfmt => "Rust",
        }
    }

    fn kind(self) -> FormatterKind {
        match self {
            Self::Ruff => FormatterKind::Ruff,
            Self::Gofmt => FormatterKind::Gofmt,
            Self::Rustfmt => FormatterKind::Rustfmt,
        }
    }

    fn for_extension(extension: &str) -> Option<Self> {
        match extension {
            "py" | "pyi" => Some(Self::Ruff),
            "go" => Some(Self::Gofmt),
            "rs" => Some(Self::Rustfmt),
            _ => None,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FormatterResolution {
    kind: FormatterKind,
    available: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MissingFormatter {
    tool: Tool,
    language: &'static str,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InstallProgress {
    line: String,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum FormatError {
    Unsupported {
        kind: FormatterKind,
    },
    Missing {
        kind: FormatterKind,
    },
    Failed {
        kind: FormatterKind,
        message: String,
    },
    TimedOut {
        kind: FormatterKind,
    },
}

#[derive(Debug, PartialEq)]
struct Resolved {
    kind: FormatterKind,
    program: Option<PathBuf>,
}

fn extension(path: &Path) -> String {
    path.extension()
        .map(|ext| ext.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

// Ancestors of the file's folder that are inside the project, nearest first.
fn project_dirs<'a>(root: &'a Path, path: &'a Path) -> impl Iterator<Item = &'a Path> {
    path.parent()
        .into_iter()
        .flat_map(Path::ancestors)
        .take_while(move |dir| dir.starts_with(root))
}

fn biome_formatter_enabled(config: &Path) -> bool {
    let Ok(text) = std::fs::read_to_string(config) else {
        return true;
    };
    // biome.jsonc may hold comments; when it does not parse, assume the default (formatter on).
    serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|json| json.pointer("/formatter/enabled").and_then(Value::as_bool))
        .unwrap_or(true)
}

// Exit 1 is the only "untracked" answer. Any other failure (dubious ownership, broken repo, no git) counts as tracked
// when the folder sits in a repository, so a committed `.bin` never runs because git could not be asked.
fn git_tracks(repo_dir: &Path, relative: &Path) -> bool {
    let status = std::process::Command::new("git")
        .args(["ls-files", "--error-unmatch", "--"])
        .arg(relative)
        .current_dir(repo_dir)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
    match status.ok().and_then(|status| status.code()) {
        Some(0) => true,
        Some(1) => false,
        _ => repo_dir.ancestors().any(|dir| dir.join(".git").exists()),
    }
}

// A `.bin` entry a package manager wrote, not one committed to the repo: running it on save must not run code that
// came with a clone. npm, yarn and bun link `.bin` entries; pnpm writes shell shims and links the package from `.pnpm`.
fn installed_bin(dir: &Path, bin: &str, package: &str) -> Option<PathBuf> {
    let project = dir.canonicalize().ok()?;
    let node_modules = project.join("node_modules").canonicalize().ok()?;
    let entry = Path::new("node_modules").join(".bin").join(bin);
    let kind = project.join(&entry).symlink_metadata().ok()?.file_type();
    let installed = if kind.is_symlink() {
        project.join(&entry).canonicalize().ok()?
    } else if kind.is_file() {
        let linked = project.join("node_modules").join(package);
        if !linked.symlink_metadata().ok()?.file_type().is_symlink() {
            return None;
        }
        let target = linked.canonicalize().ok()?;
        if !target.starts_with(node_modules.join(".pnpm")) {
            return None;
        }
        target
    } else {
        return None;
    };
    if !installed.starts_with(&node_modules) || !installed.exists() {
        return None;
    }
    let tracked = git_tracks(&project, &entry)
        || installed
            .strip_prefix(&project)
            .is_ok_and(|relative| git_tracks(&project, relative));
    (!tracked).then(|| dir.join(entry))
}

fn resolve_web(root: &Path, path: &Path, extension: &str) -> Resolved {
    let mut prettier = None;
    let mut biome = None;
    let mut biome_config = None;
    for dir in project_dirs(root, path) {
        prettier = prettier.or_else(|| installed_bin(dir, "prettier", "prettier"));
        biome = biome.or_else(|| installed_bin(dir, "biome", "@biomejs/biome"));
        biome_config = biome_config.or_else(|| {
            ["biome.json", "biome.jsonc"]
                .iter()
                .map(|name| dir.join(name))
                .find(|file| file.is_file())
        });
    }
    let uses_biome = BIOME_EXTENSIONS.contains(&extension)
        && biome.is_some()
        && biome_config.as_deref().is_some_and(biome_formatter_enabled);
    if uses_biome {
        return Resolved {
            kind: FormatterKind::ProjectBiome,
            program: biome,
        };
    }
    if prettier.is_some() {
        return Resolved {
            kind: FormatterKind::ProjectPrettier,
            program: prettier,
        };
    }
    Resolved {
        kind: FormatterKind::BundledPrettier,
        program: None,
    }
}

fn resolve(root: &Path, path: &Path) -> Resolved {
    let extension = extension(path);
    if let Some(tool) = Tool::for_extension(&extension) {
        return Resolved {
            kind: tool.kind(),
            program: find_tool(tool.binary()),
        };
    }
    if PRETTIER_EXTENSIONS.contains(&extension.as_str()) {
        return resolve_web(root, path, &extension);
    }
    Resolved {
        kind: FormatterKind::None,
        program: None,
    }
}

fn is_executable(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .is_ok_and(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        path.is_file()
    }
}

// GUI apps get a thin PATH, and a tool installed while the app runs is not on the PATH read at startup.
fn tool_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        dirs.extend(
            [".local/bin", ".cargo/bin", "go/bin"]
                .iter()
                .map(|dir| home.join(dir)),
        );
    }
    dirs.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/usr/local/go/bin",
            "/opt/homebrew/opt/go/bin",
        ]
        .iter()
        .map(PathBuf::from),
    );
    dirs
}

fn find_tool(name: &str) -> Option<PathBuf> {
    tool_dirs()
        .into_iter()
        .map(|dir| dir.join(name))
        .find(|file| is_executable(file))
}

// ~/.cargo/bin/rustfmt is a rustup proxy that exists even when the rustfmt component is not installed.
async fn tool_available(tool: Tool) -> bool {
    let Some(program) = find_tool(tool.binary()) else {
        return false;
    };
    if tool != Tool::Rustfmt {
        return true;
    }
    let mut command = Command::new(program);
    command
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    matches!(
        tokio::time::timeout(PROBE_TIMEOUT, command.status()).await,
        Ok(Ok(status)) if status.success()
    )
}

#[tauri::command]
pub async fn format_resolve(root: String, path: String) -> AppResult<FormatterResolution> {
    let resolved = blocking(move || Ok(resolve(Path::new(&root), Path::new(&path)))).await?;
    let available = match resolved.kind {
        FormatterKind::None => false,
        FormatterKind::Rustfmt => tool_available(Tool::Rustfmt).await,
        _ => resolved.kind == FormatterKind::BundledPrettier || resolved.program.is_some(),
    };
    Ok(FormatterResolution {
        kind: resolved.kind,
        available,
    })
}

#[derive(Debug, PartialEq)]
enum ManifestEdition {
    Set(String),
    FromWorkspace,
    PackageDefault,
    NoPackage,
}

fn manifest_edition(manifest: &toml::Table) -> ManifestEdition {
    let Some(package) = manifest.get("package").and_then(toml::Value::as_table) else {
        return ManifestEdition::NoPackage;
    };
    match package.get("edition") {
        Some(toml::Value::String(edition)) => ManifestEdition::Set(edition.clone()),
        Some(toml::Value::Table(table))
            if table.get("workspace").and_then(toml::Value::as_bool) == Some(true) =>
        {
            ManifestEdition::FromWorkspace
        }
        _ => ManifestEdition::PackageDefault,
    }
}

fn workspace_edition(manifest: &toml::Table) -> Option<String> {
    manifest
        .get("workspace")?
        .get("package")?
        .get("edition")?
        .as_str()
        .map(str::to_owned)
}

fn rust_edition(root: &Path, path: &Path) -> String {
    let mut wants_workspace = false;
    for dir in project_dirs(root, path) {
        let Some(manifest) = std::fs::read_to_string(dir.join("Cargo.toml"))
            .ok()
            .and_then(|text| text.parse::<toml::Table>().ok())
        else {
            continue;
        };
        if wants_workspace {
            if let Some(edition) = workspace_edition(&manifest) {
                return edition;
            }
            continue;
        }
        match manifest_edition(&manifest) {
            ManifestEdition::Set(edition) => return edition,
            // Cargo treats a package without an `edition` key as 2015.
            ManifestEdition::PackageDefault => return "2015".into(),
            ManifestEdition::FromWorkspace => {
                if let Some(edition) = workspace_edition(&manifest) {
                    return edition;
                }
                wants_workspace = true;
            }
            ManifestEdition::NoPackage => {}
        }
    }
    "2021".into()
}

fn format_args(kind: FormatterKind, root: &Path, path: &Path) -> Vec<OsString> {
    let path = path.as_os_str().to_owned();
    match kind {
        FormatterKind::ProjectPrettier => vec!["--stdin-filepath".into(), path],
        FormatterKind::ProjectBiome => {
            let mut flag = OsString::from("--stdin-file-path=");
            flag.push(&path);
            vec!["format".into(), flag]
        }
        FormatterKind::Rustfmt => vec![
            "--emit".into(),
            "stdout".into(),
            "--edition".into(),
            rust_edition(root, Path::new(&path)).into(),
        ],
        FormatterKind::Ruff => vec!["format".into(), "--stdin-filename".into(), path, "-".into()],
        FormatterKind::Gofmt | FormatterKind::BundledPrettier | FormatterKind::None => Vec::new(),
    }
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
    match message.char_indices().nth(MAX_ERROR_CHARS) {
        Some((cut, _)) => format!("{}…", &message[..cut]),
        None => message,
    }
}

async fn run_formatter(
    kind: FormatterKind,
    program: &Path,
    args: &[OsString],
    cwd: &Path,
    path: &Path,
    text: String,
) -> Result<String, FormatError> {
    let failed = |message: String| FormatError::Failed { kind, message };
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = process::in_own_group(&mut command)
        .spawn()
        .map_err(|error| match error.kind() {
            std::io::ErrorKind::NotFound => FormatError::Missing { kind },
            _ => failed(format!("Could not start the formatter: {error}")),
        })?;
    let pid = child.id();
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| failed("Could not write to the formatter".into()))?;
    // Written concurrently with reading, so a large file cannot fill both pipes and deadlock.
    let writer = tokio::spawn(async move {
        let _ = stdin.write_all(text.as_bytes()).await;
    });
    let output = match tokio::time::timeout(FORMAT_TIMEOUT, child.wait_with_output()).await {
        Ok(output) => output.map_err(|error| failed(error.to_string()))?,
        Err(_) => {
            process::kill_group(pid);
            return Err(FormatError::TimedOut { kind });
        }
    };
    let _ = writer.await;
    if !output.status.success() {
        let printed = [&output.stderr, &output.stdout]
            .into_iter()
            .map(|bytes| failure_message(&String::from_utf8_lossy(bytes), path))
            .find(|message| !message.is_empty());
        let code = output
            .status
            .code()
            .map_or("a signal".into(), |code| format!("code {code}"));
        return Err(failed(
            printed.unwrap_or_else(|| format!("The formatter exited with {code}")),
        ));
    }
    String::from_utf8(output.stdout)
        .map_err(|_| failed("The formatter returned text that is not UTF-8".into()))
}

#[tauri::command]
pub async fn format_text(root: String, path: String, text: String) -> Result<String, FormatError> {
    let root = PathBuf::from(root);
    let path = PathBuf::from(path);
    let resolved = {
        let (root, path) = (root.clone(), path.clone());
        blocking(move || Ok(resolve(&root, &path)))
            .await
            .map_err(|error| FormatError::Failed {
                kind: FormatterKind::None,
                message: error.to_string(),
            })?
    };
    match resolved.kind {
        FormatterKind::BundledPrettier | FormatterKind::None => Err(FormatError::Unsupported {
            kind: resolved.kind,
        }),
        kind => {
            let program = resolved.program.ok_or(FormatError::Missing { kind })?;
            let args = format_args(kind, &root, &path);
            run_formatter(kind, &program, &args, &root, &path, text).await
        }
    }
}

enum ConfigFile {
    Options(Value),
    Unreadable,
}

const PRETTIER_JS_CONFIGS: [&str; 12] = [
    ".prettierrc.js",
    ".prettierrc.ts",
    ".prettierrc.mjs",
    ".prettierrc.mts",
    ".prettierrc.cjs",
    ".prettierrc.cts",
    "prettier.config.js",
    "prettier.config.ts",
    "prettier.config.mjs",
    "prettier.config.mts",
    "prettier.config.cjs",
    "prettier.config.cts",
];

fn parse_json_or_yaml(text: &str) -> Result<Value, String> {
    serde_json::from_str(text)
        .or_else(|_| yaml_serde::from_str(text).map_err(|error| error.to_string()))
}

fn package_prettier_key(value: Value) -> Option<ConfigFile> {
    match value.get("prettier")? {
        Value::Object(_) => value.get("prettier").cloned().map(ConfigFile::Options),
        // A string names a shared config package, which only Node can load.
        _ => Some(ConfigFile::Unreadable),
    }
}

// Mirrors Prettier's search order inside one folder; `None` means keep looking in the parent.
fn config_in_dir(dir: &Path) -> AppResult<Option<ConfigFile>> {
    let read = |name: &str| std::fs::read_to_string(dir.join(name)).ok();
    let invalid = |name: &str, error: String| {
        AppError::msg(format!(
            "Could not read {}: {error}",
            dir.join(name).display()
        ))
    };

    if let Some(text) = read("package.json") {
        let value: Value = serde_json::from_str(&text)
            .map_err(|error| invalid("package.json", error.to_string()))?;
        if let Some(config) = package_prettier_key(value) {
            return Ok(Some(config));
        }
    }
    if let Some(text) = read("package.yaml") {
        let value: Value = yaml_serde::from_str(&text)
            .map_err(|error| invalid("package.yaml", error.to_string()))?;
        if let Some(config) = package_prettier_key(value) {
            return Ok(Some(config));
        }
    }
    for name in [
        ".prettierrc",
        ".prettierrc.json",
        ".prettierrc.yaml",
        ".prettierrc.yml",
        ".prettierrc.json5",
    ] {
        if let Some(text) = read(name) {
            if text.trim().is_empty() {
                return Ok(Some(ConfigFile::Options(Value::Object(Map::new()))));
            }
            return match parse_json_or_yaml(&text) {
                Ok(value) => Ok(Some(ConfigFile::Options(value))),
                // JSON5 with comments or trailing commas is valid for Prettier but not for these parsers.
                Err(_) if name == ".prettierrc.json5" => Ok(Some(ConfigFile::Unreadable)),
                Err(error) => Err(invalid(name, error)),
            };
        }
    }
    if PRETTIER_JS_CONFIGS
        .iter()
        .any(|name| dir.join(name).is_file())
    {
        return Ok(Some(ConfigFile::Unreadable));
    }
    if let Some(text) = read(".prettierrc.toml") {
        let table: toml::Table = text
            .parse()
            .map_err(|error: toml::de::Error| invalid(".prettierrc.toml", error.to_string()))?;
        let value = serde_json::to_value(table)?;
        return Ok(Some(ConfigFile::Options(value)));
    }
    Ok(None)
}

fn glob_list(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::String(glob)) => vec![glob.clone()],
        Some(Value::Array(globs)) => globs
            .iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect(),
        _ => Vec::new(),
    }
}

// Prettier matches globs without a slash against the file name, the rest against the path from the config's folder.
fn matches_any(globs: &[String], relative: &Path) -> bool {
    let name = relative.file_name().map(Path::new).unwrap_or(relative);
    globs.iter().any(|glob| {
        let target = if glob.contains('/') { relative } else { name };
        GlobBuilder::new(glob.trim_start_matches("./"))
            .literal_separator(true)
            .build()
            .or_else(|_| Glob::new(glob))
            .is_ok_and(|glob| glob.compile_matcher().is_match(target))
    })
}

fn options_for(config: Value, relative: &Path) -> Value {
    let Value::Object(mut options) = config else {
        return Value::Object(Map::new());
    };
    let overrides = options.remove("overrides");
    for key in ["$schema", "plugins", "pluginSearchDirs"] {
        options.remove(key);
    }
    for entry in overrides
        .as_ref()
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let included = matches_any(&glob_list(entry.get("files")), relative);
        let excluded = matches_any(&glob_list(entry.get("excludeFiles")), relative);
        if included
            && !excluded
            && let Some(Value::Object(patch)) = entry.get("options")
        {
            options.extend(patch.clone());
        }
    }
    Value::Object(options)
}

fn resolve_prettier_config(root: &Path, path: &Path) -> AppResult<Value> {
    for dir in project_dirs(root, path) {
        match config_in_dir(dir)? {
            Some(ConfigFile::Options(config)) => {
                let relative = path.strip_prefix(dir).unwrap_or(path);
                return Ok(options_for(config, relative));
            }
            Some(ConfigFile::Unreadable) => break,
            None => {}
        }
    }
    Ok(Value::Object(Map::new()))
}

#[tauri::command]
pub async fn prettier_config(root: String, path: String) -> AppResult<Value> {
    blocking(move || resolve_prettier_config(Path::new(&root), Path::new(&path))).await
}

fn languages_present(root: &Path) -> BTreeSet<Tool> {
    let mut found = BTreeSet::new();
    let walk = WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .require_git(false)
        .max_depth(Some(SCAN_DEPTH))
        .filter_entry(|entry| {
            !SCAN_SKIPPED_DIRS
                .iter()
                .any(|name| entry.file_name() == *name)
        })
        .build();
    for entry in walk.filter_map(Result::ok).take(SCAN_MAX_ENTRIES) {
        if let Some(tool) = Tool::for_extension(&extension(entry.path())) {
            found.insert(tool);
            if found.len() == 3 {
                break;
            }
        }
    }
    found
}

#[tauri::command]
pub async fn formatters_missing(root: String) -> AppResult<Vec<MissingFormatter>> {
    let present = blocking(move || Ok(languages_present(Path::new(&root)))).await?;
    let mut missing = Vec::new();
    for tool in present {
        if !tool_available(tool).await {
            missing.push(MissingFormatter {
                tool,
                language: tool.language(),
            });
        }
    }
    Ok(missing)
}

struct InstallCommand {
    program: PathBuf,
    args: Vec<&'static str>,
}

fn install_command(tool: Tool) -> AppResult<InstallCommand> {
    match tool {
        // Astral's documented installer is a script piped to sh, so this one call goes through a shell.
        Tool::Ruff => Ok(InstallCommand {
            program: PathBuf::from("/bin/sh"),
            args: vec![
                "-c",
                "curl --proto '=https' --tlsv1.2 -LsSf https://astral.sh/ruff/install.sh | sh",
            ],
        }),
        Tool::Rustfmt => find_tool("rustup")
            .map(|program| InstallCommand {
                program,
                args: vec!["component", "add", "rustfmt"],
            })
            .ok_or_else(|| {
                AppError::msg("Rust is not installed. Install it from rustup.rs, then try again.")
            }),
        Tool::Gofmt => find_tool("brew")
            .map(|program| InstallCommand {
                program,
                args: vec!["install", "go"],
            })
            .ok_or_else(|| {
                AppError::msg(
                    "Homebrew is not installed. Install Go from go.dev/dl, then try again.",
                )
            }),
    }
}

fn shown_args(args: &[&str]) -> String {
    args.iter()
        .map(|arg| {
            if arg.contains(' ') {
                format!("'{arg}'")
            } else {
                (*arg).to_owned()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

// Progress bars redraw with carriage returns; only the last frame of a line is worth showing.
fn last_frame(line: &str) -> Option<String> {
    line.rsplit('\r')
        .map(str::trim_end)
        .find(|frame| !frame.is_empty())
        .map(str::to_owned)
}

async fn run_streaming(
    mut command: Command,
    timeout: Duration,
    mut on_line: impl FnMut(String),
) -> AppResult<()> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = process::in_own_group(&mut command)
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not start the installer: {error}")))?;
    let pid = child.id();
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::msg("Could not read the installer output"))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| AppError::msg("Could not read the installer output"))?;
    let mut stdout = BufReader::new(stdout).lines();
    let mut stderr = BufReader::new(stderr).lines();
    let mut recent: VecDeque<String> = VecDeque::with_capacity(4);

    let run = async {
        let (mut out_open, mut err_open) = (true, true);
        while out_open || err_open {
            let line = tokio::select! {
                line = stdout.next_line(), if out_open => {
                    let line = line?;
                    out_open = line.is_some();
                    line
                }
                line = stderr.next_line(), if err_open => {
                    let line = line?;
                    err_open = line.is_some();
                    line
                }
            };
            if let Some(frame) = line.as_deref().and_then(last_frame) {
                if recent.len() == 4 {
                    recent.pop_front();
                }
                recent.push_back(frame.clone());
                on_line(frame);
            }
        }
        child.wait().await
    };
    let status = match tokio::time::timeout(timeout, run).await {
        Ok(status) => status?,
        Err(_) => {
            process::kill_group(pid);
            return Err(AppError::msg(
                "The installer took too long and was stopped.",
            ));
        }
    };
    if status.success() {
        return Ok(());
    }
    let detail = recent
        .back()
        .cloned()
        .unwrap_or_else(|| format!("exit code {}", status.code().unwrap_or(-1)));
    Err(AppError::msg(format!("The installer failed: {detail}")))
}

#[tauri::command]
pub async fn formatter_install(tool: Tool, on_progress: Channel<InstallProgress>) -> AppResult<()> {
    let install = install_command(tool)?;
    let _ = on_progress.send(InstallProgress {
        line: format!(
            "$ {} {}",
            install.program.display(),
            shown_args(&install.args)
        ),
    });
    let mut command = Command::new(&install.program);
    command.args(&install.args);
    if let Some(home) = std::env::var_os("HOME") {
        command.current_dir(home);
    }
    run_streaming(command, INSTALL_TIMEOUT, |line| {
        let _ = on_progress.send(InstallProgress { line });
    })
    .await?;
    if tool_available(tool).await {
        Ok(())
    } else {
        Err(AppError::msg(format!(
            "The installer finished, but {} still was not found.",
            tool.binary()
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Project(tempfile::TempDir);

    impl Project {
        fn new() -> Self {
            Self(tempfile::tempdir().unwrap())
        }

        fn root(&self) -> &Path {
            self.0.path()
        }

        fn write(&self, relative: &str, text: &str) -> PathBuf {
            let path = self.root().join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, text).unwrap();
            path
        }

        fn link(&self, relative: &str, target: &str) {
            let link = self.root().join(relative);
            std::fs::create_dir_all(link.parent().unwrap()).unwrap();
            std::os::unix::fs::symlink(target, link).unwrap();
        }

        // npm's layout: `.bin/<name>` links into the package.
        fn install(&self, bin: &str) {
            self.write(&format!("node_modules/{bin}/bin/{bin}.js"), "");
            self.link(
                &format!("node_modules/.bin/{bin}"),
                &format!("../{bin}/bin/{bin}.js"),
            );
        }

        fn git(&self, args: &[&str]) {
            let status = std::process::Command::new("git")
                .args(args)
                .current_dir(self.root())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .unwrap();
            assert!(status.success(), "git {args:?}");
        }

        fn kind(&self, relative: &str) -> FormatterKind {
            resolve(self.root(), &self.root().join(relative)).kind
        }

        fn options(&self, relative: &str) -> Value {
            resolve_prettier_config(self.root(), &self.root().join(relative)).unwrap()
        }
    }

    #[test]
    fn web_files_use_bundled_prettier_without_project_tools() {
        let project = Project::new();
        assert_eq!(project.kind("src/app.tsx"), FormatterKind::BundledPrettier);
        assert_eq!(project.kind("config.yml"), FormatterKind::BundledPrettier);
    }

    #[test]
    fn project_prettier_is_found_in_a_parent_package() {
        let project = Project::new();
        project.install("prettier");
        assert_eq!(
            project.kind("packages/web/src/app.ts"),
            FormatterKind::ProjectPrettier
        );
    }

    #[test]
    fn committed_bin_entries_are_treated_as_missing() {
        let project = Project::new();
        project.install("prettier");
        project.git(&["init", "-q"]);
        project.git(&["add", "-f", "node_modules/.bin/prettier"]);
        assert_eq!(project.kind("src/app.ts"), FormatterKind::BundledPrettier);
    }

    #[test]
    fn committed_link_targets_are_treated_as_missing() {
        let project = Project::new();
        project.install("prettier");
        project.git(&["init", "-q"]);
        project.git(&["add", "-f", "node_modules/prettier/bin/prettier.js"]);
        assert_eq!(project.kind("src/app.ts"), FormatterKind::BundledPrettier);
    }

    #[test]
    fn untracked_install_in_a_git_repo_is_used() {
        let project = Project::new();
        project.install("prettier");
        project.git(&["init", "-q"]);
        project.write("src/app.ts", "");
        project.git(&["add", "src/app.ts"]);
        assert_eq!(project.kind("src/app.ts"), FormatterKind::ProjectPrettier);
    }

    #[test]
    fn bin_files_that_are_not_package_manager_links_are_treated_as_missing() {
        let project = Project::new();
        project.write("node_modules/.bin/prettier", "#!/bin/sh\n");
        assert_eq!(project.kind("src/app.ts"), FormatterKind::BundledPrettier);
        let outside = project.write("tools/prettier", "#!/bin/sh\n");
        std::fs::remove_file(project.root().join("node_modules/.bin/prettier")).unwrap();
        project.link("node_modules/.bin/prettier", outside.to_str().unwrap());
        assert_eq!(project.kind("src/app.ts"), FormatterKind::BundledPrettier);
    }

    #[test]
    fn pnpm_shims_count_when_the_package_links_into_the_pnpm_store() {
        let project = Project::new();
        project.write("node_modules/.bin/prettier", "#!/bin/sh\n");
        project.write(
            "node_modules/.pnpm/prettier@3.6.2/node_modules/prettier/bin/prettier.cjs",
            "",
        );
        project.link(
            "node_modules/prettier",
            ".pnpm/prettier@3.6.2/node_modules/prettier",
        );
        assert_eq!(project.kind("src/app.ts"), FormatterKind::ProjectPrettier);
        project.git(&["init", "-q"]);
        project.git(&[
            "add",
            "-f",
            "node_modules/.pnpm/prettier@3.6.2/node_modules/prettier/bin/prettier.cjs",
        ]);
        assert_eq!(project.kind("src/app.ts"), FormatterKind::BundledPrettier);
    }

    #[tokio::test]
    async fn a_timeout_kills_the_whole_process_group() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "sleep 30 & echo $!; wait"]);
        let mut lines = Vec::new();
        let result =
            run_streaming(command, Duration::from_millis(500), |line| lines.push(line)).await;
        assert!(result.is_err_and(|error| error.to_string().contains("too long")));
        let grandchild: libc::pid_t = lines[0].parse().unwrap();
        let gone = (0..50).any(|_| {
            std::thread::sleep(Duration::from_millis(50));
            // SAFETY: signal 0 only checks that the process exists.
            unsafe { libc::kill(grandchild, 0) != 0 }
        });
        assert!(gone, "sleep {grandchild} outlived the timeout");
    }

    #[test]
    fn biome_wins_over_prettier_only_with_a_config_and_a_supported_language() {
        let project = Project::new();
        project.install("prettier");
        project.install("biome");
        assert_eq!(project.kind("src/app.ts"), FormatterKind::ProjectPrettier);
        project.write("biome.jsonc", "{ // comment\n}");
        assert_eq!(project.kind("src/app.ts"), FormatterKind::ProjectBiome);
        assert_eq!(project.kind("README.md"), FormatterKind::ProjectPrettier);
    }

    #[test]
    fn biome_with_its_formatter_off_falls_back_to_prettier() {
        let project = Project::new();
        project.install("biome");
        project.write("biome.json", r#"{ "formatter": { "enabled": false } }"#);
        assert_eq!(project.kind("src/app.ts"), FormatterKind::BundledPrettier);
    }

    #[test]
    fn tools_outside_the_project_root_are_ignored() {
        let project = Project::new();
        project.install("prettier");
        let root = project.root().join("app");
        let kind = resolve(&root, &root.join("src/app.ts")).kind;
        assert_eq!(kind, FormatterKind::BundledPrettier);
    }

    #[test]
    fn other_languages_map_to_their_tool_or_none() {
        let project = Project::new();
        assert_eq!(project.kind("main.rs"), FormatterKind::Rustfmt);
        assert_eq!(project.kind("main.go"), FormatterKind::Gofmt);
        assert_eq!(project.kind("app.py"), FormatterKind::Ruff);
        assert_eq!(project.kind("notes.txt"), FormatterKind::None);
        assert_eq!(project.kind("Makefile"), FormatterKind::None);
    }

    #[test]
    fn rust_edition_comes_from_the_nearest_package() {
        let project = Project::new();
        project.write(
            "Cargo.toml",
            "[package]\nname = \"a\"\nedition = \"2024\"\n",
        );
        let file = project.root().join("src/main.rs");
        assert_eq!(rust_edition(project.root(), &file), "2024");
    }

    #[test]
    fn rust_edition_follows_workspace_inheritance() {
        let project = Project::new();
        project.write(
            "Cargo.toml",
            "[workspace]\nmembers = [\"crates/a\"]\n[workspace.package]\nedition = \"2024\"\n",
        );
        project.write(
            "crates/a/Cargo.toml",
            "[package]\nname = \"a\"\nedition.workspace = true\n",
        );
        let file = project.root().join("crates/a/src/lib.rs");
        assert_eq!(rust_edition(project.root(), &file), "2024");
    }

    #[test]
    fn rust_edition_defaults_to_2015_for_a_package_and_2021_without_one() {
        let project = Project::new();
        let file = project.root().join("src/main.rs");
        assert_eq!(rust_edition(project.root(), &file), "2021");
        project.write("Cargo.toml", "[package]\nname = \"a\"\n");
        assert_eq!(rust_edition(project.root(), &file), "2015");
    }

    #[test]
    fn prettierrc_reads_json_and_yaml() {
        let project = Project::new();
        project.write(".prettierrc", r#"{ "semi": false, "$schema": "x" }"#);
        assert_eq!(
            project.options("a.ts"),
            serde_json::json!({ "semi": false })
        );
        project.write(".prettierrc", "singleQuote: true\nprintWidth: 120\n");
        assert_eq!(
            project.options("a.ts"),
            serde_json::json!({ "singleQuote": true, "printWidth": 120 })
        );
    }

    #[test]
    fn package_json_prettier_key_wins_and_shared_configs_give_defaults() {
        let project = Project::new();
        project.write(".prettierrc", r#"{ "semi": false }"#);
        project.write(
            "package.json",
            r#"{ "name": "a", "prettier": { "tabWidth": 4 } }"#,
        );
        assert_eq!(
            project.options("a.ts"),
            serde_json::json!({ "tabWidth": 4 })
        );
        project.write(
            "package.json",
            r#"{ "name": "a", "prettier": "@company/prettier-config" }"#,
        );
        assert_eq!(project.options("a.ts"), serde_json::json!({}));
    }

    #[test]
    fn js_configs_give_defaults_and_stop_the_search() {
        let project = Project::new();
        project.write(".prettierrc", r#"{ "semi": false }"#);
        project.write("web/prettier.config.mjs", "export default {}");
        assert_eq!(project.options("web/a.ts"), serde_json::json!({}));
    }

    #[test]
    fn nearest_config_and_toml_are_used() {
        let project = Project::new();
        project.write(".prettierrc", r#"{ "semi": false }"#);
        project.write("web/.prettierrc.toml", "tabWidth = 8\n");
        assert_eq!(
            project.options("web/src/a.ts"),
            serde_json::json!({ "tabWidth": 8 })
        );
    }

    #[test]
    fn overrides_apply_by_name_and_by_path() {
        let project = Project::new();
        project.write(
            ".prettierrc.json",
            r#"{ "semi": false, "overrides": [
                { "files": "*.md", "options": { "proseWrap": "always" } },
                { "files": ["legacy/**/*.js"], "excludeFiles": "legacy/keep.js", "options": { "semi": true } }
            ] }"#,
        );
        assert_eq!(
            project.options("docs/a.md"),
            serde_json::json!({ "semi": false, "proseWrap": "always" })
        );
        assert_eq!(
            project.options("legacy/x/a.js"),
            serde_json::json!({ "semi": true })
        );
        assert_eq!(
            project.options("legacy/keep.js"),
            serde_json::json!({ "semi": false })
        );
    }

    #[test]
    fn broken_prettierrc_is_an_error() {
        let project = Project::new();
        project.write(".prettierrc", "{ semi: [");
        assert!(resolve_prettier_config(project.root(), &project.root().join("a.ts")).is_err());
    }

    #[test]
    fn scan_finds_languages_and_honours_gitignore() {
        let project = Project::new();
        project.write(".gitignore", "generated/\n");
        project.write("tools/build.py", "");
        project.write("generated/main.go", "");
        project.write("node_modules/pkg/x.rs", "");
        assert_eq!(
            languages_present(project.root()),
            BTreeSet::from([Tool::Ruff])
        );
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
    async fn streaming_sends_stdout_and_stderr_lines_and_reports_failure() {
        let mut command = Command::new("/bin/sh");
        command.args([
            "-c",
            "echo one; echo two >&2; printf '10%%\\r50%%\\r100%%\\n'; exit 3",
        ]);
        let mut lines = Vec::new();
        let result = run_streaming(command, Duration::from_secs(5), |line| lines.push(line)).await;
        lines.sort();
        assert_eq!(lines, vec!["100%", "one", "two"]);
        assert!(result.is_err_and(|error| error.to_string().starts_with("The installer failed")));
    }

    #[tokio::test]
    async fn streaming_succeeds_on_exit_zero() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "echo done"]);
        assert!(
            run_streaming(command, Duration::from_secs(5), |_| {})
                .await
                .is_ok()
        );
    }

    #[tokio::test]
    async fn format_text_runs_rustfmt_with_the_project_edition() {
        if find_tool("rustfmt").is_none() {
            return;
        }
        let project = Project::new();
        project.write(
            "Cargo.toml",
            "[package]\nname = \"a\"\nedition = \"2024\"\n",
        );
        let root = project.root().to_string_lossy().into_owned();
        let path = project
            .root()
            .join("src/main.rs")
            .to_string_lossy()
            .into_owned();
        let formatted = format_text(root.clone(), path.clone(), "fn main(){let x=1;}".into())
            .await
            .unwrap();
        assert_eq!(formatted, "fn main() {\n    let x = 1;\n}\n");
        let broken = format_text(root, path, "fn main( {".into()).await;
        assert!(matches!(
            broken,
            Err(FormatError::Failed {
                kind: FormatterKind::Rustfmt,
                ..
            })
        ));
    }
}
