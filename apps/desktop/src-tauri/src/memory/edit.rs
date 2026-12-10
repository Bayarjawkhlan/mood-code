use serde::Deserialize;

use super::vault::{
    INDEX_CAP, Scope, USER_NOTE_CHAR_CAP, Vault, check_safe, entry_count, front_value, index_line,
    is_users, line_label, line_target, note_kind, note_text, note_title, one_line, scope_of,
    set_line, shown_body, stem_for,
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

const STANDARD_KEYS: [&str; 5] = ["type", "scope", "date", "project", "by"];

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
    let Some(rest) = text.strip_prefix("---\n") else {
        return Vec::new();
    };
    let Some(end) = rest.find("\n---") else {
        return Vec::new();
    };
    let mut kept = Vec::new();
    let mut keeping = false;
    for line in rest[..end].lines() {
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

fn compose(base: String, previous: &str) -> String {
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

    pub fn save_note(&self, raw: &str, input: &NoteInput, today: &str) -> AppResult<String> {
        let rel = self.rel(raw)?;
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
            self.write(&format!("{target}.md"), &text)?;
            if target != rel {
                std::fs::remove_file(self.file(&rel)?)?;
            }
            let lines = replace_line(&index_text, &rel, &index_line(&target, &label));
            self.write(&index, &lines)?;
            Ok(target)
        })
    }

    pub fn move_note(&self, raw: &str, to: &Scope) -> AppResult<String> {
        let rel = self.rel(raw)?;
        self.locked(|| {
            let index = self.index_of(&rel)?;
            let previous = self
                .note_text(&rel)
                .ok_or_else(|| AppError::msg(format!("{rel} is not in the memory vault")))?;
            let from = scope_of(&rel).ok_or_else(|| AppError::msg("Not a memory note"))?;
            if folder_name(&from) == folder_name(to) {
                return Ok(rel);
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
            self.write(&format!("{target}.md"), &text)?;
            std::fs::remove_file(self.file(&rel)?)?;
            let (source, _) = set_line(&index_text, &rel, None);
            self.write(&index, &source)?;
            let (destination, _) =
                set_line(&target_text, &target, Some(&index_line(&target, &label)));
            self.write(&target_index, &destination)?;
            Ok(target)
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
        assert_eq!(saved, "me/coffee-2");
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
            .unwrap();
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
        assert_eq!(same, rel);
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
        let moved = vault.move_note(&added.path, &folder).unwrap();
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
        assert_eq!(vault.move_note(&moved, &folder).unwrap(), moved);
        let back = vault.move_note(&moved, &Scope::Me).unwrap();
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

    #[test]
    fn dated_prefixes_are_recognised() {
        assert_eq!(dated_prefix("2026-12-07-use-pnpm"), "2026-12-07-");
        assert_eq!(dated_prefix("preferences"), "");
        assert_eq!(dated_prefix("2026-12-07"), "");
    }
}
