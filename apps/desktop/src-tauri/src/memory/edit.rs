use serde::{Deserialize, Serialize};

use super::changes::CHANGED_SINCE;
use super::graph::FILE_CAP;
use super::links::{Names, Rename, turn_back};
use super::vault::{
    AGENT_SAVED, INDEX_CAP, LinkEdit, Renamed, Scope, USER_NOTE_CHAR_CAP, Undo, Vault, check_safe,
    entry_count, front_value, index_line, is_soul, is_users, line_label, line_target, note_kind,
    note_text, note_title, one_line, scope_of, set_line, shown_body, split_front, stem_for,
};
use crate::error::{AppError, AppResult};

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum FolderInput {
    Me,
    Notes,
    Project { name: String, path: String },
    // A folder whose project is no longer in the app.
    Folder { slug: String },
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NoteInput {
    pub title: String,
    pub label: String,
    pub body: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SavedNote {
    pub path: String,
    // Set when the note got a new path; its links in other notes followed.
    pub undo: Option<Undo>,
}

struct Relinked {
    text: String,
    links: Vec<LinkEdit>,
    names: (Names, Names),
}

const STANDARD_KEYS: [&str; 6] = ["type", "scope", "date", "project", "by", AGENT_SAVED];

fn dated_prefix(stem: &str) -> &str {
    let bytes = stem.as_bytes();
    let dated = bytes.len() > 11
        && bytes[..10]
            .iter()
            .enumerate()
            .all(|(index, byte)| match index {
                4 | 7 => *byte == b'-',
                _ => byte.is_ascii_digit(),
            })
        && bytes[10] == b'-';
    if dated { &stem[..11] } else { "" }
}

fn user_body(body: &str) -> AppResult<String> {
    let text = body
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .trim_matches('\n')
        .to_string();
    if text.chars().count() > USER_NOTE_CHAR_CAP {
        return Err(AppError::msg(format!(
            "A memory note holds at most {USER_NOTE_CHAR_CAP} characters; shorten it"
        )));
    }
    Ok(text)
}

struct Fields {
    title: String,
    label: String,
    body: String,
}

fn fields(input: &NoteInput) -> AppResult<Fields> {
    let title = one_line(&input.title, 80);
    if title.is_empty() {
        return Err(AppError::msg("The note needs a title"));
    }
    let label = one_line(
        if input.label.trim().is_empty() {
            &title
        } else {
            &input.label
        },
        100,
    );
    let body = user_body(&input.body)?;
    check_safe(&[&title, &label, &body])?;
    Ok(Fields { title, label, body })
}

// Front matter lines Mood Code does not write (Obsidian tags, aliases) are kept, with their indented list items.
fn extra_front(text: &str) -> Vec<&str> {
    let Some((front, _)) = split_front(text) else {
        return Vec::new();
    };
    let mut kept = Vec::new();
    let mut keeping = false;
    for line in front.lines() {
        if line.starts_with([' ', '\t', '-']) {
            if keeping {
                kept.push(line);
            }
            continue;
        }
        let key = line.split(':').next().unwrap_or_default().trim();
        keeping = !key.is_empty() && !STANDARD_KEYS.contains(&key);
        if keeping {
            kept.push(line);
        }
    }
    kept
}

pub(super) fn compose(base: String, previous: &str) -> String {
    let extras = extra_front(previous);
    match base.find("\n---\n") {
        Some(end) if !extras.is_empty() => {
            format!("{}\n{}{}", &base[..end], extras.join("\n"), &base[end..])
        }
        _ => base,
    }
}

fn replace_line(index: &str, old: &str, line: &str) -> String {
    if !index
        .lines()
        .any(|current| line_target(current) == Some(old))
    {
        return set_line(index, line_target(line).unwrap_or(old), Some(line)).0;
    }
    let mut done = false;
    let mut text = index
        .lines()
        .map(|current| {
            if !done && line_target(current) == Some(old) {
                done = true;
                line.to_string()
            } else {
                current.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("\n");
    text.push('\n');
    text
}

struct Renaming<'a> {
    from: &'a str,
    to: &'a str,
    previous: String,
    text: String,
    indexes: Vec<(String, String)>,
}

fn full(index: &str) -> AppError {
    AppError::msg(format!(
        "{index} already has {INDEX_CAP} entries; delete or move a note first"
    ))
}

fn folder_name(scope: &Scope) -> &str {
    match scope {
        Scope::Me => "me",
        Scope::Notes => "notes",
        Scope::Project(project) => &project.slug,
    }
}

// The vault's names before and after a rename, whichever of the two paths exists now.
fn names_around(paths: &[String], from: &str, to: &str) -> (Names, Names) {
    let with = |own: &str| {
        Names::new(
            paths
                .iter()
                .map(String::as_str)
                .filter(|path| *path != from && *path != to)
                .chain([own]),
        )
    };
    (with(from), with(to))
}

impl Vault {
    pub fn folder(&self, input: &FolderInput) -> AppResult<Scope> {
        match input {
            FolderInput::Me => Ok(Scope::Me),
            FolderInput::Notes => Ok(Scope::Notes),
            FolderInput::Project { name, path } => self
                .project(name, path)?
                .map(Scope::Project)
                .ok_or_else(|| AppError::msg("That project cannot have a memory folder")),
            FolderInput::Folder { slug } => self
                .existing_project(slug)
                .map(Scope::Project)
                .ok_or_else(|| AppError::msg(format!("{slug} is not a memory folder"))),
        }
    }

    pub fn create_note(&self, scope: &Scope, input: &NoteInput, today: &str) -> AppResult<String> {
        let Fields { title, label, body } = fields(input)?;
        self.locked(|| {
            let stem = stem_for(&title);
            let rel = match scope {
                Scope::Me => self.free_name("me", &stem),
                _ => self.free_name(&scope.notes_dir(), &format!("{today}-{stem}")),
            };
            let index = self.index_of(&rel)?;
            self.ensure_scope(scope)?;
            let index_text = self.read(&index).unwrap_or_default();
            if entry_count(&index_text) >= INDEX_CAP {
                return Err(full(&index));
            }
            self.write(
                &format!("{rel}.md"),
                &note_text(scope, "fact", today, &title, &body, true),
            )?;
            let (text, _) = set_line(&index_text, &rel, Some(&index_line(&rel, &label)));
            self.write(&index, &text)?;
            Ok(rel)
        })
    }

    // A new title renames the file; a dated note keeps its date in the name.
    fn renamed(&self, rel: &str, title: &str) -> String {
        let Some((dir, stem)) = rel.rsplit_once('/') else {
            return rel.to_string();
        };
        if stem == "overview" {
            return rel.to_string();
        }
        let wanted = format!("{}{}", dated_prefix(stem), stem_for(title));
        self.free_name_for(dir, &wanted, Some(rel))
    }

    // What every other note reads once `from` has become `to`; nothing is written yet.
    fn relink(&self, from: &str, to: &str, text: String, managed: &[&str]) -> Relinked {
        let paths = self.markdown();
        let (before, after) = names_around(&paths, from, to);
        let rename = Rename {
            from,
            to,
            before: &before,
            after: &after,
        };
        let links = paths
            .iter()
            .filter(|path| {
                *path != from && *path != to && !managed.contains(&format!("{path}.md").as_str())
            })
            .filter(|path| {
                std::fs::metadata(self.root().join(format!("{path}.md")))
                    .is_ok_and(|metadata| metadata.len() <= FILE_CAP)
            })
            .filter_map(|path| {
                let before = self.note_text(path)?;
                let after = rename.apply(path, &before)?;
                Some(LinkEdit {
                    path: path.clone(),
                    before,
                    after,
                })
            })
            .collect();
        let text = rename.apply(from, &text).unwrap_or(text);
        Relinked {
            text,
            links,
            names: (before, after),
        }
    }

    // All of the files or none: a failed write puts back the ones already written.
    fn write_together(&self, files: &[(String, &str)]) -> AppResult<()> {
        let mut done: Vec<(&str, Option<String>)> = Vec::new();
        for (path, text) in files {
            let previous = self.read(path);
            if let Err(error) = self.write(path, text) {
                self.put_back(&done);
                return Err(error);
            }
            done.push((path, previous));
        }
        Ok(())
    }

    fn put_back(&self, files: &[(&str, Option<String>)]) {
        for (path, previous) in files.iter().rev() {
            let _ = match previous {
                Some(text) => self.write(path, text),
                None => std::fs::remove_file(self.root().join(path)).map_err(AppError::from),
            };
        }
    }

    fn rename_unlocked(&self, rename: Renaming) -> AppResult<SavedNote> {
        let Renaming {
            from,
            to,
            previous,
            text,
            indexes,
        } = rename;
        let managed: Vec<&str> = indexes.iter().map(|(index, _)| index.as_str()).collect();
        let Relinked {
            text,
            links,
            names: (before, after),
        } = self.relink(from, to, text, &managed);
        let follow = Rename {
            from,
            to,
            before: &before,
            after: &after,
        };
        let mut index_links = Vec::new();
        let indexes: Vec<(String, String)> = indexes
            .into_iter()
            .map(|(index, text)| {
                let own = index.trim_end_matches(".md");
                let Some(after) = follow.apply(own, &text) else {
                    return (index, text);
                };
                index_links.push(LinkEdit {
                    path: own.to_string(),
                    before: text,
                    after: after.clone(),
                });
                (index, after)
            })
            .collect();
        let index = self.index_of(from)?;
        let line_before = self
            .read(&index)
            .unwrap_or_default()
            .lines()
            .find(|line| line_target(line) == Some(from))
            .map(str::to_string);
        let mut files = vec![(format!("{to}.md"), text.as_str())];
        files.extend(
            links
                .iter()
                .map(|edit| (format!("{}.md", edit.path), edit.after.as_str())),
        );
        files.extend(
            indexes
                .iter()
                .map(|(index, text)| (index.clone(), text.as_str())),
        );
        let originals: Vec<(&str, Option<String>)> = files
            .iter()
            .map(|(path, _)| (path.as_str(), self.read(path)))
            .collect();
        self.write_together(&files)?;
        if let Err(error) = std::fs::remove_file(self.file(from)?) {
            self.put_back(&originals);
            return Err(error.into());
        }
        let logged = self.follow_edits(&links, |_, path, text| follow.apply(path, text));
        let indexes = originals
            .iter()
            .skip(1 + links.len())
            .zip(&indexes)
            .map(|((_, before), (index, after))| LinkEdit {
                path: index.trim_end_matches(".md").to_string(),
                before: before.clone().unwrap_or_default(),
                after: after.clone(),
            })
            .collect();
        Ok(SavedNote {
            path: to.to_string(),
            undo: Some(Undo {
                path: from.to_string(),
                previous: Some(previous),
                index,
                line_before,
                line_after: None,
                renamed: Some(Box::new(Renamed {
                    to: to.to_string(),
                    after: text,
                    links,
                    indexes,
                    index_links,
                    logged,
                })),
                left: None,
            }),
        })
    }

    // Only the links the rename changed are turned back. Any other link is the user's, even one that names the renamed
    // note, and a linking note edited since keeps the edit.
    pub(super) fn undo_rename_unlocked(
        &self,
        rel: &str,
        undo: &Undo,
        renamed: &Renamed,
    ) -> AppResult<()> {
        let to = self.rel(&renamed.to)?;
        let to_index = self.index_of(&to)?;
        if self.note_text(&to).as_deref() != Some(renamed.after.as_str()) {
            return Err(AppError::msg(CHANGED_SINCE));
        }
        if to == rel || self.file(rel)?.exists() {
            return Err(AppError::msg(format!("There is already a note at {rel}")));
        }
        let previous = undo.previous.clone().unwrap_or_default();
        let mut indexes = vec![(
            undo.index.clone(),
            self.read(&undo.index).unwrap_or_default(),
        )];
        match (&undo.line_before, to_index == undo.index) {
            (Some(line), true) => indexes[0].1 = replace_line(&indexes[0].1, &to, line),
            (line, same) => {
                indexes[0].1 = set_line(&indexes[0].1, rel, line.as_deref()).0;
                if same {
                    indexes[0].1 = set_line(&indexes[0].1, &to, None).0;
                } else {
                    let text = self.read(&to_index).unwrap_or_default();
                    indexes.push((to_index, set_line(&text, &to, None).0));
                }
            }
        }
        for (index, text) in &mut indexes {
            let own = index.trim_end_matches(".md");
            if let Some(edit) = renamed.index_links.iter().find(|edit| edit.path == own)
                && let Some(turned) = turn_back(&edit.before, &edit.after, text)
            {
                *text = turned;
            }
            if let Some(edit) = renamed.indexes.iter().find(|edit| edit.path == own)
                && self.read(index).as_deref() == Some(edit.after.as_str())
            {
                text.clone_from(&edit.before);
            }
        }
        let mut links = Vec::new();
        for edit in &renamed.links {
            let path = self.rel(&edit.path)?;
            if let Some(before) = self.note_text(&path)
                && let Some(after) = turn_back(&edit.before, &edit.after, &before)
            {
                links.push(LinkEdit {
                    path,
                    before,
                    after,
                });
            }
        }
        let mut files = vec![(format!("{rel}.md"), previous.as_str())];
        files.extend(
            links
                .iter()
                .map(|edit| (format!("{}.md", edit.path), edit.after.as_str())),
        );
        files.extend(
            indexes
                .iter()
                .map(|(index, text)| (index.clone(), text.as_str())),
        );
        self.write_together(&files)?;
        std::fs::remove_file(self.file(&to)?)?;
        self.follow_edits(&links, |id, _, text| {
            let edit = renamed.logged.iter().find(|edit| edit.id == id)?;
            turn_back(&edit.before, &edit.after, text)
        });
        Ok(())
    }

    // For text not saved yet, in an editor open while the rename happened. `at` is the note's path before it.
    pub fn follow_rename(
        &self,
        at: &str,
        from: &str,
        to: &str,
        texts: Vec<String>,
    ) -> AppResult<Vec<String>> {
        let (from, to) = (self.rel(from)?, self.rel(to)?);
        let (before, after) = names_around(&self.markdown(), &from, &to);
        let rename = Rename {
            from: &from,
            to: &to,
            before: &before,
            after: &after,
        };
        Ok(texts
            .into_iter()
            .map(|text| rename.apply(at, &text).unwrap_or(text))
            .collect())
    }

    pub fn save_note(&self, raw: &str, input: &NoteInput, today: &str) -> AppResult<SavedNote> {
        let rel = self.rel(raw)?;
        if is_soul(&rel) {
            return Err(AppError::msg("A project's soul is saved by its parts"));
        }
        let Fields { title, label, body } = fields(input)?;
        self.locked(|| {
            let index = self.index_of(&rel)?;
            let previous = self
                .note_text(&rel)
                .ok_or_else(|| AppError::msg(format!("{rel} is not in the memory vault")))?;
            let scope = scope_of(&rel).ok_or_else(|| AppError::msg("Not a memory note"))?;
            let kind = note_kind(front_value(&previous, "type").as_deref());
            let target = self.renamed(&rel, &title);
            let index_text = self.read(&index).unwrap_or_default();
            let listed = index_text
                .lines()
                .any(|line| line_target(line) == Some(rel.as_str()));
            if !listed && entry_count(&index_text) >= INDEX_CAP {
                return Err(full(&index));
            }
            let text = compose(
                note_text(&scope, kind, today, &title, &body, true),
                &previous,
            );
            let lines = replace_line(&index_text, &rel, &index_line(&target, &label));
            if target != rel {
                return self.rename_unlocked(Renaming {
                    from: &rel,
                    to: &target,
                    previous,
                    text,
                    indexes: vec![(index, lines)],
                });
            }
            self.write(&format!("{rel}.md"), &text)?;
            self.write(&index, &lines)?;
            Ok(SavedNote {
                path: rel.clone(),
                undo: None,
            })
        })
    }

    pub fn move_note(&self, raw: &str, to: &Scope) -> AppResult<SavedNote> {
        let rel = self.rel(raw)?;
        if is_soul(&rel) {
            return Err(AppError::msg("A project's soul stays with its project"));
        }
        self.locked(|| {
            let index = self.index_of(&rel)?;
            let previous = self
                .note_text(&rel)
                .ok_or_else(|| AppError::msg(format!("{rel} is not in the memory vault")))?;
            let from = scope_of(&rel).ok_or_else(|| AppError::msg("Not a memory note"))?;
            if folder_name(&from) == folder_name(to) {
                return Ok(SavedNote {
                    path: rel.clone(),
                    undo: None,
                });
            }
            let stem = rel.rsplit('/').next().unwrap_or(&rel).to_string();
            let target = match to {
                Scope::Me => self.free_name("me", &stem),
                _ => self.free_name(&to.notes_dir(), &stem),
            };
            let target_index = self.index_of(&target)?;
            self.ensure_scope(to)?;
            let target_text = self.read(&target_index).unwrap_or_default();
            if entry_count(&target_text) >= INDEX_CAP {
                return Err(full(&target_index));
            }
            let index_text = self.read(&index).unwrap_or_default();
            let label = index_text
                .lines()
                .find(|line| line_target(line) == Some(rel.as_str()))
                .and_then(line_label)
                .map(str::to_string)
                .or_else(|| note_title(&previous))
                .unwrap_or_else(|| stem.clone());
            let kind = note_kind(front_value(&previous, "type").as_deref());
            let date = front_value(&previous, "date").unwrap_or_default();
            let title = note_title(&previous).unwrap_or_else(|| stem.clone());
            let text = compose(
                note_text(
                    to,
                    kind,
                    &date,
                    &title,
                    &shown_body(&previous),
                    is_users(&previous),
                ),
                &previous,
            );
            let (source, _) = set_line(&index_text, &rel, None);
            let (destination, _) =
                set_line(&target_text, &target, Some(&index_line(&target, &label)));
            self.rename_unlocked(Renaming {
                from: &rel,
                to: &target,
                previous,
                text,
                indexes: vec![(target_index, destination), (index, source)],
            })
        })
    }
}

#[cfg(test)]
mod tests {
    use super::super::vault::{Change, ProjectRef};
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().join("vault"));
        (dir, vault)
    }

    fn input(title: &str, label: &str, body: &str) -> NoteInput {
        NoteInput {
            title: title.into(),
            label: label.into(),
            body: body.into(),
        }
    }

    fn lines_of(vault: &Vault, index: &str) -> Vec<String> {
        vault
            .index_text(index)
            .unwrap_or_default()
            .lines()
            .filter(|line| line_target(line).is_some())
            .map(str::to_string)
            .collect()
    }

    #[test]
    fn a_new_note_is_the_users_and_gets_its_index_line() {
        let (_dir, vault) = vault();
        let rel = vault
            .create_note(
                &Scope::Me,
                &input("Coffee", "How I take coffee", "Black.\n\n---\nNo sugar."),
                "2026-12-10",
            )
            .unwrap();
        assert_eq!(rel, "me/coffee");
        let text = vault.note_text(&rel).unwrap();
        assert!(text.contains("by: user\n"));
        assert!(text.ends_with("# Coffee\n\nBlack.\n\n---\nNo sugar.\n"));
        assert_eq!(
            lines_of(&vault, "me/index.md"),
            ["- [[me/coffee]]: How I take coffee"]
        );
        let note = &vault.notes()[0];
        assert!(note.by_user);
        assert_eq!(note.title, "Coffee");
        assert_eq!(note.body, "Black.\n\n---\nNo sugar.");
        assert!(
            vault
                .create_note(
                    &Scope::Me,
                    &input("Key", "", "sk-ant-api03-abcdefghijklmnopqrstuvwxyz"),
                    "2026-12-10"
                )
                .unwrap_err()
                .to_string()
                .contains("secrets")
        );
        assert!(
            vault
                .create_note(&Scope::Me, &input(" ", "", "x"), "2026-12-10")
                .is_err()
        );
    }

    #[test]
    fn a_note_named_with_a_number_suffix_keeps_its_name_on_save() {
        let (_dir, vault) = vault();
        let first = vault
            .create_note(&Scope::Me, &input("Coffee", "", "Black."), "2026-12-10")
            .unwrap();
        let second = vault
            .create_note(&Scope::Me, &input("Coffee", "", "White."), "2026-12-10")
            .unwrap();
        assert_eq!(
            (first.as_str(), second.as_str()),
            ("me/coffee", "me/coffee-2")
        );
        let saved = vault
            .save_note(&second, &input("Coffee", "", "Flat white."), "2026-12-10")
            .unwrap();
        assert_eq!(saved.path, "me/coffee-2");
        assert!(vault.note_text("me/coffee").unwrap().contains("Black."));
    }

    #[test]
    fn a_new_title_renames_the_note_and_its_line_in_place() {
        let (_dir, vault) = vault();
        let first = vault
            .add(
                &Scope::Notes,
                Some("lesson"),
                "First",
                "",
                "One.",
                "2026-12-01",
            )
            .unwrap();
        vault
            .add(&Scope::Notes, None, "Second", "", "Two.", "2026-12-01")
            .unwrap();
        std::fs::write(
            vault.root().join(format!("{}.md", first.path)),
            "---\ntype: lesson\nscope: notes\ndate: 2026-12-01\ntags:\n  - pnpm\n---\n# First\n\nOne.\n",
        )
        .unwrap();
        let rel = vault
            .save_note(
                &first.path,
                &input("Renamed", "New label", "One, edited."),
                "2026-12-10",
            )
            .unwrap()
            .path;
        assert_eq!(rel, "notes/2026-12-01-renamed");
        assert!(vault.note_text(&first.path).is_none());
        let text = vault.note_text(&rel).unwrap();
        assert!(text.starts_with("---\ntype: lesson\nscope: notes\ndate: 2026-12-10\nby: user\ntags:\n  - pnpm\n---\n# Renamed\n"));
        assert_eq!(
            lines_of(&vault, "notes/index.md"),
            [
                "- [[notes/2026-12-01-renamed]]: New label",
                "- [[notes/2026-12-01-second]]: Second"
            ]
        );
        let same = vault
            .save_note(&rel, &input("Renamed", "", "Again."), "2026-12-10")
            .unwrap();
        assert_eq!((same.path, same.undo), (rel, None));
        assert_eq!(
            lines_of(&vault, "notes/index.md")[0],
            "- [[notes/2026-12-01-renamed]]: Renamed"
        );
    }

    #[test]
    fn moving_a_note_moves_its_index_line() {
        let (_dir, vault) = vault();
        let project = ProjectRef::from_path("Mood Code", "/p/mood-code").unwrap();
        let added = vault
            .add(
                &Scope::Notes,
                None,
                "Use pnpm",
                "Use pnpm, never npm",
                "pnpm.",
                "2026-12-07",
            )
            .unwrap();
        let folder = vault
            .folder(&FolderInput::Project {
                name: "Mood Code".into(),
                path: "/p/mood-code".into(),
            })
            .unwrap();
        assert_eq!(folder, Scope::Project(project));
        let moved = vault.move_note(&added.path, &folder).unwrap().path;
        assert_eq!(moved, "mood-code/notes/2026-12-07-use-pnpm");
        assert!(vault.note_text(&added.path).is_none());
        assert!(lines_of(&vault, "notes/index.md").is_empty());
        assert_eq!(
            lines_of(&vault, "mood-code/notes/index.md"),
            ["- [[mood-code/notes/2026-12-07-use-pnpm]]: Use pnpm, never npm"]
        );
        let text = vault.note_text(&moved).unwrap();
        assert!(text.contains("scope: project\ndate: 2026-12-07\nproject: mood-code\n"));
        assert!(!text.contains("by: user"));
        assert_eq!(vault.move_note(&moved, &folder).unwrap().path, moved);
        let back = vault.move_note(&moved, &Scope::Me).unwrap().path;
        assert_eq!(back, "me/2026-12-07-use-pnpm");
        assert!(vault.note_text(&back).unwrap().contains("scope: me\n"));
        assert!(
            vault
                .folder(&FolderInput::Folder {
                    slug: "gone".into()
                })
                .is_err()
        );
    }

    #[test]
    fn the_curator_leaves_the_users_notes_alone() {
        let (_dir, vault) = vault();
        let project = ProjectRef::from_path("Mood Code", "/p/mood-code").unwrap();
        let rel = vault
            .create_note(&Scope::Me, &input("Coffee", "", "Black."), "2026-12-10")
            .unwrap();
        let update = Change::Update {
            path: rel.clone(),
            label: None,
            body: "Milk.".into(),
            related: None,
        };
        assert!(vault.apply(&update, None, "2026-12-10").is_err());
        let remove = Change::Remove { path: rel.clone() };
        assert!(vault.apply(&remove, None, "2026-12-10").is_err());
        assert!(vault.note_text(&rel).unwrap().contains("Black."));
        let scope = Scope::Project(project);
        std::fs::create_dir_all(vault.root().join("mood-code")).unwrap();
        std::fs::write(
            vault.root().join("mood-code/overview.md"),
            "---\ntype: overview\nby: user\n---\n# Overview\n\nMine.\n",
        )
        .unwrap();
        let added = vault
            .apply(
                &Change::Add {
                    scope: "project".into(),
                    kind: Some("overview".into()),
                    title: "Overview".into(),
                    label: "".into(),
                    body: "The curator's.".into(),
                    related: Vec::new(),
                },
                scope_project(&scope),
                "2026-12-10",
            )
            .unwrap();
        assert_eq!(added.path, "mood-code/notes/2026-12-10-overview");
        assert!(
            vault
                .note_text("mood-code/overview")
                .unwrap()
                .contains("Mine.")
        );
    }

    fn scope_project(scope: &Scope) -> Option<&ProjectRef> {
        match scope {
            Scope::Project(project) => Some(project),
            _ => None,
        }
    }

    fn put(vault: &Vault, path: &str, text: &str) {
        let file = vault.root().join(format!("{path}.md"));
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    const LINKING: &str = "---\naliases: [x]\nby: user\n---\n#  Kept   as is\r\n\n* see [[Notes/2026-12-01-First|the first]],\t[[2026-12-01-first#Part]]\n\
                           and [md](../notes/2026-12-01-first.md) `[[notes/2026-12-01-first]]`   ";

    fn linked_vault() -> (tempfile::TempDir, Vault, String) {
        let (dir, vault) = vault();
        let first = vault
            .add(&Scope::Notes, None, "First", "", "One.", "2026-12-01")
            .unwrap()
            .path;
        vault
            .add(&Scope::Notes, None, "Second", "", "Two.", "2026-12-01")
            .unwrap();
        put(&vault, "me/linking", LINKING);
        put(&vault, "me/other", "# Other\n\n[[me/linking]]\n");
        (dir, vault, first)
    }

    fn all(vault: &Vault) -> Vec<(String, String)> {
        let mut paths = vault.markdown();
        paths.sort();
        paths
            .into_iter()
            .map(|path| (path.clone(), vault.note_text(&path).unwrap()))
            .collect()
    }

    #[test]
    fn a_rename_updates_links_and_undo_restores_every_byte() {
        let (_dir, vault, first) = linked_vault();
        let before = all(&vault);
        let saved = vault
            .save_note(
                &first,
                &input("Renamed", "", "One. [[first]]"),
                "2026-12-10",
            )
            .unwrap();
        assert_eq!(saved.path, "notes/2026-12-01-renamed");
        assert_eq!(
            vault.note_text("me/linking").unwrap(),
            LINKING
                .replace("[[Notes/2026-12-01-First|", "[[notes/2026-12-01-renamed|")
                .replace("[[2026-12-01-first#", "[[2026-12-01-renamed#")
                .replace(
                    "(../notes/2026-12-01-first.md)",
                    "(../notes/2026-12-01-renamed.md)"
                )
        );
        let undo = saved.undo.unwrap();
        let renamed = undo.renamed.as_ref().unwrap();
        assert_eq!(renamed.links.len(), 1);
        let wire: Undo = serde_json::from_str(&serde_json::to_string(&undo).unwrap()).unwrap();
        vault.undo(&wire).unwrap();
        assert_eq!(all(&vault), before);
        assert!(vault.undo(&undo).is_err());
    }

    #[test]
    fn a_move_updates_links_and_undo_restores_both_indexes() {
        let (_dir, vault, first) = linked_vault();
        vault
            .add(&Scope::Me, None, "Taste", "", "Plain.", "2026-12-01")
            .unwrap();
        let before = all(&vault);
        let moved = vault.move_note(&first, &Scope::Me).unwrap();
        assert_eq!(moved.path, "me/2026-12-01-first");
        let text = vault.note_text("me/linking").unwrap();
        assert!(text.contains("[[me/2026-12-01-first|the first]],\t[[2026-12-01-first#Part]]"));
        assert!(text.contains("[md](2026-12-01-first.md) `[[notes/2026-12-01-first]]`   "));
        vault.undo(&moved.undo.unwrap()).unwrap();
        assert_eq!(all(&vault), before);
    }

    #[test]
    fn undoing_a_rename_keeps_later_edits() {
        let (_dir, vault, first) = linked_vault();
        let saved = vault
            .save_note(&first, &input("Renamed", "", "One."), "2026-12-10")
            .unwrap();
        put(
            &vault,
            "me/linking",
            "Edited since. [[notes/2026-12-01-renamed]]\n",
        );
        put(&vault, "me/new", "[[2026-12-01-renamed]]\n");
        let undo = saved.undo.unwrap();
        vault.undo(&undo).unwrap();
        assert_eq!(
            vault.note_text("me/linking").unwrap(),
            "Edited since. [[Notes/2026-12-01-First]]\n"
        );
        assert_eq!(
            vault.note_text("me/new").unwrap(),
            "[[2026-12-01-renamed]]\n"
        );
        let saved = vault
            .save_note(&first, &input("Renamed", "", "One."), "2026-12-10")
            .unwrap();
        put(&vault, &saved.path, "# Renamed\n\nChanged since.\n");
        assert!(vault.undo(&saved.undo.unwrap()).is_err());
        assert!(
            vault
                .note_text(&saved.path)
                .unwrap()
                .contains("Changed since.")
        );
    }

    #[test]
    fn a_rename_keeps_an_agents_change_undoable() {
        let (_dir, vault, first) = linked_vault();
        let added = vault
            .add(
                &Scope::Me,
                None,
                "Agent",
                "",
                &format!("See [[{first}]]."),
                "2026-12-02",
            )
            .unwrap();
        vault.record(std::slice::from_ref(&added), None, 1).unwrap();
        vault
            .save_note(&first, &input("Renamed", "", "One."), "2026-12-10")
            .unwrap();
        assert!(vault.note_text(&added.path).unwrap().contains("-renamed]]"));
        assert!(vault.recent_changes()[0].can_undo);
    }

    #[test]
    fn undoing_a_rename_leaves_links_it_never_changed() {
        let (_dir, vault) = vault();
        let plan = vault
            .create_note(&Scope::Me, &input("Plan", "", "Mine."), "2026-12-10")
            .unwrap();
        let early = "[[roadmap]] [[me/roadmap]]\n";
        put(&vault, "me/early", early);
        put(&vault, "me/both", "[[roadmap]]\n[[plan]]\n");
        put(&vault, "me/edited", "[[roadmap]]\n[[plan]]\n");
        let index = format!(
            "{}\n[[roadmap]] and [[plan]]\n",
            vault.index_text("me/index.md").unwrap()
        );
        put(&vault, "me/index", &index);
        let before = all(&vault);

        let saved = vault
            .save_note(&plan, &input("Roadmap", "", "Mine."), "2026-12-10")
            .unwrap();
        assert_eq!(saved.path, "me/roadmap");
        assert_eq!(vault.note_text("me/early").unwrap(), early);
        assert_eq!(
            vault.note_text("me/both").unwrap(),
            "[[roadmap]]\n[[roadmap]]\n"
        );
        put(&vault, "me/edited", "[[roadmap]] more\n[[roadmap]]\nnew\n");
        vault.undo(&saved.undo.unwrap()).unwrap();
        for (path, text) in before {
            let wanted = match path.as_str() {
                "me/edited" => "[[roadmap]] more\n[[roadmap]]\nnew\n",
                _ => &text,
            };
            assert_eq!(vault.note_text(&path).unwrap(), wanted, "{path}");
        }
    }

    #[test]
    fn an_agents_change_undone_after_a_rename_keeps_the_new_link() {
        let (_dir, vault, first) = linked_vault();
        let add = |title: &str| {
            vault
                .add(
                    &Scope::Me,
                    None,
                    title,
                    "",
                    "See [[2026-12-01-first]].",
                    "2026-12-02",
                )
                .unwrap()
                .path
        };
        let (updated, removed) = (add("Updated"), add("Removed"));
        let changes = [
            vault
                .update(&updated, None, "No link now.", "2026-12-03")
                .unwrap(),
            vault.remove(&removed).unwrap(),
        ];
        vault.record(&changes, Some("t"), 1).unwrap();
        let renamed = vault
            .save_note(&first, &input("Renamed", "", "One."), "2026-12-10")
            .unwrap();
        let has = |path: &str, link: &str| vault.note_text(path).unwrap().contains(link);

        // The chat line still holds the record as it was first saved.
        vault.undo(&changes[0].undo).unwrap();
        assert!(has(&updated, "[[2026-12-01-renamed]]"));

        vault.undo(&renamed.undo.unwrap()).unwrap();
        let id = vault
            .recent_changes()
            .into_iter()
            .find(|change| change.path == removed)
            .unwrap()
            .id;
        assert_eq!(vault.undo_change(&id).unwrap(), changes[1].undo);
        assert!(has(&removed, "[[2026-12-01-first]]"));
    }

    #[test]
    fn unsaved_text_follows_a_rename() {
        let (_dir, vault, first) = linked_vault();
        let saved = vault
            .save_note(&first, &input("Renamed", "", "One."), "2026-12-10")
            .unwrap();
        let follow = |texts: &[&str]| {
            vault
                .follow_rename(
                    "me/linking",
                    &first,
                    &saved.path,
                    texts.iter().map(|text| text.to_string()).collect(),
                )
                .unwrap()
        };
        assert_eq!(
            follow(&["[[2026-12-01-first]] typed", "[[me/other]]"]),
            ["[[2026-12-01-renamed]] typed", "[[me/other]]"]
        );
        assert!(
            vault
                .follow_rename("me/linking", "../x", "me/y", Vec::new())
                .is_err()
        );
    }

    #[test]
    fn a_note_with_windows_line_endings_keeps_its_front_matter() {
        let (_dir, vault, first) = linked_vault();
        let text = "---\r\ntype: lesson\r\nby: user\r\ntags: [a]\r\n---\r\n# Win\r\n\r\n    [[2026-12-01-first]]\r\n\r\n[[2026-12-01-first]]\r\n";
        put(&vault, "me/win", text);
        assert!(
            vault
                .apply(
                    &Change::Remove {
                        path: "me/win".into()
                    },
                    None,
                    ""
                )
                .is_err()
        );
        let note = vault
            .notes()
            .into_iter()
            .find(|note| note.path == "me/win")
            .unwrap();
        assert!(note.by_user && !note.body.contains("lesson"));
        vault
            .save_note(&first, &input("Renamed", "", "One."), "2026-12-10")
            .unwrap();
        assert_eq!(
            vault.note_text("me/win").unwrap(),
            text.replace("\n[[2026-12-01-first", "\n[[2026-12-01-renamed")
        );
        let saved = vault
            .save_note("me/win", &input("Win", "", "x"), "2026-12-10")
            .unwrap();
        assert!(vault.note_text(&saved.path).unwrap().starts_with(
            "---\ntype: lesson\nscope: me\ndate: 2026-12-10\nby: user\ntags: [a]\n---\n"
        ));
    }

    #[cfg(unix)]
    #[test]
    fn a_rename_that_cannot_finish_changes_nothing() {
        use std::os::unix::fs::PermissionsExt;
        let (_dir, vault, first) = linked_vault();
        let before = all(&vault);
        let folder = vault.root().join("me");
        std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o555)).unwrap();
        let failed = vault.save_note(&first, &input("Renamed", "", "One."), "2026-12-10");
        std::fs::set_permissions(&folder, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(failed.is_err());
        assert_eq!(all(&vault), before);
    }

    #[test]
    fn dated_prefixes_are_recognised() {
        assert_eq!(dated_prefix("2026-12-07-use-pnpm"), "2026-12-07-");
        assert_eq!(dated_prefix("preferences"), "");
        assert_eq!(dated_prefix("2026-12-07"), "");
    }
}
