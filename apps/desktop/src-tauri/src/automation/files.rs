use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use super::events::Automations;
use crate::app::store::user_dir;
use crate::error::{AppError, AppResult, blocking};
use crate::skills::scan::read_meta;
use crate::workspace::fs::write_atomic;
use crate::workspace::projects::is_store_id;

const FILES_EVENT: &str = "schedule-files-changed";
const INSTRUCTIONS: &str = "INSTRUCTIONS.md";
const PROPOSED: &str = "INSTRUCTIONS.proposed.md";
// The improve turn writes here; only a turn that ended well renames it to PROPOSED, so a half-written file never shows.
const DRAFT: &str = "INSTRUCTIONS.draft.md";
const ROLE_FILES: [&str; 2] = ["CLAUDE.md", "AGENTS.md"];
const MAX_SKILL_BYTES: u64 = 1024 * 1024;

const ROLE: &str = "\
# Schedule folder

This folder belongs to a Mood Code schedule. `INSTRUCTIONS.md` is the prompt an agent runs on its own at set times,
in another folder, with no one watching.

An agent here is asked to improve `INSTRUCTIONS.md` from one run's transcript:

- Write the complete proposed instructions to `INSTRUCTIONS.draft.md` and leave `INSTRUCTIONS.md` untouched; the owner
  applies or discards the proposal.
- Keep it a complete, self-contained prompt: what to do, where, what to produce and when to stop.
- Do not create other files in this folder and do not run the instructions yourself.
";

#[derive(Default)]
pub struct ScheduleFolders(Mutex<Option<notify::RecommendedWatcher>>);

fn unavailable<T>(_: T) -> AppError {
    AppError::msg("The automation folders cannot be watched.")
}

fn schedules_root(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(user_dir(app)?.join("schedules"))
}

fn schedule_path(app: &AppHandle, schedule_id: &str) -> AppResult<PathBuf> {
    if !is_store_id(schedule_id) {
        return Err(AppError::msg("Invalid schedule id."));
    }
    Ok(schedules_root(app)?.join(schedule_id))
}

fn schedule_id_of(roots: &[PathBuf], path: &Path) -> Option<String> {
    roots
        .iter()
        .find_map(|root| path.strip_prefix(root).ok())
        .and_then(|rest| rest.components().next())
        .map(|first| first.as_os_str().to_string_lossy().into_owned())
}

// FSEvents reports resolved paths (/private/tmp for /tmp), so both spellings of the root are matched.
fn watch_schedules(app: &AppHandle, folders: &ScheduleFolders, root: &Path) -> AppResult<()> {
    let mut slot = folders.0.lock().map_err(unavailable)?;
    if slot.is_some() {
        return Ok(());
    }
    let roots = vec![root.to_path_buf(), std::fs::canonicalize(root)?];
    let emitter = app.clone();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else { return };
        let mut ids: Vec<String> = event
            .paths
            .iter()
            .filter_map(|path| schedule_id_of(&roots, path))
            .collect();
        ids.sort();
        ids.dedup();
        for id in ids {
            let _ = emitter.emit(FILES_EVENT, id);
        }
    })?;
    watcher.watch(root, RecursiveMode::Recursive)?;
    *slot = Some(watcher);
    Ok(())
}

fn prepare_folder(dir: &Path) -> AppResult<()> {
    std::fs::create_dir_all(dir)?;
    for name in ROLE_FILES {
        let path = dir.join(name);
        if std::fs::read_to_string(&path).ok().as_deref() != Some(ROLE) {
            write_atomic(&path, ROLE.as_bytes())?;
        }
    }
    let instructions = dir.join(INSTRUCTIONS);
    if !instructions.exists() {
        write_atomic(&instructions, b"")?;
    }
    Ok(())
}

#[tauri::command]
pub async fn schedule_dir(
    app: AppHandle,
    state: State<'_, ScheduleFolders>,
    schedule_id: String,
) -> AppResult<String> {
    let dir = schedule_path(&app, &schedule_id)?;
    let prepared = dir.clone();
    blocking(move || prepare_folder(&prepared)).await?;
    watch_schedules(&app, &state, &schedules_root(&app)?)?;
    Ok(dir.to_string_lossy().into_owned())
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduleFiles {
    instructions: String,
    proposed: Option<String>,
}

fn read_optional(path: &Path) -> AppResult<Option<String>> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

#[tauri::command]
pub async fn schedule_files(app: AppHandle, schedule_id: String) -> AppResult<ScheduleFiles> {
    let dir = schedule_path(&app, &schedule_id)?;
    blocking(move || files_in(&dir)).await
}

#[tauri::command]
pub async fn schedule_write_instructions(
    app: AppHandle,
    schedule_id: String,
    text: String,
) -> AppResult<()> {
    let dir = schedule_path(&app, &schedule_id)?;
    blocking(move || {
        std::fs::create_dir_all(&dir)?;
        write_atomic(&dir.join(INSTRUCTIONS), text.as_bytes())
    })
    .await
}

#[tauri::command]
pub async fn schedule_resolve_proposal(
    app: AppHandle,
    schedule_id: String,
    apply: bool,
    shown: Option<ScheduleFiles>,
) -> AppResult<()> {
    let dir = schedule_path(&app, &schedule_id)?;
    blocking(move || resolve_proposal(&dir, apply, shown.as_ref())).await
}

fn files_in(dir: &Path) -> AppResult<ScheduleFiles> {
    Ok(ScheduleFiles {
        instructions: read_optional(&dir.join(INSTRUCTIONS))?.unwrap_or_default(),
        proposed: read_optional(&dir.join(PROPOSED))?,
    })
}

// With `shown`, only while both texts are the ones somebody read.
fn resolve_proposal(dir: &Path, apply: bool, shown: Option<&ScheduleFiles>) -> AppResult<()> {
    if let Some(shown) = shown
        && files_in(dir)? != *shown
    {
        return Err(AppError::msg(
            "The instructions changed in the meantime. Read them again.",
        ));
    }
    let proposed = dir.join(PROPOSED);
    let result = if apply {
        std::fs::rename(&proposed, dir.join(INSTRUCTIONS))
    } else {
        std::fs::remove_file(&proposed)
    };
    match result {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound && !apply => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => {
            Err(AppError::msg("There is no proposal to apply."))
        }
        Err(error) => Err(error.into()),
    }
}

#[tauri::command]
pub async fn schedule_finish_draft(
    app: AppHandle,
    schedule_id: String,
    keep: bool,
) -> AppResult<bool> {
    let dir = schedule_path(&app, &schedule_id)?;
    blocking(move || finish_draft(&dir, keep)).await
}

// True when a kept draft became the proposal.
fn finish_draft(dir: &Path, keep: bool) -> AppResult<bool> {
    let draft = dir.join(DRAFT);
    let result = if keep {
        std::fs::rename(&draft, dir.join(PROPOSED))
    } else {
        std::fs::remove_file(&draft)
    };
    match result {
        Ok(()) => Ok(keep),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

#[tauri::command]
pub async fn schedule_remove(app: AppHandle, schedule_id: String) -> AppResult<()> {
    let dir = schedule_path(&app, &schedule_id)?;
    app.state::<Automations>().forget(&app, &schedule_id)?;
    blocking(move || match std::fs::remove_dir_all(&dir) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    })
    .await
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportableTask {
    folder: String,
    name: String,
    description: String,
    instructions: String,
}

fn parse_skill(folder: &str, text: &str) -> ImportableTask {
    let (meta, body) = read_meta(text);
    let name = meta
        .name
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| folder.to_owned());
    ImportableTask {
        folder: folder.to_owned(),
        name,
        description: meta.description.unwrap_or_default().trim().to_owned(),
        instructions: body.trim().to_owned(),
    }
}

fn list_tasks(root: &Path) -> AppResult<Vec<ImportableTask>> {
    let listing = match std::fs::read_dir(root) {
        Ok(listing) => listing,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.into()),
    };
    let mut tasks: Vec<ImportableTask> = listing
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let skill = entry.path().join("SKILL.md");
            let size = std::fs::metadata(&skill).ok()?.len();
            if size > MAX_SKILL_BYTES {
                return None;
            }
            let text = std::fs::read_to_string(&skill).ok()?;
            Some(parse_skill(&entry.file_name().to_string_lossy(), &text))
        })
        .collect();
    tasks.sort_by_key(|task| task.name.to_lowercase());
    Ok(tasks)
}

#[tauri::command]
pub async fn schedule_import_list(app: AppHandle) -> AppResult<Vec<ImportableTask>> {
    let root = app
        .path()
        .home_dir()?
        .join(".claude")
        .join("scheduled-tasks");
    blocking(move || list_tasks(&root)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skill_front_matter_gives_name_and_description() {
        let text = "---\nname: job-responses\ndescription: \"Answer recruiter mail: draft replies\"\n---\n\n# Steps\n\nRead the inbox.\n";
        assert_eq!(
            parse_skill("job-responses", text),
            ImportableTask {
                folder: "job-responses".into(),
                name: "job-responses".into(),
                description: "Answer recruiter mail: draft replies".into(),
                instructions: "# Steps\n\nRead the inbox.".into(),
            }
        );
    }

    #[test]
    fn skill_without_front_matter_uses_the_folder_name() {
        let task = parse_skill(
            "daily-digest",
            "Summarize the news.\n---\nnot front matter\n",
        );
        assert_eq!(task.name, "daily-digest");
        assert_eq!(task.description, "");
        assert_eq!(
            task.instructions,
            "Summarize the news.\n---\nnot front matter"
        );
    }

    #[test]
    fn skill_with_crlf_and_a_folded_description() {
        let text = "\u{feff}---\r\nname: Weekly report\r\ndescription: >\r\n  Two lines\r\n  folded\r\n---\r\nDo it.\r\n";
        let task = parse_skill("weekly", text);
        assert_eq!(task.name, "Weekly report");
        assert_eq!(task.description, "Two lines folded");
        assert_eq!(task.instructions, "Do it.");
    }

    #[test]
    fn skill_with_an_unquoted_colon_in_the_description() {
        let text = "---\nname: stickman-episode\ndescription: Mondays and Thursdays: start one episode\n---\nGo.";
        let task = parse_skill("stickman-episode", text);
        assert_eq!(task.name, "stickman-episode");
        assert_eq!(task.description, "Mondays and Thursdays: start one episode");
        assert_eq!(task.instructions, "Go.");
    }

    #[test]
    fn unclosed_front_matter_is_kept_as_instructions() {
        let task = parse_skill("broken", "---\nname: x\nno end\n");
        assert_eq!(task.name, "broken");
        assert_eq!(task.instructions, "---\nname: x\nno end");
    }

    #[test]
    fn list_tasks_reads_each_skill_and_ignores_the_rest() {
        let root = tempfile::tempdir().unwrap();
        let make = |folder: &str, text: Option<&str>| {
            let dir = root.path().join(folder);
            std::fs::create_dir_all(&dir).unwrap();
            if let Some(text) = text {
                std::fs::write(dir.join("SKILL.md"), text).unwrap();
            }
        };
        make(
            "b-task",
            Some("---\nname: Beta\ndescription: second\n---\nB"),
        );
        make("a-task", Some("---\nname: alpha\n---\nA"));
        make("empty", None);
        std::fs::write(root.path().join("stray.md"), "x").unwrap();
        let tasks = list_tasks(root.path()).unwrap();
        let names: Vec<&str> = tasks.iter().map(|task| task.name.as_str()).collect();
        assert_eq!(names, ["alpha", "Beta"]);
        assert!(list_tasks(&root.path().join("missing")).unwrap().is_empty());
    }

    #[test]
    fn prepare_folder_writes_role_files_and_keeps_instructions() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("s1");
        prepare_folder(&dir).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("CLAUDE.md")).unwrap(),
            ROLE
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("AGENTS.md")).unwrap(),
            ROLE
        );
        std::fs::write(dir.join(INSTRUCTIONS), "keep me").unwrap();
        prepare_folder(&dir).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join(INSTRUCTIONS)).unwrap(),
            "keep me"
        );
    }

    #[test]
    fn only_apply_replaces_the_instructions() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        std::fs::write(dir.join(INSTRUCTIONS), "old").unwrap();
        std::fs::write(dir.join(PROPOSED), "new").unwrap();
        resolve_proposal(dir, false, None).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join(INSTRUCTIONS)).unwrap(),
            "old"
        );
        assert!(!dir.join(PROPOSED).exists());
        assert!(resolve_proposal(dir, true, None).is_err());
        std::fs::write(dir.join(PROPOSED), "new").unwrap();
        resolve_proposal(dir, true, None).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join(INSTRUCTIONS)).unwrap(),
            "new"
        );
        assert!(!dir.join(PROPOSED).exists());
    }

    #[test]
    fn an_answer_counts_only_for_the_texts_that_were_read() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        std::fs::write(dir.join(INSTRUCTIONS), "old").unwrap();
        std::fs::write(dir.join(PROPOSED), "new").unwrap();
        let shown = files_in(dir).unwrap();
        for (file, text) in [(PROPOSED, "newer"), (INSTRUCTIONS, "edited")] {
            let before = std::fs::read_to_string(dir.join(file)).unwrap();
            std::fs::write(dir.join(file), text).unwrap();
            assert!(resolve_proposal(dir, true, Some(&shown)).is_err());
            assert!(resolve_proposal(dir, false, Some(&shown)).is_err());
            assert_eq!(std::fs::read_to_string(dir.join(file)).unwrap(), text);
            std::fs::write(dir.join(file), before).unwrap();
        }
        resolve_proposal(dir, true, Some(&shown)).unwrap();
        assert_eq!(files_in(dir).unwrap().instructions, "new");
    }

    #[test]
    fn only_a_kept_draft_becomes_the_proposal() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        assert!(!finish_draft(dir, true).unwrap());
        std::fs::write(dir.join(DRAFT), "half").unwrap();
        assert!(!finish_draft(dir, false).unwrap());
        assert!(!dir.join(DRAFT).exists());
        assert!(!dir.join(PROPOSED).exists());
        std::fs::write(dir.join(DRAFT), "whole").unwrap();
        assert!(finish_draft(dir, true).unwrap());
        assert_eq!(
            std::fs::read_to_string(dir.join(PROPOSED)).unwrap(),
            "whole"
        );
        assert!(!dir.join(DRAFT).exists());
    }

    #[test]
    fn schedule_id_of_takes_the_first_folder_under_either_root() {
        let roots = vec![
            PathBuf::from("/tmp/x/schedules"),
            PathBuf::from("/private/tmp/x/schedules"),
        ];
        assert_eq!(
            schedule_id_of(
                &roots,
                Path::new("/private/tmp/x/schedules/abc/INSTRUCTIONS.md")
            ),
            Some("abc".into())
        );
        assert_eq!(schedule_id_of(&roots, Path::new("/elsewhere/abc")), None);
    }
}
