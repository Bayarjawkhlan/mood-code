use std::collections::HashMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, RunEvent, Runtime, State, WebviewWindow};

use super::fs::write_atomic;
use super::text::{Format, version_of};
use crate::app::store::data_dir;
use crate::error::{AppError, AppResult, blocking};

const SESSION_FILE: &str = "session.json";
const DRAFT_ENDING: &str = "draft.json";
// A window whose drafts pass these asks before it closes, since its text would not come back.
const MAX_DRAFT_BYTES: usize = 64 * 1024 * 1024;
const MAX_DRAFTS_BYTES: u64 = 256 * 1024 * 1024;

const FLUSH_TIME: Duration = Duration::from_millis(500);
// A text of 50 MB takes most of a second to write.
const WRITE_TIME: Duration = Duration::from_secs(5);
// `RunEvent::Exit` is too late for this: the main thread has stopped, and on macOS it hands out the clipboard's text.
const DICTATION_TIME: Duration = Duration::from_millis(1500);
const FLUSH_POLL: Duration = Duration::from_millis(10);

// `saved_text` is what the edits started from, left out of big files; `version` is null for a file that was deleted.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    id: String,
    text: String,
    saved_text: Option<String>,
    format: Format,
    saved_format: Format,
    version: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorState {
    session: Option<serde_json::Value>,
    drafts: Vec<Draft>,
}

fn draft_file(folder: &Path, id: &str) -> PathBuf {
    folder.join(format!("{}.{DRAFT_ENDING}", version_of(id.as_bytes())))
}

fn is_draft(path: &Path) -> bool {
    path.file_name()
        .is_some_and(|name| name.to_string_lossy().ends_with(DRAFT_ENDING))
}

fn files_in(folder: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .collect()
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

// A file that cannot be read is left where it is, so its text can still be saved by hand.
fn load(folder: &Path) -> EditorState {
    let files = files_in(folder);
    EditorState {
        session: read_json(&folder.join(SESSION_FILE)),
        drafts: files
            .iter()
            .filter(|path| is_draft(path))
            .filter_map(|path| read_json(path))
            .collect(),
    }
}

fn save_draft(root: &Path, folder: &Path, draft: &Draft) -> AppResult<bool> {
    let bytes = serde_json::to_vec(draft)?;
    let target = draft_file(folder, &draft.id);
    let others: u64 = files_in(root)
        .iter()
        .flat_map(|window| files_in(window))
        .filter(|path| is_draft(path) && *path != target)
        .filter_map(|path| path.metadata().ok())
        .map(|metadata| metadata.len())
        .sum();
    if bytes.len() > MAX_DRAFT_BYTES || others + bytes.len() as u64 > MAX_DRAFTS_BYTES {
        return Ok(false);
    }
    write_private(folder, &target, &bytes)?;
    Ok(true)
}

fn write_private(folder: &Path, path: &Path, bytes: &[u8]) -> AppResult<()> {
    std::fs::create_dir_all(folder)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(folder, std::fs::Permissions::from_mode(0o700))?;
    }
    write_atomic(path, bytes)
}

fn drop_draft(folder: &Path, id: &str) -> AppResult<()> {
    match std::fs::remove_file(draft_file(folder, id)) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error.into()),
        _ => Ok(()),
    }
}

fn root(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(data_dir(app)?.join("editor"))
}

fn window_folder(app: &AppHandle, window: &WebviewWindow) -> AppResult<PathBuf> {
    Ok(root(app)?.join(window.label()))
}

#[tauri::command]
pub async fn editor_state_load(app: AppHandle, window: WebviewWindow) -> AppResult<EditorState> {
    let folder = window_folder(&app, &window)?;
    blocking(move || Ok(load(&folder))).await
}

#[tauri::command]
pub async fn editor_session_save(
    app: AppHandle,
    window: WebviewWindow,
    session: serde_json::Value,
) -> AppResult<()> {
    let folder = window_folder(&app, &window)?;
    blocking(move || {
        write_private(
            &folder,
            &folder.join(SESSION_FILE),
            &serde_json::to_vec(&session)?,
        )
    })
    .await
}

// False when the text is too much to keep, so the window asks before it closes.
#[tauri::command]
pub async fn editor_draft_save(
    app: AppHandle,
    window: WebviewWindow,
    draft: Draft,
) -> AppResult<bool> {
    let (root, folder) = (root(&app)?, window_folder(&app, &window)?);
    blocking(move || save_draft(&root, &folder, &draft)).await
}

#[tauri::command]
pub async fn editor_draft_drop(app: AppHandle, window: WebviewWindow, id: String) -> AppResult<()> {
    let folder = window_folder(&app, &window)?;
    blocking(move || drop_draft(&folder, &id)).await
}

// The saved sessions of the other windows, so the main window can open those again that were open at the end.
#[tauri::command]
pub async fn editor_other_sessions(
    app: AppHandle,
    window: WebviewWindow,
) -> AppResult<Vec<serde_json::Value>> {
    let (root, own) = (root(&app)?, window_folder(&app, &window)?);
    blocking(move || {
        Ok(files_in(&root)
            .iter()
            .filter(|folder| **folder != own)
            .filter_map(|folder| read_json(&folder.join(SESSION_FILE)))
            .collect())
    })
    .await
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Leaving {
    Quit(i32),
    Restart,
}

#[derive(Clone, Copy, Debug)]
struct Answer {
    is_writing: bool,
    unkept: usize,
}

#[derive(Default)]
struct Flush {
    is_running: bool,
    is_done: bool,
    answers: HashMap<String, Answer>,
    asked: Option<Leaving>,
}

#[derive(Default)]
pub struct QuitFlush(Mutex<Flush>);

// A window answers when it begins to write and again when it is through, with the number of files it could not keep.
#[tauri::command]
pub fn editor_flushed(
    window: WebviewWindow,
    flush: State<'_, QuitFlush>,
    is_writing: bool,
    unkept: usize,
) -> AppResult<()> {
    let answer = Answer { is_writing, unkept };
    flush.get().answers.insert(window.label().into(), answer);
    Ok(())
}

// The user has decided about the text that could not be kept, so the quit or restart it held up goes on.
#[tauri::command]
pub async fn editor_leave(app: AppHandle, flush: State<'_, QuitFlush>) -> AppResult<()> {
    let asked = flush.get().asked.take();
    if let Some(leaving) = asked {
        blocking(move || {
            leave(&app, leaving);
            Ok(())
        })
        .await?;
    }
    Ok(())
}

// A window that does not answer cannot hold up a quit; one that is still writing gets longer.
fn is_over(windows: &[String], answers: &HashMap<String, Answer>, waited: Duration) -> bool {
    let is_writing = answers.values().any(|answer| answer.is_writing);
    let has_all = windows.iter().all(|label| answers.contains_key(label));
    if is_writing {
        waited >= WRITE_TIME
    } else {
        has_all || waited >= FLUSH_TIME
    }
}

impl QuitFlush {
    fn get(&self) -> MutexGuard<'_, Flush> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    // The windows write the last typing before the app goes. Answers with a window that has text it could not keep.
    fn run(&self, windows: &[String], ask: impl FnOnce()) -> Option<String> {
        self.get().answers.clear();
        ask();
        let start = Instant::now();
        while !is_over(windows, &self.get().answers, start.elapsed()) {
            std::thread::sleep(FLUSH_POLL);
        }
        let state = self.get();
        let unkept = state.answers.iter().find(|(_, answer)| answer.unkept > 0);
        unkept.map(|(label, _)| label.clone())
    }
}

fn flush_windows<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    let mut windows: Vec<String> = app.webview_windows().into_keys().collect();
    // It has no editor and would never answer.
    windows.retain(|label| label != crate::voice::anywhere::PILL_WINDOW);
    app.state::<QuitFlush>().run(&windows, || {
        let _ = app.emit("editor-flush", ());
    })
}

fn leave<R: Runtime>(app: &AppHandle<R>, leaving: Leaving) {
    let flush = app.state::<QuitFlush>();
    if std::mem::replace(&mut flush.get().is_running, true) {
        return;
    }
    let unkept = flush_windows(app);
    {
        let mut state = flush.get();
        state.is_running = false;
        state.is_done = unkept.is_none();
        state.asked = unkept.is_some().then_some(leaving);
    }
    if let Some(label) = unkept {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        let _ = app.emit_to(label.as_str(), "editor-unkept", ());
        return;
    }
    crate::voice::anywhere::leave(app, DICTATION_TIME);
    match leaving {
        Leaving::Quit(code) => app.exit(code),
        Leaving::Restart => app.request_restart(),
    }
}

// Tauri does not let `ExitRequested` hold up a restart, so the windows write before it is asked for.
pub async fn restart<R: Runtime>(app: AppHandle<R>) -> AppResult<()> {
    blocking(move || {
        leave(&app, Leaving::Restart);
        Ok(())
    })
    .await
}

// The Windows installer ends the app itself, before any event.
pub async fn flush_before_installer<R: Runtime>(app: AppHandle<R>) -> AppResult<()> {
    if !cfg!(windows) {
        return Ok(());
    }
    let flushed = app.clone();
    match blocking(move || Ok(flush_windows(&flushed))).await? {
        None => {
            blocking(move || {
                crate::voice::anywhere::settle(&app, DICTATION_TIME);
                Ok(())
            })
            .await
        }
        Some(_) => Err(AppError::msg(
            "Some unsaved text could not be kept. Save it, then install the update.",
        )),
    }
}

// macOS ends the app without this event when it quits from the Dock, at a logout or at a shutdown.
pub fn on_run_event<R: Runtime>(app: &AppHandle<R>, event: &RunEvent) {
    let RunEvent::ExitRequested {
        api,
        code: Some(code),
        ..
    } = event
    else {
        return;
    };
    if *code == tauri::RESTART_EXIT_CODE || app.state::<QuitFlush>().get().is_done {
        return;
    }
    api.prevent_exit();
    let (app, code) = (app.clone(), *code);
    std::thread::spawn(move || leave(&app, Leaving::Quit(code)));
}

#[cfg(test)]
mod tests {
    use super::super::text::{Encoding, LineEnding};
    use super::*;

    fn draft(id: &str, text: &str) -> Draft {
        let format = Format {
            encoding: Encoding::Utf8,
            line_ending: LineEnding::Lf,
        };
        Draft {
            id: id.into(),
            text: text.into(),
            saved_text: None,
            format,
            saved_format: format,
            version: Some("v".into()),
        }
    }

    #[test]
    fn a_quit_waits_for_windows_that_write_and_not_for_silent_ones() {
        let windows = ["main".to_owned(), "ide-1".to_owned()];
        let answer = |is_writing| Answer {
            is_writing,
            unkept: 0,
        };
        let soon = Duration::from_millis(100);
        let mut answers = HashMap::new();
        assert!(!is_over(&windows, &answers, soon));
        assert!(is_over(&windows, &answers, FLUSH_TIME));
        answers.insert("main".into(), answer(true));
        assert!(!is_over(&windows, &answers, FLUSH_TIME));
        assert!(is_over(&windows, &answers, WRITE_TIME));
        answers.insert("main".into(), answer(false));
        assert!(!is_over(&windows, &answers, soon));
        answers.insert("ide-1".into(), answer(false));
        assert!(is_over(&windows, &answers, soon));
    }

    #[test]
    fn the_flush_ends_after_the_last_text_is_written_and_names_what_is_not_kept() {
        let windows = ["main".to_owned(), "ide-1".to_owned()];
        for unkept in [0, 2] {
            let flush = QuitFlush::default();
            let answer = |label: &str, is_writing, unkept| {
                let answer = Answer { is_writing, unkept };
                flush.get().answers.insert(label.into(), answer);
            };
            let is_written = std::sync::atomic::AtomicBool::new(false);
            std::thread::scope(|scope| {
                let result = flush.run(&windows, || {
                    answer("main", false, 0);
                    answer("ide-1", true, 0);
                    scope.spawn(|| {
                        std::thread::sleep(FLUSH_TIME + Duration::from_millis(100));
                        is_written.store(true, std::sync::atomic::Ordering::SeqCst);
                        answer("ide-1", false, unkept);
                    });
                });
                assert!(is_written.load(std::sync::atomic::Ordering::SeqCst));
                assert_eq!(result, (unkept > 0).then(|| "ide-1".to_owned()));
            });
        }
    }

    #[test]
    fn drafts_come_back_until_they_are_dropped() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("main");
        for draft in [
            draft("/a.ts", "one"),
            draft("diff:/a.ts", "two"),
            draft("/a.ts", "newer"),
        ] {
            assert!(save_draft(root.path(), &folder, &draft).unwrap());
        }
        let mut texts: Vec<String> = load(&folder)
            .drafts
            .into_iter()
            .map(|draft| draft.text)
            .collect();
        texts.sort();
        assert_eq!(texts, ["newer", "two"]);
        drop_draft(&folder, "/a.ts").unwrap();
        drop_draft(&folder, "/a.ts").unwrap();
        assert_eq!(load(&folder).drafts, vec![draft("diff:/a.ts", "two")]);
    }

    #[test]
    fn a_damaged_file_leaves_the_others_readable() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("main");
        save_draft(root.path(), &folder, &draft("/a.ts", "kept")).unwrap();
        let broken = folder.join(format!("x.{DRAFT_ENDING}"));
        std::fs::write(&broken, "{\"id\":").unwrap();
        std::fs::write(folder.join(SESSION_FILE), "not json").unwrap();
        let state = load(&folder);
        assert!(state.session.is_none());
        assert_eq!(state.drafts, vec![draft("/a.ts", "kept")]);
        assert!(broken.exists());
        let nothing = load(&root.path().join("never"));
        assert!(nothing.session.is_none() && nothing.drafts.is_empty());
    }

    #[test]
    fn a_draft_over_the_limit_is_refused_and_keeps_the_last_one() {
        let root = tempfile::tempdir().unwrap();
        let folder = root.path().join("main");
        save_draft(root.path(), &folder, &draft("/a.ts", "small")).unwrap();
        let huge = draft("/a.ts", &"x".repeat(MAX_DRAFT_BYTES));
        assert!(!save_draft(root.path(), &folder, &huge).unwrap());
        assert_eq!(load(&folder).drafts, vec![draft("/a.ts", "small")]);
    }
}
