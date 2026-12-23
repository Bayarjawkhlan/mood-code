use serde::{Deserialize, Serialize};

use super::vault::{
    Applied, ChangeKind, LinkEdit, LoggedEdit, ProjectRef, Undo, Vault, is_soul, mark_of,
};
use crate::error::{AppError, AppResult};

const LOG_FILE: &str = ".changes.json";
const KEEP: usize = 200;
pub(super) const CHANGED_SINCE: &str =
    "The note has changed since, so this can no longer be undone";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Logged {
    id: String,
    at: i64,
    kind: ChangeKind,
    label: String,
    path: String,
    thread_id: Option<String>,
    undo: Undo,
    // What Undo puts back once links in it followed a rename. `undo` stays as saved: the chat line is matched by it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    restore: Option<String>,
    // Undo is offered only while the note still reads exactly like this.
    after: Option<String>,
    undone: bool,
}

impl Logged {
    fn previous(&self) -> Option<&String> {
        self.restore.as_ref().or(self.undo.previous.as_ref())
    }

    fn undoable(&self) -> Undo {
        Undo {
            previous: self.previous().cloned(),
            ..self.undo.clone()
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RecentChange {
    pub id: String,
    pub at: i64,
    pub kind: ChangeKind,
    pub label: String,
    pub path: String,
    pub thread_id: Option<String>,
    pub can_undo: bool,
}

impl Vault {
    // The log is a convenience, so an unreadable one starts over instead of blocking saves.
    fn log(&self) -> Vec<Logged> {
        self.read(LOG_FILE)
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    fn save_log(&self, log: &[Logged]) -> AppResult<()> {
        self.write(LOG_FILE, &serde_json::to_string_pretty(log)?)
    }

    fn can_undo(&self, entry: &Logged) -> bool {
        !entry.undone && self.note_text(&entry.path) == entry.after
    }

    pub fn record(&self, changes: &[Applied], thread_id: Option<&str>, at: i64) -> AppResult<()> {
        if changes.is_empty() {
            return Ok(());
        }
        self.locked(|| {
            let mut log = self.log();
            for change in changes {
                // The memory server logs its own edit first; the app then adds the thread it came from.
                if let Some(logged) = log
                    .iter_mut()
                    .find(|entry| !entry.undone && entry.undo == change.undo)
                {
                    if logged.thread_id.is_none() {
                        logged.thread_id = thread_id.map(str::to_string);
                    }
                    continue;
                }
                log.insert(
                    0,
                    Logged {
                        id: uuid::Uuid::new_v4().to_string(),
                        at,
                        kind: change.kind,
                        label: change.label.clone(),
                        path: change.path.clone(),
                        thread_id: thread_id.map(str::to_string),
                        undo: change.undo.clone(),
                        restore: None,
                        after: change.after.clone(),
                        undone: false,
                    },
                );
            }
            log.truncate(KEEP);
            self.save_log(&log)
        })
    }

    pub fn recent_changes(&self) -> Vec<RecentChange> {
        self.log()
            .into_iter()
            .map(|entry| RecentChange {
                can_undo: self.can_undo(&entry),
                id: entry.id,
                at: entry.at,
                kind: entry.kind,
                label: entry.label,
                path: entry.path,
                thread_id: entry.thread_id,
            })
            .collect()
    }

    // A thread's memory line keeps its Undo for as long as the thread lives, so the log says whether the note still
    // reads as that change left it. A change the log no longer holds has its own mark for that, and one that removed the
    // note passes while the note is gone.
    pub(super) fn undoable_unlocked(&self, undo: &Undo) -> AppResult<Undo> {
        match self.log().iter().find(|entry| &entry.undo == undo) {
            Some(entry) if !self.can_undo(entry) => Err(AppError::msg(CHANGED_SINCE)),
            Some(entry) => Ok(entry.undoable()),
            // A rename checks the text itself.
            None if undo.renamed.is_none()
                && match self.note_text(&self.rel(&undo.path)?) {
                    Some(text) => undo.left.as_ref() != Some(&mark_of(&text)),
                    // Moved or deleted since.
                    None => undo.left.is_some(),
                } =>
            {
                Err(AppError::msg(CHANGED_SINCE))
            }
            None => Ok(undo.clone()),
        }
    }

    pub fn undo_change(&self, id: &str) -> AppResult<Undo> {
        self.locked(|| {
            let entry = self
                .log()
                .into_iter()
                .find(|entry| entry.id == id)
                .ok_or_else(|| AppError::msg("That change is no longer in the list"))?;
            if !self.can_undo(&entry) {
                return Err(AppError::msg(CHANGED_SINCE));
            }
            self.undo_unlocked(&entry.undoable())?;
            self.mark_undone_unlocked(&entry.undo)?;
            Ok(entry.undo)
        })
    }

    // Links that followed a rename are not an edit, so the change before them can still be undone. `relink` takes an
    // entry's id, its note's path and the text its Undo puts back.
    pub(super) fn follow_edits(
        &self,
        edits: &[LinkEdit],
        relink: impl Fn(&str, &str, &str) -> Option<String>,
    ) -> Vec<LoggedEdit> {
        let mut log = self.log();
        let mut logged = Vec::new();
        let mut changed = false;
        for entry in log.iter_mut().filter(|entry| !entry.undone) {
            let edit = edits
                .iter()
                .find(|edit| edit.path == entry.path && entry.after.as_ref() == Some(&edit.before));
            if let Some(edit) = edit {
                entry.after = Some(edit.after.clone());
                changed = true;
            }
            if let Some(before) = entry.previous().cloned()
                && let Some(after) = relink(&entry.id, &entry.path, &before)
            {
                entry.restore = Some(after.clone());
                logged.push(LoggedEdit {
                    id: entry.id.clone(),
                    before,
                    after,
                });
                changed = true;
            }
        }
        if changed && let Err(error) = self.save_log(&log) {
            eprintln!("Could not record memory changes: {error}");
            return Vec::new();
        }
        logged
    }

    pub(super) fn latest_change(&self, raw: &str, since: i64) -> Option<Applied> {
        let rel = self.rel(raw).ok()?;
        let entry = self.log().into_iter().find(|entry| entry.path == rel)?;
        (entry.at >= since && self.can_undo(&entry)).then_some(Applied {
            kind: entry.kind,
            label: entry.label,
            path: entry.path,
            undo: entry.undo,
            after: entry.after,
        })
    }

    pub(super) fn change_id(&self, undo: &Undo) -> Option<String> {
        let entry = self.log().into_iter().find(|entry| &entry.undo == undo)?;
        Some(entry.id)
    }

    // Two threads can update one soul in the same moment, so each finds its own change by id and not by the note.
    pub(super) fn unclaimed_change(&self, id: &str, since: i64) -> Option<Applied> {
        let entry = self.log().into_iter().find(|entry| entry.id == id)?;
        (entry.at >= since && entry.thread_id.is_none()).then_some(Applied {
            kind: entry.kind,
            label: entry.label,
            path: entry.path,
            undo: entry.undo,
            after: entry.after,
        })
    }

    // An undone change counts too: the owner said no to it in that thread.
    pub fn has_soul_change(&self, project: &ProjectRef, thread_id: &str) -> bool {
        self.log().iter().any(|entry| {
            entry.thread_id.as_deref() == Some(thread_id)
                && is_soul(&entry.path)
                && entry.path.split('/').next() == Some(project.slug.as_str())
        })
    }

    pub(super) fn mark_undone_unlocked(&self, undo: &Undo) -> AppResult<()> {
        let mut log = self.log();
        let mut changed = false;
        for entry in log
            .iter_mut()
            .filter(|entry| &entry.undo == undo && !entry.undone)
        {
            entry.undone = true;
            changed = true;
        }
        if changed { self.save_log(&log) } else { Ok(()) }
    }
}

#[cfg(test)]
mod tests {
    use super::super::vault::Scope;
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().join("vault"));
        (dir, vault)
    }

    fn add(vault: &Vault, title: &str) -> Applied {
        vault
            .add(&Scope::Notes, None, title, "", "Body.", "2026-12-10")
            .unwrap()
    }

    #[test]
    fn the_log_survives_a_restart_newest_first() {
        let (_dir, vault) = vault();
        let first = add(&vault, "First");
        vault.record(&[first], Some("thread-1"), 1).unwrap();
        let second = add(&vault, "Second");
        vault.record(&[second], None, 2).unwrap();
        let reopened = Vault::new(vault.root());
        let changes = reopened.recent_changes();
        assert_eq!(changes.len(), 2);
        assert_eq!(changes[0].path, "notes/2026-12-10-second");
        assert_eq!(changes[1].thread_id.as_deref(), Some("thread-1"));
        assert!(changes.iter().all(|change| change.can_undo));
        assert!(
            vault
                .notes()
                .iter()
                .all(|note| !note.path.contains("changes"))
        );
    }

    #[test]
    fn undo_restores_the_note_and_its_index_line_once() {
        let (_dir, vault) = vault();
        let added = add(&vault, "Use pnpm");
        let removed = vault.remove(&added.path).unwrap();
        vault.record(&[removed], Some("t"), 1).unwrap();
        assert_eq!(
            super::super::vault::entry_count(&vault.index_text("notes/index.md").unwrap()),
            0
        );
        let id = vault.recent_changes()[0].id.clone();
        vault.undo_change(&id).unwrap();
        assert!(vault.note_text(&added.path).is_some());
        assert!(
            vault
                .index_text("notes/index.md")
                .unwrap()
                .contains(&format!("[[{}]]", added.path))
        );
        assert!(!vault.recent_changes()[0].can_undo);
        assert!(vault.undo_change(&id).is_err());
        assert!(vault.undo_change("missing").is_err());
    }

    #[test]
    fn undo_is_withdrawn_once_the_note_changes() {
        let (_dir, vault) = vault();
        let added = add(&vault, "Tabs");
        vault.record(std::slice::from_ref(&added), None, 1).unwrap();
        vault
            .save_note(
                &added.path,
                &super::super::edit::NoteInput {
                    title: "Tabs".into(),
                    label: String::new(),
                    body: "Two spaces.".into(),
                },
                "2026-12-10",
            )
            .unwrap();
        let change = &vault.recent_changes()[0];
        assert!(!change.can_undo);
        assert!(vault.undo_change(&change.id).is_err());
        assert!(vault.note_text(&added.path).is_some());
    }

    #[test]
    fn the_thread_lines_undo_is_refused_once_the_note_changes() {
        let (_dir, vault) = vault();
        let added = add(&vault, "Tabs");
        vault
            .record(std::slice::from_ref(&added), Some("t"), 1)
            .unwrap();
        vault
            .save_note(
                &added.path,
                &super::super::edit::NoteInput {
                    title: "Tabs".into(),
                    label: String::new(),
                    body: "Two spaces.".into(),
                },
                "2026-12-10",
            )
            .unwrap();
        assert!(vault.undo(&added.undo).is_err());
        assert!(
            vault
                .note_text(&added.path)
                .unwrap()
                .contains("Two spaces.")
        );
    }

    #[test]
    fn the_thread_lines_undo_marks_the_logged_change() {
        let (_dir, vault) = vault();
        let added = add(&vault, "Short answers");
        vault
            .record(std::slice::from_ref(&added), Some("t"), 1)
            .unwrap();
        vault.undo(&added.undo).unwrap();
        assert!(!vault.recent_changes()[0].can_undo);
        assert!(vault.note_text(&added.path).is_none());
    }

    fn soul(vault: &Vault) -> (ProjectRef, Applied) {
        let project = ProjectRef::from_path("Teka", "/p/teka").unwrap();
        let parts = [("what_it_is".to_string(), "A shop.".to_string())].into();
        let drafted = vault
            .draft_soul(&project, &parts, None, "2026-12-23")
            .unwrap();
        (project, drafted)
    }

    fn rewritten(vault: &Vault, project: &ProjectRef, words: &str) -> Applied {
        let read = super::super::soul::revision(&vault.soul_text(project).unwrap());
        let parts = [("what_it_is".to_string(), words.to_string())].into();
        vault
            .update_soul(project, &parts, "Why", Some(&read), "2026-12-24")
            .unwrap()
    }

    fn from_you(vault: &Vault, project: &ProjectRef, words: &str) {
        let opened = super::super::vault::shown_body(&vault.soul_text(project).unwrap());
        let typed = format!("{opened}\n\n{words}");
        vault
            .save_soul("teka/SOUL", &opened, &typed, "2026-12-24")
            .unwrap();
    }

    #[test]
    fn an_old_undo_never_takes_what_the_owner_wrote_in_a_soul() {
        let (_dir, vault) = vault();
        let (project, _) = soul(&vault);
        let update = rewritten(&vault, &project, "A toy shop.");
        vault
            .record(std::slice::from_ref(&update), Some("t"), 1)
            .unwrap();
        from_you(&vault, &project, "Never name the client.");
        std::fs::write(vault.root().join(LOG_FILE), "[]").unwrap();
        assert!(vault.undo(&update.undo).is_err());
        assert!(
            vault
                .soul_text(&project)
                .unwrap()
                .contains("Never name the client.")
        );

        let file = vault.root().join("teka/SOUL.md");
        let text = std::fs::read_to_string(&file).unwrap();
        std::fs::remove_file(&file).unwrap();
        let trashed = Undo {
            previous: Some(text.clone()),
            line_after: None,
            left: None,
            ..update.undo
        };
        vault.undo(&trashed).unwrap();
        assert_eq!(vault.soul_text(&project).unwrap(), text);
    }

    #[test]
    fn an_undo_without_its_log_entry_only_touches_a_note_nobody_changed() {
        let (_dir, vault) = vault();
        let note = add(&vault, "Tabs");
        let update = vault
            .update(&note.path, None, "Two spaces.", "2026-12-24")
            .unwrap();
        let file = vault.root().join(format!("{}.md", note.path));
        let written = std::fs::read_to_string(&file).unwrap();
        let index = vault.index_text("notes/index.md");

        std::fs::write(&file, "Typed by the owner.").unwrap();
        let from_before = Undo {
            left: None,
            ..update.undo.clone()
        };
        for undo in [&update.undo, &from_before, &note.undo] {
            let refused = vault.undo(undo).unwrap_err();
            assert_eq!(refused.to_string(), CHANGED_SINCE);
        }
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "Typed by the owner."
        );
        assert_eq!(vault.index_text("notes/index.md"), index);

        std::fs::rename(&file, file.with_file_name("moved.md")).unwrap();
        for undo in [&update.undo, &note.undo] {
            assert_eq!(vault.undo(undo).unwrap_err().to_string(), CHANGED_SINCE);
        }
        assert!(!file.exists());

        std::fs::write(&file, written).unwrap();
        vault.undo(&update.undo).unwrap();
        assert!(vault.note_text(&note.path).unwrap().contains("Body."));
        vault.undo(&note.undo).unwrap();
        assert!(vault.note_text(&note.path).is_none());
    }

    #[test]
    fn a_save_between_the_write_and_its_log_entry_closes_the_undo() {
        let (_dir, vault) = vault();
        let (project, _) = soul(&vault);
        let update = rewritten(&vault, &project, "A toy shop.");
        from_you(&vault, &project, "Never name the client.");
        vault
            .record(std::slice::from_ref(&update), Some("t"), 1)
            .unwrap();
        assert!(!vault.recent_changes()[0].can_undo);
        assert!(vault.undo(&update.undo).is_err());

        let note = add(&vault, "Tabs");
        let index = vault.root().join(format!("{}.md", note.path));
        std::fs::write(&index, "Typed in Obsidian.").unwrap();
        vault.record(&[note], None, 2).unwrap();
        assert!(!vault.recent_changes()[0].can_undo);
    }
}
