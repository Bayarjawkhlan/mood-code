use std::collections::{HashMap, HashSet};
use std::ffi::{OsStr, OsString};
use std::fs::OpenOptions;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use ignore::WalkBuilder;
use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Window, WindowEvent};

use crate::app::store::data_dir;
use crate::error::{AppError, AppResult, blocking};
use crate::system::guarded;

use super::text::{self, Expected, Format, TextFile, Unreadable, WriteOutcome};

pub const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
const MAX_EDITOR_BYTES: u64 = 50 * 1024 * 1024;
const START_BYTES: u64 = 10 * 1024 * 1024;
const MAX_LISTED_FILES: usize = 50_000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    name: String,
    path: String,
    is_dir: bool,
    is_ignored: bool,
}

const HIDDEN_NAMES: [&str; 3] = [".git", ".DS_Store", "Thumbs.db"];

pub fn is_hidden(name: &OsStr) -> bool {
    HIDDEN_NAMES.iter().any(|hidden| name == *hidden)
}

// One watcher per window, keyed by its label: each window watches the project it shows.
#[derive(Default)]
pub struct WatcherState(Mutex<HashMap<String, notify::RecommendedWatcher>>);

// A commit, a checkout or `git add` in a terminal changes these and maybe no file of the project.
fn is_git_state(path: &Path) -> bool {
    [".git/index", ".git/HEAD", ".git/logs/HEAD"]
        .iter()
        .any(|end| path.ends_with(end))
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if let WindowEvent::Destroyed = event
        && let Ok(mut watchers) = window.state::<WatcherState>().0.lock()
    {
        watchers.remove(window.label());
    }
}

fn walker(root: &Path) -> WalkBuilder {
    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .require_git(false)
        .filter_entry(|entry| !is_hidden(entry.file_name()));
    builder
}

fn read_dir_error(root: &Path, error: std::io::Error) -> AppError {
    let path = root.display();
    match error.kind() {
        ErrorKind::NotFound => AppError::msg(format!("Folder not found: {path}")),
        ErrorKind::NotADirectory => AppError::msg(format!("Not a folder: {path}")),
        ErrorKind::PermissionDenied => AppError::msg(format!("No permission to read: {path}")),
        _ => AppError::msg(format!("Could not read {path}: {error}")),
    }
}

// The walker skips ignored entries, so whatever `read_dir` sees and the walker does not is ignored.
fn read_entries(root: &Path) -> AppResult<Vec<DirEntry>> {
    let listing = std::fs::read_dir(root).map_err(|error| read_dir_error(root, error))?;
    let kept: HashSet<OsString> = walker(root)
        .max_depth(Some(1))
        .build()
        .filter_map(Result::ok)
        .filter(|entry| entry.depth() == 1)
        .map(|entry| entry.file_name().to_owned())
        .collect();
    let mut entries: Vec<DirEntry> = listing
        .filter_map(Result::ok)
        .filter(|entry| !is_hidden(&entry.file_name()))
        .map(|entry| {
            let name = entry.file_name();
            DirEntry {
                is_ignored: !kept.contains(&name),
                name: name.to_string_lossy().into_owned(),
                path: entry.path().to_string_lossy().into_owned(),
                is_dir: entry.file_type().is_ok_and(|kind| kind.is_dir()),
            }
        })
        .collect();
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

#[tauri::command]
pub async fn list_dir(path: String) -> AppResult<Vec<DirEntry>> {
    blocking(move || read_entries(Path::new(&path))).await
}

fn walk_files(root: &Path) -> Vec<String> {
    walker(root)
        .build()
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_some_and(|kind| kind.is_file()))
        .filter_map(|entry| {
            entry
                .path()
                .strip_prefix(root)
                .ok()
                .map(|relative| relative.to_string_lossy().into_owned())
        })
        .take(MAX_LISTED_FILES)
        .collect()
}

#[tauri::command]
pub async fn list_files(root: String) -> AppResult<Vec<String>> {
    blocking(move || Ok(walk_files(Path::new(&root)))).await
}

#[derive(Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum FileRead {
    Text {
        #[serde(flatten)]
        file: TextFile,
    },
    // The first part of a file that is too large to open whole.
    Start {
        #[serde(flatten)]
        file: TextFile,
        size: u64,
    },
    TooLarge {
        size: u64,
    },
    Binary,
    UnknownEncoding,
    NotAFile,
    Missing,
}

fn file_read(read: Result<TextFile, Unreadable>) -> AppResult<FileRead> {
    Ok(match read {
        Ok(file) => FileRead::Text { file },
        Err(Unreadable::TooLarge { size }) => FileRead::TooLarge { size },
        Err(Unreadable::Binary) => FileRead::Binary,
        Err(Unreadable::UnknownEncoding) => FileRead::UnknownEncoding,
        Err(Unreadable::NotAFile) => FileRead::NotAFile,
        Err(Unreadable::Io(error)) if error.kind() == ErrorKind::NotFound => FileRead::Missing,
        Err(Unreadable::Io(error)) => return Err(error.into()),
    })
}

pub(crate) fn read_for_editor(path: &Path, encoding: Option<&str>) -> AppResult<FileRead> {
    let read = match encoding {
        Some(encoding) => text::read_text_as(path, MAX_EDITOR_BYTES, encoding),
        None => text::read_text(path, MAX_EDITOR_BYTES),
    };
    let Err(Unreadable::TooLarge { size }) = read else {
        return file_read(read);
    };
    match text::read_start(path, START_BYTES, encoding) {
        Ok(file) => Ok(FileRead::Start { file, size }),
        failed => file_read(failed),
    }
}

#[tauri::command]
pub async fn read_file(path: String) -> AppResult<FileRead> {
    blocking(move || read_for_editor(Path::new(&path), None)).await
}

#[tauri::command]
pub async fn read_file_as(path: String, encoding: String) -> AppResult<FileRead> {
    blocking(move || read_for_editor(Path::new(&path), Some(&encoding))).await
}

#[tauri::command]
pub async fn write_file(
    path: String,
    text: String,
    format: Format,
    expected: Expected,
) -> AppResult<WriteOutcome> {
    blocking(move || {
        Ok(text::write_text(
            Path::new(&path),
            &text,
            format,
            &expected,
        )?)
    })
    .await
}

// A save through a link edits the file it points at; renaming over the link would swap it for a copy.
pub(crate) fn save_target(path: &Path) -> std::io::Result<PathBuf> {
    if path.is_symlink() {
        path.canonicalize()
    } else {
        Ok(path.to_path_buf())
    }
}

// One temp file per writer: the app and each memory server process can write the same file at once. `watch_dir` leaves
// out the ending.
pub(crate) fn temp_beside(path: &Path) -> std::io::Result<PathBuf> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let name = path
        .file_name()
        .ok_or_else(|| std::io::Error::new(ErrorKind::InvalidInput, "Path has no file name"))?
        .to_string_lossy();
    Ok(path.with_file_name(format!(
        ".{name}.{}-{}.mood-tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )))
}

// Write to a sibling temp file, then rename, so a crash never leaves a half-written file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let temp = temp_beside(path)?;
    let written = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(bytes)?;
        if let Ok(metadata) = std::fs::metadata(path) {
            file.set_permissions(metadata.permissions())?;
        }
        file.sync_all()?;
        std::fs::rename(&temp, path)
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    Ok(written?)
}

fn project_paths(state: &serde_json::Value) -> Vec<PathBuf> {
    state
        .pointer("/workspace/projects")
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|project| project.get("path").and_then(serde_json::Value::as_str))
        .map(PathBuf::from)
        .collect()
}

// Project folders live only in the saved state, so that file is the list of folders the app may create in.
pub(crate) fn known_roots(app: &AppHandle) -> AppResult<Vec<PathBuf>> {
    let dir = data_dir(app)?;
    let mut roots = vec![dir.join("scratch")];
    match std::fs::read(dir.join("state.json")) {
        Ok(bytes) => roots.extend(project_paths(&serde_json::from_slice(&bytes)?)),
        Err(error) if error.kind() == ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    Ok(roots)
}

fn checked_new_path(path: &Path, roots: &[PathBuf]) -> AppResult<PathBuf> {
    inside_roots(
        path,
        roots,
        "New files and folders can only be created inside a project.",
    )
}

fn inside_roots(path: &Path, roots: &[PathBuf], outside: &str) -> AppResult<PathBuf> {
    let name = path
        .file_name()
        .ok_or_else(|| AppError::msg("Enter a name."))?;
    let parent = path
        .parent()
        .ok_or_else(|| AppError::msg("Path has no parent folder"))?
        .canonicalize()
        .map_err(|_| AppError::msg("The folder no longer exists."))?;
    let is_inside = roots
        .iter()
        .filter_map(|root| root.canonicalize().ok())
        .any(|root| parent.starts_with(root));
    if !is_inside {
        return Err(AppError::msg(outside));
    }
    Ok(parent.join(name))
}

fn creation_error(path: &Path, error: std::io::Error) -> AppError {
    if error.kind() != ErrorKind::AlreadyExists {
        return error.into();
    }
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    AppError::msg(format!("{name} already exists here. Choose another name."))
}

pub(crate) fn create_file_at(path: &Path) -> AppResult<()> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map(|_| ())
        .map_err(|error| creation_error(path, error))
}

pub(crate) fn create_dir_at(path: &Path) -> AppResult<()> {
    std::fs::create_dir(path).map_err(|error| creation_error(path, error))
}

#[tauri::command]
pub async fn fs_create_file(app: AppHandle, path: String) -> AppResult<()> {
    blocking(move || {
        let target = checked_new_path(Path::new(&path), &known_roots(&app)?)?;
        create_file_at(&target)
    })
    .await
}

#[tauri::command]
pub async fn fs_create_dir(app: AppHandle, path: String) -> AppResult<()> {
    blocking(move || {
        let target = checked_new_path(Path::new(&path), &known_roots(&app)?)?;
        create_dir_at(&target)
    })
    .await
}

const OUTSIDE_PROJECT: &str = "Only files and folders inside a project can be changed.";

fn item_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

// A project root has no parent inside a root, so it is refused like any path outside one.
fn checked_item(path: &Path, roots: &[PathBuf]) -> AppResult<PathBuf> {
    let item = inside_roots(path, roots, OUTSIDE_PROJECT)?;
    if item.symlink_metadata().is_err() {
        let name = item_name(path);
        return Err(AppError::msg(format!("{name} no longer exists.")));
    }
    Ok(item)
}

fn checked_folder(path: &Path, roots: &[PathBuf]) -> AppResult<PathBuf> {
    let folder = path
        .canonicalize()
        .map_err(|_| AppError::msg("The folder no longer exists."))?;
    if !folder.is_dir() {
        return Err(AppError::msg(format!("Not a folder: {}", path.display())));
    }
    let is_inside = roots
        .iter()
        .filter_map(|root| root.canonicalize().ok())
        .any(|root| folder.starts_with(root));
    if !is_inside {
        return Err(AppError::msg(OUTSIDE_PROJECT));
    }
    Ok(folder)
}

fn split_extension(name: &str, is_dir: bool) -> (&str, &str) {
    match name.rfind('.') {
        Some(dot) if dot > 0 && !is_dir => name.split_at(dot),
        _ => (name, ""),
    }
}

// Finder counts on from the original name: copying "a copy.txt" beside itself gives "a copy 2.txt".
fn copy_base(stem: &str) -> &str {
    if let Some(base) = stem.strip_suffix(" copy") {
        return base;
    }
    match stem.rsplit_once(" copy ") {
        Some((base, number))
            if !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit()) =>
        {
            base
        }
        _ => stem,
    }
}

fn free_name(name: &str, is_dir: bool, is_taken: impl Fn(&str) -> bool) -> String {
    if !is_taken(name) {
        return name.to_owned();
    }
    let (stem, extension) = split_extension(name, is_dir);
    let base = copy_base(stem);
    let mut candidate = format!("{base} copy{extension}");
    let mut number = 2;
    while is_taken(&candidate) {
        candidate = format!("{base} copy {number}{extension}");
        number += 1;
    }
    candidate
}

#[cfg(unix)]
fn copy_link(from: &Path, to: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(std::fs::read_link(from)?, to)
}

#[cfg(not(unix))]
fn copy_link(from: &Path, to: &Path) -> std::io::Result<()> {
    guarded::copy(from, to).map(|_| ())
}

// Symlinks are copied as links, so a link to a parent folder cannot make the copy recurse forever.
fn copy_tree(from: &Path, to: &Path) -> std::io::Result<()> {
    let kind = from.symlink_metadata()?.file_type();
    if kind.is_dir() {
        std::fs::create_dir(to)?;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            copy_tree(&entry.path(), &to.join(entry.file_name()))?;
        }
        Ok(())
    } else if kind.is_symlink() {
        copy_link(from, to)
    } else {
        guarded::copy(from, to).map(|_| ())
    }
}

fn remove_item(path: &Path) -> std::io::Result<()> {
    if path.symlink_metadata()?.is_dir() {
        std::fs::remove_dir_all(path)
    } else {
        std::fs::remove_file(path)
    }
}

fn copy_item(from: &Path, to: &Path) -> AppResult<()> {
    let copied = copy_tree(from, to);
    if copied.is_err() {
        let _ = remove_item(to);
    }
    Ok(copied?)
}

fn move_item(from: &Path, to: &Path) -> AppResult<()> {
    guarded::refuse_move(from)?;
    match std::fs::rename(from, to) {
        Err(error) if error.kind() == ErrorKind::CrossesDevices => {
            copy_item(from, to)?;
            Ok(remove_item(from)?)
        }
        renamed => Ok(renamed?),
    }
}

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Transfer {
    Copy,
    Move,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MovedPath {
    pub(crate) from: String,
    pub(crate) to: String,
}

// Paths go back in the form they came in, so they match the file tree and open tabs even under a symlinked root.
pub(crate) fn transfer(
    sources: &[String],
    target_dir: &str,
    roots: &[PathBuf],
    mode: Transfer,
) -> AppResult<Vec<MovedPath>> {
    let folder = checked_folder(Path::new(target_dir), roots)?;
    let mut done = Vec::with_capacity(sources.len());
    for source in sources {
        let item = checked_item(Path::new(source), roots)?;
        let name = item_name(&item);
        if folder.starts_with(&item) {
            return Err(AppError::msg(match mode {
                Transfer::Copy => format!("Cannot copy {name} into itself."),
                Transfer::Move => format!("Cannot move {name} into itself."),
            }));
        }
        if mode == Transfer::Move && item.parent() == Some(folder.as_path()) {
            done.push(MovedPath {
                from: source.clone(),
                to: source.clone(),
            });
            continue;
        }
        let is_dir = item.symlink_metadata()?.is_dir();
        let free = free_name(&name, is_dir, |candidate| {
            folder.join(candidate).symlink_metadata().is_ok()
        });
        let destination = folder.join(&free);
        match mode {
            Transfer::Copy => copy_item(&item, &destination)?,
            Transfer::Move => move_item(&item, &destination)?,
        }
        done.push(MovedPath {
            from: source.clone(),
            to: Path::new(target_dir)
                .join(&free)
                .to_string_lossy()
                .into_owned(),
        });
    }
    Ok(done)
}

// Where `transfer` would move them, so what depends on the new name can be asked for before.
fn move_targets(
    sources: &[String],
    target_dir: &str,
    roots: &[PathBuf],
) -> AppResult<Vec<MovedPath>> {
    let folder = checked_folder(Path::new(target_dir), roots)?;
    let mut chosen: Vec<String> = Vec::new();
    let mut targets = Vec::with_capacity(sources.len());
    for source in sources {
        let item = checked_item(Path::new(source), roots)?;
        let to = if item.parent() == Some(folder.as_path()) {
            source.clone()
        } else {
            let is_dir = item.symlink_metadata()?.is_dir();
            let free = free_name(&item_name(&item), is_dir, |candidate| {
                chosen.contains(&candidate.to_lowercase())
                    || folder.join(candidate).symlink_metadata().is_ok()
            });
            chosen.push(free.to_lowercase());
            let to = Path::new(target_dir).join(&free);
            to.to_string_lossy().into_owned()
        };
        targets.push(MovedPath {
            from: source.clone(),
            to,
        });
    }
    Ok(targets)
}

#[tauri::command]
pub async fn fs_move_targets(
    app: AppHandle,
    sources: Vec<String>,
    target_dir: String,
) -> AppResult<Vec<MovedPath>> {
    blocking(move || move_targets(&sources, &target_dir, &known_roots(&app)?)).await
}

#[tauri::command]
pub async fn fs_copy(
    app: AppHandle,
    sources: Vec<String>,
    target_dir: String,
) -> AppResult<Vec<MovedPath>> {
    blocking(move || transfer(&sources, &target_dir, &known_roots(&app)?, Transfer::Copy)).await
}

#[tauri::command]
pub async fn fs_move(
    app: AppHandle,
    sources: Vec<String>,
    target_dir: String,
) -> AppResult<Vec<MovedPath>> {
    blocking(move || transfer(&sources, &target_dir, &known_roots(&app)?, Transfer::Move)).await
}

#[cfg(unix)]
pub(crate) fn is_same_file(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (a.symlink_metadata(), b.symlink_metadata()) {
        (Ok(a), Ok(b)) => a.dev() == b.dev() && a.ino() == b.ino(),
        _ => false,
    }
}

#[cfg(not(unix))]
pub(crate) fn is_same_file(_a: &Path, _b: &Path) -> bool {
    false
}

// A case-only rename ("readme.md" to "README.md") finds the item itself under the new name on macOS.
pub(crate) fn rename_item(item: &Path, name: &str) -> AppResult<PathBuf> {
    if name.is_empty() || name == "." || name == ".." {
        return Err(AppError::msg("Choose another name."));
    }
    if name.contains(['/', '\\']) {
        return Err(AppError::msg("A name cannot contain a slash."));
    }
    let destination = item.with_file_name(name);
    if destination == item {
        return Ok(destination);
    }
    if destination.symlink_metadata().is_ok() && !is_same_file(item, &destination) {
        return Err(AppError::msg(format!(
            "{name} already exists here. Choose another name."
        )));
    }
    guarded::refuse_move(item)?;
    std::fs::rename(item, &destination)?;
    Ok(destination)
}

#[tauri::command]
pub async fn fs_rename(app: AppHandle, path: String, name: String) -> AppResult<String> {
    blocking(move || {
        let item = checked_item(Path::new(&path), &known_roots(&app)?)?;
        rename_item(&item, &name)?;
        Ok(Path::new(&path)
            .with_file_name(&name)
            .to_string_lossy()
            .into_owned())
    })
    .await
}

// Finder's method asks for permission to control Finder; the file manager call needs none.
#[cfg(target_os = "macos")]
pub(crate) fn trash_context() -> trash::TrashContext {
    use trash::macos::{DeleteMethod, TrashContextExtMacos};
    let mut context = trash::TrashContext::default();
    context.set_delete_method(DeleteMethod::NsFileManager);
    context
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn trash_context() -> trash::TrashContext {
    trash::TrashContext::default()
}

#[tauri::command]
pub async fn fs_trash(app: AppHandle, paths: Vec<String>) -> AppResult<()> {
    blocking(move || {
        let roots = known_roots(&app)?;
        let items = paths
            .iter()
            .map(|path| checked_item(Path::new(path), &roots))
            .collect::<AppResult<Vec<_>>>()?;
        for item in &items {
            guarded::refuse_move(item)?;
        }
        trash_context()
            .delete_all(&items)
            .map_err(|error| AppError::msg(format!("Could not move to the Trash: {error}")))
    })
    .await
}

const MAX_RESOLVED_PATHS: usize = 500;
const MAX_PATH_BYTES: usize = 4096;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedPath {
    path: String,
    is_dir: bool,
}

// Lexical, not `canonicalize`: a symlinked folder must keep the path the file tree shows.
pub fn normalize(path: &Path) -> PathBuf {
    let mut normal = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                normal.pop();
            }
            other => normal.push(other),
        }
    }
    normal
}

fn resolve_path(base: Option<&Path>, home: Option<&Path>, raw: &str) -> Option<ResolvedPath> {
    if raw.is_empty() || raw.len() > MAX_PATH_BYTES {
        return None;
    }
    let joined = if raw == "~" {
        home?.to_path_buf()
    } else if let Some(rest) = raw.strip_prefix("~/") {
        home?.join(rest)
    } else if Path::new(raw).is_absolute() {
        PathBuf::from(raw)
    } else {
        base.filter(|base| base.is_absolute())?.join(raw)
    };
    let path = normalize(&joined);
    let metadata = std::fs::metadata(&path).ok()?;
    Some(ResolvedPath {
        path: path.to_string_lossy().into_owned(),
        is_dir: metadata.is_dir(),
    })
}

#[tauri::command]
pub async fn fs_resolve_paths(
    base: Option<String>,
    paths: Vec<String>,
) -> AppResult<Vec<Option<ResolvedPath>>> {
    if paths.len() > MAX_RESOLVED_PATHS {
        return Err(AppError::msg(format!(
            "Too many paths to check at once ({})",
            paths.len()
        )));
    }
    blocking(move || {
        let home = crate::providers::accounts::home();
        let base = base.map(PathBuf::from);
        Ok(paths
            .iter()
            .map(|raw| resolve_path(base.as_deref(), home.as_deref(), raw))
            .collect())
    })
    .await
}

// macOS reports the real path, while the window knows the project by the one it was opened with.
fn as_opened(path: &Path, opened: &Path, real: &Path) -> PathBuf {
    match path.strip_prefix(real) {
        Ok(rest) if rest.as_os_str().is_empty() => opened.to_owned(),
        Ok(rest) => opened.join(rest),
        Err(_) => path.to_owned(),
    }
}

#[tauri::command]
pub fn watch_dir(
    app: AppHandle,
    window: Window,
    state: State<'_, WatcherState>,
    path: String,
) -> AppResult<()> {
    let label = window.label().to_owned();
    let target = label.clone();
    let opened = PathBuf::from(&path);
    let real = opened.canonicalize().unwrap_or_else(|_| opened.clone());
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else { return };
        if event.paths.iter().any(|path| is_git_state(path)) {
            let _ = app.emit_to(target.as_str(), "git-changed", ());
        }
        let paths: Vec<String> = event
            .paths
            .iter()
            .filter(|path| !path.components().any(|part| is_hidden(part.as_os_str())))
            .filter(|path| !path.to_string_lossy().ends_with(".mood-tmp"))
            .map(|path| {
                as_opened(path, &opened, &real)
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        if !paths.is_empty() {
            let _ = app.emit_to(target.as_str(), "fs-changed", paths);
        }
    })?;
    watcher.watch(Path::new(&path), RecursiveMode::Recursive)?;
    state
        .0
        .lock()
        .map_err(|error| AppError::msg(error.to_string()))?
        .insert(label, watcher);
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let path =
                std::env::temp_dir().join(format!("mood-code-fs-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn write(&self, relative: &str, contents: &str) {
            let path = self.0.join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, contents).unwrap();
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn project(name: &str) -> TempDir {
        let dir = TempDir::new(name);
        std::fs::create_dir_all(dir.0.join(".git")).unwrap();
        dir.write(".gitignore", "dist/\n*.log\n");
        dir.write("dist/app.js", "");
        dir.write("debug.log", "");
        dir.write("src/main.ts", "");
        dir.write("README.md", "");
        dir
    }

    fn listing(entries: &[DirEntry]) -> Vec<(&str, bool, bool)> {
        entries
            .iter()
            .map(|entry| (entry.name.as_str(), entry.is_dir, entry.is_ignored))
            .collect()
    }

    #[test]
    fn a_change_in_a_linked_project_has_the_path_it_was_opened_with() {
        let [opened, real] = ["/tmp/shop", "/private/tmp/shop"].map(Path::new);
        let shown = |path: &str| as_opened(Path::new(path), opened, real);
        assert_eq!(
            shown("/private/tmp/shop/src/a.ts"),
            Path::new("/tmp/shop/src/a.ts")
        );
        assert_eq!(shown("/private/tmp/shop"), opened);
        assert_eq!(shown("/tmp/shop/b.ts"), Path::new("/tmp/shop/b.ts"));
        assert_eq!(
            shown("/private/tmp/shop-2/c.ts"),
            Path::new("/private/tmp/shop-2/c.ts")
        );
        assert_eq!(
            as_opened(
                Path::new("/shop/a.ts"),
                Path::new("/shop"),
                Path::new("/shop")
            ),
            Path::new("/shop/a.ts")
        );
    }

    #[test]
    fn a_file_too_large_to_open_whole_shows_its_start() {
        let dir = TempDir::new("large");
        let line = "a line of a log\n";
        dir.write(
            "a.log",
            &line.repeat(MAX_EDITOR_BYTES as usize / line.len() + 1),
        );
        dir.write(
            "b.log",
            &line.repeat(MAX_FILE_BYTES as usize / line.len() + 1),
        );
        let read = |name: &str| read_for_editor(&dir.0.join(name), None).unwrap();
        let FileRead::Start { file, size } = read("a.log") else {
            panic!("not the start");
        };
        assert!(size > MAX_EDITOR_BYTES);
        assert_eq!(file.text.len() as u64, START_BYTES);
        assert!(matches!(read("b.log"), FileRead::Text { .. }));
    }

    #[test]
    fn is_hidden_matches_only_os_junk_and_dot_git() {
        for name in [".git", ".DS_Store", "Thumbs.db"] {
            assert!(is_hidden(OsStr::new(name)), "{name}");
        }
        for name in [".env", ".gitignore", ".github", "ds_store", "thumbs.db.bak"] {
            assert!(!is_hidden(OsStr::new(name)), "{name}");
        }
    }

    #[test]
    fn read_entries_flags_ignored_entries_and_hides_dot_git() {
        let dir = project("flags");
        dir.write(".DS_Store", "");
        dir.write("src/Thumbs.db", "");
        let entries = read_entries(&dir.0).unwrap();
        assert_eq!(
            listing(&entries),
            vec![
                ("dist", true, true),
                ("src", true, false),
                (".gitignore", false, false),
                ("debug.log", false, true),
                ("README.md", false, false),
            ]
        );
    }

    #[test]
    fn read_entries_applies_parent_gitignore_in_a_subfolder() {
        let dir = project("nested");
        dir.write("src/trace.log", "");
        let entries = read_entries(&dir.0.join("src")).unwrap();
        assert_eq!(
            listing(&entries),
            vec![("main.ts", false, false), ("trace.log", false, true)]
        );
    }

    #[test]
    fn read_entries_names_a_missing_folder() {
        let dir = TempDir::new("missing");
        let missing = dir.0.join("gone");
        let error = read_entries(&missing).err().unwrap();
        assert_eq!(
            error.to_string(),
            format!("Folder not found: {}", missing.display())
        );
    }

    #[test]
    fn read_entries_names_a_file_passed_as_folder() {
        let dir = project("file-root");
        let file = dir.0.join("README.md");
        let error = read_entries(&file).err().unwrap();
        assert_eq!(
            error.to_string(),
            format!("Not a folder: {}", file.display())
        );
    }

    #[test]
    fn project_paths_reads_saved_projects() {
        let state = serde_json::json!({
            "workspace": { "projects": [{ "path": "/a" }, { "name": "no path" }, { "path": "/b" }] }
        });
        assert_eq!(
            project_paths(&state),
            vec![PathBuf::from("/a"), PathBuf::from("/b")]
        );
        assert!(project_paths(&serde_json::json!({})).is_empty());
    }

    #[test]
    fn checked_new_path_accepts_a_name_inside_a_root() {
        let dir = project("inside");
        let roots = [dir.0.clone()];
        let target = checked_new_path(&dir.0.join("src/new.ts"), &roots).unwrap();
        assert_eq!(
            target,
            dir.0.canonicalize().unwrap().join("src").join("new.ts")
        );
    }

    #[test]
    fn checked_new_path_refuses_paths_outside_every_root() {
        let dir = project("outside");
        let roots = [dir.0.join("src")];
        let error = checked_new_path(&dir.0.join("escape.ts"), &roots)
            .err()
            .unwrap();
        assert_eq!(
            error.to_string(),
            "New files and folders can only be created inside a project."
        );
        let climbing = dir.0.join("src/../../escape.ts");
        assert!(checked_new_path(&climbing, &roots).is_err());
        assert!(checked_new_path(&dir.0.join("src/.."), &roots).is_err());
    }

    #[test]
    fn create_refuses_an_existing_name() {
        let dir = project("clash");
        let file = dir.0.join("src/a.ts");
        create_file_at(&file).unwrap();
        assert!(file.is_file());
        let error = create_file_at(&file).err().unwrap();
        assert_eq!(
            error.to_string(),
            "a.ts already exists here. Choose another name."
        );
        let folder = dir.0.join("src/lib");
        create_dir_at(&folder).unwrap();
        assert!(folder.is_dir());
        assert!(create_dir_at(&folder).is_err());
        assert!(create_dir_at(&file).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_save_through_a_link_writes_the_file_it_points_at() {
        let dir = TempDir::new("link-save");
        dir.write("real.md", "old");
        let link = dir.0.join("link.md");
        std::os::unix::fs::symlink(dir.0.join("real.md"), &link).unwrap();
        write_atomic(&save_target(&link).unwrap(), b"new").unwrap();
        assert!(link.is_symlink());
        assert_eq!(
            std::fs::read_to_string(dir.0.join("real.md")).unwrap(),
            "new"
        );
        assert_eq!(
            save_target(&dir.0.join("real.md")).unwrap(),
            dir.0.join("real.md")
        );
    }

    #[test]
    fn walk_files_excludes_ignored_files() {
        let dir = project("walk");
        dir.write(".DS_Store", "");
        dir.write("src/.DS_Store", "");
        let mut files = walk_files(&dir.0);
        files.sort();
        assert_eq!(files, vec![".gitignore", "README.md", "src/main.ts"]);
    }

    fn taken(names: &[&str]) -> impl Fn(&str) -> bool {
        let names: Vec<String> = names.iter().map(|name| (*name).to_owned()).collect();
        move |candidate| names.iter().any(|name| name == candidate)
    }

    #[test]
    fn free_name_keeps_a_name_that_is_free() {
        assert_eq!(free_name("a.txt", false, taken(&["b.txt"])), "a.txt");
    }

    #[test]
    fn free_name_uses_finder_copy_names() {
        assert_eq!(free_name("a.txt", false, taken(&["a.txt"])), "a copy.txt");
        assert_eq!(
            free_name("a.txt", false, taken(&["a.txt", "a copy.txt"])),
            "a copy 2.txt"
        );
        assert_eq!(
            free_name(
                "a.txt",
                false,
                taken(&["a.txt", "a copy.txt", "a copy 2.txt"])
            ),
            "a copy 3.txt"
        );
        assert_eq!(
            free_name("archive.tar.gz", false, taken(&["archive.tar.gz"])),
            "archive.tar copy.gz"
        );
    }

    #[test]
    fn free_name_counts_on_from_a_copy() {
        assert_eq!(
            free_name("a copy.txt", false, taken(&["a.txt", "a copy.txt"])),
            "a copy 2.txt"
        );
        assert_eq!(
            free_name(
                "a copy 2.txt",
                false,
                taken(&["a.txt", "a copy.txt", "a copy 2.txt"])
            ),
            "a copy 3.txt"
        );
    }

    #[test]
    fn free_name_never_splits_folders_dotfiles_or_bare_names() {
        assert_eq!(free_name("src", true, taken(&["src"])), "src copy");
        assert_eq!(
            free_name("src", true, taken(&["src", "src copy"])),
            "src copy 2"
        );
        assert_eq!(free_name("v1.2", true, taken(&["v1.2"])), "v1.2 copy");
        assert_eq!(free_name(".env", false, taken(&[".env"])), ".env copy");
        assert_eq!(
            free_name(".env.local", false, taken(&[".env.local"])),
            ".env copy.local"
        );
        assert_eq!(
            free_name("Makefile", false, taken(&["Makefile"])),
            "Makefile copy"
        );
    }

    fn path_string(path: &Path) -> String {
        path.to_string_lossy().into_owned()
    }

    #[test]
    fn a_move_is_foretold_as_it_happens() {
        let dir = project("move-targets");
        dir.write("src/lib/main.ts", "taken");
        dir.write("other/main.ts", "third");
        let roots = [dir.0.clone()];
        let sources = ["src/main.ts", "other/main.ts", "src/lib/main.ts"];
        let sources = sources.map(|name| path_string(&dir.0.join(name)));
        let target = path_string(&dir.0.join("src/lib"));
        let foretold = move_targets(&sources, &target, &roots).unwrap();
        assert!(foretold[0].to.ends_with("src/lib/main copy.ts"));
        assert!(foretold[1].to.ends_with("src/lib/main copy 2.ts"));
        assert!(Path::new(&sources[0]).exists());
        let moved = transfer(&sources, &target, &roots, Transfer::Move).unwrap();
        assert_eq!(foretold, moved);
    }

    #[test]
    fn transfer_copies_beside_itself_with_a_copy_name() {
        let dir = project("copy-beside");
        dir.write("src/lib/a.ts", "a");
        let roots = [dir.0.clone()];
        let source = path_string(&dir.0.join("src/main.ts"));
        let target = path_string(&dir.0.join("src"));
        let first = transfer(
            std::slice::from_ref(&source),
            &target,
            &roots,
            Transfer::Copy,
        )
        .unwrap();
        assert_eq!(
            first,
            vec![MovedPath {
                from: source.clone(),
                to: path_string(&dir.0.join("src/main copy.ts")),
            }]
        );
        transfer(
            std::slice::from_ref(&source),
            &target,
            &roots,
            Transfer::Copy,
        )
        .unwrap();
        assert!(dir.0.join("src/main copy 2.ts").is_file());
        let folder = path_string(&dir.0.join("src/lib"));
        transfer(&[folder], &target, &roots, Transfer::Copy).unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.0.join("src/lib copy/a.ts")).unwrap(),
            "a"
        );
    }

    #[test]
    fn transfer_moves_and_names_a_clash() {
        let dir = project("move");
        dir.write("docs/README.md", "docs");
        let roots = [dir.0.clone()];
        let source = path_string(&dir.0.join("docs/README.md"));
        let moved = transfer(
            std::slice::from_ref(&source),
            &path_string(&dir.0),
            &roots,
            Transfer::Move,
        )
        .unwrap();
        assert_eq!(moved[0].to, path_string(&dir.0.join("README copy.md")));
        assert!(!dir.0.join("docs/README.md").exists());
        assert_eq!(
            std::fs::read_to_string(dir.0.join("README copy.md")).unwrap(),
            "docs"
        );
    }

    #[test]
    fn transfer_leaves_a_move_into_its_own_folder_alone() {
        let dir = project("move-same");
        let roots = [dir.0.clone()];
        let source = path_string(&dir.0.join("src/main.ts"));
        let moved = transfer(
            std::slice::from_ref(&source),
            &path_string(&dir.0.join("src")),
            &roots,
            Transfer::Move,
        )
        .unwrap();
        assert_eq!(moved[0].to, source);
        assert!(dir.0.join("src/main.ts").is_file());
    }

    #[test]
    fn transfer_refuses_a_folder_into_itself() {
        let dir = project("into-itself");
        dir.write("src/lib/a.ts", "");
        let roots = [dir.0.clone()];
        let source = path_string(&dir.0.join("src"));
        for target in [dir.0.join("src"), dir.0.join("src/lib")] {
            let error = transfer(
                std::slice::from_ref(&source),
                &path_string(&target),
                &roots,
                Transfer::Move,
            )
            .err()
            .unwrap();
            assert_eq!(error.to_string(), "Cannot move src into itself.");
            let error = transfer(
                std::slice::from_ref(&source),
                &path_string(&target),
                &roots,
                Transfer::Copy,
            )
            .err()
            .unwrap();
            assert_eq!(error.to_string(), "Cannot copy src into itself.");
        }
        assert!(dir.0.join("src/lib/a.ts").is_file());
    }

    #[test]
    fn transfer_refuses_paths_outside_every_root() {
        let dir = project("transfer-outside");
        let roots = [dir.0.join("src")];
        let readme = path_string(&dir.0.join("README.md"));
        let error = transfer(
            &[readme],
            &path_string(&dir.0.join("src")),
            &roots,
            Transfer::Move,
        )
        .err()
        .unwrap();
        assert_eq!(error.to_string(), OUTSIDE_PROJECT);
        let main = path_string(&dir.0.join("src/main.ts"));
        assert!(transfer(&[main], &path_string(&dir.0), &roots, Transfer::Copy).is_err());
        let root = path_string(&dir.0.join("src"));
        assert!(transfer(&[root], &path_string(&dir.0), &roots, Transfer::Move).is_err());
    }

    #[test]
    fn rename_item_refuses_a_clash_but_allows_a_case_change() {
        let dir = project("rename");
        let item = dir.0.join("src/main.ts");
        let error = rename_item(&dir.0.join("README.md"), ".gitignore")
            .err()
            .unwrap();
        assert_eq!(
            error.to_string(),
            ".gitignore already exists here. Choose another name."
        );
        assert!(rename_item(&item, "a/b.ts").is_err());
        assert!(rename_item(&item, "..").is_err());
        let renamed = rename_item(&item, "index.ts").unwrap();
        assert!(renamed.is_file());
        assert!(!item.exists());
        rename_item(&renamed, "Index.ts").unwrap();
        let names: Vec<String> = std::fs::read_dir(dir.0.join("src"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["Index.ts"]);
    }

    fn resolved(path: PathBuf, is_dir: bool) -> Option<ResolvedPath> {
        Some(ResolvedPath {
            path: path.to_string_lossy().into_owned(),
            is_dir,
        })
    }

    #[test]
    fn resolve_path_joins_relative_paths_to_the_base() {
        let dir = project("resolve-relative");
        let base = Some(dir.0.as_path());
        assert_eq!(
            resolve_path(base, None, "src/main.ts"),
            resolved(dir.0.join("src/main.ts"), false)
        );
        assert_eq!(
            resolve_path(base, None, "./src/../README.md"),
            resolved(dir.0.join("README.md"), false)
        );
        assert_eq!(
            resolve_path(base, None, "src"),
            resolved(dir.0.join("src"), true)
        );
        assert_eq!(resolve_path(base, None, "src/missing.ts"), None);
        assert_eq!(resolve_path(None, None, "src/main.ts"), None);
        assert_eq!(
            resolve_path(Some(Path::new("relative")), None, "src/main.ts"),
            None
        );
    }

    #[test]
    fn resolve_path_takes_absolute_and_home_paths_as_given() {
        let dir = project("resolve-absolute");
        let absolute = dir.0.join("src/main.ts");
        assert_eq!(
            resolve_path(None, None, &absolute.to_string_lossy()),
            resolved(absolute.clone(), false)
        );
        assert_eq!(
            resolve_path(None, Some(dir.0.as_path()), "~/src/main.ts"),
            resolved(absolute, false)
        );
        assert_eq!(
            resolve_path(None, Some(dir.0.as_path()), "~"),
            resolved(dir.0.clone(), true)
        );
        assert_eq!(resolve_path(None, None, "~/src/main.ts"), None);
        assert_eq!(resolve_path(Some(dir.0.as_path()), None, ""), None);
    }
}
