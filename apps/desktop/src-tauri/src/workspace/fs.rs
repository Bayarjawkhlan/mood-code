use std::collections::HashSet;
use std::ffi::{OsStr, OsString};
use std::fs::OpenOptions;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use ignore::WalkBuilder;
use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::app::store::data_dir;
use crate::error::{AppError, AppResult, blocking};

pub const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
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

#[derive(Default)]
pub struct WatcherState(Mutex<Option<notify::RecommendedWatcher>>);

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

#[tauri::command]
pub async fn read_file(path: String) -> AppResult<String> {
    blocking(move || {
        let size = std::fs::metadata(&path)?.len();
        if size > MAX_FILE_BYTES {
            return Err(AppError::msg(format!(
                "File is too large to open ({size} bytes)"
            )));
        }
        let bytes = std::fs::read(&path)?;
        String::from_utf8(bytes).map_err(|_| AppError::msg("Binary file: not shown in the editor"))
    })
    .await
}

#[tauri::command]
pub async fn write_file(path: String, contents: String) -> AppResult<()> {
    blocking(move || write_atomic(Path::new(&path), contents.as_bytes())).await
}

// Write to a sibling temp file, then rename, so a crash never leaves a half-written file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::msg("Path has no parent folder"))?;
    let name = path
        .file_name()
        .ok_or_else(|| AppError::msg("Path has no file name"))?
        .to_string_lossy();
    // One temp file per writer: the app and each memory server process can write the same file at once.
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let temp = parent.join(format!(
        ".{name}.{}-{}.mood-tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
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
fn known_roots(app: &AppHandle) -> AppResult<Vec<PathBuf>> {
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
        return Err(AppError::msg(
            "New files and folders can only be created inside a project.",
        ));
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

fn create_file_at(path: &Path) -> AppResult<()> {
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map(|_| ())
        .map_err(|error| creation_error(path, error))
}

fn create_dir_at(path: &Path) -> AppResult<()> {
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

const MAX_RESOLVED_PATHS: usize = 500;
const MAX_PATH_BYTES: usize = 4096;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedPath {
    path: String,
    is_dir: bool,
}

// Lexical, not `canonicalize`: a symlinked folder must keep the path the file tree shows.
fn normalize(path: &Path) -> PathBuf {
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

#[tauri::command]
pub fn watch_dir(app: AppHandle, state: State<'_, WatcherState>, path: String) -> AppResult<()> {
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else { return };
        let paths: Vec<String> = event
            .paths
            .iter()
            .filter(|path| !path.components().any(|part| is_hidden(part.as_os_str())))
            .filter(|path| !path.to_string_lossy().ends_with(".mood-tmp"))
            .map(|path| path.to_string_lossy().into_owned())
            .collect();
        if !paths.is_empty() {
            let _ = app.emit("fs-changed", paths);
        }
    })?;
    watcher.watch(Path::new(&path), RecursiveMode::Recursive)?;
    *state
        .0
        .lock()
        .map_err(|error| AppError::msg(error.to_string()))? = Some(watcher);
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

    #[test]
    fn walk_files_excludes_ignored_files() {
        let dir = project("walk");
        dir.write(".DS_Store", "");
        dir.write("src/.DS_Store", "");
        let mut files = walk_files(&dir.0);
        files.sort();
        assert_eq!(files, vec![".gitignore", "README.md", "src/main.ts"]);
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
