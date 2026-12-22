use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::AtomicBool;
use std::time::UNIX_EPOCH;

use serde::Serialize;

use super::super::paths::{self, Folder};
use crate::error::{AppError, AppResult};
use crate::workspace::search::{SearchQuery, search_tree};

const MAX_READ_BYTES: u64 = 4 * 1024 * 1024;
const MAX_ENTRIES: usize = 5_000;
const MAX_RESULTS: usize = 1_000;

const SECRET: &str = "Plugins cannot use .env files or private keys.";
const GIT: &str = "Plugins cannot use the files inside .git. Use mood.git instead.";

fn relative(path: &str) -> AppResult<String> {
    paths::clean_relative(path).map_err(AppError::msg)
}

fn failed(path: &str, error: std::io::Error) -> AppError {
    AppError::msg(match error.kind() {
        std::io::ErrorKind::NotFound => format!("There is no {path} in the project."),
        _ => format!("{path}: {error}"),
    })
}

// Asked for the path that was requested and for the one the disk really opened.
fn refuse_private(path: &Path) -> AppResult<()> {
    if paths::is_in_git(path) {
        return Err(AppError::msg(GIT));
    }
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    if paths::is_secret_name(&name) {
        return Err(AppError::msg(SECRET));
    }
    Ok(())
}

pub fn read(root: &Path, path: &str) -> AppResult<String> {
    let path = relative(path)?;
    refuse_private(Path::new(&path))?;
    let root = root.canonicalize()?;
    let (real, bytes) =
        paths::read_inside(&root, &path, MAX_READ_BYTES).map_err(|error| failed(&path, error))?;
    refuse_private(real.strip_prefix(&root).unwrap_or(&real))?;
    if paths::holds_private_key(&bytes) {
        return Err(AppError::msg(SECRET));
    }
    String::from_utf8(bytes).map_err(|_| AppError::msg(format!("{path} is not a text file.")))
}

// The real file behind a path, for the editor to open.
pub fn locate(root: &Path, path: &str) -> AppResult<PathBuf> {
    let path = relative(path)?;
    let opened = paths::open_inside(root, &path).map_err(|error| failed(&path, error))?;
    Ok(opened.path)
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Stat {
    r#type: &'static str,
    size: u64,
    modified_ms: u64,
}

pub fn stat(root: &Path, path: &str) -> AppResult<Stat> {
    let path = relative(path)?;
    refuse_private(Path::new(&path))?;
    let root = root.canonicalize()?;
    let (r#type, real, metadata) = match paths::open_inside(&root, &path) {
        Ok(opened) => ("file", opened.path, opened.file.metadata()?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(failed(&path, error));
        }
        Err(_) => {
            let folder =
                paths::folder_inside(&root, &path, false).map_err(|error| failed(&path, error))?;
            let metadata = folder.path.metadata()?;
            ("folder", folder.path, metadata)
        }
    };
    refuse_private(real.strip_prefix(&root).unwrap_or(&real))?;
    Ok(Stat {
        r#type,
        size: if r#type == "file" { metadata.len() } else { 0 },
        modified_ms: metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map_or(0, |since| since.as_millis() as u64),
    })
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Entry {
    name: String,
    path: String,
    r#type: &'static str,
}

fn folder(root: &Path, path: &str, create: bool) -> AppResult<(PathBuf, String, Folder)> {
    let path = if path.is_empty() || path == "." {
        String::new()
    } else {
        relative(path)?
    };
    if paths::is_in_git(Path::new(&path)) {
        return Err(AppError::msg(GIT));
    }
    let root = root.canonicalize()?;
    let folder =
        paths::folder_inside(&root, &path, create).map_err(|error| failed(&path, error))?;
    if paths::is_in_git(folder.path.strip_prefix(&root).unwrap_or(&folder.path)) {
        return Err(AppError::msg(GIT));
    }
    Ok((root, path, folder))
}

pub fn list(root: &Path, path: &str) -> AppResult<Vec<Entry>> {
    let (_, path, folder) = folder(root, path, false)?;
    let mut entries: Vec<Entry> = std::fs::read_dir(&folder.path)?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let kind = entry.file_type().ok()?;
            let r#type = if kind.is_dir() {
                "folder"
            } else if kind.is_symlink() {
                "link"
            } else {
                "file"
            };
            let is_shown = !paths::is_git_name(&name) && name != ".DS_Store";
            is_shown.then(|| Entry {
                path: if path.is_empty() {
                    name.clone()
                } else {
                    format!("{path}/{name}")
                },
                name,
                r#type,
            })
        })
        .take(MAX_ENTRIES)
        .collect();
    entries.sort_by(|a, b| {
        (b.r#type == "folder")
            .cmp(&(a.r#type == "folder"))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(entries)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Found {
    path: String,
    line: u32,
    text: String,
}

pub struct Search {
    pub query: String,
    pub path: String,
    pub match_case: bool,
    pub is_regex: bool,
    pub limit: Option<usize>,
}

pub fn search(root: &Path, search: &Search) -> AppResult<Vec<Found>> {
    let (root, _, folder) = folder(root, &search.path, false)?;
    let query = SearchQuery {
        pattern: search.query.clone(),
        match_case: search.match_case,
        is_regex: search.is_regex,
        ..SearchQuery::default()
    };
    let found = Mutex::new(Vec::new());
    search_tree(&folder.path, &query, &AtomicBool::new(false), &|file| {
        let path = Path::new(&file.path);
        let shown = path.strip_prefix(&root).unwrap_or(path);
        let holds_key = || std::fs::read(path).is_ok_and(|bytes| paths::holds_private_key(&bytes));
        if refuse_private(shown).is_err() || holds_key() {
            return;
        }
        let shown = shown.to_string_lossy();
        if let Ok(mut found) = found.lock() {
            found.extend(file.matches.into_iter().map(|line| Found {
                path: shown.to_string(),
                line: line.line,
                text: line.preview,
            }));
        }
    })?;
    let mut found = found.into_inner().unwrap_or_default();
    found.sort_by(|a, b| a.path.cmp(&b.path).then(a.line.cmp(&b.line)));
    found.truncate(search.limit.unwrap_or(MAX_RESULTS).min(MAX_RESULTS));
    Ok(found)
}

fn split(path: &str) -> (&str, &str) {
    path.rsplit_once('/').unwrap_or(("", path))
}

fn writable(root: &Path, path: &str, create: bool) -> AppResult<(Folder, String)> {
    let path = relative(path)?;
    refuse_private(Path::new(&path))?;
    let (parent, name) = split(&path);
    let (_, _, folder) = folder(root, parent, create)?;
    if let Some(real) = folder.real_name(name) {
        refuse_private(Path::new(&real))?;
    }
    Ok((folder, name.to_owned()))
}

pub fn write(root: &Path, path: &str, text: &str) -> AppResult<()> {
    if paths::holds_private_key(text.as_bytes()) {
        return Err(AppError::msg(SECRET));
    }
    let (folder, name) = writable(root, path, true)?;
    folder
        .write(&name, text.as_bytes())
        .map_err(|error| failed(path, error))
}

pub fn delete(
    root: &Path,
    path: &str,
    trash: impl FnOnce(&Path) -> AppResult<()>,
) -> AppResult<()> {
    let (folder, name) = writable(root, path, false)?;
    let target = folder.path.join(name);
    let metadata = target
        .symlink_metadata()
        .map_err(|error| failed(path, error))?;
    if !metadata.is_file() {
        return Err(AppError::msg(format!(
            "{path} is a folder or a link. Plugins delete single files only."
        )));
    }
    trash(&target)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project() -> (tempfile::TempDir, PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap().join("project");
        for (path, text) in [
            ("src/app.ts", "// TODO: one\nconst a = 1\n// todo: two"),
            ("README.md", "TODO docs"),
            (".env", "TOKEN=TODO"),
            (".env.local", "TOKEN=TODO"),
            ("certs/server.key", "TODO"),
            (
                "certs/deploy.txt",
                "-----BEGIN RSA PRIVATE KEY-----\nTODO\n",
            ),
            (".git/config", "[remote] TODO"),
        ] {
            let path = root.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
        std::fs::write(temp.path().join("outside.txt"), "outside").unwrap();
        (temp, root)
    }

    const PRIVATE: [&str; 9] = [
        ".env",
        ".ENV",
        "./.env.local",
        "certs/server.key",
        "certs/deploy.txt",
        ".git/config",
        ".GIT/config",
        "../outside.txt",
        "/etc/passwd",
    ];

    #[test]
    fn project_files_are_read_and_private_ones_are_not() {
        let (_temp, root) = project();
        assert_eq!(read(&root, "README.md").unwrap(), "TODO docs");
        for path in PRIVATE {
            assert!(read(&root, path).is_err(), "{path}");
        }
        std::fs::write(root.join("bin"), [0xff, 0xfe]).unwrap();
        assert!(read(&root, "bin").is_err());
        assert_eq!(stat(&root, "README.md").unwrap().size, 9);
        assert_eq!(stat(&root, "src").unwrap().r#type, "folder");
        assert!(stat(&root, ".env").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn links_do_not_lead_to_private_or_outside_files() {
        use std::os::unix::fs::symlink;
        let (temp, root) = project();
        symlink(root.join(".env"), root.join("notes.txt")).unwrap();
        symlink(temp.path().join("outside.txt"), root.join("out.txt")).unwrap();
        symlink(temp.path(), root.join("up")).unwrap();
        symlink(root.join(".git"), root.join("repo")).unwrap();
        for path in ["notes.txt", "out.txt", "up/outside.txt", "repo/config"] {
            assert!(read(&root, path).is_err(), "{path}");
            assert!(stat(&root, path).is_err(), "{path}");
            assert!(write(&root, path, "x").is_err(), "{path}");
            assert!(delete(&root, path, |_| Ok(())).is_err(), "{path}");
        }
        assert!(list(&root, "up").is_err());
        assert!(list(&root, "repo").is_err());
        assert!(locate(&root, "out.txt").is_err());
        assert_eq!(
            std::fs::read_to_string(temp.path().join("outside.txt")).unwrap(),
            "outside"
        );
        assert_eq!(
            std::fs::read_to_string(root.join(".env")).unwrap(),
            "TOKEN=TODO"
        );
    }

    #[test]
    fn a_folder_lists_its_entries_without_git() {
        let (_temp, root) = project();
        let names: Vec<String> = list(&root, "")
            .unwrap()
            .into_iter()
            .map(|entry| entry.path)
            .collect();
        assert_eq!(names, ["certs", "src", ".env", ".env.local", "README.md"]);
        assert_eq!(list(&root, "src").unwrap()[0].path, "src/app.ts");
        assert!(list(&root, ".git").is_err());
        assert!(list(&root, "..").is_err());
    }

    #[test]
    fn search_skips_private_files() {
        let (_temp, root) = project();
        let mut wanted = Search {
            query: "todo".into(),
            path: String::new(),
            match_case: false,
            is_regex: false,
            limit: None,
        };
        let shown = |search_: &Search| -> Vec<(String, u32)> {
            search(&root, search_)
                .unwrap()
                .into_iter()
                .map(|found| (found.path, found.line))
                .collect()
        };
        assert_eq!(
            shown(&wanted),
            [
                ("README.md".to_owned(), 1),
                ("src/app.ts".to_owned(), 1),
                ("src/app.ts".to_owned(), 3)
            ]
        );
        wanted.match_case = true;
        wanted.path = "src".into();
        assert_eq!(shown(&wanted), [("src/app.ts".to_owned(), 3)]);
        wanted.path = "..".into();
        assert!(search(&root, &wanted).is_err());
    }

    #[test]
    fn writes_stay_in_the_project_and_out_of_git_and_secrets() {
        let (_temp, root) = project();
        write(&root, "notes/new/todo.md", "one").unwrap();
        write(&root, "README.md", "two").unwrap();
        assert_eq!(
            std::fs::read_to_string(root.join("notes/new/todo.md")).unwrap(),
            "one"
        );
        assert_eq!(read(&root, "README.md").unwrap(), "two");
        for path in PRIVATE.iter().filter(|path| **path != "certs/deploy.txt") {
            assert!(write(&root, path, "x").is_err(), "{path}");
        }
        for path in [
            ".git/hooks/pre-commit",
            "sub/.git/config",
            ".Git",
            "new.pem",
            "src",
        ] {
            assert!(write(&root, path, "x").is_err(), "{path}");
        }
        assert!(!root.join("sub/.git").exists());
        assert!(write(&root, "k.txt", "-----BEGIN PRIVATE KEY-----").is_err());
    }

    #[test]
    fn delete_takes_single_files_only() {
        let (_temp, root) = project();
        let deleted = Mutex::new(Vec::new());
        let trash = |path: &Path| {
            deleted.lock().unwrap().push(path.to_path_buf());
            Ok(())
        };
        delete(&root, "src/app.ts", trash).unwrap();
        for path in [
            "src",
            ".env",
            ".git/config",
            "missing.txt",
            "../outside.txt",
        ] {
            assert!(delete(&root, path, trash).is_err(), "{path}");
        }
        assert_eq!(*deleted.lock().unwrap(), [root.join("src/app.ts")]);
    }
}
