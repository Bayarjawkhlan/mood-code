use std::io;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{claude, codex, cursor, gemini, opencode};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Claude,
    Codex,
    OpenCode,
    Cursor,
    Gemini,
    Antigravity,
}

impl Source {
    pub const ALL: [Self; 6] = [
        Self::Claude,
        Self::Codex,
        Self::OpenCode,
        Self::Cursor,
        Self::Gemini,
        Self::Antigravity,
    ];

    pub fn key(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::OpenCode => "opencode",
            Self::Cursor => "cursor",
            Self::Gemini => "gemini",
            Self::Antigravity => "antigravity",
        }
    }

    pub fn from_key(key: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|source| source.key() == key)
    }

    // Mood Code reopens these by id: Claude `--resume`, Codex `thread/resume`, OpenCode `GET /session/{id}`. Cursor
    // and Gemini run through ACP here, and loading their CLI chat ids over ACP is unconfirmed.
    pub fn can_resume(self) -> bool {
        matches!(self, Self::Claude | Self::Codex | Self::OpenCode)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Root {
    pub source: Source,
    pub path: PathBuf,
    pub config_dir: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Entry {
    Prompt { text: String, at: Option<i64> },
    Reply { text: String },
    Tool { name: String, detail: String },
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Session {
    pub id: String,
    pub cwd: Option<String>,
    pub title: Option<String>,
    pub branch: Option<String>,
    pub model: Option<String>,
    pub started_at: Option<i64>,
    pub updated_at: Option<i64>,
    pub entries: Vec<Entry>,
}

impl Session {
    pub fn prompts(&self) -> impl Iterator<Item = &str> {
        self.entries.iter().filter_map(|entry| match entry {
            Entry::Prompt { text, .. } => Some(text.as_str()),
            _ => None,
        })
    }

    pub fn replies(&self) -> impl Iterator<Item = &str> {
        self.entries.iter().filter_map(|entry| match entry {
            Entry::Reply { text } => Some(text.as_str()),
            _ => None,
        })
    }

    pub fn first_prompt(&self) -> Option<&str> {
        self.prompts().next()
    }

    pub fn push_prompt(&mut self, raw: &str, at: Option<i64>) {
        if let Some(text) = clean_prompt(raw) {
            self.entries.push(Entry::Prompt { text, at });
        }
    }

    pub fn push_reply(&mut self, raw: &str) {
        let text = raw.trim();
        if !text.is_empty() {
            self.entries.push(Entry::Reply {
                text: text.to_string(),
            });
        }
    }

    pub fn push_tool(&mut self, name: &str, input: &Value) {
        if !name.is_empty() {
            self.entries.push(Entry::Tool {
                name: name.to_string(),
                detail: tool_detail(input),
            });
        }
    }

    pub fn seen_at(&mut self, at: Option<i64>) {
        let Some(at) = at else { return };
        self.started_at = Some(self.started_at.map_or(at, |first| first.min(at)));
        self.updated_at = Some(self.updated_at.map_or(at, |last| last.max(at)));
    }
}

pub trait Reader: Sync {
    fn discover(&self, root: &Path, found: &mut Vec<PathBuf>);
    fn read(&self, path: &Path) -> io::Result<Vec<Session>>;
}

pub fn reader_for(source: Source) -> Option<&'static dyn Reader> {
    match source {
        Source::Claude => Some(&claude::ClaudeReader),
        Source::Codex => Some(&codex::CodexReader),
        Source::OpenCode => Some(&opencode::OpenCodeReader),
        Source::Cursor => Some(&cursor::CursorReader),
        Source::Gemini => Some(&gemini::GeminiReader),
        // Its conversations are protobuf files, and the summaries database beside them was empty on every Mac
        // checked, so there is nothing confirmed to parse.
        Source::Antigravity => None,
    }
}

pub fn modified_millis(path: &Path) -> Option<i64> {
    let modified = std::fs::metadata(path).ok()?.modified().ok()?;
    let elapsed = modified.duration_since(UNIX_EPOCH).ok()?;
    i64::try_from(elapsed.as_millis()).ok()
}

pub fn parse_time(text: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(text)
        .ok()
        .map(|time| time.timestamp_millis())
}

pub fn walk_files(
    dir: &Path,
    depth: usize,
    accept: &dyn Fn(&Path) -> bool,
    found: &mut Vec<PathBuf>,
) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if kind.is_dir() && depth > 0 {
            walk_files(&path, depth - 1, accept, found);
        } else if kind.is_file() && accept(&path) {
            found.push(path);
        }
    }
}

pub fn has_extension(path: &Path, extension: &str) -> bool {
    path.extension().is_some_and(|ext| ext == extension)
}

// Lines can be megabytes long (tool results, pasted files), so one buffer is reused for all of them.
pub fn for_each_line(path: &Path, mut each: impl FnMut(&[u8])) -> io::Result<()> {
    use std::io::BufRead;
    let mut reader = io::BufReader::with_capacity(1 << 16, std::fs::File::open(path)?);
    let mut buffer = Vec::new();
    loop {
        buffer.clear();
        if reader.read_until(b'\n', &mut buffer)? == 0 {
            return Ok(());
        }
        each(&buffer);
    }
}

pub fn text_of(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter_map(|part| match part {
                Value::String(text) => Some(text.as_str()),
                _ => part["text"].as_str(),
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

const DETAIL_KEYS: [&str; 12] = [
    "command",
    "cmd",
    "file_path",
    "filePath",
    "target_file",
    "absolute_path",
    "path",
    "pattern",
    "url",
    "query",
    "description",
    "prompt",
];

pub fn tool_detail(input: &Value) -> String {
    let input = match input {
        Value::String(text) => match serde_json::from_str::<Value>(text) {
            Ok(parsed @ Value::Object(_)) => parsed,
            _ => return truncate(text, 300),
        },
        other => other.clone(),
    };
    for key in DETAIL_KEYS {
        match &input[key] {
            Value::String(text) => return truncate(text, 300),
            Value::Array(parts) if key == "command" || key == "cmd" => {
                let words: Vec<&str> = parts.iter().filter_map(Value::as_str).collect();
                return truncate(&words.join(" "), 300);
            }
            _ => {}
        }
    }
    if input.is_null() {
        return String::new();
    }
    truncate(&input.to_string(), 300)
}

pub fn truncate(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_string(),
    }
}

// Wrappers whose inside is the typed prompt; any other leading tag block is context a CLI or app added.
const PROMPT_WRAPPERS: [&str; 2] = ["user_query", "user_request"];

const NOT_PROMPTS: [&str; 4] = [
    "[Request interrupted",
    "Caveat: The messages below were generated",
    "# AGENTS.md instructions for",
    "<local-command-",
];

pub fn clean_prompt(raw: &str) -> Option<String> {
    let mut text = raw.trim();
    if NOT_PROMPTS.iter().any(|prefix| text.starts_with(prefix)) {
        return None;
    }
    for wrapper in PROMPT_WRAPPERS {
        if let Some(inner) = inside_tag(text, wrapper) {
            text = inner.trim();
        }
    }
    if let Some(command) = slash_command(text) {
        return Some(command);
    }
    while let Some(rest) = strip_leading_block(text) {
        text = rest.trim_start();
    }
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_string())
}

fn inside_tag<'a>(text: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = text.find(&open)? + open.len();
    let end = text[start..].find(&close)? + start;
    Some(&text[start..end])
}

// Claude Code records `/name args` as tagged parts.
fn slash_command(text: &str) -> Option<String> {
    let name = inside_tag(text, "command-name")?.trim();
    if name.is_empty() {
        return None;
    }
    let name = if name.starts_with('/') {
        name.to_string()
    } else {
        format!("/{name}")
    };
    let args = inside_tag(text, "command-args").map_or("", str::trim);
    Some(if args.is_empty() {
        name
    } else {
        format!("{name} {args}")
    })
}

fn strip_leading_block(text: &str) -> Option<&str> {
    let rest = text.strip_prefix('<')?;
    let name_end = rest.find(|c: char| c == '>' || c.is_whitespace())?;
    let name = &rest[..name_end];
    if name.is_empty()
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return None;
    }
    let close = format!("</{name}>");
    let end = text.find(&close)? + close.len();
    Some(&text[end..])
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn context_blocks_before_a_prompt_are_dropped() {
        assert_eq!(
            clean_prompt("<memory>\nnotes\n</memory>\n\nFix the login").as_deref(),
            Some("Fix the login")
        );
        assert_eq!(
            clean_prompt("<environment_context>\n  <cwd>/tmp</cwd>\n</environment_context>"),
            None
        );
    }

    #[test]
    fn a_wrapped_prompt_keeps_its_inside() {
        assert_eq!(
            clean_prompt("<user_info>os</user_info><user_query>\nAdd tests\n</user_query>")
                .as_deref(),
            Some("Add tests")
        );
    }

    #[test]
    fn slash_commands_read_as_typed() {
        let raw = "<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>main</command-args>";
        assert_eq!(clean_prompt(raw).as_deref(), Some("/review main"));
    }

    #[test]
    fn tool_noise_is_not_a_prompt() {
        assert_eq!(clean_prompt("[Request interrupted by user]"), None);
        assert_eq!(
            clean_prompt("<local-command-stdout>ok</local-command-stdout>"),
            None
        );
    }

    #[test]
    fn a_prompt_that_starts_with_a_bracket_is_kept() {
        assert_eq!(
            clean_prompt("<b> is bold?").as_deref(),
            Some("<b> is bold?")
        );
    }

    #[test]
    fn tool_details_pick_the_telling_field() {
        assert_eq!(tool_detail(&json!({"command": "npm test"})), "npm test");
        assert_eq!(
            tool_detail(&json!({"cmd": ["git", "status"]})),
            "git status"
        );
        assert_eq!(tool_detail(&json!("{\"target_file\":\"a.ts\"}")), "a.ts");
        assert_eq!(tool_detail(&Value::Null), "");
    }
}
