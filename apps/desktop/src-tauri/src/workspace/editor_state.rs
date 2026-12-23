use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, RunEvent, Runtime, State, WebviewWindow};

use super::fs::write_atomic;
use super::text::{Format, version_of};
use crate::app::store::data_dir;
use crate::error::{AppResult, blocking};

const SESSION_FILE: &str = "session.json";
const DRAFT_ENDING: &str = "draft.json";
// A window whose drafts pass these asks before it closes, since its text would not come back.
const MAX_DRAFT_BYTES: usize = 64 * 1024 * 1024;
const MAX_DRAFTS_BYTES: u64 = 256 * 1024 * 1024;

const FLUSH_TIME: Duration = Duration::from_millis(500);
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

#[derive(Default)]
pub struct QuitFlush {
    is_asked: AtomicBool,
    answers: AtomicUsize,
}

#[tauri::command]
pub fn editor_flushed(flush: State<'_, QuitFlush>) -> AppResult<()> {
    flush.answers.fetch_add(1, Ordering::SeqCst);
    Ok(())
}

// The windows write the last second of typing before the app goes; one that does not answer cannot hold up a quit.
pub fn on_run_event<R: Runtime>(app: &AppHandle<R>, event: &RunEvent) {
    let RunEvent::ExitRequested {
        api,
        code: Some(code),
        ..
    } = event
    else {
        return;
    };
    let flush = app.state::<QuitFlush>();
    if *code == tauri::RESTART_EXIT_CODE || flush.is_asked.swap(true, Ordering::SeqCst) {
        return;
    }
    api.prevent_exit();
    let windows = app.webview_windows().len();
    let _ = app.emit("editor-flush", ());
    let (app, code) = (app.clone(), *code);
    std::thread::spawn(move || {
        let until = Instant::now() + FLUSH_TIME;
        while Instant::now() < until
            && app.state::<QuitFlush>().answers.load(Ordering::SeqCst) < windows
        {
            std::thread::sleep(FLUSH_POLL);
        }
        app.exit(code);
    });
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
