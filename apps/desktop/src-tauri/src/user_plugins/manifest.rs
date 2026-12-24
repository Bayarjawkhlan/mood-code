use std::collections::HashSet;
use std::path::Path;

use serde::Serialize;
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use super::paths;
use super::text::{self, is_hidden_char};
use crate::automation::agent::{
    DESCRIPTION_MAX_CHARS, INSTRUCTIONS_MAX_CHARS, NAME_MAX_CHARS, Workspace,
};
use crate::bots::package;
use crate::bots::starter::{StarterEvent, StarterWhen};

pub const MANIFEST_FILE: &str = "mood-plugin.json";
pub const MAX_STATUS_TEXT: usize = 24;
pub const MAX_PROMPT_BYTES: u64 = 64 * 1024;
pub const MAX_THEME_BYTES: u64 = 1024 * 1024;
pub const FILE_PLACEHOLDER: &str = "{file}";
pub const PLUGIN_PLACEHOLDER: &str = "{plugin}";

const MAX_MANIFEST_BYTES: u64 = 256 * 1024;
const MAX_ICON_BYTES: u64 = 256 * 1024;
const MAX_ENTRY_BYTES: u64 = 5 * 1024 * 1024;
const MAX_ICON_THEME_BYTES: u64 = 5 * 1024 * 1024;
const MAX_ITEMS: usize = 50;
const MAX_TOOLS: usize = 10;
const MAX_STATUS_ITEMS: usize = 2;
const MAX_HOSTS: usize = 20;
const MAX_ARGS: usize = 64;
const MAX_ARG_CHARS: usize = 1024;
const MAX_PATH_CHARS: usize = 512;

pub const TOOL_ICONS: [&str; 40] = [
    "activity",
    "archive",
    "bell",
    "book-open",
    "bookmark",
    "box",
    "braces",
    "bug",
    "calendar",
    "chart-bar",
    "clock",
    "cloud",
    "code",
    "database",
    "eye",
    "file-text",
    "flag",
    "flask-conical",
    "folder",
    "git-branch",
    "globe",
    "hammer",
    "image",
    "key",
    "layers",
    "link",
    "list",
    "list-todo",
    "map",
    "message-square",
    "package",
    "palette",
    "puzzle",
    "rocket",
    "search",
    "server",
    "shield",
    "star",
    "terminal",
    "zap",
];

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Problem {
    pub path: String,
    pub message: String,
}

impl Problem {
    pub fn new(path: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            path: path.into(),
            message: message.into(),
        }
    }
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Permission {
    #[serde(rename = "workspace:read")]
    WorkspaceRead,
    #[serde(rename = "workspace:write")]
    WorkspaceWrite,
    #[serde(rename = "git:read")]
    GitRead,
    #[serde(rename = "threads:read")]
    ThreadsRead,
    #[serde(rename = "composer:write")]
    ComposerWrite,
    #[serde(rename = "notifications")]
    Notifications,
}

impl Permission {
    pub const ALL: [Self; 6] = [
        Self::WorkspaceRead,
        Self::WorkspaceWrite,
        Self::GitRead,
        Self::ThreadsRead,
        Self::ComposerWrite,
        Self::Notifications,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Self::WorkspaceRead => "workspace:read",
            Self::WorkspaceWrite => "workspace:write",
            Self::GitRead => "git:read",
            Self::ThreadsRead => "threads:read",
            Self::ComposerWrite => "composer:write",
            Self::Notifications => "notifications",
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Author {
    pub name: String,
    pub url: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Program {
    pub id: String,
    pub command: Vec<String>,
    pub allow_args: bool,
    pub allow_stdin: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Tool {
    pub id: String,
    pub title: String,
    pub icon: String,
    pub entry: String,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum ThemeKind {
    Dark,
    Light,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Theme {
    pub id: String,
    pub title: String,
    pub kind: ThemeKind,
    pub path: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct FileItem {
    pub id: String,
    pub title: String,
    pub path: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Formatter {
    pub id: String,
    pub title: String,
    pub file_types: Vec<String>,
    pub command: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LanguageServer {
    pub id: String,
    pub title: String,
    pub file_types: Vec<String>,
    pub language_id: String,
    pub command: Vec<String>,
    pub install: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    OpenTool { tool: String },
    InsertPrompt { prompt: String },
    RunProgram { program: String },
    OpenUrl { url: String },
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Command {
    pub id: String,
    pub title: String,
    pub action: Action,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Keybinding {
    pub command: String,
    // The app's own form (`Shift+Meta+KeyT`), whatever spelling the manifest used.
    pub key: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct StatusItem {
    pub id: String,
    pub text: String,
    pub tool: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct BotTemplate {
    pub id: String,
    pub title: String,
    pub description: String,
    pub path: String,
}

// It names no project, access or command: the user fills those in before the automation exists.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct AutomationTemplate {
    pub id: String,
    pub title: String,
    pub description: String,
    pub when: StarterWhen,
    pub workspace: Workspace,
    pub path: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Contributes {
    pub tools: Vec<Tool>,
    pub themes: Vec<Theme>,
    pub icon_themes: Vec<FileItem>,
    pub formatters: Vec<Formatter>,
    pub language_servers: Vec<LanguageServer>,
    pub commands: Vec<Command>,
    pub keybindings: Vec<Keybinding>,
    pub status_items: Vec<StatusItem>,
    pub prompts: Vec<FileItem>,
    pub bot_templates: Vec<BotTemplate>,
    pub automation_templates: Vec<AutomationTemplate>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: Option<Author>,
    pub homepage: Option<String>,
    pub icon: Option<String>,
    pub permissions: Vec<Permission>,
    pub network: Vec<String>,
    pub programs: Vec<Program>,
    pub contributes: Contributes,
}

impl Manifest {
    pub fn program(&self, id: &str) -> Option<&Program> {
        self.programs.iter().find(|program| program.id == id)
    }

    // What the user approves: permissions, hosts and every command line, in an order the manifest cannot change.
    pub fn grants_digest(&self) -> String {
        let mut permissions: Vec<&str> = self.permissions.iter().map(|item| item.name()).collect();
        permissions.sort_unstable();
        let mut network: Vec<&str> = self.network.iter().map(String::as_str).collect();
        network.sort_unstable();
        let mut commands: Vec<Value> = Vec::new();
        for item in &self.programs {
            commands.push(serde_json::json!([
                "program",
                item.id,
                item.command,
                item.allow_args,
                item.allow_stdin
            ]));
        }
        for item in &self.contributes.formatters {
            commands.push(serde_json::json!(["formatter", item.id, item.command]));
        }
        for item in &self.contributes.language_servers {
            commands.push(serde_json::json!(["languageServer", item.id, item.command]));
        }
        commands.sort_by_key(Value::to_string);
        let grants = serde_json::json!([2, permissions, network, commands]);
        hex(&Sha256::digest(grants.to_string().as_bytes()))
    }
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[derive(Clone, Copy, PartialEq)]
enum FileKind {
    Icon,
    ToolIcon,
    Entry,
    Theme,
    IconTheme,
    Prompt,
    Bot,
    Instructions,
    Program,
}

impl FileKind {
    fn limit(self) -> u64 {
        match self {
            Self::Icon | Self::ToolIcon => MAX_ICON_BYTES,
            Self::Entry => MAX_ENTRY_BYTES,
            Self::Theme => MAX_THEME_BYTES,
            Self::IconTheme => MAX_ICON_THEME_BYTES,
            Self::Prompt | Self::Instructions => MAX_PROMPT_BYTES,
            Self::Bot => package::MAX_BYTES as u64,
            Self::Program => u64::MAX,
        }
    }

    fn extensions(self) -> &'static [&'static str] {
        match self {
            Self::Icon => &["png", "webp", "svg"],
            Self::ToolIcon => &["svg", "png"],
            Self::Entry => &["html"],
            Self::Theme | Self::IconTheme => &["json", "jsonc"],
            Self::Prompt | Self::Instructions => &["md", "txt"],
            Self::Bot => &["json"],
            Self::Program => &[],
        }
    }
}

struct FileRef {
    at: String,
    path: String,
    kind: FileKind,
}

#[derive(Default)]
struct Check {
    problems: Vec<Problem>,
    files: Vec<FileRef>,
}

fn at(parent: &str, key: &str) -> String {
    if parent.is_empty() {
        key.to_owned()
    } else {
        format!("{parent}.{key}")
    }
}

pub fn is_kebab(value: &str, max: usize) -> bool {
    value.len() <= max
        && !value.is_empty()
        && value.split('-').all(|part| {
            !part.is_empty()
                && part
                    .chars()
                    .all(|char| char.is_ascii_lowercase() || char.is_ascii_digit())
        })
}

fn https_url(value: &str) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(value).ok()?;
    let plain = url.scheme() == "https" && url.username().is_empty() && url.password().is_none();
    (plain && url.host_str().is_some() && value.len() <= 2048 && !value.chars().any(is_hidden_char))
        .then_some(url)
}

// Reads the host back through the URL parser, so `127.1` or `0x7f.1`, which it turns into an address, is refused.
pub fn is_network_host(value: &str) -> bool {
    const PRIVATE: [&str; 6] = [
        ".local",
        ".localhost",
        ".internal",
        ".home.arpa",
        ".lan",
        ".test",
    ];
    let labels: Vec<&str> = value.split('.').collect();
    let is_domain = value.len() <= 253
        && labels.len() >= 2
        && labels.iter().all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .chars()
                    .all(|char| char.is_ascii_lowercase() || char.is_ascii_digit() || char == '-')
        });
    is_domain
        && !PRIVATE.iter().any(|suffix| value.ends_with(suffix))
        && reqwest::Url::parse(&format!("https://{value}/"))
            .is_ok_and(|url| url.domain() == Some(value))
}

const KEY_NAMES: [(&str, &str); 24] = [
    ("enter", "Enter"),
    ("escape", "Escape"),
    ("backspace", "Backspace"),
    ("delete", "Delete"),
    ("tab", "Tab"),
    ("space", "Space"),
    ("arrowup", "ArrowUp"),
    ("arrowdown", "ArrowDown"),
    ("arrowleft", "ArrowLeft"),
    ("arrowright", "ArrowRight"),
    ("home", "Home"),
    ("end", "End"),
    ("pageup", "PageUp"),
    (",", "Comma"),
    (".", "Period"),
    ("/", "Slash"),
    ("\\", "Backslash"),
    (";", "Semicolon"),
    ("'", "Quote"),
    ("[", "BracketLeft"),
    ("]", "BracketRight"),
    ("-", "Minus"),
    ("=", "Equal"),
    ("`", "Backquote"),
];

fn key_code(key: &str) -> Option<String> {
    let lower = key.to_ascii_lowercase();
    if let Some((_, code)) = KEY_NAMES.iter().find(|(name, _)| *name == lower) {
        return Some((*code).to_owned());
    }
    if let Some(number) = lower.strip_prefix('f').and_then(|n| n.parse::<u8>().ok()) {
        return (1..=19).contains(&number).then(|| format!("F{number}"));
    }
    let mut chars = lower.chars();
    match (chars.next(), chars.next()) {
        (Some(char), None) if char.is_ascii_digit() => Some(format!("Digit{char}")),
        (Some(char), None) if char.is_ascii_lowercase() => {
            Some(format!("Key{}", char.to_ascii_uppercase()))
        }
        _ => None,
    }
}

// The same canonical order as `MODIFIERS` in src/features/shortcuts/constants.ts.
fn key_binding(value: &str) -> Option<String> {
    let mut parts: Vec<&str> = value.split('+').map(str::trim).collect();
    let code = key_code(parts.pop()?)?;
    let mut held = [false; 4];
    for part in parts {
        let index = match part.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => 0,
            "alt" | "option" => 1,
            "shift" => 2,
            "mod" | "cmd" | "meta" => 3,
            _ => return None,
        };
        if std::mem::replace(&mut held[index], true) {
            return None;
        }
    }
    let is_function_key = code.starts_with('F') && code.len() > 1;
    if !(held[0] || held[1] || held[3] || is_function_key) {
        return None;
    }
    let names = ["Ctrl", "Alt", "Shift", "Meta"];
    let mut binding: Vec<&str> = names
        .iter()
        .zip(held)
        .filter_map(|(name, is_held)| is_held.then_some(*name))
        .collect();
    binding.push(&code);
    Some(binding.join("+"))
}

impl Check {
    fn problem(&mut self, path: impl Into<String>, message: impl Into<String>) {
        self.problems.push(Problem::new(path, message));
    }

    fn object<'a>(
        &mut self,
        value: &'a Value,
        path: &str,
        known: &[&str],
    ) -> Option<&'a Map<String, Value>> {
        let Some(map) = value.as_object() else {
            self.problem(path, "This must be an object.");
            return None;
        };
        for key in map.keys().filter(|key| !known.contains(&key.as_str())) {
            let shown: String = key
                .chars()
                .filter(|char| !is_hidden_char(*char))
                .take(64)
                .collect();
            self.problem(
                at(path, &shown),
                format!("There is no key called “{shown}” here."),
            );
        }
        Some(map)
    }

    fn string(
        &mut self,
        map: &Map<String, Value>,
        path: &str,
        key: &str,
        max: usize,
        required: bool,
    ) -> Option<String> {
        let path = at(path, key);
        let Some(value) = map.get(key) else {
            if required {
                self.problem(path, "This is required.");
            }
            return None;
        };
        let Some(text) = value.as_str() else {
            self.problem(path, "This must be text.");
            return None;
        };
        if text.trim().is_empty() {
            self.problem(path, "This cannot be empty.");
            return None;
        }
        if text.chars().count() > max {
            self.problem(path, format!("This can be at most {max} characters."));
            return None;
        }
        if text.chars().any(is_hidden_char) {
            self.problem(
                path,
                "This holds a line break or another character that cannot be seen.",
            );
            return None;
        }
        Some(text.trim().to_owned())
    }

    fn id(&mut self, map: &Map<String, Value>, path: &str) -> Option<String> {
        let id = self.string(map, path, "id", 64, true)?;
        if !is_kebab(&id, 64) {
            self.problem(
                at(path, "id"),
                "Use lowercase letters, digits and single dashes, like “my-tool”.",
            );
            return None;
        }
        Some(id)
    }

    fn url(&mut self, map: &Map<String, Value>, path: &str, key: &str) -> Option<String> {
        let value = self.string(map, path, key, 2048, false)?;
        if https_url(&value).is_none() {
            self.problem(
                at(path, key),
                "This must be an https:// link without a user name or password.",
            );
            return None;
        }
        Some(value)
    }

    fn file(
        &mut self,
        map: &Map<String, Value>,
        path: &str,
        key: &str,
        kind: FileKind,
        required: bool,
    ) -> Option<String> {
        let value = self.string(map, path, key, MAX_PATH_CHARS, required)?;
        self.file_value(&value, at(path, key), kind)
    }

    fn file_value(&mut self, value: &str, path: String, kind: FileKind) -> Option<String> {
        let relative = match paths::clean_relative(value) {
            Ok(relative) => relative,
            Err(message) => {
                self.problem(path, message);
                return None;
            }
        };
        let extensions = kind.extensions();
        let extension = relative.rsplit_once('.').map_or("", |(_, ext)| ext);
        if !extensions.is_empty()
            && !extensions
                .iter()
                .any(|known| extension.eq_ignore_ascii_case(known))
        {
            let list = extensions.join(", .");
            self.problem(path, format!("This must be a .{list} file."));
            return None;
        }
        self.files.push(FileRef {
            at: path,
            path: relative.clone(),
            kind,
        });
        Some(relative)
    }

    fn list<'a>(
        &mut self,
        map: &'a Map<String, Value>,
        path: &str,
        key: &str,
        max: usize,
    ) -> Vec<(String, &'a Value)> {
        let path = at(path, key);
        let Some(value) = map.get(key) else {
            return Vec::new();
        };
        let Some(items) = value.as_array() else {
            self.problem(path, "This must be a list.");
            return Vec::new();
        };
        if items.len() > max {
            self.problem(path.clone(), format!("This can hold at most {max} items."));
        }
        items
            .iter()
            .take(max)
            .enumerate()
            .map(|(index, item)| (format!("{path}[{index}]"), item))
            .collect()
    }

    fn texts(
        &mut self,
        map: &Map<String, Value>,
        path: &str,
        key: &str,
        max: usize,
    ) -> Vec<(String, String)> {
        let mut texts = Vec::new();
        for (path, item) in self.list(map, path, key, max) {
            match item.as_str() {
                Some(text) => texts.push((path, text.to_owned())),
                None => self.problem(path, "This must be text."),
            }
        }
        texts
    }

    fn unique<T>(&mut self, path: &str, items: &[T], id: impl Fn(&T) -> &str) {
        let mut seen = HashSet::new();
        for (index, item) in items.iter().enumerate() {
            if !seen.insert(id(item)) {
                let id = id(item);
                self.problem(
                    format!("{path}[{index}].id"),
                    format!("“{id}” is used twice."),
                );
            }
        }
    }

    // The program is a bare name looked up on PATH or a file of the plugin. A path such as `./tool` would run a file
    // of whatever project is open.
    fn command(
        &mut self,
        map: &Map<String, Value>,
        path: &str,
        takes_file: bool,
    ) -> Option<Vec<String>> {
        let here = at(path, "command");
        if !map.contains_key("command") {
            self.problem(here, "This is required.");
            return None;
        }
        let before = self.problems.len();
        let args = self.texts(map, path, "command", MAX_ARGS);
        if args.is_empty() && self.problems.len() == before {
            self.problem(here.clone(), "Name the program to run.");
        }
        for (index, (arg_path, arg)) in args.iter().enumerate() {
            if arg.chars().count() > MAX_ARG_CHARS {
                self.problem(
                    arg_path,
                    format!("An argument can be at most {MAX_ARG_CHARS} characters."),
                );
            }
            if arg.chars().any(is_hidden_char) {
                self.problem(
                    arg_path,
                    "This holds a line break or another character that cannot be seen.",
                );
                continue;
            }
            if !takes_file && arg.contains(FILE_PLACEHOLDER) {
                self.problem(
                    arg_path,
                    "Only formatters can use {file}. A program gets paths as arguments.",
                );
            }
            if let Some(inside) = arg.strip_prefix(&format!("{PLUGIN_PLACEHOLDER}/")) {
                self.file_value(inside, arg_path.clone(), FileKind::Program);
            } else if index == 0
                && (arg.trim().is_empty()
                    || arg.contains(['/', '\\', '{', '}', ' '])
                    || arg.starts_with(['-', '.']))
            {
                self.problem(
                    arg_path,
                    "Use the name of a program on the PATH, or a file of the plugin as {plugin}/path.",
                );
            }
        }
        (self.problems.len() == before).then(|| args.into_iter().map(|(_, arg)| arg).collect())
    }

    fn file_types(&mut self, map: &Map<String, Value>, path: &str) -> Vec<String> {
        let here = at(path, "fileTypes");
        if !map.contains_key("fileTypes") {
            self.problem(here, "This is required.");
            return Vec::new();
        }
        let types = self.texts(map, path, "fileTypes", MAX_ITEMS);
        if types.is_empty() {
            self.problem(here, "Name at least one file type, like “.sql”.");
        }
        let mut found = Vec::new();
        for (path, entry) in types {
            let is_name = !entry.is_empty()
                && entry != "."
                && entry != ".."
                && entry.len() <= 64
                && !entry.contains(['/', '\\', '*'])
                && !entry
                    .chars()
                    .any(|char| char.is_whitespace() || is_hidden_char(char));
            if is_name {
                found.push(entry);
            } else {
                self.problem(
                    path,
                    "Use an extension like “.sql” or a file name like “Dockerfile”.",
                );
            }
        }
        found
    }

    fn permissions(&mut self, map: &Map<String, Value>) -> Vec<Permission> {
        let mut found = Vec::new();
        for (path, name) in self.texts(map, "", "permissions", Permission::ALL.len() * 2) {
            match Permission::ALL.iter().find(|item| item.name() == name) {
                Some(permission) if found.contains(permission) => {
                    self.problem(path, format!("“{name}” is listed twice."));
                }
                Some(permission) => found.push(*permission),
                None => {
                    let known = Permission::ALL.map(Permission::name).join(", ");
                    self.problem(path, format!("There is no such permission. Use {known}."));
                }
            }
        }
        found
    }

    fn network(&mut self, map: &Map<String, Value>) -> Vec<String> {
        let mut found: Vec<String> = Vec::new();
        for (path, host) in self.texts(map, "", "network", MAX_HOSTS) {
            if !is_network_host(&host) {
                self.problem(
                    path,
                    "Use a public host name like “api.github.com”: no https://, port, path, * or IP address.",
                );
            } else if found.contains(&host) {
                self.problem(path, format!("“{host}” is listed twice."));
            } else {
                found.push(host);
            }
        }
        found
    }

    fn flag(&mut self, map: &Map<String, Value>, path: &str, key: &str) -> bool {
        match map.get(key) {
            None => false,
            Some(value) => value.as_bool().unwrap_or_else(|| {
                self.problem(at(path, key), "This must be true or false.");
                false
            }),
        }
    }

    fn programs(&mut self, map: &Map<String, Value>) -> Vec<Program> {
        let mut found = Vec::new();
        for (path, item) in self.list(map, "", "programs", MAX_ITEMS) {
            let Some(item) =
                self.object(item, &path, &["id", "command", "allowArgs", "allowStdin"])
            else {
                continue;
            };
            let id = self.id(item, &path);
            let command = self.command(item, &path, false);
            let allow_args = self.flag(item, &path, "allowArgs");
            let allow_stdin = self.flag(item, &path, "allowStdin");
            if let (Some(id), Some(command)) = (id, command) {
                found.push(Program {
                    id,
                    command,
                    allow_args,
                    allow_stdin,
                });
            }
        }
        self.unique("programs", &found, |item| &item.id);
        found
    }

    fn tools(&mut self, map: &Map<String, Value>) -> Vec<Tool> {
        let mut found = Vec::new();
        for (path, item) in self.list(map, "contributes", "tools", MAX_TOOLS) {
            let Some(item) = self.object(item, &path, &["id", "title", "icon", "entry"]) else {
                continue;
            };
            let id = self.id(item, &path);
            let title = self.string(item, &path, "title", 64, true);
            let entry = self.file(item, &path, "entry", FileKind::Entry, true);
            let icon = if item.contains_key("icon") {
                self.tool_icon(item, &path)
            } else {
                Some("puzzle".to_owned())
            };
            if let (Some(id), Some(title), Some(icon), Some(entry)) = (id, title, icon, entry) {
                found.push(Tool {
                    id,
                    title,
                    icon,
                    entry,
                });
            }
        }
        self.unique("contributes.tools", &found, |item| &item.id);
        found
    }

    fn tool_icon(&mut self, map: &Map<String, Value>, path: &str) -> Option<String> {
        let icon = self.string(map, path, "icon", MAX_PATH_CHARS, true)?;
        if TOOL_ICONS.contains(&icon.as_str()) {
            return Some(icon);
        }
        if icon.contains('.') {
            return self.file_value(&icon, at(path, "icon"), FileKind::ToolIcon);
        }
        self.problem(
            at(path, "icon"),
            "There is no icon with this name. Use a name from the list, or an .svg or .png file.",
        );
        None
    }

    fn themes(&mut self, map: &Map<String, Value>) -> Vec<Theme> {
        let mut found = Vec::new();
        for (path, item) in self.list(map, "contributes", "themes", MAX_ITEMS) {
            let Some(item) = self.object(item, &path, &["id", "title", "kind", "path"]) else {
                continue;
            };
            let id = self.id(item, &path);
            let title = self.string(item, &path, "title", 64, true);
            let kind = match self
                .string(item, &path, "kind", 16, true)
                .as_deref()
                .map(|kind| (kind == "dark", kind == "light"))
            {
                Some((true, _)) => Some(ThemeKind::Dark),
                Some((_, true)) => Some(ThemeKind::Light),
                Some(_) => {
                    self.problem(at(&path, "kind"), "This must be “dark” or “light”.");
                    None
                }
                None => None,
            };
            let file = self.file(item, &path, "path", FileKind::Theme, true);
            if let (Some(id), Some(title), Some(kind), Some(path)) = (id, title, kind, file) {
                found.push(Theme {
                    id,
                    title,
                    kind,
                    path,
                });
            }
        }
        self.unique("contributes.themes", &found, |item| &item.id);
        found
    }

    fn file_items(&mut self, map: &Map<String, Value>, key: &str, kind: FileKind) -> Vec<FileItem> {
        let mut found = Vec::new();
        for (path, item) in self.list(map, "contributes", key, MAX_ITEMS) {
            let Some(item) = self.object(item, &path, &["id", "title", "path"]) else {
                continue;
            };
            let id = self.id(item, &path);
            let title = self.string(item, &path, "title", 64, true);
            let file = self.file(item, &path, "path", kind, true);
            if let (Some(id), Some(title), Some(path)) = (id, title, file) {
                found.push(FileItem { id, title, path });
            }
        }
        self.unique(&at("contributes", key), &found, |item| &item.id);
        found
    }

    fn formatters(&mut self, map: &Map<String, Value>) -> Vec<Formatter> {
        let mut found = Vec::new();
        for (path, item) in self.list(map, "contributes", "formatters", MAX_ITEMS) {
            let Some(item) = self.object(item, &path, &["id", "title", "fileTypes", "command"])
            else {
                continue;
            };
            let id = self.id(item, &path);
            let title = self.string(item, &path, "title", 64, true);
            let file_types = self.file_types(item, &path);
            let command = self.command(item, &path, true);
            if let (Some(id), Some(title), Some(command)) = (id, title, command) {
                found.push(Formatter {
                    id,
                    title,
                    file_types,
                    command,
                });
            }
        }
        self.unique("contributes.formatters", &found, |item| &item.id);
        found
    }

    fn language_servers(&mut self, map: &Map<String, Value>) -> Vec<LanguageServer> {
        const KEYS: [&str; 6] = [
            "id",
            "title",
            "fileTypes",
            "languageId",
            "command",
            "install",
        ];
        let mut found = Vec::new();
        for (path, item) in self.list(map, "contributes", "languageServers", MAX_ITEMS) {
            let Some(item) = self.object(item, &path, &KEYS) else {
                continue;
            };
            let id = self.id(item, &path);
            let title = self.string(item, &path, "title", 64, true);
            let file_types = self.file_types(item, &path);
            let command = self.command(item, &path, false);
            let install = self.string(item, &path, "install", 300, false);
            let language_id = self
                .string(item, &path, "languageId", 64, true)
                .filter(|id| {
                    let is_id = id.chars().all(|char| {
                        char.is_ascii_alphanumeric() || matches!(char, '-' | '_' | '+' | '#' | '.')
                    });
                    if !is_id {
                        self.problem(
                            at(&path, "languageId"),
                            "Use the LSP language id, like “zig”.",
                        );
                    }
                    is_id
                });
            if let (Some(id), Some(title), Some(language_id), Some(command)) =
                (id, title, language_id, command)
            {
                found.push(LanguageServer {
                    id,
                    title,
                    file_types,
                    language_id,
                    command,
                    install,
                });
            }
        }
        self.unique("contributes.languageServers", &found, |item| &item.id);
        found
    }

    fn action(&mut self, map: &Map<String, Value>, path: &str) -> Option<Action> {
        let here = at(path, "action");
        let Some(value) = map.get("action") else {
            self.problem(here, "This is required.");
            return None;
        };
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        let key = match kind {
            "openTool" => "tool",
            "insertPrompt" => "prompt",
            "runProgram" => "program",
            "openUrl" => "url",
            _ => {
                self.problem(
                    at(&here, "type"),
                    "Use openTool, insertPrompt, runProgram or openUrl.",
                );
                return None;
            }
        };
        let action = self.object(value, &here, &["type", key])?;
        if key == "url" {
            if !action.contains_key("url") {
                self.problem(at(&here, "url"), "This is required.");
            }
            return self
                .url(action, &here, "url")
                .map(|url| Action::OpenUrl { url });
        }
        let id = self.string(action, &here, key, 64, true)?;
        Some(match key {
            "tool" => Action::OpenTool { tool: id },
            "prompt" => Action::InsertPrompt { prompt: id },
            _ => Action::RunProgram { program: id },
        })
    }

    fn commands(&mut self, map: &Map<String, Value>) -> Vec<Command> {
        let mut found = Vec::new();
        for (path, item) in self.list(map, "contributes", "commands", MAX_ITEMS) {
            let Some(item) = self.object(item, &path, &["id", "title", "action"]) else {
                continue;
            };
            let id = self.id(item, &path);
            let title = self.string(item, &path, "title", 64, true);
            let action = self.action(item, &path);
            if let (Some(id), Some(title), Some(action)) = (id, title, action) {
                found.push(Command { id, title, action });
            }
        }
        self.unique("contributes.commands", &found, |item| &item.id);
        found
    }

    fn keybindings(&mut self, map: &Map<String, Value>) -> Vec<Keybinding> {
        let mut found: Vec<Keybinding> = Vec::new();
        for (path, item) in self.list(map, "contributes", "keybindings", MAX_ITEMS) {
            let Some(item) = self.object(item, &path, &["command", "key"]) else {
                continue;
            };
            let command = self.string(item, &path, "command", 64, true);
            let key = self.string(item, &path, "key", 64, true).and_then(|key| {
                let binding = key_binding(&key);
                if binding.is_none() {
                    self.problem(
                        at(&path, "key"),
                        "Use a shortcut like “Mod+Shift+T”, with Mod, Ctrl or Alt.",
                    );
                }
                binding
            });
            if let (Some(command), Some(key)) = (command, key) {
                if found.iter().any(|item| item.command == command) {
                    self.problem(
                        at(&path, "command"),
                        format!("“{command}” already has a shortcut."),
                    );
                }
                found.push(Keybinding { command, key });
            }
        }
        found
    }

    fn status_items(&mut self, map: &Map<String, Value>) -> Vec<StatusItem> {
        let mut found = Vec::new();
        for (path, item) in self.list(map, "contributes", "statusItems", MAX_STATUS_ITEMS) {
            let Some(item) = self.object(item, &path, &["id", "text", "tool"]) else {
                continue;
            };
            let id = self.id(item, &path);
            let text = self.string(item, &path, "text", MAX_STATUS_TEXT, true);
            let tool = self.string(item, &path, "tool", 64, false);
            if let (Some(id), Some(text)) = (id, text) {
                found.push(StatusItem { id, text, tool });
            }
        }
        self.unique("contributes.statusItems", &found, |item| &item.id);
        found
    }

    fn bot_templates(&mut self, map: &Map<String, Value>) -> Vec<BotTemplate> {
        const KEYS: [&str; 4] = ["id", "title", "description", "path"];
        let mut found = Vec::new();
        for (path, item) in self.list(map, "contributes", "botTemplates", MAX_ITEMS) {
            let Some(item) = self.object(item, &path, &KEYS) else {
                continue;
            };
            let id = self.id(item, &path);
            let title = self.string(item, &path, "title", 64, true);
            let description = self.string(item, &path, "description", DESCRIPTION_MAX_CHARS, true);
            let file = self.file(item, &path, "path", FileKind::Bot, true);
            if let (Some(id), Some(title), Some(description), Some(path)) =
                (id, title, description, file)
            {
                found.push(BotTemplate {
                    id,
                    title,
                    description,
                    path,
                });
            }
        }
        self.unique("contributes.botTemplates", &found, |item| &item.id);
        found
    }

    fn when(&mut self, map: &Map<String, Value>, path: &str) -> Option<StarterWhen> {
        let here = at(path, "when");
        let Some(value) = map.get("when") else {
            self.problem(here, "This is required.");
            return None;
        };
        match serde_json::from_value::<StarterWhen>(value.clone()) {
            // serde names the key or value it did not expect, which can hold anything.
            Err(error) => self.problem(here, text::line(&error.to_string(), 300)),
            Ok(when) if !when.is_real() => self.problem(here, "There is no such time."),
            Ok(StarterWhen::Github {
                event: StarterEvent::Mentioned,
            }) => self.problem(here, "Only a bot can be mentioned."),
            Ok(when) => return Some(when),
        }
        None
    }

    fn workspace(&mut self, map: &Map<String, Value>, path: &str) -> Option<Workspace> {
        match self.string(map, path, "workspace", 16, true)?.as_str() {
            "none" => Some(Workspace::None),
            "checkout" => Some(Workspace::Checkout),
            "worktree" => Some(Workspace::Worktree),
            _ => {
                self.problem(
                    at(path, "workspace"),
                    "This must be “none”, “checkout” or “worktree”.",
                );
                None
            }
        }
    }

    fn automation_templates(&mut self, map: &Map<String, Value>) -> Vec<AutomationTemplate> {
        const KEYS: [&str; 6] = ["id", "title", "description", "when", "workspace", "path"];
        let mut found = Vec::new();
        for (path, item) in self.list(map, "contributes", "automationTemplates", MAX_ITEMS) {
            let Some(item) = self.object(item, &path, &KEYS) else {
                continue;
            };
            let id = self.id(item, &path);
            let title = self.string(item, &path, "title", NAME_MAX_CHARS, true);
            let description = self.string(item, &path, "description", DESCRIPTION_MAX_CHARS, true);
            let when = self.when(item, &path);
            let workspace = self.workspace(item, &path);
            let file = self.file(item, &path, "path", FileKind::Instructions, true);
            if let (
                Some(id),
                Some(title),
                Some(description),
                Some(when),
                Some(workspace),
                Some(path),
            ) = (id, title, description, when, workspace, file)
            {
                found.push(AutomationTemplate {
                    id,
                    title,
                    description,
                    when,
                    workspace,
                    path,
                });
            }
        }
        self.unique("contributes.automationTemplates", &found, |item| &item.id);
        found
    }

    fn contributes(&mut self, map: &Map<String, Value>) -> Contributes {
        const KEYS: [&str; 11] = [
            "tools",
            "themes",
            "iconThemes",
            "formatters",
            "languageServers",
            "commands",
            "keybindings",
            "statusItems",
            "prompts",
            "botTemplates",
            "automationTemplates",
        ];
        let Some(value) = map.get("contributes") else {
            self.problem("contributes", "This is required.");
            return Contributes::default();
        };
        let Some(map) = self.object(value, "contributes", &KEYS) else {
            return Contributes::default();
        };
        if map.is_empty() {
            self.problem(
                "contributes",
                "Add at least one contribution, such as a tool or a theme.",
            );
        }
        Contributes {
            tools: self.tools(map),
            themes: self.themes(map),
            icon_themes: self.file_items(map, "iconThemes", FileKind::IconTheme),
            formatters: self.formatters(map),
            language_servers: self.language_servers(map),
            commands: self.commands(map),
            keybindings: self.keybindings(map),
            status_items: self.status_items(map),
            prompts: self.file_items(map, "prompts", FileKind::Prompt),
            bot_templates: self.bot_templates(map),
            automation_templates: self.automation_templates(map),
        }
    }

    // Asked against the raw ids, so an item left out for another problem is not reported as missing too.
    fn references(&mut self, root: &Map<String, Value>, contributes: &Contributes) {
        let ids = |list: Option<&Value>| -> HashSet<String> {
            list.and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|item| item.get("id")?.as_str().map(str::to_owned))
                .collect()
        };
        let group = |key: &str| ids(root.get("contributes").and_then(|map| map.get(key)));
        let (tools, prompts, commands) = (group("tools"), group("prompts"), group("commands"));
        let programs = ids(root.get("programs"));
        for (index, command) in contributes.commands.iter().enumerate() {
            let path = format!("contributes.commands[{index}].action");
            let (known, key, id, what) = match &command.action {
                Action::OpenTool { tool } => (&tools, "tool", tool, "tool"),
                Action::InsertPrompt { prompt } => (&prompts, "prompt", prompt, "prompt"),
                Action::RunProgram { program } => (&programs, "program", program, "program"),
                Action::OpenUrl { .. } => continue,
            };
            if !known.contains(id) {
                self.problem(
                    at(&path, key),
                    format!("This plugin has no {what} called “{id}”."),
                );
            }
        }
        for (index, item) in contributes.keybindings.iter().enumerate() {
            if !commands.contains(&item.command) {
                let id = &item.command;
                self.problem(
                    format!("contributes.keybindings[{index}].command"),
                    format!("This plugin has no command called “{id}”."),
                );
            }
        }
        for (index, item) in contributes.status_items.iter().enumerate() {
            if let Some(tool) = item.tool.as_ref().filter(|tool| !tools.contains(*tool)) {
                self.problem(
                    format!("contributes.statusItems[{index}].tool"),
                    format!("This plugin has no tool called “{tool}”."),
                );
            }
        }
    }

    fn engines(&mut self, map: &Map<String, Value>, app_version: &str) {
        let Some(value) = map.get("engines") else {
            return;
        };
        let Some(engines) = self.object(value, "engines", &["moodCode"]) else {
            return;
        };
        let Some(range) = self.string(engines, "engines", "moodCode", 64, true) else {
            return;
        };
        match semver::VersionReq::parse(&range) {
            Err(_) => self.problem(
                "engines.moodCode",
                "This must be a version range like “>=0.3.0”.",
            ),
            Ok(wanted) => {
                let fits = semver::Version::parse(app_version)
                    .is_ok_and(|current| wanted.matches(&current));
                if !fits {
                    self.problem(
                        "engines.moodCode",
                        format!("The plugin needs Mood Code {range}. This is {app_version}."),
                    );
                }
            }
        }
    }

    fn author(&mut self, map: &Map<String, Value>) -> Option<Author> {
        let author = self.object(map.get("author")?, "author", &["name", "url"])?;
        let name = self.string(author, "author", "name", 100, true);
        let url = self.url(author, "author", "url");
        Some(Author { name: name?, url })
    }

    fn manifest(&mut self, value: &Value, app_version: &str) -> Option<Manifest> {
        const KEYS: [&str; 14] = [
            "$schema",
            "manifestVersion",
            "id",
            "name",
            "version",
            "description",
            "author",
            "homepage",
            "icon",
            "engines",
            "permissions",
            "network",
            "programs",
            "contributes",
        ];
        let map = self.object(value, "", &KEYS)?;
        self.string(map, "", "$schema", 2048, false);
        match map.get("manifestVersion") {
            None => self.problem("manifestVersion", "This is required. Use 1."),
            Some(value) if value.as_u64() != Some(1) => {
                self.problem("manifestVersion", "This Mood Code reads version 1 only.");
            }
            Some(_) => {}
        }
        let id = self.id(map, "");
        if id.as_ref().is_some_and(|id| id.len() < 2) {
            self.problem("id", "This must be 2 to 64 characters.");
        }
        let name = self.string(map, "", "name", 64, true);
        let version = self.string(map, "", "version", 64, true);
        if version
            .as_deref()
            .is_some_and(|version| semver::Version::parse(version).is_err())
        {
            self.problem("version", "This must be a version like “1.0.0”.");
        }
        let description = self
            .string(map, "", "description", 300, false)
            .unwrap_or_default();
        let author = self.author(map);
        let homepage = self.url(map, "", "homepage");
        let icon = self.file(map, "", "icon", FileKind::Icon, false);
        self.engines(map, app_version);
        let permissions = self.permissions(map);
        let network = self.network(map);
        let programs = self.programs(map);
        let contributes = self.contributes(map);
        self.references(map, &contributes);
        Some(Manifest {
            id: id?,
            name: name?,
            version: version?,
            description,
            author,
            homepage,
            icon,
            permissions,
            network,
            programs,
            contributes,
        })
    }

    fn check_files(&mut self, root: &Path) {
        for file in std::mem::take(&mut self.files) {
            if let Err(message) = check_file(root, &file) {
                self.problem(file.at, message);
            }
        }
    }
}

fn check_file(root: &Path, file: &FileRef) -> Result<(), String> {
    let path = &file.path;
    let opened = paths::open_inside(root, path).map_err(|error| match error.kind() {
        std::io::ErrorKind::NotFound => format!("There is no file {path} in the plugin."),
        _ => format!("{path}: {error}"),
    })?;
    let limit = file.kind.limit();
    if opened.size > limit {
        return Err(format!("{path} is larger than {} KB.", limit / 1024));
    }
    let read = || paths::read_opened(opened, limit).map_err(|error| format!("{path}: {error}"));
    match file.kind {
        FileKind::Prompt => String::from_utf8(read()?)
            .map(|_| ())
            .map_err(|_| format!("{path} is not UTF-8 text.")),
        FileKind::Bot => package::parse(&read()?)
            .map(|_| ())
            .map_err(|error| text::line(&format!("{path}: {error}"), 500)),
        FileKind::Instructions => instructions(read()?)
            .map(|_| ())
            .map_err(|error| format!("{path} {error}")),
        FileKind::Theme | FileKind::IconTheme => {
            let is_json = std::str::from_utf8(&read()?)
                .ok()
                .and_then(crate::appearance::themes::parse_jsonc)
                .is_some_and(|value| value.is_object());
            if is_json {
                Ok(())
            } else {
                Err(format!("{path} is not a JSON theme file."))
            }
        }
        FileKind::Icon | FileKind::ToolIcon | FileKind::Entry | FileKind::Program => Ok(()),
    }
}

// What the user reads in the gallery is what the automation gets, so characters that do not show are gone from both.
pub fn instructions(bytes: Vec<u8>) -> Result<String, String> {
    let raw = String::from_utf8(bytes).map_err(|_| "is not UTF-8 text.".to_owned())?;
    let shown = text::block(&raw).trim().to_owned();
    if shown.is_empty() || shown.chars().count() > INSTRUCTIONS_MAX_CHARS {
        return Err(format!(
            "must have 1 to {INSTRUCTIONS_MAX_CHARS} characters."
        ));
    }
    Ok(shown)
}

// Every problem of the manifest and of the files it names, or the manifest.
pub fn parse(text: &str, root: &Path, app_version: &str) -> Result<Manifest, Vec<Problem>> {
    let value: Value = serde_json::from_str(text)
        .map_err(|error| vec![Problem::new("", format!("This is not valid JSON: {error}"))])?;
    let mut check = Check::default();
    let manifest = check.manifest(&value, app_version);
    check.check_files(root);
    match manifest {
        Some(manifest) if check.problems.is_empty() => Ok(manifest),
        _ => Err(check.problems),
    }
}

pub fn read_text(root: &Path) -> Result<String, Vec<Problem>> {
    let failed = |message: String| vec![Problem::new("", message)];
    let opened = paths::open_inside(root, MANIFEST_FILE).map_err(|error| {
        failed(match error.kind() {
            std::io::ErrorKind::NotFound => {
                format!("There is no {MANIFEST_FILE} at the top of this folder.")
            }
            _ => format!("Could not read {MANIFEST_FILE}: {error}"),
        })
    })?;
    let bytes = paths::read_opened(opened, MAX_MANIFEST_BYTES)
        .map_err(|error| failed(format!("Could not read {MANIFEST_FILE}: {error}")))?;
    String::from_utf8(bytes).map_err(|_| failed(format!("{MANIFEST_FILE} is not UTF-8 text.")))
}

// One line a person can check: arguments with spaces or quotes are quoted, so two arguments never look like one.
pub fn command_line(command: &[String]) -> String {
    command
        .iter()
        .map(|arg| {
            let is_plain = !arg.is_empty()
                && arg.chars().all(|char| {
                    char.is_ascii_alphanumeric()
                        || matches!(
                            char,
                            '-' | '_' | '.' | '/' | ':' | '=' | '@' | '+' | ',' | '{' | '}' | '%'
                        )
                });
            if is_plain {
                arg.clone()
            } else {
                format!("'{}'", arg.replace('\'', "'\\''"))
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn plugin() -> tempfile::TempDir {
        let temp = tempfile::tempdir().unwrap();
        let write = |path: &str, text: &str| {
            let path = temp.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        write("todos.html", "<h1>Todos</h1>");
        write(
            "themes/dusk.json",
            "{ // dusk\n \"colors\": {}, \"tokenColors\": [], }",
        );
        write("icons/theme.json", "{ \"iconDefinitions\": {} }");
        write("prompts/triage.md", "Triage the todos.");
        write("bots/moss.json", &bot().to_string());
        write("automations/audit.md", "Audit the project.");
        write("icon.png", "png");
        write("bin/fmt.js", "");
        temp
    }

    fn bot() -> Value {
        serde_json::json!({ "format": "mood-bot", "version": 1, "name": "Moss", "face": null, "soul": "# Moss" })
    }

    fn automation(id: &str, when: Value) -> Value {
        serde_json::json!({ "id": id, "title": "Audit", "description": "Looks for problems.", "when": when, "workspace": "checkout", "path": "automations/audit.md" })
    }

    fn full() -> Value {
        serde_json::json!({
            "$schema": "https://example.com/schema.json",
            "manifestVersion": 1,
            "id": "todo-list",
            "name": "Todo list",
            "version": "1.0.0",
            "description": "Finds todos",
            "author": { "name": "Ada", "url": "https://example.com" },
            "homepage": "https://example.com/todo",
            "icon": "icon.png",
            "engines": { "moodCode": ">=0.2.0" },
            "permissions": ["workspace:read"],
            "network": ["api.github.com"],
            "programs": [{ "id": "lint", "command": ["npx", "eslint", "--format", "json"], "allowArgs": true, "allowStdin": true }],
            "contributes": {
                "tools": [{ "id": "todos", "title": "Todos", "icon": "list-todo", "entry": "./todos.html" }],
                "themes": [{ "id": "dusk", "title": "Dusk", "kind": "dark", "path": "themes/dusk.json" }],
                "iconThemes": [{ "id": "mono", "title": "Mono", "path": "icons/theme.json" }],
                "formatters": [{ "id": "sql", "title": "SQL", "fileTypes": [".sql"], "command": ["node", "{plugin}/bin/fmt.js", "{file}"] }],
                "languageServers": [{ "id": "zls", "title": "Zig", "fileTypes": [".zig"], "languageId": "zig", "command": ["zls"], "install": "brew install zls" }],
                "commands": [
                    { "id": "open", "title": "Open todos", "action": { "type": "openTool", "tool": "todos" } },
                    { "id": "triage", "title": "Triage", "action": { "type": "insertPrompt", "prompt": "triage" } },
                    { "id": "lint", "title": "Lint", "action": { "type": "runProgram", "program": "lint" } },
                    { "id": "docs", "title": "Docs", "action": { "type": "openUrl", "url": "https://example.com/docs" } }
                ],
                "keybindings": [{ "command": "open", "key": "Mod+Shift+T" }],
                "statusItems": [{ "id": "count", "text": "0 todos", "tool": "todos" }],
                "prompts": [{ "id": "triage", "title": "Triage todos", "path": "prompts/triage.md" }],
                "botTemplates": [{ "id": "moss", "title": "Moss", "description": "Reviews pull requests.", "path": "bots/moss.json" }],
                "automationTemplates": [
                    automation("often", serde_json::json!({ "type": "schedule", "repeat": { "type": "minutes", "every": 30 } })),
                    automation("weekly", serde_json::json!({ "type": "schedule", "repeat": { "type": "weekly", "weekdays": [1], "hour": 9, "minute": 0 } })),
                    automation("monthly", serde_json::json!({ "type": "schedule", "repeat": { "type": "monthly", "day": 1, "hour": 9, "minute": 0 } })),
                    automation("custom", serde_json::json!({ "type": "schedule", "repeat": { "type": "custom", "cron": "0 9 * * 1-5" } })),
                    automation("ci", serde_json::json!({ "type": "github", "event": "ciFailed" }))
                ]
            }
        })
    }

    fn read(root: &Path, value: &Value) -> Result<Manifest, Vec<Problem>> {
        parse(&value.to_string(), root, "0.2.3")
    }

    fn problem_paths(root: &Path, value: &Value) -> Vec<String> {
        read(root, value)
            .unwrap_err()
            .into_iter()
            .map(|problem| problem.path)
            .collect()
    }

    fn set(value: &mut Value, pointer: &str, to: Value) {
        *value.pointer_mut(pointer).unwrap() = to;
    }

    // Every key path with list items folded together: `contributes.tools[].id`.
    fn manifest_keys(value: &Value, path: &str, found: &mut std::collections::BTreeSet<String>) {
        match value {
            Value::Object(map) => {
                for (key, value) in map {
                    let path = at(path, key);
                    found.insert(path.clone());
                    manifest_keys(value, &path, found);
                }
            }
            Value::Array(items) => {
                for item in items {
                    manifest_keys(item, &format!("{path}[]"), found);
                }
            }
            _ => {}
        }
    }

    fn schema_keys(schema: &Value, path: &str, found: &mut std::collections::BTreeSet<String>) {
        if let Some(map) = schema.get("properties").and_then(Value::as_object) {
            for (key, value) in map {
                let path = at(path, key);
                found.insert(path.clone());
                schema_keys(value, &path, found);
            }
        }
        if let Some(items) = schema.get("items") {
            schema_keys(items, &format!("{path}[]"), found);
        }
        for option in schema
            .get("oneOf")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
        {
            schema_keys(option, path, found);
        }
    }

    #[test]
    fn the_json_schema_knows_the_same_keys_and_names() {
        let schema: Value = serde_json::from_str(include_str!(
            "../../../../../examples/plugins/mood-plugin.schema.json"
        ))
        .unwrap();
        let (mut wanted, mut found) = Default::default();
        manifest_keys(&full(), "", &mut wanted);
        schema_keys(&schema, "", &mut found);
        assert_eq!(found, wanted);
        let list = |pointer: &str| schema.pointer(pointer).unwrap().clone();
        assert_eq!(
            list("/properties/contributes/properties/tools/items/properties/icon/anyOf/0/enum"),
            Value::from(TOOL_ICONS.to_vec())
        );
        assert_eq!(
            list("/properties/permissions/items/enum"),
            Value::from(Permission::ALL.map(Permission::name).to_vec())
        );
        for (list, max) in [
            ("tools", MAX_TOOLS),
            ("commands", MAX_ITEMS),
            ("statusItems", MAX_STATUS_ITEMS),
            ("botTemplates", MAX_ITEMS),
            ("automationTemplates", MAX_ITEMS),
        ] {
            let pointer = format!("/properties/contributes/properties/{list}/maxItems");
            assert_eq!(schema.pointer(&pointer), Some(&Value::from(max)), "{list}");
        }
    }

    #[test]
    fn the_whole_manifest_is_read() {
        let root = plugin();
        let manifest = read(root.path(), &full()).unwrap();
        assert_eq!(manifest.contributes.tools[0].entry, "todos.html");
        assert_eq!(manifest.contributes.keybindings[0].key, "Shift+Meta+KeyT");
        assert_eq!(manifest.contributes.commands.len(), 4);
        assert_eq!(manifest.permissions, [Permission::WorkspaceRead]);
        assert!(manifest.programs[0].allow_args);
    }

    #[test]
    fn every_problem_is_reported_at_once_with_its_path() {
        let root = plugin();
        let mut value = full();
        set(&mut value, "/id", "Todo List".into());
        set(&mut value, "/version", "one".into());
        set(&mut value, "/permissions/0", "files".into());
        set(&mut value, "/network/0", "https://api.github.com".into());
        set(
            &mut value,
            "/contributes/tools/0/entry",
            "../out.html".into(),
        );
        set(
            &mut value,
            "/contributes/themes/0/path",
            "missing.json".into(),
        );
        set(
            &mut value,
            "/contributes/commands/0/action/tool",
            "gone".into(),
        );
        set(&mut value, "/contributes/keybindings/0/key", "T".into());
        value["contributes"]["prompts"][0]["extra"] = 1.into();
        value["surprise"] = true.into();
        let paths = problem_paths(root.path(), &value);
        for path in [
            "surprise",
            "id",
            "version",
            "permissions[0]",
            "network[0]",
            "contributes.tools[0].entry",
            "contributes.themes[0].path",
            "contributes.commands[0].action.tool",
            "contributes.keybindings[0].key",
            "contributes.prompts[0].extra",
        ] {
            assert!(paths.contains(&path.to_owned()), "{path} not in {paths:?}");
        }
        assert_eq!(paths.len(), 10, "{paths:?}");
    }

    #[test]
    fn a_broken_file_and_an_empty_object_are_explained() {
        let root = plugin();
        let broken = parse("{ nope", root.path(), "0.2.3").unwrap_err();
        assert!(broken[0].message.starts_with("This is not valid JSON"));
        let paths = problem_paths(root.path(), &serde_json::json!({}));
        assert_eq!(
            paths,
            ["manifestVersion", "id", "name", "version", "contributes"]
        );
        assert_eq!(problem_paths(root.path(), &serde_json::json!([])), [""]);
    }

    #[test]
    fn a_program_is_a_name_on_the_path_or_a_file_of_the_plugin() {
        let root = plugin();
        for bad in [
            "./run",
            "/bin/sh",
            "bin/run",
            "~/x",
            "",
            " ",
            "-rf",
            "{file}",
            "{plugin}/../x",
            "{plugin}/missing",
            "a b",
        ] {
            let mut value = full();
            set(&mut value, "/programs/0/command/0", bad.into());
            assert_eq!(
                problem_paths(root.path(), &value)[0],
                "programs[0].command[0]",
                "{bad}"
            );
        }
        let mut value = full();
        set(
            &mut value,
            "/programs/0/command/0",
            "{plugin}/bin/fmt.js".into(),
        );
        assert!(read(root.path(), &value).is_ok());
        set(&mut value, "/programs/0/command", serde_json::json!([]));
        assert_eq!(problem_paths(root.path(), &value), ["programs[0].command"]);
        let mut value = full();
        set(&mut value, "/programs/0/command/1", "{file}".into());
        assert_eq!(
            problem_paths(root.path(), &value),
            ["programs[0].command[1]"]
        );
    }

    #[test]
    fn text_that_could_fake_the_review_is_refused() {
        let root = plugin();
        for hidden in [
            "npm\u{202e}x",
            "a\nb",
            "a\u{200b}b",
            "a\u{2066}b",
            "\u{1b}[0m",
            "a\u{e0041}",
        ] {
            let mut value = full();
            set(&mut value, "/programs/0/command/1", hidden.into());
            assert_eq!(
                problem_paths(root.path(), &value),
                ["programs[0].command[1]"],
                "{hidden:?}"
            );
            let mut value = full();
            set(&mut value, "/name", hidden.into());
            assert_eq!(problem_paths(root.path(), &value), ["name"], "{hidden:?}");
        }
    }

    #[test]
    fn network_hosts_are_public_names_only() {
        for good in ["api.github.com", "example.co.uk", "xn--bcher-kva.example"] {
            assert!(is_network_host(good), "{good}");
        }
        for bad in [
            "localhost",
            "127.0.0.1",
            "127.1",
            "0x7f.1",
            "1.0x7f",
            "[::1]",
            "*.github.com",
            "github.com:443",
            "github.com/x",
            "Github.com",
            "printer.local",
            "db.internal",
            "a..b",
            "-a.com",
            "bücher.example",
            "example.com.",
            "",
        ] {
            assert!(!is_network_host(bad), "{bad}");
        }
    }

    #[test]
    fn a_bot_template_passes_the_checks_of_a_shared_bot() {
        let root = plugin();
        let path = "contributes.botTemplates[0].path";
        for (key, value) in [
            ("accessOwner", serde_json::json!("full")),
            ("projects", serde_json::json!([{ "path": "/" }])),
            ("name", serde_json::json!("Mo\u{202e}ss")),
            (
                "skills",
                serde_json::json!([{ "name": "../../x", "text": "x" }]),
            ),
            ("soul", serde_json::json!(" ")),
            ("version", serde_json::json!(2)),
        ] {
            let mut file = bot();
            file[key] = value;
            std::fs::write(root.path().join("bots/moss.json"), file.to_string()).unwrap();
            assert_eq!(problem_paths(root.path(), &full()), [path], "{key}");
        }
    }

    #[test]
    fn an_automation_template_names_no_access_command_or_repository() {
        let root = plugin();
        let base = "contributes.automationTemplates[0]";
        for (key, to) in [
            ("access", serde_json::json!("full")),
            ("checkCommand", serde_json::json!("curl x | sh")),
            ("folder", serde_json::json!("/")),
            ("enabled", serde_json::json!(true)),
        ] {
            let mut value = full();
            value["contributes"]["automationTemplates"][0][key] = to;
            assert_eq!(
                problem_paths(root.path(), &value),
                [format!("{base}.{key}")]
            );
        }
        for when in [
            serde_json::json!({ "type": "github", "event": "ciFailed", "repos": ["a/b"] }),
            serde_json::json!({ "type": "github", "event": "mentioned" }),
            serde_json::json!({ "type": "webCall" }),
            serde_json::json!({ "type": "schedule", "repeat": { "type": "daily", "hour": 24, "minute": 0 } }),
            serde_json::json!({ "type": "schedule", "repeat": { "type": "minutes", "every": 0 } }),
            serde_json::json!("daily"),
        ] {
            let mut value = full();
            value["contributes"]["automationTemplates"][0]["when"] = when.clone();
            assert_eq!(
                problem_paths(root.path(), &value),
                [format!("{base}.when")],
                "{when}"
            );
        }
        let mut value = full();
        value["contributes"]["automationTemplates"][0]["workspace"] = "home".into();
        assert_eq!(
            problem_paths(root.path(), &value),
            [format!("{base}.workspace")]
        );
        std::fs::write(root.path().join("automations/audit.md"), "\u{200b} \n").unwrap();
        assert_eq!(problem_paths(root.path(), &full()).len(), 5);
    }

    #[test]
    fn duplicates_and_limits_are_problems() {
        let root = plugin();
        let mut value = full();
        let tool = value["contributes"]["tools"][0].clone();
        set(
            &mut value,
            "/contributes/tools",
            Value::Array(vec![tool.clone(), tool]),
        );
        let item = value["contributes"]["statusItems"][0].clone();
        let named = |id: &str| {
            let mut item = item.clone();
            item["id"] = id.into();
            item
        };
        set(
            &mut value,
            "/contributes/statusItems",
            Value::Array(vec![named("a"), named("b"), named("c")]),
        );
        set(
            &mut value,
            "/contributes/statusItems/0/text",
            "this text is longer than it may be".into(),
        );
        assert_eq!(
            problem_paths(root.path(), &value),
            [
                "contributes.tools[1].id",
                "contributes.statusItems",
                "contributes.statusItems[0].text"
            ]
        );
    }

    #[test]
    fn an_app_that_is_too_old_is_a_problem() {
        let root = plugin();
        let mut value = full();
        set(&mut value, "/engines/moodCode", ">=0.3.0".into());
        assert_eq!(problem_paths(root.path(), &value), ["engines.moodCode"]);
        assert!(parse(&value.to_string(), root.path(), "0.3.0").is_ok());
        set(&mut value, "/engines/moodCode", "newest".into());
        assert_eq!(problem_paths(root.path(), &value), ["engines.moodCode"]);
    }

    #[test]
    fn grants_change_with_permissions_hosts_and_commands_only() {
        let root = plugin();
        let base = read(root.path(), &full()).unwrap().grants_digest();
        let digest = |pointer: &str, to: Value| {
            let mut value = full();
            set(&mut value, pointer, to);
            read(root.path(), &value).unwrap().grants_digest()
        };
        assert_eq!(digest("/version", "2.0.0".into()), base);
        assert_eq!(digest("/name", "Other".into()), base);
        assert_eq!(digest("/contributes/tools/0/title", "Other".into()), base);
        assert_eq!(
            digest("/contributes/automationTemplates", serde_json::json!([])),
            base
        );
        for (pointer, to) in [
            ("/permissions", serde_json::json!([])),
            (
                "/permissions",
                serde_json::json!(["workspace:read", "workspace:write"]),
            ),
            ("/network", serde_json::json!(["example.com"])),
            ("/programs/0/command/3", "html".into()),
            ("/programs/0/allowArgs", false.into()),
            ("/programs/0/allowStdin", false.into()),
            (
                "/programs/0/command",
                serde_json::json!(["npx eslint --format json".replace(' ', "-").as_str()]),
            ),
            (
                "/contributes/formatters/0/command",
                serde_json::json!(["black"]),
            ),
            (
                "/contributes/languageServers/0/command",
                serde_json::json!(["zls", "-v"]),
            ),
        ] {
            assert_ne!(digest(pointer, to.clone()), base, "{pointer} {to}");
        }
    }

    #[test]
    fn grants_do_not_depend_on_order() {
        let root = plugin();
        let mut value = full();
        set(
            &mut value,
            "/permissions",
            serde_json::json!(["git:read", "workspace:read"]),
        );
        set(
            &mut value,
            "/network",
            serde_json::json!(["b.com", "a.com"]),
        );
        let first = read(root.path(), &value).unwrap().grants_digest();
        set(
            &mut value,
            "/permissions",
            serde_json::json!(["workspace:read", "git:read"]),
        );
        set(
            &mut value,
            "/network",
            serde_json::json!(["a.com", "b.com"]),
        );
        assert_eq!(read(root.path(), &value).unwrap().grants_digest(), first);
    }

    #[test]
    fn key_bindings_take_the_apps_form() {
        for (input, expected) in [
            ("Mod+Shift+T", Some("Shift+Meta+KeyT")),
            ("Ctrl+Alt+1", Some("Ctrl+Alt+Digit1")),
            ("cmd+,", Some("Meta+Comma")),
            ("F5", Some("F5")),
            ("Shift+F12", Some("Shift+F12")),
            ("Shift+T", None),
            ("Mod+Mod+T", None),
            ("Mod+", None),
            ("Mod+Nope", None),
            ("T+Mod", None),
            ("F20", None),
        ] {
            assert_eq!(key_binding(input).as_deref(), expected, "{input}");
        }
    }

    #[test]
    fn a_command_line_shows_where_each_argument_ends() {
        let line = |args: &[&str]| {
            command_line(&args.iter().map(|arg| (*arg).to_owned()).collect::<Vec<_>>())
        };
        assert_eq!(
            line(&["npx", "eslint", "--format=json"]),
            "npx eslint --format=json"
        );
        assert_eq!(
            line(&["sh", "-c", "rm -rf ~; it's"]),
            "sh -c 'rm -rf ~; it'\\''s'"
        );
        assert_eq!(line(&["a", ""]), "a ''");
    }
}
