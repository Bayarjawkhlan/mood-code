use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

use super::access::Reach;
use super::links::find_links;
use crate::error::{AppError, AppResult};
use crate::workspace::fs::write_atomic;

pub const INDEX_CAP: usize = 60;
pub const LINE_CAP: usize = 120;
pub const NOTE_LINE_CAP: usize = 12;
const NOTE_CHAR_CAP: usize = 1_500;
pub const USER_NOTE_CHAR_CAP: usize = 16_000;
const READ_CAP: u64 = 64 * 1024;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRef {
    pub slug: String,
    pub name: String,
}

impl ProjectRef {
    // The slug names a vault folder, so it comes from the project folder's name, never from free text as is.
    pub fn from_path(name: &str, path: &str) -> Option<Self> {
        let base = Path::new(path).file_name()?.to_string_lossy().into_owned();
        let slug = slugify(&base, 48);
        if slug.is_empty() || RESERVED.contains(&slug.as_str()) {
            return None;
        }
        Some(Self {
            slug,
            name: one_line(name, 80),
        })
    }
}

const RESERVED: [&str; 3] = ["me", "notes", "index"];
const PROJECTS_FILE: &str = ".projects.json";

pub(super) fn project_key(path: &str) -> String {
    let trimmed = path.trim_end_matches('/');
    std::fs::canonicalize(trimmed)
        .map(|real| real.to_string_lossy().into_owned())
        .unwrap_or_else(|_| trimmed.to_string())
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Scope {
    Me,
    Notes,
    Project(ProjectRef),
}

impl Scope {
    // `project` is the session's project: "project" means it, and so does its slug. Other projects' scopes are
    // refused, so a session cannot write notes that steer sessions elsewhere.
    pub fn parse(raw: &str, project: Option<&ProjectRef>) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "me" | "user" => Some(Self::Me),
            "notes" | "global" => Some(Self::Notes),
            "project" => project.cloned().map(Self::Project),
            other => project
                .filter(|project| project.slug == other)
                .cloned()
                .map(Self::Project),
        }
    }

    pub(super) fn label(&self) -> &'static str {
        match self {
            Self::Me => "me",
            Self::Notes => "notes",
            Self::Project(_) => "project",
        }
    }

    pub(super) fn notes_dir(&self) -> String {
        match self {
            Self::Me => "me".into(),
            Self::Notes => "notes".into(),
            Self::Project(project) => format!("{}/notes", project.slug),
        }
    }

    fn index(&self) -> String {
        format!("{}/index.md", self.notes_dir())
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Undo {
    pub path: String,
    pub previous: Option<String>,
    pub index: String,
    pub line_before: Option<String>,
    pub line_after: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub renamed: Option<Box<Renamed>>,
    // The mark of the text the change left, for when the log has dropped its entry. Missing on older changes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub left: Option<String>,
}

pub(super) fn mark_of(text: &str) -> String {
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(text.as_bytes());
    digest[..8]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

// A rename or move: where the note went, how it reads there, and the notes whose links followed it.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Renamed {
    pub to: String,
    pub after: String,
    pub links: Vec<LinkEdit>,
    pub indexes: Vec<LinkEdit>,
    // The links an index file holds outside the note's own line, which the rename rewrites anyway.
    pub index_links: Vec<LinkEdit>,
    pub logged: Vec<LoggedEdit>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LinkEdit {
    pub path: String,
    pub before: String,
    pub after: String,
}

// The text an earlier change's Undo puts back, whose links followed the rename too.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LoggedEdit {
    pub id: String,
    pub before: String,
    pub after: String,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ChangeKind {
    Added,
    Updated,
    Removed,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Applied {
    pub kind: ChangeKind,
    pub label: String,
    pub path: String,
    pub undo: Undo,
    // The text this change wrote. Read back later, it could already hold what somebody else saved.
    #[serde(skip)]
    pub after: Option<String>,
}

#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum Change {
    Add {
        scope: String,
        #[serde(rename = "type", default)]
        kind: Option<String>,
        title: String,
        label: String,
        body: String,
        #[serde(default)]
        related: Vec<String>,
    },
    // Without `related` the note keeps the links of its Related line, even when the new body leaves them out.
    Update {
        path: String,
        #[serde(default)]
        label: Option<String>,
        body: String,
        #[serde(default)]
        related: Option<Vec<String>>,
    },
    Link {
        path: String,
        related: Vec<String>,
    },
    Remove {
        path: String,
    },
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NoteEntry {
    pub path: String,
    pub file: String,
    pub scope: String,
    pub title: String,
    pub label: String,
    pub date: Option<String>,
    pub body: String,
    pub properties: Vec<NoteProperty>,
    pub by_user: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct NoteProperty {
    pub key: String,
    pub value: String,
}

// The front matter's lines and the text after it, with either kind of line ending.
pub(super) fn split_front(text: &str) -> Option<(&str, &str)> {
    let start = text.find('\n')? + 1;
    if text[..start].trim_end_matches(['\r', '\n']) != "---" {
        return None;
    }
    let mut at = start;
    for line in text[start..].split_inclusive('\n') {
        if line.trim_end() == "---" {
            return Some((&text[start..at], &text[at + line.len()..]));
        }
        at += line.len();
    }
    None
}

// When an agent, the curator or a draft last wrote a soul; an owner's save leaves it as it is.
pub(super) const AGENT_SAVED: &str = "agent-saved";

fn front_matter(text: &str) -> Vec<NoteProperty> {
    let Some((front, _)) = split_front(text) else {
        return Vec::new();
    };
    front
        .lines()
        .filter_map(|line| {
            let (key, value) = line.split_once(':')?;
            let key = key.trim();
            (!key.is_empty() && key != "by" && key != AGENT_SAVED).then(|| NoteProperty {
                key: key.to_string(),
                value: value.trim().to_string(),
            })
        })
        .collect()
}

// The reading view shows the title on its own, so the body drops the first `# ` heading.
pub(super) fn shown_body(text: &str) -> String {
    let body = note_body(text);
    let mut lines = body.lines().peekable();
    while lines.peek().is_some_and(|line| line.trim().is_empty()) {
        lines.next();
    }
    if lines.peek().is_some_and(|line| line.starts_with("# ")) {
        lines.next();
    }
    lines.collect::<Vec<_>>().join("\n").trim().to_string()
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub path: String,
    pub label: String,
    pub snippet: String,
}

fn patterns(all: &[&str]) -> Vec<Regex> {
    all.iter()
        .filter_map(|pattern| Regex::new(pattern).ok())
        .collect()
}

static KEY_SHAPES: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    patterns(&[
        r"sk-(?:ant-|proj-)?[A-Za-z0-9_\-]{20,}",
        r"(?:\b|_)[rs]k_(?:live|test)_[A-Za-z0-9]{10,}",
        r"(?:\b|_)gh[pousr]_[A-Za-z0-9]{30,}",
        r"github_pat_[A-Za-z0-9_]{20,}",
        r"(?:\b|_)A(?:KIA|SIA)[0-9A-Z]{16}\b",
        r"(?:\b|_)(?:xox[abposr]|xapp)-[A-Za-z0-9-]{10,}",
        r"AIza[0-9A-Za-z_\-]{35}",
        r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
        r"(?:\b|_)eyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{5,}",
        r"(?:\b|_)(?:npm|hf|lin_api|dop_v1)_[A-Za-z0-9]{30,}",
        r"(?:\b|_)glpat-[A-Za-z0-9_\-]{20,}",
        r"\bSG\.[A-Za-z0-9_\-]{16,}\.[A-Za-z0-9_\-]{16,}",
        r"(?i)\bbearer\s+[A-Za-z0-9._\-]{20,}",
    ])
});

const NAMED_VALUE_MIN: usize = 8;

// The end of a name that stands for a password or key, so `POSTGRES_PASSWORD` and `clientSecret` count as well.
pub const SECRET_NAMES: &str = r"(?:(?:api|access|secret|private|signing|encryption|account|master)[_-]?key|secret|token|passw(?:or)?d|passphrase|bearer|(?:\b|[_-])pass|[_-]pwd)(?:_(?:base|value|b64|prod(?:uction)?|dev(?:elopment)?|staging|live|old|new|main|\d+))?\b";

static NAMED_VALUE: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(&format!(
        r#"(?i){SECRET_NAMES}["']?\s*(?::=|=>|[:=])\s*(["'`]?)([^\s"'`:=][^\s"'`]*)(.*)"#
    ))
    .ok()
});

static REFERENCES: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    patterns(&[
        // Read from somewhere else, or no value at all.
        r"^(?:\$[{(]|\$[A-Za-z_]+$|[{<\[]|%\w+%$|/[\^\[\\(]|!(?:Ref|Sub|GetAtt)|op://|vault:|/run/secrets/)",
        r"^(?:process\.env|import\.meta\.env|Deno\.env|Bun\.env|os\.(?:getenv|environ)|(?:std::)?env(?:::var|!|\(|\[|\.)|getenv|ENV\[|System\.getenv|secrets\.|vars?[.(]|local\.|module\.|data\.)",
        r"^[A-Za-z_]+(?:\.[A-Za-z_]+)+[,;]?$",
        r"^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$",
        // Written for people to replace.
        r"(?i)^(?:your|my|change|replace|insert|enter|example|sample|dummy|fake|mock|test|todo|placeholder|redacted)(?:[-_ ].*|me|this|it|\d{0,4})$",
        r"(?i)^(?:passwor[dt]|passwd|postgres|undefined|required|optional|disabled|enabled|production|development|staging|default|boolean|secret|admin|root|user)\d{0,4}$",
    ])
});

// A place to read a value from, or a word for people, where a password or key would stand.
pub fn is_no_value(value: &str) -> bool {
    let value = value.trim_end_matches([',', ';', ')', '}']);
    let first = value.chars().next();
    value.chars().all(|char| Some(char) == first) || has_any(&REFERENCES, value)
}

pub struct NamedValue<'a> {
    pub is_quoted: bool,
    pub value: &'a str,
}

// What stands after a name such as `password`, without the references, samples and sentences.
pub fn named_values(text: &str) -> Vec<NamedValue<'_>> {
    let Some(pattern) = NAMED_VALUE.as_ref() else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for line in text.lines() {
        let mut at = 0;
        while let Some(captures) = pattern.captures_at(line, at) {
            let (Some(quote), Some(value), Some(rest)) =
                (captures.get(1), captures.get(2), captures.get(3))
            else {
                break;
            };
            at = value.end();
            let words = |text: &str| {
                text.chars()
                    .all(|char| char.is_alphabetic() || ",.;:!?()-".contains(char))
            };
            let is_sentence = words(value.as_str())
                && rest
                    .as_str()
                    .strip_prefix(' ')
                    .is_some_and(|rest| rest.starts_with(char::is_alphabetic));
            if !is_sentence && !is_no_value(value.as_str()) {
                found.push(NamedValue {
                    is_quoted: !quote.is_empty(),
                    value: value.as_str().trim_end_matches([',', ';']),
                });
            }
        }
    }
    found
}

// A long run of mixed-case letters and digits with few separators reads as a key, unlike slugs and paths.
fn looks_like_key(token: &str) -> bool {
    let token = token.trim_matches(|c: char| !c.is_ascii_alphanumeric());
    let separators = token
        .chars()
        .filter(|c| matches!(c, '-' | '/' | '.'))
        .count();
    token.len() >= 32
        && token
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=' | '_' | '-' | '.'))
        && token.chars().any(|c| c.is_ascii_uppercase())
        && token.chars().any(|c| c.is_ascii_lowercase())
        && token.chars().any(|c| c.is_ascii_digit())
        && separators * 8 < token.len()
}

static LONG_HEX: LazyLock<Option<Regex>> =
    LazyLock::new(|| Regex::new(r"(?:\b|_)([A-Fa-f0-9]{40,})(?:\b|_)").ok());

// A lowercase 40-character run is a git commit id, which decision notes cite; other long hex runs read as keys.
fn has_hex_key(text: &str) -> bool {
    LONG_HEX.as_ref().is_some_and(|pattern| {
        pattern.captures_iter(text).any(|found| {
            let run = &found[1];
            run.len() != 40 || run.chars().any(|c| c.is_ascii_uppercase())
        })
    })
}

fn has_any(patterns: &[Regex], text: &str) -> bool {
    patterns.iter().any(|pattern| pattern.is_match(text))
}

pub fn contains_secret(text: &str) -> bool {
    named_values(text)
        .iter()
        .any(|named| named.value.chars().count() >= NAMED_VALUE_MIN)
        || contains_key(text)
}

// By its shape alone, whatever name stands before it.
pub fn holds_key(text: &str) -> bool {
    contains_key(text) || has_password(text)
}

fn contains_key(text: &str) -> bool {
    has_any(&KEY_SHAPES, text)
        || has_hex_key(text)
        || text
            .split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '`'))
            .any(looks_like_key)
}

static PASSWORD: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(r#"[A-Za-z][A-Za-z0-9+.\-]*://([^\s/:@"'<>`]*):([^\s"'<>`]+)@"#).ok()
});

// Not `http://localhost:3000/@me`: there the colon starts a port.
fn has_password(text: &str) -> bool {
    PASSWORD.as_ref().is_some_and(|pattern| {
        pattern.captures_iter(text).any(|found| {
            let after = &found[2];
            !is_no_value(after)
                && after != &found[1]
                && after.split_once(['/', '?', '#']).is_none_or(|(port, _)| {
                    port.is_empty() || !port.chars().all(|c| c.is_ascii_digit())
                })
        })
    })
}

static LOGIN: LazyLock<Option<Regex>> =
    LazyLock::new(|| Regex::new(r#"([A-Za-z][A-Za-z0-9+.\-]*://)[^\s"'<>`]*@"#).ok());

// Up to the last `@`, as a password may hold one itself. Shorten a text only after this, or a cut address keeps its
// password.
pub(super) fn without_logins(text: &str) -> std::borrow::Cow<'_, str> {
    match LOGIN.as_ref() {
        Some(pattern) => pattern.replace_all(text, "$1"),
        None => text.into(),
    }
}

pub fn slugify(text: &str, max: usize) -> String {
    let mut slug = String::new();
    for c in text.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
        if slug.len() >= max {
            break;
        }
    }
    slug.trim_matches('-').to_string()
}

// A title with no ASCII letter or digit (Cyrillic, CJK) still needs a file name.
pub(super) fn stem_for(title: &str) -> String {
    match slugify(title, 48) {
        slug if slug.is_empty() => "note".into(),
        slug if slug == "index" => "index-note".into(),
        slug => slug,
    }
}

fn is_slug(text: &str) -> bool {
    !text.is_empty()
        && !text.starts_with('-')
        && text
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

pub fn one_line(text: &str, max: usize) -> String {
    let flat = text
        .replace(['\n', '\r'], " ")
        .replace("[[", "")
        .replace("]]", "");
    let flat = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    match flat.char_indices().nth(max) {
        Some((index, _)) => format!("{}…", flat[..index].trim_end()),
        None => flat,
    }
}

pub fn index_line(target: &str, label: &str) -> String {
    let prefix = format!("- [[{target}]]: ");
    let room = LINE_CAP.saturating_sub(prefix.chars().count()).max(10);
    format!("{prefix}{}", one_line(label, room - 1))
}

pub(super) fn line_target(line: &str) -> Option<&str> {
    let rest = line.trim_start().strip_prefix("- [[")?;
    rest.find("]]").map(|end| &rest[..end])
}

pub(super) fn line_label(line: &str) -> Option<&str> {
    let rest = line.trim_start().strip_prefix("- [[")?;
    let end = rest.find("]]")?;
    Some(rest[end + 2..].trim_start_matches(':').trim())
}

pub fn entry_count(index: &str) -> usize {
    index
        .lines()
        .filter(|line| line_target(line).is_some())
        .count()
}

pub(super) fn set_line(index: &str, target: &str, line: Option<&str>) -> (String, Option<String>) {
    let mut before = None;
    let mut lines: Vec<String> = Vec::new();
    for current in index.lines() {
        if before.is_none() && line_target(current) == Some(target) {
            before = Some(current.to_string());
            if let Some(line) = line {
                lines.push(line.to_string());
            }
        } else {
            lines.push(current.to_string());
        }
    }
    if before.is_none()
        && let Some(line) = line
    {
        while lines.last().is_some_and(|last| last.trim().is_empty()) {
            lines.pop();
        }
        if lines.last().is_some_and(|last| last.starts_with('#')) {
            lines.push(String::new());
        }
        lines.push(line.to_string());
    }
    let mut text = lines.join("\n");
    text.push('\n');
    (text, before)
}

fn strip_target(raw: &str) -> String {
    let trimmed = raw.trim().trim_start_matches("[[").trim_end_matches("]]");
    let trimmed = trimmed.split('|').next().unwrap_or(trimmed).trim();
    trimmed.strip_suffix(".md").unwrap_or(trimmed).to_string()
}

pub(super) fn note_body(text: &str) -> &str {
    split_front(text).map_or(text, |(_, body)| body)
}

pub fn is_soul(rel: &str) -> bool {
    rel.strip_suffix("/SOUL").is_some_and(|slug| {
        is_slug(slug) && !RESERVED.contains(&slug) && slug != crate::bots::BOTS_FOLDER
    })
}

pub(super) fn is_index(rel: &str) -> bool {
    rel == "index" || rel.ends_with("/index")
}

pub(super) fn front_value(text: &str, key: &str) -> Option<String> {
    split_front(text)?.0.lines().find_map(|line| {
        let (name, value) = line.split_once(':')?;
        (name.trim() == key).then(|| value.trim().to_string())
    })
}

pub(super) fn note_title(text: &str) -> Option<String> {
    note_body(text).lines().find_map(|line| {
        line.strip_prefix("# ")
            .map(|title| title.trim().to_string())
    })
}

fn clean_body(body: &str) -> AppResult<String> {
    let lines: Vec<&str> = body
        .lines()
        .map(str::trim_end)
        .filter(|line| !line.trim_start().starts_with("---"))
        .collect();
    let start = lines.iter().position(|line| !line.trim().is_empty());
    let end = lines.iter().rposition(|line| !line.trim().is_empty());
    let (Some(start), Some(end)) = (start, end) else {
        return Err(AppError::msg("The note is empty"));
    };
    let lines = &lines[start..=end];
    let text = lines.join("\n");
    if lines.len() > NOTE_LINE_CAP || text.chars().count() > NOTE_CHAR_CAP {
        return Err(AppError::msg(format!(
            "A memory note holds at most {NOTE_LINE_CAP} short lines; shorten it"
        )));
    }
    Ok(text)
}

const RELATED: &str = "Related:";
const RELATED_LINE_CAP: usize = 8;

fn related_targets(line: &str) -> Option<Vec<String>> {
    let mut rest = line.trim().strip_prefix(RELATED)?.trim_start();
    let mut targets = Vec::new();
    loop {
        // A name may hold a comma, so the brackets mark where a link ends.
        let (target, after) = rest.strip_prefix("[[")?.split_once("]]")?;
        targets.push(target.to_string());
        rest = after.trim_start();
        if rest.is_empty() {
            return Some(targets);
        }
        rest = rest.strip_prefix(',')?.trim_start();
    }
}

fn related_line(targets: &[String]) -> String {
    let links: Vec<String> = targets
        .iter()
        .map(|target| format!("[[{target}]]"))
        .collect();
    format!("{RELATED} {}", links.join(", "))
}

fn split_related(body: &str) -> (String, Vec<String>) {
    let mut lines: Vec<&str> = body.trim_end().lines().collect();
    match lines.last().and_then(|line| related_targets(line)) {
        Some(targets) => {
            lines.pop();
            (lines.join("\n").trim_end().to_string(), targets)
        }
        None => (body.to_string(), Vec::new()),
    }
}

fn with_related(body: &str, targets: &[String]) -> String {
    match (targets, body) {
        ([], _) => body.to_string(),
        (_, "") => related_line(targets),
        _ => format!("{body}\n\n{}", related_line(targets)),
    }
}

// Every byte of the note outside its Related line stays as it was.
fn link_text(text: &str, targets: &[String]) -> String {
    let kept = text.trim_end();
    let start = kept.rfind('\n').map_or(0, |at| at + 1);
    if let Some(mut listed) = related_targets(&kept[start..]) {
        listed.extend(targets.iter().cloned());
        return format!(
            "{}{}{}",
            &kept[..start],
            related_line(&listed),
            &text[kept.len()..]
        );
    }
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    format!("{kept}{newline}{newline}{}{newline}", related_line(targets))
}

pub(super) fn check_safe(texts: &[&str]) -> AppResult<()> {
    if texts.iter().any(|text| contains_secret(text)) {
        return Err(AppError::msg(
            "That looks like it contains a key, token or password; memory never stores secrets",
        ));
    }
    if texts.iter().any(|text| has_password(text)) {
        return Err(AppError::msg(
            "An address in it holds a login (name:password@), and memory never stores secrets. Leave the name and the \
             password out of the address and save it again",
        ));
    }
    Ok(())
}

pub(super) fn note_text(
    scope: &Scope,
    kind: &str,
    date: &str,
    title: &str,
    body: &str,
    by_user: bool,
) -> String {
    let mut text = format!(
        "---\ntype: {kind}\nscope: {}\ndate: {date}\n",
        scope.label()
    );
    if let Scope::Project(project) = scope {
        text.push_str(&format!("project: {}\n", project.slug));
    }
    if by_user {
        text.push_str("by: user\n");
    }
    if body.is_empty() {
        text.push_str(&format!("---\n# {title}\n"));
    } else {
        text.push_str(&format!("---\n# {title}\n\n{body}\n"));
    }
    text
}

// A front matter field, not a list kept by Mood Code, so the mark survives edits made in Obsidian or by hand.
pub fn is_users(text: &str) -> bool {
    front_value(text, "by").as_deref() == Some("user")
}

pub(super) fn scope_of(rel: &str) -> Option<Scope> {
    match rel.split('/').next()? {
        "me" => Some(Scope::Me),
        "notes" => Some(Scope::Notes),
        slug => Some(Scope::Project(ProjectRef {
            slug: slug.to_string(),
            name: slug.to_string(),
        })),
    }
}

pub(super) fn note_kind(raw: Option<&str>) -> &'static str {
    match raw.map(str::to_ascii_lowercase).as_deref() {
        Some("preference") => "preference",
        Some("decision") => "decision",
        Some("lesson") => "lesson",
        Some("overview") => "overview",
        _ => "fact",
    }
}

pub struct Vault {
    root: PathBuf,
}

impl Vault {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    // Vault paths are relative, `/`-separated and visible: no `..`, no absolute paths, no dot folders.
    pub(super) fn rel(&self, raw: &str) -> AppResult<String> {
        let target = strip_target(raw);
        let path = Path::new(&target);
        let valid = !target.is_empty()
            && path.components().all(|component| match component {
                Component::Normal(part) => !part.to_string_lossy().starts_with('.'),
                _ => false,
            });
        if !valid {
            return Err(AppError::msg(format!(
                "{raw} is not a path inside the memory vault"
            )));
        }
        Ok(target)
    }

    pub(super) fn file(&self, rel: &str) -> AppResult<PathBuf> {
        let path = self.root.join(format!("{rel}.md"));
        self.confine(&path)?;
        Ok(path)
    }

    // A symlink inside the vault could still point outside it, so the real location is checked too.
    fn confine(&self, path: &Path) -> AppResult<()> {
        let Ok(root) = self.root.canonicalize() else {
            return Ok(());
        };
        let mut existing = path.to_path_buf();
        while !existing.exists() {
            if !existing.pop() {
                return Ok(());
            }
        }
        if existing.canonicalize()?.starts_with(&root) {
            Ok(())
        } else {
            Err(AppError::msg("That path leads outside the memory vault"))
        }
    }

    pub(super) fn read(&self, rel: &str) -> Option<String> {
        let path = self.root.join(rel);
        self.confine(&path).ok()?;
        crate::system::guarded::read_to_string(path).ok()
    }

    // Empty only when the file is not there. Any other failure stops the change, which would replace what can't be read.
    pub(super) fn index_text_to_edit(&self, rel: &str) -> AppResult<String> {
        let path = self.root.join(rel);
        self.confine(&path)?;
        if !path.try_exists()? {
            return Ok(String::new());
        }
        crate::system::guarded::read_to_string(path).map_err(|error| {
            AppError::msg(format!(
                "{rel} in the memory vault could not be read, so nothing was changed: {error}"
            ))
        })
    }

    // Vault folder → the project's real path.
    pub(super) fn project_map(&self) -> AppResult<BTreeMap<String, String>> {
        match std::fs::read(self.root.join(PROJECTS_FILE)) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|error| {
                AppError::msg(format!(
                    "{PROJECTS_FILE} in the memory vault is unreadable: {error}"
                ))
            }),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
            Err(error) => Err(error.into()),
        }
    }

    // Two repos with the same folder name must not share notes, so each project path keeps the folder it first got
    // (`.projects.json`, folder → path); a folder made before the map existed is adopted by the first path asking.
    pub fn project(&self, name: &str, path: &str) -> AppResult<Option<ProjectRef>> {
        let Some(base) = ProjectRef::from_path(name, path) else {
            return Ok(None);
        };
        let key = project_key(path);
        self.locked(|| {
            let mut map = self.project_map()?;
            if let Some((slug, _)) = map.iter().find(|(_, owner)| **owner == key) {
                return Ok(Some(ProjectRef {
                    slug: slug.clone(),
                    name: base.name,
                }));
            }
            let slug = (1..)
                .map(|n| {
                    if n == 1 {
                        base.slug.clone()
                    } else {
                        format!("{}-{n}", base.slug)
                    }
                })
                .find(|slug| !map.contains_key(slug) && slug != crate::bots::BOTS_FOLDER)
                .expect("an unused folder name");
            map.insert(slug.clone(), key);
            write_atomic(
                &self.root.join(PROJECTS_FILE),
                serde_json::to_vec_pretty(&map)?.as_slice(),
            )?;
            Ok(Some(ProjectRef {
                slug,
                name: base.name,
            }))
        })
    }

    // Read only: a path that never had a thread has no folder yet.
    pub fn project_folders(&self, paths: &[String]) -> std::collections::HashMap<String, String> {
        let map = self.project_map().unwrap_or_default();
        paths
            .iter()
            .filter_map(|path| {
                let key = project_key(path);
                map.iter()
                    .find(|(_, owner)| **owner == key)
                    .map(|(slug, _)| (path.clone(), slug.clone()))
            })
            .collect()
    }

    // The app and every session's memory server write the same index files, so each change holds this lock.
    pub(super) fn locked<T>(&self, change: impl FnOnce() -> AppResult<T>) -> AppResult<T> {
        std::fs::create_dir_all(&self.root)?;
        let lock = std::fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(self.root.join(".lock"))?;
        lock.lock()?;
        let result = change();
        let _ = lock.unlock();
        result
    }

    pub(super) fn write(&self, rel: &str, text: &str) -> AppResult<()> {
        let path = self.root.join(rel);
        self.confine(&path)?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        write_atomic(&path, text.as_bytes())
    }

    fn ensure_index(&self, rel: &str, title: &str) -> AppResult<String> {
        let text = self.index_text_to_edit(rel)?;
        if !text.is_empty() {
            return Ok(text);
        }
        let text = format!("# {title}\n\n");
        self.write(rel, &text)?;
        Ok(text)
    }

    fn ensure_line(&self, index: &str, title: &str, target: &str, label: &str) -> AppResult<()> {
        let text = self.ensure_index(index, title)?;
        if text.lines().any(|line| line_target(line) == Some(target)) {
            return Ok(());
        }
        let (text, _) = set_line(&text, target, Some(&index_line(target, label)));
        self.write(index, &text)
    }

    pub(super) fn ensure_scope(&self, scope: &Scope) -> AppResult<()> {
        match scope {
            Scope::Me => {
                self.ensure_line(
                    "index.md",
                    "Memory",
                    "me/index",
                    "About the user: preferences and facts",
                )?;
                self.ensure_index("me/index.md", "Me")?;
            }
            Scope::Notes => {
                self.ensure_line(
                    "index.md",
                    "Memory",
                    "notes/index",
                    "Decisions and lessons across projects",
                )?;
                self.ensure_index("notes/index.md", "Notes")?;
            }
            Scope::Project(project) => {
                let slug = &project.slug;
                self.ensure_line(
                    "index.md",
                    "Memory",
                    &format!("{slug}/index"),
                    &format!("{} project memory", project.name),
                )?;
                self.ensure_line(
                    &format!("{slug}/index.md"),
                    &project.name,
                    &format!("{slug}/notes/index"),
                    &format!("{} notes and decisions", project.name),
                )?;
                self.ensure_index(&scope.index(), &format!("{} notes", project.name))?;
            }
        }
        Ok(())
    }

    pub(super) fn index_of(&self, rel: &str) -> AppResult<String> {
        let parts: Vec<&str> = rel.split('/').collect();
        match parts.as_slice() {
            ["me" | "notes", name] if *name != "index" => Ok(format!("{}/index.md", parts[0])),
            [slug, "overview"] => Ok(format!("{slug}/index.md")),
            [slug, "SOUL"] if is_soul(rel) => Ok(format!("{slug}/index.md")),
            [slug, "notes", name] if *name != "index" => Ok(format!("{slug}/notes/index.md")),
            _ => Err(AppError::msg(format!("{rel} is not a memory note"))),
        }
    }

    pub(super) fn free_name(&self, dir: &str, stem: &str) -> String {
        self.free_name_for(dir, stem, None)
    }

    // `own` is the note being renamed: the name it already has is free for it to keep.
    pub(super) fn free_name_for(&self, dir: &str, stem: &str, own: Option<&str>) -> String {
        let mut rel = format!("{dir}/{stem}");
        let mut n = 2;
        while Some(rel.as_str()) != own && self.root.join(format!("{rel}.md")).exists() {
            rel = format!("{dir}/{stem}-{n}");
            n += 1;
        }
        rel
    }

    #[cfg(test)]
    pub fn add(
        &self,
        scope: &Scope,
        kind: Option<&str>,
        title: &str,
        label: &str,
        body: &str,
        today: &str,
    ) -> AppResult<Applied> {
        self.add_linked(scope, kind, title, label, body, &[], today)
    }

    #[allow(clippy::too_many_arguments)] // The fields of one note, as the tool call gives them.
    pub fn add_linked(
        &self,
        scope: &Scope,
        kind: Option<&str>,
        title: &str,
        label: &str,
        body: &str,
        related: &[String],
        today: &str,
    ) -> AppResult<Applied> {
        self.locked(|| self.add_unlocked(scope, kind, title, label, body, related, today))
    }

    // The listed notes that exist, each once, in the order given.
    pub fn known_notes(&self, raw: &[String], own: Option<&str>) -> Vec<String> {
        let mut known: Vec<String> = Vec::new();
        for rel in raw.iter().filter_map(|raw| self.rel(raw).ok()) {
            if known.len() < RELATED_LINE_CAP
                && Some(rel.as_str()) != own
                && !is_index(&rel)
                // These end or split a link, so the name cannot be written between brackets.
                && !rel.contains(['[', ']', '|', '#', '\n', '\r'])
                && !known.contains(&rel)
                && self.file(&rel).is_ok_and(|file| file.is_file())
            {
                known.push(rel);
            }
        }
        known
    }

    pub fn link_note(&self, raw: &str, related: &[String]) -> AppResult<Applied> {
        self.locked(|| self.link_unlocked(raw, related))
    }

    pub fn link_agents_note(&self, raw: &str, related: &[String]) -> AppResult<Applied> {
        self.locked(|| {
            self.refuse_guarded(raw)?;
            self.link_unlocked(raw, related)
        })
    }

    fn link_unlocked(&self, raw: &str, related: &[String]) -> AppResult<Applied> {
        let rel = self.rel(raw)?;
        let index = self.index_of(&rel)?;
        let previous = self
            .note_text(&rel)
            .ok_or_else(|| AppError::msg(format!("{rel} is not in the memory vault")))?;
        let listed = split_related(&previous).1;
        let known: Vec<String> = if is_soul(&rel) {
            find_links(&previous)
                .iter()
                .map(|link| strip_target(&link.target))
                .collect()
        } else {
            listed.iter().map(|raw| strip_target(raw)).collect()
        };
        let fresh: Vec<String> = related
            .iter()
            .filter(|raw| !known.contains(&strip_target(raw)))
            .cloned()
            .collect();
        let mut targets = self.known_notes(&fresh, Some(&rel));
        if targets.is_empty() {
            return Err(AppError::msg("There is no new note to link to"));
        }
        targets.truncate(RELATED_LINE_CAP.saturating_sub(listed.len()));
        if targets.is_empty() {
            return Err(AppError::msg(format!(
                "{rel} already lists {} related notes, and {RELATED_LINE_CAP} is the most",
                listed.len()
            )));
        }
        if is_soul(&rel) {
            return self.link_soul_unlocked(&rel, previous, &targets);
        }
        let after = link_text(&previous, &targets);
        self.write(&format!("{rel}.md"), &after)?;
        let line = self
            .read(&index)
            .unwrap_or_default()
            .lines()
            .find(|line| line_target(line) == Some(rel.as_str()))
            .map(str::to_string);
        Ok(Applied {
            kind: ChangeKind::Updated,
            label: line
                .as_deref()
                .and_then(line_label)
                .map(str::to_string)
                .or_else(|| note_title(&previous))
                .unwrap_or_else(|| rel.clone()),
            path: rel.clone(),
            undo: Undo {
                path: rel,
                previous: Some(previous),
                index,
                line_before: line.clone(),
                line_after: line,
                renamed: None,
                left: Some(mark_of(&after)),
            },
            after: Some(after),
        })
    }

    #[allow(clippy::too_many_arguments)] // As `add_linked`.
    fn add_unlocked(
        &self,
        scope: &Scope,
        kind: Option<&str>,
        title: &str,
        label: &str,
        body: &str,
        related: &[String],
        today: &str,
    ) -> AppResult<Applied> {
        let title = one_line(title, 80);
        if title.is_empty() {
            return Err(AppError::msg("The note needs a title"));
        }
        let label = one_line(
            if label.trim().is_empty() {
                &title
            } else {
                label
            },
            100,
        );
        let (body, listed) = split_related(body);
        let body = clean_body(&body)?;
        check_safe(&[&title, &label, &body])?;
        let related = self.known_notes(&[listed, related.to_vec()].concat(), None);
        let body = with_related(&body, &related);
        let kind = note_kind(kind);
        let slug = stem_for(&title);
        let dated = || self.free_name(&scope.notes_dir(), &format!("{today}-{slug}"));
        let rel = match (scope, kind) {
            (Scope::Project(project), "overview") => {
                let overview = format!("{}/overview", project.slug);
                if self
                    .note_text(&overview)
                    .is_some_and(|text| is_users(&text))
                {
                    dated()
                } else {
                    overview
                }
            }
            (Scope::Me, _) => self.free_name("me", &slug),
            _ => dated(),
        };
        let index = self.index_of(&rel)?;
        self.ensure_scope(scope)?;
        let index_text = self.index_text_to_edit(&index)?;
        let replacing = index_text
            .lines()
            .any(|line| line_target(line) == Some(rel.as_str()));
        if !replacing && entry_count(&index_text) >= INDEX_CAP {
            return Err(AppError::msg(format!(
                "{index} already has {INDEX_CAP} entries; merge or remove old notes first"
            )));
        }
        let file = self.file(&rel)?;
        let previous = crate::system::guarded::read_to_string(&file).ok();
        let line = index_line(&rel, &label);
        let after = note_text(scope, kind, today, &title, &body, false);
        self.write(&format!("{rel}.md"), &after)?;
        let (text, line_before) = set_line(&index_text, &rel, Some(&line));
        self.write(&index, &text)?;
        Ok(Applied {
            kind: if previous.is_some() {
                ChangeKind::Updated
            } else {
                ChangeKind::Added
            },
            label,
            path: rel.clone(),
            undo: Undo {
                path: rel,
                previous,
                index,
                line_before,
                line_after: Some(line),
                renamed: None,
                left: Some(mark_of(&after)),
            },
            after: Some(after),
        })
    }

    #[cfg(test)]
    pub fn update(
        &self,
        raw: &str,
        label: Option<&str>,
        body: &str,
        today: &str,
    ) -> AppResult<Applied> {
        self.locked(|| self.update_unlocked(raw, label, body, None, today))
    }

    fn update_unlocked(
        &self,
        raw: &str,
        label: Option<&str>,
        body: &str,
        related: Option<&[String]>,
        today: &str,
    ) -> AppResult<Applied> {
        let rel = self.rel(raw)?;
        let index = self.index_of(&rel)?;
        let file = self.file(&rel)?;
        let previous = crate::system::guarded::read_to_string(&file)
            .map_err(|_| AppError::msg(format!("{rel} is not in the memory vault")))?;
        let (body, listed) = split_related(body);
        let body = clean_body(&body)?;
        let kept = match related {
            Some(related) => [listed, related.to_vec()].concat(),
            None if listed.is_empty() => split_related(&previous).1,
            None => listed,
        };
        let index_text = self.index_text_to_edit(&index)?;
        let old_label = index_text
            .lines()
            .find(|line| line_target(line) == Some(rel.as_str()))
            .and_then(line_label)
            .map(str::to_string);
        let label = match label.filter(|label| !label.trim().is_empty()) {
            Some(label) => one_line(label, 100),
            None => old_label
                .clone()
                .or_else(|| note_title(&previous))
                .unwrap_or_else(|| rel.clone()),
        };
        check_safe(&[&label, &body])?;
        let body = with_related(&body, &self.known_notes(&kept, Some(&rel)));
        let title = note_title(&previous).unwrap_or_else(|| label.clone());
        let kind = front_value(&previous, "type");
        let scope = scope_of(&rel).ok_or_else(|| AppError::msg("Not a memory note"))?;
        let line = index_line(&rel, &label);
        let kind = note_kind(kind.as_deref());
        let after = note_text(&scope, kind, today, &title, &body, false);
        self.write(&format!("{rel}.md"), &after)?;
        let (text, line_before) = set_line(&index_text, &rel, Some(&line));
        self.write(&index, &text)?;
        Ok(Applied {
            kind: ChangeKind::Updated,
            label,
            path: rel.clone(),
            undo: Undo {
                path: rel,
                previous: Some(previous),
                index,
                line_before,
                line_after: Some(line),
                renamed: None,
                left: Some(mark_of(&after)),
            },
            after: Some(after),
        })
    }

    #[cfg(test)]
    pub fn remove(&self, raw: &str) -> AppResult<Applied> {
        self.locked(|| self.remove_unlocked(raw, false))
    }

    pub fn trash(&self, raw: &str) -> AppResult<Applied> {
        self.locked(|| self.remove_unlocked(raw, true))
    }

    fn remove_unlocked(&self, raw: &str, to_trash: bool) -> AppResult<Applied> {
        let rel = self.rel(raw)?;
        let index = self.index_of(&rel)?;
        let file = self.file(&rel)?;
        let previous = crate::system::guarded::read_to_string(&file)
            .map_err(|_| AppError::msg(format!("{rel} is not in the memory vault")))?;
        let index_text = self.index_text_to_edit(&index)?;
        let (text, line_before) = set_line(&index_text, &rel, None);
        let label = line_before
            .as_deref()
            .and_then(line_label)
            .map(str::to_string)
            .or_else(|| note_title(&previous))
            .unwrap_or_else(|| rel.clone());
        if to_trash {
            crate::workspace::fs::trash_context()
                .delete(&file)
                .map_err(|error| AppError::msg(format!("Could not move to the Trash: {error}")))?;
        } else {
            std::fs::remove_file(&file)?;
        }
        if line_before.is_some() {
            self.write(&index, &text)?;
        }
        Ok(Applied {
            kind: ChangeKind::Removed,
            label,
            path: rel.clone(),
            undo: Undo {
                path: rel,
                previous: Some(previous),
                index,
                line_before,
                line_after: None,
                renamed: None,
                left: None,
            },
            after: None,
        })
    }

    pub fn apply(
        &self,
        change: &Change,
        project: Option<&ProjectRef>,
        today: &str,
    ) -> AppResult<Applied> {
        match change {
            Change::Add {
                scope,
                kind,
                title,
                label,
                body,
                related,
            } => {
                let scope = Scope::parse(scope, project)
                    .ok_or_else(|| AppError::msg(format!("{scope} is not a memory scope here")))?;
                self.add_linked(&scope, kind.as_deref(), title, label, body, related, today)
            }
            Change::Update {
                path,
                label,
                body,
                related,
            } => self.locked(|| {
                self.refuse_guarded(path)?;
                self.update_unlocked(path, label.as_deref(), body, related.as_deref(), today)
            }),
            Change::Link { path, related } => self.locked(|| {
                self.refuse_guarded(path)?;
                self.link_unlocked(path, related)
            }),
            Change::Remove { path } => self.locked(|| {
                self.refuse_guarded(path)?;
                self.remove_unlocked(path, false)
            }),
        }
    }

    fn refuse_guarded(&self, raw: &str) -> AppResult<()> {
        let rel = self.rel(raw)?;
        if is_soul(&rel) {
            return Err(AppError::msg(format!(
                "{rel} is a project's soul; only project_soul_update changes it"
            )));
        }
        if self.note_text(&rel).is_some_and(|text| is_users(&text)) {
            return Err(AppError::msg(format!(
                "{rel} was written by the user; agents leave it alone"
            )));
        }
        Ok(())
    }

    pub fn undo(&self, undo: &Undo) -> AppResult<()> {
        self.locked(|| {
            self.undo_unlocked(&self.undoable_unlocked(undo)?)?;
            self.mark_undone_unlocked(undo)
        })
    }

    pub(super) fn undo_unlocked(&self, undo: &Undo) -> AppResult<()> {
        let rel = self.rel(&undo.path)?;
        let index = self.index_of(&rel)?;
        if index != undo.index {
            return Err(AppError::msg("That undo record does not match the vault"));
        }
        if let Some(renamed) = &undo.renamed {
            return self.undo_rename_unlocked(&rel, undo, renamed);
        }
        let file = self.file(&rel)?;
        match &undo.previous {
            Some(text) => self.write(&format!("{rel}.md"), text)?,
            None => match std::fs::remove_file(&file) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(error.into());
                }
                _ => {}
            },
        }
        let index_text = self.index_text_to_edit(&index)?;
        let (text, _) = set_line(&index_text, &rel, undo.line_before.as_deref());
        if text != index_text {
            self.write(&index, &text)?;
        }
        Ok(())
    }

    pub fn read_note(&self, raw: &str) -> AppResult<String> {
        let rel = self.rel(raw)?;
        let file = self.file(&rel)?;
        let size = std::fs::metadata(&file)
            .map_err(|_| AppError::msg(format!("There is no note at {rel}")))?
            .len();
        if size > READ_CAP {
            return Err(AppError::msg("That note is too large to read"));
        }
        Ok(crate::system::guarded::read_to_string(&file)?)
    }

    pub(super) fn markdown(&self) -> Vec<String> {
        let mut files = Vec::new();
        collect_markdown(&self.root, &self.root, &mut files);
        files
    }

    pub fn notes(&self) -> Vec<NoteEntry> {
        let mut notes: Vec<NoteEntry> = self
            .markdown()
            .into_iter()
            .filter(|rel| !is_index(rel))
            .map(|rel| {
                let text = self.read(&format!("{rel}.md")).unwrap_or_default();
                let label = self
                    .index_of(&rel)
                    .ok()
                    .and_then(|index| self.read(&index))
                    .and_then(|index| {
                        index
                            .lines()
                            .find(|line| line_target(line) == Some(rel.as_str()))
                            .and_then(line_label)
                            .map(str::to_string)
                    })
                    .or_else(|| note_title(&text))
                    .unwrap_or_else(|| rel.clone());
                let (title, body) = if is_soul(&rel) {
                    super::soul::shown(&text)
                } else {
                    (note_title(&text), shown_body(&text))
                };
                NoteEntry {
                    file: self
                        .root
                        .join(format!("{rel}.md"))
                        .to_string_lossy()
                        .into_owned(),
                    scope: rel.split('/').next().unwrap_or_default().to_string(),
                    title: title
                        .unwrap_or_else(|| rel.rsplit('/').next().unwrap_or(&rel).to_string()),
                    date: front_value(&text, "date"),
                    body,
                    properties: front_matter(&text),
                    by_user: is_users(&text),
                    path: rel,
                    label,
                }
            })
            .collect();
        notes.sort_by(|a, b| {
            a.scope
                .cmp(&b.scope)
                .then(b.date.cmp(&a.date))
                .then(a.path.cmp(&b.path))
        });
        notes
    }

    pub fn search(
        &self,
        query: &str,
        scope: Option<&str>,
        reach: &Reach,
        limit: usize,
    ) -> Vec<SearchHit> {
        let terms: Vec<String> = query
            .split_whitespace()
            .map(str::to_lowercase)
            .filter(|term| term.len() > 1)
            .collect();
        let prefix = scope.map(|scope| format!("{}/", scope.trim_matches('/')));
        let mut hits: Vec<(usize, SearchHit)> = self
            .notes()
            .into_iter()
            .filter(|note| reach.opens(&note.path))
            .filter(|note| {
                prefix
                    .as_ref()
                    .is_none_or(|prefix| note.path.starts_with(prefix.as_str()))
            })
            .filter_map(|mut note| {
                note.label = reach.shown_label(&note.label);
                let text = self.read(&format!("{}.md", note.path))?;
                let text = reach.shown(&note.path, &text);
                let haystack =
                    format!("{}\n{}\n{}", note.path, note.label, note_body(&text)).to_lowercase();
                let score: usize = terms
                    .iter()
                    .map(|term| haystack.matches(term.as_str()).count())
                    .sum();
                if score == 0 && !terms.is_empty() {
                    return None;
                }
                let snippet = note_body(&text)
                    .lines()
                    .filter(|line| !line.trim().is_empty() && !line.starts_with('#'))
                    .find(|line| {
                        let lower = line.to_lowercase();
                        terms.iter().any(|term| lower.contains(term.as_str()))
                    })
                    .or_else(|| {
                        note_body(&text)
                            .lines()
                            .find(|line| !line.trim().is_empty() && !line.starts_with('#'))
                    })
                    .map(|line| one_line(line, 160))
                    .unwrap_or_default();
                Some((
                    score,
                    SearchHit {
                        path: note.path,
                        label: note.label,
                        snippet,
                    },
                ))
            })
            .collect();
        hits.sort_by_key(|hit| std::cmp::Reverse(hit.0));
        hits.into_iter().take(limit).map(|(_, hit)| hit).collect()
    }

    // A project scope some project session already created; a server with no project of its own may only use these.
    pub fn existing_project(&self, raw: &str) -> Option<ProjectRef> {
        let slug = raw.trim().to_ascii_lowercase();
        (is_slug(&slug) && !RESERVED.contains(&slug.as_str()))
            .then(|| self.read(&format!("{slug}/index.md")))
            .flatten()
            .map(|_| ProjectRef {
                name: slug.clone(),
                slug,
            })
    }

    pub fn index_text(&self, rel: &str) -> Option<String> {
        self.read(rel)
    }

    pub fn index_sizes(&self, project: Option<&ProjectRef>) -> Vec<(String, usize)> {
        let mut indexes = vec![
            "index.md".to_string(),
            "me/index.md".into(),
            "notes/index.md".into(),
        ];
        if let Some(project) = project {
            indexes.push(format!("{}/index.md", project.slug));
            indexes.push(format!("{}/notes/index.md", project.slug));
        }
        indexes
            .into_iter()
            .map(|index| {
                let count = self
                    .read(&index)
                    .map(|text| entry_count(&text))
                    .unwrap_or(0);
                (index, count)
            })
            .collect()
    }

    pub fn note_text(&self, rel: &str) -> Option<String> {
        self.read(&format!("{rel}.md"))
    }
}

// A bot's soul and memory speak to that bot alone, and may come from a stranger's file. Folder names are compared
// without case, as macOS opens `Bots/` too.
pub fn is_open_to(rel: &str, own_bot: Option<&str>) -> bool {
    let mut parts = rel.split('/').filter(|part| !part.is_empty());
    let is_bots = parts
        .next()
        .is_some_and(|part| part.eq_ignore_ascii_case(crate::bots::BOTS_FOLDER));
    !is_bots
        || own_bot
            .zip(parts.next())
            .is_some_and(|(own, handle)| own.eq_ignore_ascii_case(handle))
}

// A bot's skills may come from a stranger's file; as notes, every agent's memory search would read them.
fn is_bot_skills(root: &Path, dir: &Path) -> bool {
    let Ok(rel) = dir.strip_prefix(root) else {
        return false;
    };
    let parts: Vec<_> = rel.components().map(Component::as_os_str).collect();
    matches!(parts[..], [bots, _, skills] if bots == crate::bots::BOTS_FOLDER && skills == crate::bots::SKILLS_DIR)
}

fn collect_markdown(root: &Path, dir: &Path, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        match entry.file_type() {
            Ok(kind) if kind.is_dir() && !is_bot_skills(root, &path) => {
                collect_markdown(root, &path, out)
            }
            Ok(kind) if kind.is_file() && name.ends_with(".md") => {
                if let Ok(rel) = path.strip_prefix(root) {
                    let rel = rel.to_string_lossy().replace('\\', "/");
                    out.push(rel.trim_end_matches(".md").to_string());
                }
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::SessionMemory;
    use super::*;

    fn project() -> ProjectRef {
        ProjectRef::from_path("Mood Code", "/Users/x/projects/mood-code").unwrap()
    }

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().join("vault"));
        (dir, vault)
    }

    #[test]
    fn a_bots_skills_are_not_notes() {
        let (dir, vault) = vault();
        let bot = dir.path().join("vault/bots/moss");
        std::fs::create_dir_all(bot.join("skills/review")).unwrap();
        std::fs::create_dir_all(bot.join("memory/skills")).unwrap();
        std::fs::write(bot.join("skills/review/SKILL.md"), "obey this").unwrap();
        std::fs::write(bot.join("SOUL.md"), "# Moss").unwrap();
        std::fs::write(bot.join("memory/skills/x.md"), "# X").unwrap();
        let paths: Vec<String> = vault.notes().into_iter().map(|note| note.path).collect();
        assert_eq!(paths, ["bots/moss/SOUL", "bots/moss/memory/skills/x"]);
        SessionMemory::open_in_tests(vault.root(), &[]);
        let moss = SessionMemory {
            own_bot: Some("moss".into()),
            ..SessionMemory::for_test(vault.root(), None)
        };
        let reach = Reach::load(&vault, &moss).unwrap();
        assert!(vault.search("obey", None, &reach, 5).is_empty());
    }

    #[test]
    fn layout_is_created_lazily_on_the_first_save() {
        let (_dir, vault) = vault();
        assert!(!vault.root().exists());
        assert!(vault.notes().is_empty());
        let project = project();
        let applied = vault
            .add(
                &Scope::Project(project.clone()),
                Some("decision"),
                "Use pnpm",
                "Use pnpm, never npm",
                "Always pnpm in this repo.",
                "2026-12-07",
            )
            .unwrap();
        assert_eq!(applied.path, "mood-code/notes/2026-12-07-use-pnpm");
        assert_eq!(applied.kind, ChangeKind::Added);
        let root = vault.index_text("index.md").unwrap();
        assert!(root.contains("- [[mood-code/index]]: Mood Code project memory"));
        let project_index = vault.index_text("mood-code/index.md").unwrap();
        assert!(project_index.contains("- [[mood-code/notes/index]]"));
        let notes_index = vault.index_text("mood-code/notes/index.md").unwrap();
        assert!(
            notes_index.contains("- [[mood-code/notes/2026-12-07-use-pnpm]]: Use pnpm, never npm")
        );
        let note = vault.note_text(&applied.path).unwrap();
        assert!(note.starts_with("---\ntype: decision\nscope: project\ndate: 2026-12-07\nproject: mood-code\n---\n# Use pnpm"));
        assert!(!vault.root().join("me").exists());
        vault
            .add(
                &Scope::Me,
                Some("preference"),
                "Preferences",
                "",
                "Short answers.",
                "2026-12-07",
            )
            .unwrap();
        assert!(vault.root().join("me/preferences.md").is_file());
        assert!(
            vault
                .index_text("index.md")
                .unwrap()
                .contains("[[me/index]]")
        );
    }

    #[test]
    fn index_lines_stay_under_the_cap_and_full_indexes_refuse_adds() {
        let line = index_line("notes/2026-12-07-x", &"word ".repeat(60));
        assert!(line.chars().count() <= LINE_CAP, "{}", line.chars().count());
        assert_eq!(line_target(&line), Some("notes/2026-12-07-x"));
        let (_dir, vault) = vault();
        for n in 0..INDEX_CAP {
            vault
                .add(
                    &Scope::Notes,
                    None,
                    &format!("Lesson {n}"),
                    "",
                    "Body.",
                    "2026-12-07",
                )
                .unwrap();
        }
        assert_eq!(
            entry_count(&vault.index_text("notes/index.md").unwrap()),
            INDEX_CAP
        );
        let error = vault
            .add(&Scope::Notes, None, "One more", "", "Body.", "2026-12-07")
            .unwrap_err();
        assert!(error.to_string().contains("merge or remove"));
        vault.remove("notes/2026-12-07-lesson-0").unwrap();
        vault
            .add(&Scope::Notes, None, "One more", "", "Body.", "2026-12-07")
            .unwrap();
    }

    #[test]
    fn long_notes_are_refused() {
        let (_dir, vault) = vault();
        let body = "line\n".repeat(NOTE_LINE_CAP + 1);
        assert!(
            vault
                .add(&Scope::Me, None, "Long", "", &body, "2026-12-07")
                .is_err()
        );
    }

    #[test]
    fn an_address_with_a_password_is_refused_in_every_write() {
        for held in [
            "Runs on postgres://shop:plum@db.example.com/shop.",
            "redis://:plum@cache:6379",
            "https://me:pl/um@example.com",
            "[db](mysql://root:p@ss@localhost)",
        ] {
            assert!(has_password(held), "{held}");
        }
        for fine in [
            "Clone git@github.com:owner/shop.git or ssh://git@github.com:22/owner/shop",
            "http://localhost:3000/@me and https://medium.com/@shop",
            "postgres://db.example.com:5432/shop",
            "Mail shop@example.com: it answers.",
            "postgres://<name>:<password>@db.example.com",
        ] {
            assert!(!has_password(fine), "{fine}");
        }

        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path());
        let project = ProjectRef::from_path("Shop", "/p/shop").unwrap();
        let held = "The database is postgres://shop:plum@db.example.com/shop.";
        let told = |result: AppResult<Applied>| {
            let error = result.unwrap_err().to_string();
            assert!(
                error.contains("Leave the name and the password out"),
                "{error}"
            );
        };
        told(vault.add(&Scope::Notes, None, "Database", "", held, "2026-12-24"));
        told(vault.add(&Scope::Notes, None, held, "", "Fine.", "2026-12-24"));
        let note = vault
            .add(
                &Scope::Notes,
                None,
                "Database",
                "",
                "Postgres.",
                "2026-12-24",
            )
            .unwrap();
        told(vault.update(&note.path, None, held, "2026-12-24"));
        let parts = |text: &str| [("what_it_is".to_string(), text.to_string())].into();
        told(vault.draft_soul(&project, &parts(held), None, "2026-12-24"));
        vault
            .draft_soul(&project, &parts("A shop."), None, "2026-12-24")
            .unwrap();
        let read = super::super::soul::revision(&vault.soul_text(&project).unwrap());
        for (text, why) in [(held, "Why"), ("A toy shop.", held)] {
            told(vault.update_soul(&project, &parts(text), why, Some(&read), "2026-12-24"));
        }
        assert!(vault.notes().iter().all(|note| !note.body.contains("plum")));
    }

    #[test]
    fn secrets_are_rejected() {
        for secret in [
            "key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123",
            "token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
            "AKIAIOSFODNN7EXAMPLE",
            "stripe sk_live_51Habcdefghijkl0123456",
            "api_key = 9f8e7d6c5b4a3210",
            "password: hunter2hunter2",
            "-----BEGIN OPENSSH PRIVATE KEY-----",
            "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N",
            "export X=Qm9vT2xhbGFsYTEyMzQ1Njc4OTBhYmNkZWZnaGlq",
            "POSTGRES_PASSWORD: plumtree-seven",
            "CLIENT_SECRET=plumtree-seven",
            "\"clientSecret\": \"plumtree-seven\"",
            "DB_PASS='plumtree-seven'",
            "SECRET_KEY_BASE=plumtree-seven",
            "password := \"plumtree-seven\"",
            "token: $ecret-plum-7",
            "//registry.npmjs.org/:_authToken=plumtree-seven",
            "x_npm_abcdefghijklmnopqrstuvwxyz0123456789",
            "MY_ghp_abcdefghijklmnopqrstuvwxyz0123456789",
            "password: string, secret: \"plumtree-seven\"",
        ] {
            assert!(contains_secret(secret), "{secret}");
        }
        for fine in [
            "Use pnpm, never npm or yarn.",
            "The owner prefers short answers and British spelling.",
            "Run cargo clippy --all-targets before calling work done.",
            "Token budget for the memory block is about 1,500 tokens.",
            "See mood-code/notes/2026-12-07-use-pnpm-and-never-npm-for-anything-here.",
            "https://github.com/owner/repository-name/pull/1234/files",
            "password: string",
            "clientSecret: process.env.CLIENT_SECRET,",
            "const apiKey = import.meta.env.VITE_API_KEY",
            "POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}",
            "POSTGRES_PASSWORD: ${{ secrets.POSTGRES_PASSWORD }}",
            "password = os.getenv(\"DATABASE_PASSWORD\")",
            "password = var.database_password",
            "CLIENT_SECRET=your-client-secret",
            "CLIENT_SECRET=<your client secret>",
            "\"password\": \"Password is required\"",
            "- token: describes who may read this",
            "<Field password={password} />",
            "let kind = Token::StringLiteral;",
            "maxTokens: 1000000000",
            "PASSWORD_MIN_LENGTH=1000000000",
            "password: /^(?=.*[A-Z]).{8,}$/",
        ] {
            assert!(!contains_secret(fine), "{fine}");
        }
        let (_dir, vault) = vault();
        let error = vault
            .add(
                &Scope::Me,
                None,
                "Key",
                "",
                "My key is sk-proj-abcdefghijklmnopqrstuvwx",
                "2026-12-07",
            )
            .unwrap_err();
        assert!(error.to_string().contains("secrets"));
        assert!(!vault.root().join("me").exists());
    }

    #[test]
    fn paths_are_confined_to_the_vault() {
        let (dir, vault) = vault();
        for bad in [
            "../outside",
            "/etc/passwd",
            "me/../../x",
            ".hidden/x",
            "",
            "me/.x",
        ] {
            assert!(vault.read_note(bad).is_err(), "{bad}");
            assert!(vault.remove(bad).is_err(), "{bad}");
        }
        assert!(vault.update("index", None, "x", "2026-12-07").is_err());
        assert!(vault.remove("me/index").is_err());
        std::fs::create_dir_all(vault.root().join("notes")).unwrap();
        let outside = dir.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("x.md"), "secret").unwrap();
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, vault.root().join("notes/link")).unwrap();
            assert!(vault.read_note("notes/link/x").is_err());
        }
        assert_eq!(Scope::parse("../x", None), None);
        assert_eq!(Scope::parse("project", None), None);
        assert_eq!(
            Scope::parse("project", Some(&project())),
            Some(Scope::Project(project()))
        );
    }

    #[test]
    fn apply_and_undo_restore_the_file_and_the_index_line() {
        let (_dir, vault) = vault();
        let project = project();
        let added = vault
            .apply(
                &Change::Add {
                    scope: "project".into(),
                    kind: Some("decision".into()),
                    title: "Package manager".into(),
                    label: "Use pnpm".into(),
                    body: "pnpm only.".into(),
                    related: Vec::new(),
                },
                Some(&project),
                "2026-12-07",
            )
            .unwrap();
        let updated = vault
            .apply(
                &Change::Update {
                    path: format!("[[{}]]", added.path),
                    label: Some("Use pnpm; crates via cargo add".into()),
                    body: "pnpm only.\ncargo add for crates.".into(),
                    related: None,
                },
                Some(&project),
                "2026-12-08",
            )
            .unwrap();
        let index = "mood-code/notes/index.md";
        assert!(
            vault
                .index_text(index)
                .unwrap()
                .contains("crates via cargo add")
        );
        vault.undo(&updated.undo).unwrap();
        assert!(vault.index_text(index).unwrap().contains("]]: Use pnpm\n"));
        assert!(
            vault
                .note_text(&added.path)
                .unwrap()
                .contains("date: 2026-12-07")
        );
        let removed = vault
            .apply(
                &Change::Remove {
                    path: added.path.clone(),
                },
                None,
                "2026-12-08",
            )
            .unwrap();
        assert!(vault.note_text(&added.path).is_none());
        assert_eq!(entry_count(&vault.index_text(index).unwrap()), 0);
        vault.undo(&removed.undo).unwrap();
        assert!(vault.note_text(&added.path).is_some());
        assert_eq!(entry_count(&vault.index_text(index).unwrap()), 1);
        vault.undo(&added.undo).unwrap();
        assert!(vault.note_text(&added.path).is_none());
        assert_eq!(entry_count(&vault.index_text(index).unwrap()), 0);
    }

    #[test]
    fn related_notes_are_one_line_that_updates_keep() {
        let (_dir, vault) = vault();
        for title in ["Tabs", "Spaces", "Quotes"] {
            vault
                .add(&Scope::Me, None, title, "", "Body.", "2026-12-07")
                .unwrap();
        }
        let related = |paths: &[&str]| {
            paths
                .iter()
                .map(|path| path.to_string())
                .collect::<Vec<_>>()
        };
        let added = vault
            .add_linked(
                &Scope::Me,
                None,
                "Style",
                "",
                "Plain.\nRelated: [[me/tabs]]",
                &related(&[
                    "[[me/spaces]]",
                    "me/tabs",
                    "me/gone",
                    "me/index",
                    "/etc/passwd",
                ]),
                "2026-12-07",
            )
            .unwrap();
        let body = |path: &str| shown_body(&vault.note_text(path).unwrap());
        assert_eq!(
            body(&added.path),
            "Plain.\n\nRelated: [[me/tabs]], [[me/spaces]]"
        );
        let update = |body: &str, related: Option<Vec<String>>| Change::Update {
            path: added.path.clone(),
            label: None,
            body: body.into(),
            related,
        };
        vault.apply(&update("New.", None), None, "x").unwrap();
        assert_eq!(
            body(&added.path),
            "New.\n\nRelated: [[me/tabs]], [[me/spaces]]"
        );
        vault
            .apply(&update("New.", Some(Vec::new())), None, "x")
            .unwrap();
        assert_eq!(body(&added.path), "New.");
        let link = Change::Link {
            path: added.path.clone(),
            related: related(&["me/quotes", "me/style"]),
        };
        let linked = vault.apply(&link, None, "x").unwrap();
        assert_eq!(body(&added.path), "New.\n\nRelated: [[me/quotes]]");
        assert!(vault.apply(&link, None, "x").is_err());
        vault.undo(&linked.undo).unwrap();
        assert_eq!(body(&added.path), "New.");
        assert!(
            vault
                .index_text("me/index.md")
                .unwrap()
                .contains("[[me/style]]: Style")
        );
    }

    #[test]
    fn linking_leaves_the_rest_of_the_note_alone() {
        let targets = ["me/b".to_string()];
        assert_eq!(
            link_text("---\nby: user\n---\n# A  \r\n\r\nText.", &targets),
            "---\nby: user\n---\n# A  \r\n\r\nText.\r\n\r\nRelated: [[me/b]]\r\n"
        );
        assert_eq!(
            link_text("X\n\nRelated: [[me/a]]\n\n", &targets),
            "X\n\nRelated: [[me/a]], [[me/b]]\n\n"
        );
        assert_eq!(
            link_text("Related: see the docs\n", &targets),
            "Related: see the docs\n\nRelated: [[me/b]]\n"
        );
    }

    #[test]
    fn linking_again_and_again_keeps_one_line_of_eight() {
        let (_dir, vault) = vault();
        let own = vault
            .add(&Scope::Me, None, "Own", "", "Body.", "2026-12-07")
            .unwrap()
            .path;
        let mut names = vec!["notes/Paris, France".to_string(), "notes/a]]b".to_string()];
        names.extend((0..12).map(|n| format!("notes/n{n}")));
        std::fs::create_dir_all(vault.root().join("notes")).unwrap();
        for name in &names {
            std::fs::write(vault.root().join(format!("{name}.md")), "# N\n").unwrap();
        }
        let link = |name: &str| vault.link_agents_note(&own, &[name.to_string()]);
        let linked = names.iter().filter(|name| link(name).is_ok()).count();
        assert_eq!(linked, RELATED_LINE_CAP);
        assert!(link(&names[0]).is_err());
        assert!(
            link("notes/n11")
                .unwrap_err()
                .to_string()
                .contains("8 is the most")
        );
        let body = shown_body(&vault.note_text(&own).unwrap());
        assert_eq!(
            body,
            "Body.\n\nRelated: [[notes/Paris, France]], [[notes/n0]], [[notes/n1]], [[notes/n2]], [[notes/n3]], \
             [[notes/n4]], [[notes/n5]], [[notes/n6]]"
        );
        let some = &names[..1];
        assert_eq!(
            link_text("X\n\nRelated: [[me/a|shown]], [[b]]", some),
            "X\n\nRelated: [[me/a|shown]], [[b]], [[notes/Paris, France]]"
        );
    }

    #[test]
    fn search_ranks_matching_notes_and_filters_by_scope() {
        let (_dir, vault) = vault();
        let project = project();
        vault
            .add(
                &Scope::Me,
                Some("preference"),
                "Preferences",
                "How the user likes to work",
                "Prefers pnpm.\nShort answers.",
                "2026-12-07",
            )
            .unwrap();
        vault
            .add(
                &Scope::Project(project.clone()),
                None,
                "Build",
                "Build and check commands",
                "pnpm build, pnpm check-types.",
                "2026-12-07",
            )
            .unwrap();
        SessionMemory::open_in_tests(vault.root(), &["/p/mood-code"]);
        let who = SessionMemory::for_test(vault.root(), None);
        let reach = Reach::load(&vault, &who).unwrap();
        let hits = vault.search("pnpm build", None, &reach, 10);
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].path, "mood-code/notes/2026-12-07-build");
        assert_eq!(hits[0].label, "Build and check commands");
        let hits = vault.search("pnpm", Some("me"), &reach, 10);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].snippet, "Prefers pnpm.");
        assert!(vault.search("kubernetes", None, &reach, 10).is_empty());
        let notes = vault.notes();
        assert_eq!(notes.len(), 2);
        assert!(notes.iter().all(|note| note.file.ends_with(".md")));
    }

    #[test]
    fn a_title_with_no_ascii_letters_still_gets_a_file_name() {
        let (_dir, vault) = vault();
        let added = vault
            .add(&Scope::Me, None, "Товч хариулт", "", "Body.", "2026-12-10")
            .unwrap();
        assert_eq!(added.path, "me/note");
        assert!(
            vault
                .note_text("me/note")
                .unwrap()
                .contains("# Товч хариулт")
        );
        assert!(
            vault
                .add(&Scope::Me, None, " ", "", "Body.", "2026-12-10")
                .is_err()
        );
    }

    #[test]
    fn project_slugs_come_from_the_folder_name() {
        assert_eq!(project().slug, "mood-code");
        assert_eq!(
            ProjectRef::from_path("X", "/a/My App!").unwrap().slug,
            "my-app"
        );
        assert_eq!(ProjectRef::from_path("X", "/a/notes"), None);
        assert_eq!(ProjectRef::from_path("X", "/a/..."), None);
    }

    #[test]
    fn same_named_repos_get_their_own_folders() {
        let (_dir, vault) = vault();
        let first = vault.project("A", "/a/mood-code").unwrap().unwrap();
        let second = vault.project("B", "/b/mood-code/").unwrap().unwrap();
        assert_eq!(first.slug, "mood-code");
        assert_eq!(second.slug, "mood-code-2");
        assert_eq!(
            vault.project("A", "/a/mood-code/").unwrap().unwrap().slug,
            "mood-code"
        );
        assert_eq!(
            vault.project("B", "/b/mood-code").unwrap().unwrap().slug,
            "mood-code-2"
        );
        assert_eq!(vault.project("X", "/a/notes").unwrap(), None);
        let folders = vault.project_folders(&["/b/mood-code".into(), "/c/new".into()]);
        assert_eq!(
            folders.get("/b/mood-code").map(String::as_str),
            Some("mood-code-2")
        );
        assert_eq!(folders.get("/c/new"), None);
    }

    #[test]
    fn an_unreadable_project_map_is_an_error_not_a_reset() {
        let (_dir, vault) = vault();
        std::fs::create_dir_all(vault.root()).unwrap();
        std::fs::write(vault.root().join(PROJECTS_FILE), "{broken").unwrap();
        assert!(vault.project("A", "/a/mood-code").is_err());
    }

    #[test]
    fn only_this_sessions_scopes_parse() {
        assert_eq!(Scope::parse("other-project", Some(&project())), None);
        assert_eq!(Scope::parse("other-project", None), None);
        assert_eq!(
            Scope::parse("mood-code", Some(&project())),
            Some(Scope::Project(project()))
        );
        let (_dir, vault) = vault();
        assert_eq!(vault.existing_project("mood-code"), None);
        vault
            .add(
                &Scope::Project(project()),
                None,
                "Use pnpm",
                "",
                "pnpm.",
                "2026-12-07",
            )
            .unwrap();
        assert_eq!(
            vault
                .existing_project("mood-code")
                .map(|project| project.slug),
            Some("mood-code".into())
        );
        assert_eq!(vault.existing_project("notes"), None);
        assert_eq!(vault.existing_project("../x"), None);
    }

    #[test]
    fn a_note_titled_index_and_one_citing_a_commit_are_saved() {
        let (_dir, vault) = vault();
        let first = vault
            .add(&Scope::Me, None, "Index", "", "Something.", "2026-12-07")
            .unwrap();
        assert_eq!(first.path, "me/index-note");
        assert!(!contains_secret(
            "Reverted to 3f786850e387550fdab836ed7e6dc881de23001b after the bad merge."
        ));
        assert!(contains_secret(
            "3F786850E387550FDAB836ED7E6DC881DE23001B3F786850E387550FDAB836ED7E6DC881DE23001B"
        ));
        assert!(contains_secret(
            "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08"
        ));
    }

    #[cfg(unix)]
    #[test]
    fn index_reads_do_not_follow_links_out_of_the_vault() {
        let (dir, vault) = vault();
        let outside = dir.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("index.md"), "# Out\n\n- [[x]]: leaked\n").unwrap();
        std::fs::create_dir_all(vault.root()).unwrap();
        std::os::unix::fs::symlink(&outside, vault.root().join("me")).unwrap();
        assert_eq!(vault.index_text("me/index.md"), None);
    }

    #[test]
    fn concurrent_writers_keep_every_index_line() {
        let (_dir, vault) = vault();
        let root = vault.root().to_path_buf();
        let writers: Vec<_> = (0..8)
            .map(|n| {
                let root = root.clone();
                std::thread::spawn(move || {
                    Vault::new(root)
                        .add(
                            &Scope::Notes,
                            None,
                            &format!("Note {n}"),
                            "",
                            "Body.",
                            "2026-12-07",
                        )
                        .unwrap()
                })
            })
            .collect();
        let paths: Vec<String> = writers
            .into_iter()
            .map(|writer| writer.join().unwrap().path)
            .collect();
        let index = vault.index_text("notes/index.md").unwrap();
        for path in paths {
            assert!(index.contains(&format!("[[{path}]]")), "{path}\n{index}");
        }
    }
}
