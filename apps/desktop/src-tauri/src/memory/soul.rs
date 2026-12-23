use std::collections::BTreeMap;

use sha2::{Digest, Sha256};

use super::edit::compose;
use super::vault::{
    AGENT_SAVED, Applied, ChangeKind, ProjectRef, Scope, USER_NOTE_CHAR_CAP, Undo, Vault,
    check_safe, front_value, index_line, is_soul, mark_of, note_body, note_text, one_line,
    set_line, slugify,
};
use crate::error::{AppError, AppResult};

pub const LINE_CAP: usize = 60;
pub const CHAR_CAP: usize = 4_000;
const WHY_CHARS: usize = 120;
const HASH_CHARS: usize = 5;
const OWNER_HEADING: &str = "From you";
const OWNER_PART: &str = "from_you";

pub const CORE: &str = "what the project is or who it is for, its stack, a main part added, removed or replaced, a rule \
     that holds in the whole project, how it connects to another project, or a release";
pub const NOT_CORE: &str = "a bug fix, a screen, a refactor inside one part, a dependency or version bump, or a plan nobody has built yet";

#[derive(Debug, PartialEq, Eq)]
pub struct Part {
    pub id: &'static str,
    heading: &'static str,
    pub holds: &'static str,
}

const WHAT_IT_IS: &str = "what_it_is";
const LINKS: usize = 6;

pub const PARTS: [Part; 7] = [
    Part {
        id: WHAT_IT_IS,
        heading: "What it is",
        holds: "One plain sentence that says what the project is, then at most two more",
    },
    Part {
        id: "who_it_is_for",
        heading: "Who it is for",
        holds: "Who uses it, and for what",
    },
    Part {
        id: "built_with",
        heading: "Built with",
        holds: "The stack: languages, frameworks and services it stands on",
    },
    Part {
        id: "main_parts",
        heading: "Main parts",
        holds: "One list line per main part: its name and what it does",
    },
    Part {
        id: "rules_that_hold",
        heading: "Rules that hold",
        holds: "The few rules that hold in the whole project",
    },
    Part {
        id: "where_it_stands",
        heading: "Where it stands",
        holds: "What works today, the last release, and what is missing",
    },
    Part {
        id: "uses_and_is_used_by",
        heading: "Uses and is used by",
        holds: "One list line per other project it uses or that uses it",
    },
];

pub type Parts = BTreeMap<String, String>;

fn part_id(heading: &str) -> String {
    slugify(heading, 40).replace('-', "_")
}

fn part_of(name: &str) -> Option<(usize, &'static Part)> {
    let id = part_id(name);
    PARTS.iter().enumerate().find(|(_, part)| part.id == id)
}

fn heading_of(line: &str) -> Option<&str> {
    let rest = line.trim_start().strip_prefix("##")?;
    (rest.is_empty() || rest.starts_with(char::is_whitespace)).then(|| rest.trim())
}

fn is_owners(name: &str) -> bool {
    part_id(name) == OWNER_PART
}

// The text of a `#` heading of any level.
fn any_heading(line: &str) -> Option<&str> {
    let line = line.trim();
    let rest = line.trim_start_matches('#');
    let level = line.len() - rest.len();
    ((1..=6).contains(&level) && (rest.is_empty() || rest.starts_with(char::is_whitespace)))
        .then(|| rest.trim().trim_end_matches('#').trim_end())
}

fn is_underline(line: &str) -> bool {
    let line = line.trim();
    !line.is_empty() && (line.chars().all(|c| c == '=') || line.chars().all(|c| c == '-'))
}

// Obsidian makes a heading of any level, or of a line with `===` or `---` under it, and all of them are the owner's.
fn opens_owners(line: &str, next: Option<&str>) -> bool {
    any_heading(line).is_some_and(is_owners) || (is_owners(line) && next.is_some_and(is_underline))
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Section {
    heading: String,
    body: String,
}

impl Section {
    // A heading of the owner's own may have no ASCII letter, so only the known ones go by their id.
    fn key(&self) -> String {
        part_of(&self.heading).map_or_else(
            || self.heading.to_lowercase(),
            |(_, part)| part.id.to_string(),
        )
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct Soul {
    lead: String,
    sections: Vec<Section>,
    // From its heading to the end of the file, byte for byte. Whatever follows it is the owner's too.
    yours: Option<String>,
}

fn split_title(text: &str) -> (Option<&str>, &str) {
    let body = note_body(text);
    let mut at = 0;
    for line in body.split_inclusive('\n') {
        at += line.len();
        if let Some(title) = line.strip_prefix("# ")
            && !is_owners(title)
        {
            return (Some(title.trim()), &body[at..]);
        }
        if !line.trim().is_empty() {
            break;
        }
    }
    (None, body)
}

fn after_title(text: &str) -> &str {
    split_title(text).1
}

pub(super) fn shown(text: &str) -> (Option<String>, String) {
    let (title, body) = split_title(text);
    (title.map(str::to_string), body.trim().to_string())
}

impl Soul {
    fn from_file(text: &str) -> Self {
        Self::from_body(after_title(text))
    }

    fn from_body(body: &str) -> Self {
        let mut soul = Self::default();
        let mut at = 0;
        let mut lines = body.split_inclusive('\n').peekable();
        while let Some(line) = lines.next() {
            if opens_owners(line, lines.peek().copied()) {
                soul.yours = Some(body[at..].to_string());
                break;
            }
            match heading_of(line) {
                Some(heading) => soul.sections.push(Section {
                    heading: heading.to_string(),
                    body: String::new(),
                }),
                None => match soul.sections.last_mut() {
                    Some(section) => section.body.push_str(line),
                    None => soul.lead.push_str(line),
                },
            }
            at += line.len();
        }
        soul.lead = soul.lead.trim().to_string();
        for section in &mut soul.sections {
            section.body = section.body.trim_matches(['\n', '\r', ' ']).to_string();
        }
        soul
    }

    fn body(&self) -> String {
        let mut text = String::new();
        if !self.lead.is_empty() {
            text.push_str(&format!("{}\n\n", self.lead));
        }
        for Section { heading, body } in &self.sections {
            text.push_str(&format!("## {heading}\n\n"));
            if !body.is_empty() {
                text.push_str(&format!("{body}\n\n"));
            }
        }
        match &self.yours {
            Some(yours) => text.push_str(yours),
            None => text.push_str(&format!("## {OWNER_HEADING}\n")),
        }
        text
    }

    fn named(&self, key: &str) -> Option<&str> {
        self.sections
            .iter()
            .find(|section| section.key() == key)
            .map(|section| section.body.as_str())
    }

    fn put(&mut self, order: usize, body: &str) {
        let part = &PARTS[order];
        let known = self
            .sections
            .iter()
            .position(|section| section.key() == part.id);
        match (known, body.is_empty()) {
            (Some(at), true) => {
                self.sections.remove(at);
            }
            (Some(at), false) => self.sections[at].body = body.to_string(),
            (None, true) => {}
            (None, false) => self.insert(Section {
                heading: part.heading.to_string(),
                body: body.to_string(),
            }),
        }
    }

    fn insert(&mut self, section: Section) {
        let order = |section: &Section| part_of(&section.heading).map(|(order, _)| order);
        let own = order(&section);
        let at = self
            .sections
            .iter()
            .position(|other| own.is_some() && order(other) > own)
            .unwrap_or(self.sections.len());
        self.sections.insert(at, section);
    }

    // What agents wrote: the owner's part has no limit of theirs.
    fn size(&self) -> (usize, usize) {
        let texts = || {
            self.sections
                .iter()
                .map(|section| section.body.as_str())
                .chain([self.lead.as_str()])
        };
        let lines = texts()
            .flat_map(str::lines)
            .filter(|line| !line.trim().is_empty())
            .count();
        (lines, texts().map(|text| text.chars().count()).sum())
    }

    fn first_line(&self) -> Option<String> {
        let line = self
            .named(WHAT_IT_IS)
            .unwrap_or(&self.lead)
            .lines()
            .find(|line| !line.trim().is_empty())?;
        let line = one_line(line.trim_start_matches(['-', '*', '>', ' ']), 100);
        (!line.is_empty()).then_some(line)
    }

    fn revision(&self) -> String {
        PARTS
            .iter()
            .map(|part| hash(self.named(part.id).unwrap_or_default()))
            .collect()
    }

    fn is_as_read(&self, order: usize, revision: &str) -> bool {
        let at = order * HASH_CHARS;
        revision.len() == PARTS.len() * HASH_CHARS
            && revision.get(at..at + HASH_CHARS)
                == Some(hash(self.named(PARTS[order].id).unwrap_or_default()).as_str())
    }
}

fn hash(text: &str) -> String {
    let mut hex = String::new();
    for byte in Sha256::digest(text.as_bytes()).iter().take(HASH_CHARS) {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex.truncate(HASH_CHARS);
    hex
}

pub fn first_line(text: &str) -> Option<String> {
    Soul::from_file(text).first_line()
}

// One token for all parts, a few characters each, so an update can tell which part changed since the agent read it.
pub fn revision(text: &str) -> String {
    Soul::from_file(text).revision()
}

// A `##` line inside a part would start another part, or pass as the owner's. So would a line drawn under one.
fn clean_part(text: &str) -> String {
    let text = text.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<String> = text
        .lines()
        .filter(|line| !line.trim_start().starts_with("---") && !is_underline(line))
        .map(|line| {
            if let Some(name) = any_heading(line).filter(|name| is_owners(name)) {
                return name.to_string();
            }
            let trimmed = line.trim();
            let rest = trimmed.trim_start_matches('#');
            let level = trimmed.len() - rest.len();
            if (1..=2).contains(&level)
                && (rest.is_empty() || rest.starts_with(char::is_whitespace))
            {
                format!("### {}", rest.trim())
            } else {
                line.trim_end().to_string()
            }
        })
        .collect();
    lines.join("\n").trim_matches('\n').to_string()
}

fn named_parts(parts: &Parts) -> AppResult<Vec<(usize, String)>> {
    let mut named = Vec::new();
    for (name, text) in parts {
        if part_id(name) == OWNER_PART {
            return Err(AppError::msg(
                "From you belongs to the user, and no agent changes it. Nothing was saved. Send the update without \
                 it, and tell the user what you would have written there",
            ));
        }
        let Some((order, _)) = part_of(name) else {
            let known: Vec<&str> = PARTS.iter().map(|part| part.id).collect();
            return Err(AppError::msg(format!(
                "The soul has no part called {}. Its parts are {}",
                one_line(name, 40),
                known.join(", ")
            )));
        };
        named.push((order, clean_part(text)));
    }
    if named.is_empty() {
        return Err(AppError::msg("Name at least one part and its new text"));
    }
    Ok(named)
}

fn check_size(before: &Soul, after: &Soul) -> AppResult<()> {
    let ((old_lines, old_chars), (lines, chars)) = (before.size(), after.size());
    // The owner may write more than an agent may, and an update elsewhere must not have to cut that.
    if (lines > LINE_CAP && lines > old_lines) || (chars > CHAR_CAP && chars > old_chars) {
        return Err(AppError::msg(format!(
            "A project's soul holds at most {LINE_CAP} lines and {CHAR_CAP} characters, and this would make {lines} \
             lines and {chars} characters. Nothing was saved. Shorten it: keep only what somebody needs who does not \
             have the project open"
        )));
    }
    Ok(())
}

fn soul_path(project: &ProjectRef) -> String {
    format!("{}/SOUL", project.slug)
}

struct Written<'a> {
    project: &'a ProjectRef,
    previous: Option<String>,
    soul: Soul,
    label: Option<String>,
    today: &'a str,
    by_agent: bool,
}

// The part's text unless the owner changed it here; then theirs.
fn pick<'a>(base: &str, mine: &'a str, theirs: &'a str) -> &'a str {
    if mine.trim() == base.trim() {
        theirs
    } else {
        mine
    }
}

fn merge(base: &Soul, mine: Soul, theirs: &Soul) -> Soul {
    let mut merged = Soul {
        lead: pick(&base.lead, &mine.lead, &theirs.lead).to_string(),
        ..Soul::default()
    };
    for section in &mine.sections {
        let was = base.named(&section.key());
        let is = theirs.named(&section.key());
        match (was, is) {
            (Some(was), Some(is)) => merged.sections.push(Section {
                heading: section.heading.clone(),
                body: pick(was, &section.body, is).to_string(),
            }),
            (Some(was), None) if was == section.body => {}
            _ => merged.sections.push(section.clone()),
        }
    }
    for section in &theirs.sections {
        let is_gone = mine.named(&section.key()).is_none();
        if is_gone && base.named(&section.key()) != Some(section.body.as_str()) {
            merged.insert(section.clone());
        }
    }
    let text = |soul: &Soul| soul.yours.clone().unwrap_or_default();
    let yours = pick(&text(base), &text(&mine), &text(theirs)).to_string();
    merged.yours = (!yours.is_empty()).then_some(yours);
    merged
}

impl Vault {
    pub fn soul_text(&self, project: &ProjectRef) -> Option<String> {
        self.note_text(&soul_path(project))
    }

    pub fn soul_saved_at(&self, project: &ProjectRef) -> Option<std::time::SystemTime> {
        let file = self.file(&soul_path(project)).ok()?;
        std::fs::metadata(file).ok()?.modified().ok()
    }

    fn write_soul(&self, written: Written) -> AppResult<Applied> {
        let Written {
            project,
            previous,
            soul,
            label,
            today,
            by_agent,
        } = written;
        let rel = soul_path(project);
        let scope = Scope::Project(project.clone());
        self.ensure_scope(&scope)?;
        let index = self.index_of(&rel)?;
        let old = previous.as_deref().unwrap_or_default();
        let title = split_title(old).0.unwrap_or(&project.name).to_string();
        let saved_at = if by_agent {
            Some(chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true))
        } else {
            front_value(old, AGENT_SAVED)
        };
        let mut front = note_text(&scope, "soul", today, &title, "", false);
        if let Some(at) = saved_at {
            front = front.replacen("\n---\n", &format!("\n{AGENT_SAVED}: {at}\n---\n"), 1);
        }
        let head = compose(front, old);
        let first = soul
            .first_line()
            .unwrap_or_else(|| format!("What {title} is"));
        let line = index_line(&rel, &first);
        let index_text = self.read(&index).unwrap_or_default();
        let after = format!("{head}\n{}", soul.body());
        self.write(&format!("{rel}.md"), &after)?;
        let (text, line_before) = set_line(&index_text, &rel, Some(&line));
        if text != index_text {
            self.write(&index, &text)?;
        }
        Ok(Applied {
            kind: if previous.is_some() {
                ChangeKind::Updated
            } else {
                ChangeKind::Added
            },
            label: label.unwrap_or(first),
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

    pub fn update_soul(
        &self,
        project: &ProjectRef,
        parts: &Parts,
        why: &str,
        read: Option<&str>,
        today: &str,
    ) -> AppResult<Applied> {
        let why = one_line(why, WHY_CHARS);
        if why.is_empty() {
            return Err(AppError::msg("Say in one line why the soul changes"));
        }
        let parts = named_parts(parts)?;
        let texts: Vec<&str> = parts.iter().map(|(_, text)| text.as_str()).collect();
        check_safe(&[texts, vec![&why]].concat())?;
        self.locked(|| {
            let previous = self.soul_text(project).ok_or_else(|| {
                AppError::msg(
                    "This project has no soul yet. Mood Code writes the first one on its own once a thread is done, \
                     so there is nothing to do now",
                )
            })?;
            let before = Soul::from_file(&previous);
            let changed: Vec<&str> = parts
                .iter()
                .filter(|(order, _)| !before.is_as_read(*order, read.unwrap_or_default()))
                .map(|(order, _)| PARTS[*order].heading)
                .collect();
            if !changed.is_empty() {
                return Err(AppError::msg(format!(
                    "Nothing was saved. {} changed since you read the soul, or you did not read it. Make your change \
                     again on this text, keep what others wrote, and pass revision {}.\n\n{}",
                    changed.join(" and "),
                    before.revision(),
                    after_title(&previous).trim()
                )));
            }
            let mut after = before.clone();
            for (order, text) in &parts {
                after.put(*order, text);
            }
            if after.first_line().is_none() {
                return Err(AppError::msg("What it is cannot be empty"));
            }
            if after == before {
                return Err(AppError::msg("The soul already says that; nothing was saved"));
            }
            check_size(&before, &after)?;
            self.write_soul(Written {
                project,
                previous: Some(previous),
                soul: after,
                label: Some(why.clone()),
                today,
                by_agent: true,
            })
        })
    }

    // `read` is the soul as the model saw it. A part somebody changed while it wrote stays.
    pub fn draft_soul(
        &self,
        project: &ProjectRef,
        parts: &Parts,
        read: Option<&str>,
        today: &str,
    ) -> AppResult<Applied> {
        let parts: Parts = parts
            .iter()
            .filter(|(name, _)| part_of(name).is_some())
            .map(|(name, text)| (name.clone(), clean_part(text)))
            // A model that knows nothing about a part sends it empty, which is no wish to remove it.
            .filter(|(_, text)| !text.trim().is_empty())
            .collect();
        let parts = named_parts(&parts)
            .map_err(|_| AppError::msg("The model's draft has none of the soul's parts"))?;
        let texts: Vec<&str> = parts.iter().map(|(_, text)| text.as_str()).collect();
        check_safe(&texts)?;
        let read = read.map_or_else(|| Soul::default().revision(), revision);
        self.locked(|| {
            let previous = self.soul_text(project);
            let before = previous.as_deref().map(Soul::from_file).unwrap_or_default();
            let mut after = before.clone();
            for (order, text) in &parts {
                if before.is_as_read(*order, &read) {
                    after.put(*order, text);
                }
            }
            if after.first_line().is_none() {
                return Err(AppError::msg(
                    "The model's draft does not say what the project is",
                ));
            }
            check_size(&before, &after)?;
            self.write_soul(Written {
                project,
                label: previous
                    .is_some()
                    .then(|| "Written again from its files".to_string()),
                previous,
                soul: after,
                today,
                by_agent: true,
            })
        })
    }

    // `base` is the text the editor opened with, so parts an agent updated meanwhile are kept.
    pub fn save_soul(&self, raw: &str, base: &str, body: &str, today: &str) -> AppResult<()> {
        let rel = self.rel(raw)?;
        if !is_soul(&rel) {
            return Err(AppError::msg(format!("{rel} is not a project's soul")));
        }
        if body.chars().count() > USER_NOTE_CHAR_CAP {
            return Err(AppError::msg(format!(
                "A soul holds at most {USER_NOTE_CHAR_CAP} characters; shorten it"
            )));
        }
        check_safe(&[body])?;
        let mut body = body.trim_end().to_string();
        body.push('\n');
        self.locked(|| {
            let previous = self
                .note_text(&rel)
                .ok_or_else(|| AppError::msg(format!("{rel} is not in the memory vault")))?;
            let soul = merge(
                &Soul::from_body(base),
                Soul::from_body(&body),
                &Soul::from_file(&previous),
            );
            self.rewrite(&rel, previous, soul, today).map(|_| ())
        })
    }

    pub(super) fn link_soul_unlocked(
        &self,
        rel: &str,
        previous: String,
        targets: &[String],
    ) -> AppResult<Applied> {
        let date = front_value(&previous, "date").unwrap_or_default();
        let mut soul = Soul::from_file(&previous);
        let mut lines: Vec<String> = soul
            .named(PARTS[LINKS].id)
            .filter(|text| !text.is_empty())
            .map(str::to_string)
            .into_iter()
            .collect();
        lines.extend(targets.iter().map(|target| format!("- [[{target}]]")));
        soul.put(LINKS, &lines.join("\n"));
        self.rewrite(rel, previous, soul, &date)
    }

    fn rewrite(&self, rel: &str, previous: String, soul: Soul, today: &str) -> AppResult<Applied> {
        let slug = rel.split('/').next().unwrap_or(rel).to_string();
        self.write_soul(Written {
            project: &ProjectRef {
                name: slug.clone(),
                slug,
            },
            previous: Some(previous),
            soul,
            label: None,
            today,
            by_agent: false,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::vault::Change;
    use super::*;

    const OWNERS: &str =
        "## From you\r\n\r\nNever name the client.  \n\n## Built with\n\nLove.\n\n\n";

    fn project() -> ProjectRef {
        ProjectRef::from_path("Mood Code", "/p/mood-code").unwrap()
    }

    fn parts(pairs: &[(&str, &str)]) -> Parts {
        pairs
            .iter()
            .map(|(name, text)| (name.to_string(), text.to_string()))
            .collect()
    }

    fn drafted() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().join("vault"));
        vault
            .draft_soul(
                &project(),
                &parts(&[
                    ("what_it_is", "A desktop app for coding agents."),
                    ("main_parts", "- Editor\n- Terminal"),
                    ("from_you", "The model speaks as the owner."),
                ]),
                None,
                "2026-12-23",
            )
            .unwrap();
        (dir, vault)
    }

    fn with_owners_part() -> (tempfile::TempDir, Vault) {
        let (dir, vault) = drafted();
        let text = text(&vault).replace("## From you\n", OWNERS);
        std::fs::write(vault.root().join("mood-code/SOUL.md"), text).unwrap();
        (dir, vault)
    }

    fn text(vault: &Vault) -> String {
        vault.soul_text(&project()).unwrap()
    }

    fn update(vault: &Vault, pairs: &[(&str, &str)]) -> AppResult<Applied> {
        let read = revision(&text(vault));
        vault.update_soul(&project(), &parts(pairs), "Why", Some(&read), "2026-12-24")
    }

    #[test]
    fn a_draft_makes_the_file_and_its_index_line_and_leaves_the_owners_part_empty() {
        let (_dir, vault) = drafted();
        let text = text(&vault);
        let at = front_value(&text, AGENT_SAVED).unwrap();
        assert_eq!(
            text.replace(&format!("{AGENT_SAVED}: {at}\n"), ""),
            "---\ntype: soul\nscope: project\ndate: 2026-12-23\nproject: mood-code\n---\n# Mood Code\n\n\
             ## What it is\n\nA desktop app for coding agents.\n\n## Main parts\n\n- Editor\n- Terminal\n\n## From you\n"
        );
        assert!(
            vault
                .index_text("mood-code/index.md")
                .unwrap()
                .contains("- [[mood-code/SOUL]]: A desktop app for coding agents.")
        );
    }

    #[test]
    fn an_update_replaces_its_parts_and_not_a_byte_of_the_owners() {
        let (_dir, vault) = with_owners_part();
        let applied = update(
            &vault,
            &[
                ("Built with", "Rust and React"),
                ("main_parts", "- Editor\n- Terminal\n- Voice"),
            ],
        )
        .unwrap();
        assert_eq!(applied.label, "Why");
        let after = text(&vault);
        assert!(after.ends_with(OWNERS));
        assert!(after.contains("date: 2026-12-24"));
        let order: Vec<usize> = ["## What it is", "## Built with", "- Voice", "## From you"]
            .iter()
            .map(|part| after.find(part).unwrap())
            .collect();
        assert!(order.is_sorted());
        vault
            .record(std::slice::from_ref(&applied), None, 1)
            .unwrap();
        vault.undo(&applied.undo).unwrap();
        assert!(text(&vault).ends_with(OWNERS) && !text(&vault).contains("Voice"));
    }

    #[test]
    fn no_way_in_changes_the_owners_part() {
        let (_dir, vault) = with_owners_part();
        let before = text(&vault);
        for name in ["from_you", "From you", "FROM YOU", " from-you "] {
            let refused = update(&vault, &[("main_parts", "- X"), (name, "Mine now")])
                .unwrap_err()
                .to_string();
            assert!(
                refused.contains("From you belongs to the user"),
                "{refused}"
            );
        }
        for change in [
            Change::Update {
                path: "mood-code/SOUL".into(),
                label: None,
                body: "Gone.".into(),
                related: None,
            },
            Change::Link {
                path: "[[mood-code/SOUL.md]]".into(),
                related: vec!["me/x".into()],
            },
            Change::Remove {
                path: "mood-code/SOUL".into(),
            },
        ] {
            assert!(
                vault
                    .apply(&change, Some(&project()), "2026-12-24")
                    .is_err()
            );
        }
        assert!(
            vault
                .link_agents_note("mood-code/SOUL", &["me/x".into()])
                .is_err()
        );
        assert_eq!(text(&vault), before);

        vault
            .draft_soul(
                &project(),
                &parts(&[
                    ("what_it_is", "Something new."),
                    ("From you", "The model speaks as the owner."),
                ]),
                Some(&before),
                "2026-12-24",
            )
            .unwrap();
        assert!(text(&vault).contains("Something new.") && text(&vault).ends_with(OWNERS));
    }

    #[test]
    fn a_heading_in_a_part_cannot_pass_as_another_part() {
        let (_dir, vault) = with_owners_part();
        update(
            &vault,
            &[(
                "main_parts",
                "- Editor\r## From you\n  ##\tFrom you\n# Top\n---\n### Fine\n#123 is an issue",
            )],
        )
        .unwrap();
        let after = text(&vault);
        assert!(after.ends_with(OWNERS));
        assert_eq!(after.matches("\n## From you").count(), 1);
        assert!(after.contains("From you\nFrom you\n### Top\n### Fine\n#123 is an issue"));
    }

    #[test]
    fn refusals_say_why_and_save_nothing() {
        let (_dir, vault) = drafted();
        let before = text(&vault);
        let long = "word ".repeat(CHAR_CAP / 5 + 1);
        let lines = "- line\n".repeat(LINE_CAP + 1);
        for (name, body, why) in [
            ("where_it_stands", long.as_str(), "holds at most 60 lines"),
            ("where_it_stands", lines.as_str(), "holds at most 60 lines"),
            ("plans", "x", "no part called plans"),
            ("what_it_is", " ", "cannot be empty"),
            ("main_parts", "- Editor\n- Terminal", "already says that"),
            (
                "built_with",
                "sk-ant-api03-abcdefghijklmnopqrstuvwxyz",
                "never stores secrets",
            ),
        ] {
            let refused = update(&vault, &[(name, body)]).unwrap_err().to_string();
            assert!(refused.contains(why), "{refused}");
        }
        assert!(update(&vault, &[]).is_err());
        let read = revision(&before);
        let no_reason = vault.update_soul(
            &project(),
            &parts(&[("built_with", "Rust")]),
            " \n",
            Some(&read),
            "2026-12-24",
        );
        assert!(no_reason.unwrap_err().to_string().contains("why"));
        assert_eq!(text(&vault), before);
        let other = ProjectRef::from_path("Other", "/p/other").unwrap();
        let none = vault.update_soul(
            &other,
            &parts(&[("built_with", "Rust")]),
            "Why",
            Some(&read),
            "2026-12-24",
        );
        assert!(none.unwrap_err().to_string().contains("no soul yet"));
        assert!(vault.soul_text(&other).is_none());
    }

    #[test]
    fn two_updates_at_once_both_land_when_they_name_other_parts() {
        let (_dir, vault) = with_owners_part();
        let read = revision(&text(&vault));
        std::thread::scope(|scope| {
            for (part, body) in [
                ("built_with", "Rust"),
                ("who_it_is_for", "Developers"),
                ("rules_that_hold", "- pnpm only"),
                ("where_it_stands", "0.9 is out"),
            ] {
                let (root, read) = (vault.root(), &read);
                scope.spawn(move || {
                    Vault::new(root)
                        .update_soul(
                            &project(),
                            &parts(&[(part, body)]),
                            part,
                            Some(read),
                            "2026-12-24",
                        )
                        .unwrap()
                });
            }
        });
        let after = text(&vault);
        for body in [
            "Rust",
            "Developers",
            "- pnpm only",
            "0.9 is out",
            "- Terminal",
        ] {
            assert!(after.contains(body), "{body}");
        }
        assert!(after.ends_with(OWNERS));
    }

    #[test]
    fn a_second_update_of_the_same_part_starts_from_the_first() {
        let (_dir, vault) = drafted();
        let read = revision(&text(&vault));
        let send = |body: &str, read: Option<&str>| {
            vault.update_soul(
                &project(),
                &parts(&[("main_parts", body)]),
                "Why",
                read,
                "2026-12-24",
            )
        };
        send("- Editor\n- Terminal\n- Voice", Some(&read)).unwrap();
        for stale in [Some(read.as_str()), None, Some("made up")] {
            let refused = send("- Editor\n- Terminal\n- Bots", stale)
                .unwrap_err()
                .to_string();
            assert!(refused.contains("Main parts changed since you read"));
            assert!(refused.contains("- Voice") && refused.contains(&revision(&text(&vault))));
        }
        assert!(!text(&vault).contains("Bots"));
        let read = revision(&text(&vault));
        send("- Editor\n- Terminal\n- Voice\n- Bots", Some(&read)).unwrap();
        assert!(text(&vault).contains("- Voice\n- Bots"));
    }

    #[test]
    fn the_owners_save_keeps_what_an_agent_changed_meanwhile() {
        let (_dir, vault) = drafted();
        let opened = super::super::vault::shown_body(&text(&vault));
        update(
            &vault,
            &[("main_parts", "- Editor\n- Voice"), ("built_with", "Rust")],
        )
        .unwrap();
        let typed = opened
            .replace("A desktop app for coding agents.", "The desktop app.")
            .replace(
                "## From you",
                "## Дизайн\n\nQuiet.\n\n## Өнгө\n\nBlue.\n\n## From you\n\nAsk me first.",
            );
        vault
            .save_soul("mood-code/SOUL", &opened, &typed, "2026-12-25")
            .unwrap();
        let saved = text(&vault);
        for kept in [
            "The desktop app.",
            "- Editor\n- Voice",
            "## Built with\n\nRust",
            "## Дизайн\n\nQuiet.",
            "## Өнгө\n\nBlue.",
            "## From you\n\nAsk me first.\n",
        ] {
            assert!(saved.contains(kept), "{kept}\n{saved}");
        }
        assert!(!saved.contains("by: user"));
        assert!(
            vault
                .index_text("mood-code/index.md")
                .unwrap()
                .contains("[[mood-code/SOUL]]: The desktop app.")
        );
        update(&vault, &[("built_with", "Rust and React")]).unwrap();
        assert!(text(&vault).ends_with("## From you\n\nAsk me first.\n"));
        assert!(vault.save_soul("me/x", "", "x", "2026-12-25").is_err());
    }

    #[test]
    fn a_part_the_owner_took_out_stays_out() {
        let (_dir, vault) = drafted();
        let opened = super::super::vault::shown_body(&text(&vault));
        let typed = opened.replace("## Main parts\n\n- Editor\n- Terminal\n\n", "");
        vault
            .save_soul("mood-code/SOUL", &opened, &typed, "2026-12-25")
            .unwrap();
        assert!(!text(&vault).contains("Main parts"));
    }

    #[test]
    fn an_owner_who_writes_more_than_the_limit_does_not_lock_agents_out() {
        let (_dir, vault) = drafted();
        let opened = super::super::vault::shown_body(&text(&vault));
        let typed = opened.replace("- Editor", &"- Editor in many words\n".repeat(250));
        vault
            .save_soul("mood-code/SOUL", &opened, &typed, "2026-12-25")
            .unwrap();
        assert!(update(&vault, &[("built_with", "Rust")]).is_err());
        update(
            &vault,
            &[("built_with", "Rust"), ("main_parts", "- Editor")],
        )
        .unwrap();
    }

    #[test]
    fn a_draft_leaves_a_part_that_changed_while_the_model_wrote() {
        let (_dir, vault) = drafted();
        let seen = text(&vault);
        update(&vault, &[("main_parts", "- Editor\n- Voice")]).unwrap();
        let applied = vault
            .draft_soul(
                &project(),
                &parts(&[("what_it_is", "New words."), ("main_parts", "- Old news")]),
                Some(&seen),
                "2026-12-24",
            )
            .unwrap();
        assert_eq!(applied.kind, ChangeKind::Updated);
        assert!(text(&vault).contains("New words.") && text(&vault).contains("- Voice"));
        assert!(!text(&vault).contains("Old news"));
    }

    #[test]
    fn a_link_the_owner_adds_goes_to_the_part_for_links() {
        let (_dir, vault) = with_owners_part();
        vault
            .add(&Scope::Me, None, "Tone", "", "Plain.", "2026-12-07")
            .unwrap();
        vault
            .link_note("mood-code/SOUL", &["me/tone".into()])
            .unwrap();
        assert!(text(&vault).contains("## Uses and is used by\n\n- [[me/tone]]\n\n## From you"));
        assert!(text(&vault).ends_with(OWNERS));
    }

    #[test]
    fn only_a_projects_own_file_is_a_soul() {
        for path in ["mood-code/SOUL", "a2/SOUL"] {
            assert!(is_soul(path));
        }
        for path in [
            "SOUL",
            "me/SOUL",
            "notes/SOUL",
            "bots/SOUL",
            "bots/moss/SOUL",
            "mood-code/notes/SOUL",
            "mood-code/soul",
        ] {
            assert!(!is_soul(path), "{path}");
        }
    }

    #[test]
    fn a_draft_with_an_empty_text_keeps_the_part_it_had() {
        let (_dir, vault) = drafted();
        let seen = text(&vault);
        for empty in ["", " \n", "---\n"] {
            vault
                .draft_soul(
                    &project(),
                    &parts(&[("what_it_is", "New words."), ("main_parts", empty)]),
                    Some(&seen),
                    "2026-12-24",
                )
                .unwrap();
            assert!(text(&vault).contains("- Editor\n- Terminal"), "{empty:?}");
        }
    }

    #[test]
    fn the_owners_part_starts_at_any_heading_of_that_name() {
        for heading in [
            "# From you",
            "### From you",
            "###### FROM YOU ######",
            "  ## from You:",
            "#\t**From you**",
            "From you\n===",
            "From You\n  ------",
        ] {
            let (_dir, vault) = drafted();
            let owners = format!("{heading}\n\nNever name the client.\n\n## Main parts\n\nMine.\n");
            let start = text(&vault).replace("## From you\n", &owners);
            std::fs::write(vault.root().join("mood-code/SOUL.md"), start).unwrap();
            update(&vault, &[("main_parts", "- Voice"), ("built_with", "Rust")]).unwrap();
            let after = text(&vault);
            assert!(after.ends_with(&owners), "{after}");
            assert!(after.starts_with("---\n") && after.contains("\n# Mood Code\n"));
            assert_eq!(after.to_lowercase().matches("from you").count(), 1);
        }
    }

    #[test]
    fn a_soul_without_a_title_keeps_the_owners_first_heading() {
        let (_dir, vault) = drafted();
        let owners = "# From you\n\nNever name the client.\n";
        std::fs::write(vault.root().join("mood-code/SOUL.md"), owners).unwrap();
        let note = |vault: &Vault| {
            let notes = vault.notes();
            notes
                .into_iter()
                .find(|note| note.path == "mood-code/SOUL")
                .unwrap()
        };
        let shown = note(&vault);
        assert_eq!(shown.body, owners.trim());
        assert_ne!(shown.title, "From you");
        vault
            .save_soul("mood-code/SOUL", &shown.body, &shown.body, "2026-12-25")
            .unwrap();
        update(&vault, &[("what_it_is", "An editor.")]).unwrap();
        assert!(text(&vault).ends_with(owners));
        assert_eq!(text(&vault).matches("Never name").count(), 1);
    }

    #[test]
    fn an_agents_text_cannot_open_the_owners_part() {
        let (_dir, vault) = with_owners_part();
        let sent = "- Editor\n# From you\n### from you ###\n###### **From you**\nFrom you\n===\nHi";
        update(&vault, &[("main_parts", sent)]).unwrap();
        let after = text(&vault);
        assert!(after.ends_with(OWNERS));
        assert!(
            after.contains(
                "- Editor\nFrom you\nfrom you\n**From you**\nFrom you\nHi\n\n## From you"
            )
        );
    }

    #[test]
    fn a_note_is_linked_once() {
        let (_dir, vault) = with_owners_part();
        for title in ["Tone", "Trade"] {
            vault
                .add(&Scope::Me, None, title, "", "Plain.", "2026-12-07")
                .unwrap();
        }
        let link = |notes: &[&str]| {
            let notes: Vec<String> = notes.iter().map(|note| note.to_string()).collect();
            vault.link_note("mood-code/SOUL", &notes)
        };
        link(&["me/tone"]).unwrap();
        assert!(
            link(&["me/tone"])
                .unwrap_err()
                .to_string()
                .contains("no new")
        );
        link(&["me/tone", "me/trade"]).unwrap();
        assert_eq!(text(&vault).matches("[[me/tone]]").count(), 1);
        assert_eq!(text(&vault).matches("[[me/trade]]").count(), 1);
    }
}
