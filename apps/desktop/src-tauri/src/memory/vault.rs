use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};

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

fn project_key(path: &str) -> String {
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
    },
    Update {
        path: String,
        #[serde(default)]
        label: Option<String>,
        body: String,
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

fn front_matter(text: &str) -> Vec<NoteProperty> {
    let Some(rest) = text.strip_prefix("---\n") else {
        return Vec::new();
    };
    let Some(end) = rest.find("\n---") else {
        return Vec::new();
    };
    rest[..end]
        .lines()
        .filter_map(|line| {
            let (key, value) = line.split_once(':')?;
            let key = key.trim();
            (!key.is_empty() && key != "by").then(|| NoteProperty {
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

static SECRET_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    [
        r"sk-(?:ant-|proj-)?[A-Za-z0-9_\-]{20,}",
        r"\bgh[pousr]_[A-Za-z0-9]{30,}",
        r"github_pat_[A-Za-z0-9_]{20,}",
        r"\bA(?:KIA|SIA)[0-9A-Z]{16}\b",
        r"\bxox[abposr]-[A-Za-z0-9-]{10,}",
        r"AIza[0-9A-Za-z_\-]{35}",
        r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
        r"\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]{5,}",
        r#"(?i)\b(?:api[_-]?key|secret|token|passw(?:or)?d|bearer)\b["']?\s*[:=]\s*["']?[^\s"']{8,}"#,
        r"(?i)\bbearer\s+[A-Za-z0-9._\-]{20,}",
    ]
    .iter()
    .filter_map(|pattern| Regex::new(pattern).ok())
    .collect()
});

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
    LazyLock::new(|| Regex::new(r"\b[A-Fa-f0-9]{40,}\b").ok());

// A lowercase 40-character run is a git commit id, which decision notes cite; other long hex runs read as keys.
fn has_hex_key(text: &str) -> bool {
    LONG_HEX.as_ref().is_some_and(|pattern| {
        pattern.find_iter(text).any(|found| {
            let run = found.as_str();
            run.len() != 40 || run.chars().any(|c| c.is_ascii_uppercase())
        })
    })
}

pub fn contains_secret(text: &str) -> bool {
    SECRET_PATTERNS.iter().any(|pattern| pattern.is_match(text))
        || has_hex_key(text)
        || text
            .split(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '`'))
            .any(looks_like_key)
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
    let Some(rest) = text.strip_prefix("---\n") else {
        return text;
    };
    match rest.find("\n---\n") {
        Some(end) => &rest[end + 5..],
        None => text,
    }
}

pub(super) fn front_value(text: &str, key: &str) -> Option<String> {
    let rest = text.strip_prefix("---\n")?;
    let end = rest.find("\n---")?;
    rest[..end].lines().find_map(|line| {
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

pub(super) fn check_safe(texts: &[&str]) -> AppResult<()> {
    if texts.iter().any(|text| contains_secret(text)) {
        return Err(AppError::msg(
            "That looks like it contains a key, token or password; memory never stores secrets",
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
        std::fs::read_to_string(path).ok()
    }

    // Two repos with the same folder name must not share notes, so each project path keeps the folder it first got
    // (`.projects.json`, folder → path); a folder made before the map existed is adopted by the first path asking.
    pub fn project(&self, name: &str, path: &str) -> AppResult<Option<ProjectRef>> {
        let Some(base) = ProjectRef::from_path(name, path) else {
            return Ok(None);
        };
        let key = project_key(path);
        self.locked(|| {
            let file = self.root.join(PROJECTS_FILE);
            let mut map: std::collections::BTreeMap<String, String> = match std::fs::read(&file) {
                Ok(bytes) => serde_json::from_slice(&bytes).map_err(|error| {
                    AppError::msg(format!(
                        "{PROJECTS_FILE} in the memory vault is unreadable: {error}"
                    ))
                })?,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Default::default(),
                Err(error) => return Err(error.into()),
            };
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
            write_atomic(&file, serde_json::to_vec_pretty(&map)?.as_slice())?;
            Ok(Some(ProjectRef {
                slug,
                name: base.name,
            }))
        })
    }

    // Read only: a path that never had a thread has no folder yet.
    pub fn project_folders(&self, paths: &[String]) -> std::collections::HashMap<String, String> {
        let map: std::collections::BTreeMap<String, String> = self
            .read(PROJECTS_FILE)
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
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
        match self.read(rel) {
            Some(text) => Ok(text),
            None => {
                let text = format!("# {title}\n\n");
                self.write(rel, &text)?;
                Ok(text)
            }
        }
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

    pub fn add(
        &self,
        scope: &Scope,
        kind: Option<&str>,
        title: &str,
        label: &str,
        body: &str,
        today: &str,
    ) -> AppResult<Applied> {
        self.locked(|| self.add_unlocked(scope, kind, title, label, body, today))
    }

    fn add_unlocked(
        &self,
        scope: &Scope,
        kind: Option<&str>,
        title: &str,
        label: &str,
        body: &str,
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
        let body = clean_body(body)?;
        check_safe(&[&title, &label, &body])?;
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
        let index_text = self.read(&index).unwrap_or_default();
        let replacing = index_text
            .lines()
            .any(|line| line_target(line) == Some(rel.as_str()));
        if !replacing && entry_count(&index_text) >= INDEX_CAP {
            return Err(AppError::msg(format!(
                "{index} already has {INDEX_CAP} entries; merge or remove old notes first"
            )));
        }
        let file = self.file(&rel)?;
        let previous = std::fs::read_to_string(&file).ok();
        let line = index_line(&rel, &label);
        self.write(
            &format!("{rel}.md"),
            &note_text(scope, kind, today, &title, &body, false),
        )?;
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
            },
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
        self.locked(|| self.update_unlocked(raw, label, body, today))
    }

    fn update_unlocked(
        &self,
        raw: &str,
        label: Option<&str>,
        body: &str,
        today: &str,
    ) -> AppResult<Applied> {
        let rel = self.rel(raw)?;
        let index = self.index_of(&rel)?;
        let file = self.file(&rel)?;
        let previous = std::fs::read_to_string(&file)
            .map_err(|_| AppError::msg(format!("{rel} is not in the memory vault")))?;
        let body = clean_body(body)?;
        let index_text = self.read(&index).unwrap_or_default();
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
        let title = note_title(&previous).unwrap_or_else(|| label.clone());
        let kind = front_value(&previous, "type");
        let scope = scope_of(&rel).ok_or_else(|| AppError::msg("Not a memory note"))?;
        let line = index_line(&rel, &label);
        self.write(
            &format!("{rel}.md"),
            &note_text(
                &scope,
                note_kind(kind.as_deref()),
                today,
                &title,
                &body,
                false,
            ),
        )?;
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
            },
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
        let previous = std::fs::read_to_string(&file)
            .map_err(|_| AppError::msg(format!("{rel} is not in the memory vault")))?;
        let index_text = self.read(&index).unwrap_or_default();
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
            },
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
            } => {
                let scope = Scope::parse(scope, project)
                    .ok_or_else(|| AppError::msg(format!("{scope} is not a memory scope here")))?;
                self.add(&scope, kind.as_deref(), title, label, body, today)
            }
            Change::Update { path, label, body } => self.locked(|| {
                self.refuse_users(path)?;
                self.update_unlocked(path, label.as_deref(), body, today)
            }),
            Change::Remove { path } => self.locked(|| {
                self.refuse_users(path)?;
                self.remove_unlocked(path, false)
            }),
        }
    }

    fn refuse_users(&self, raw: &str) -> AppResult<()> {
        let rel = self.rel(raw)?;
        if self.note_text(&rel).is_some_and(|text| is_users(&text)) {
            return Err(AppError::msg(format!(
                "{rel} was written by the user; the curator leaves it alone"
            )));
        }
        Ok(())
    }

    pub fn undo(&self, undo: &Undo) -> AppResult<()> {
        self.locked(|| {
            self.check_undo_unlocked(undo)?;
            self.undo_unlocked(undo)?;
            self.mark_undone_unlocked(undo)
        })
    }

    pub(super) fn undo_unlocked(&self, undo: &Undo) -> AppResult<()> {
        let rel = self.rel(&undo.path)?;
        let index = self.index_of(&rel)?;
        if index != undo.index {
            return Err(AppError::msg("That undo record does not match the vault"));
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
        let index_text = self.read(&index).unwrap_or_default();
        let (text, _) = set_line(&index_text, &rel, undo.line_before.as_deref());
        if text != index_text {
            self.write(&index, &text)?;
        }
        Ok(())
    }

    // A note a memory server just added, rebuilt from the vault so the chat can offer the same Undo as for the
    // curator. Anything else (an older note, an edited one) gives None.
    pub fn fresh_addition(&self, raw: &str, max_age: std::time::Duration) -> Option<Applied> {
        let rel = self.rel(raw).ok()?;
        let index = self.index_of(&rel).ok()?;
        let modified = std::fs::metadata(self.file(&rel).ok()?)
            .ok()?
            .modified()
            .ok()?;
        if modified.elapsed().ok()? > max_age {
            return None;
        }
        let line = self
            .read(&index)?
            .lines()
            .find(|line| line_target(line) == Some(rel.as_str()))?
            .to_string();
        Some(Applied {
            kind: ChangeKind::Added,
            label: line_label(&line).unwrap_or(&rel).to_string(),
            path: rel.clone(),
            undo: Undo {
                path: rel,
                previous: None,
                index,
                line_before: None,
                line_after: Some(line),
            },
        })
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
        Ok(std::fs::read_to_string(&file)?)
    }

    pub fn notes(&self) -> Vec<NoteEntry> {
        let mut files = Vec::new();
        collect_markdown(&self.root, &self.root, &mut files);
        let mut notes: Vec<NoteEntry> = files
            .into_iter()
            .filter(|rel| !rel.ends_with("/index") && rel != "index")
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
                NoteEntry {
                    file: self
                        .root
                        .join(format!("{rel}.md"))
                        .to_string_lossy()
                        .into_owned(),
                    scope: rel.split('/').next().unwrap_or_default().to_string(),
                    title: note_title(&text)
                        .unwrap_or_else(|| rel.rsplit('/').next().unwrap_or(&rel).to_string()),
                    date: front_value(&text, "date"),
                    body: shown_body(&text),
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

    pub fn search(&self, query: &str, scope: Option<&str>, limit: usize) -> Vec<SearchHit> {
        let terms: Vec<String> = query
            .split_whitespace()
            .map(str::to_lowercase)
            .filter(|term| term.len() > 1)
            .collect();
        let prefix = scope.map(|scope| format!("{}/", scope.trim_matches('/')));
        let mut hits: Vec<(usize, SearchHit)> = self
            .notes()
            .into_iter()
            .filter(|note| {
                prefix
                    .as_ref()
                    .is_none_or(|prefix| note.path.starts_with(prefix.as_str()))
            })
            .filter_map(|note| {
                let text = self.read(&format!("{}.md", note.path))?;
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
        assert!(vault.search("obey", None, 5).is_empty());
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
    fn secrets_are_rejected() {
        for secret in [
            "key sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123",
            "token ghp_abcdefghijklmnopqrstuvwxyz0123456789",
            "AKIAIOSFODNN7EXAMPLE",
            "api_key = 9f8e7d6c5b4a3210",
            "password: hunter2hunter2",
            "-----BEGIN OPENSSH PRIVATE KEY-----",
            "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N",
            "export X=Qm9vT2xhbGFsYTEyMzQ1Njc4OTBhYmNkZWZnaGlq",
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
        let hits = vault.search("pnpm build", None, 10);
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].path, "mood-code/notes/2026-12-07-build");
        assert_eq!(hits[0].label, "Build and check commands");
        let hits = vault.search("pnpm", Some("me"), 10);
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].snippet, "Prefers pnpm.");
        assert!(vault.search("kubernetes", None, 10).is_empty());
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

    #[test]
    fn a_fresh_addition_is_rebuilt_with_its_undo() {
        let (_dir, vault) = vault();
        let added = vault
            .add(
                &Scope::Me,
                None,
                "Short answers",
                "",
                "Keep it short.",
                "2026-12-07",
            )
            .unwrap();
        let rebuilt = vault
            .fresh_addition(&added.path, std::time::Duration::from_secs(60))
            .unwrap();
        assert_eq!(rebuilt, added);
        assert_eq!(
            vault.fresh_addition(&added.path, std::time::Duration::ZERO),
            None
        );
        assert_eq!(
            vault.fresh_addition("me/missing", std::time::Duration::from_secs(60)),
            None
        );
        vault.undo(&rebuilt.undo).unwrap();
        assert_eq!(vault.note_text(&added.path), None);
    }
}
