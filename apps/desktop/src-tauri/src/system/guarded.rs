use std::fs::{File, Metadata};
use std::io::{Error, ErrorKind, Read, Result};
use std::path::{Path, PathBuf};
use std::sync::{PoisonError, RwLock};

use super::keys::KEY_FILES;

// Every read or copy of a path that comes from the web view, a phone or a project goes through this file. The key files
// are plain text where there is no keychain, and a link in a project can lead to one.
static DATA_DIRS: RwLock<Vec<PathBuf>> = RwLock::new(Vec::new());

pub fn protect(data_dir: &Path) -> Result<()> {
    std::fs::create_dir_all(data_dir)?;
    let dir = data_dir.canonicalize()?;
    let mut dirs = DATA_DIRS.write().unwrap_or_else(PoisonError::into_inner);
    if !dirs.contains(&dir) {
        dirs.push(dir);
    }
    Ok(())
}

fn data_dirs() -> Vec<PathBuf> {
    DATA_DIRS
        .read()
        .unwrap_or_else(PoisonError::into_inner)
        .clone()
}

fn refused() -> Error {
    Error::new(
        ErrorKind::PermissionDenied,
        "Mood Code keeps a key in this file, so it cannot be used here.",
    )
}

#[cfg(unix)]
fn is_same(a: &Metadata, b: &Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    (a.dev(), a.ino()) == (b.dev(), b.ino())
}

// Only the path tells here, which `is_named_key` compares after it followed every link.
#[cfg(not(unix))]
fn is_same(_: &Metadata, _: &Metadata) -> bool {
    false
}

fn starts_like_a_key(name: &str) -> bool {
    KEY_FILES.iter().any(|file| {
        name.get(..file.len())
            .is_some_and(|start| start.eq_ignore_ascii_case(file))
    })
}

// By name too, so the temp file of a key that is being written counts as one.
fn is_named_key(path: &Path, dirs: &[PathBuf]) -> bool {
    let is_link = path.is_symlink();
    let is_likely = |path: &Path| {
        path.file_name()
            .is_some_and(|name| starts_like_a_key(&name.to_string_lossy()))
    };
    if cfg!(unix) && !is_link && !is_likely(path) {
        return false;
    }
    path.canonicalize().is_ok_and(|real| {
        is_likely(&real)
            && real
                .parent()
                .is_some_and(|parent| dirs.iter().any(|dir| dir == parent))
    })
}

fn check(path: &Path, metadata: &Metadata) -> Result<()> {
    let dirs = data_dirs();
    let is_key = dirs.iter().any(|dir| {
        KEY_FILES
            .iter()
            .any(|file| std::fs::metadata(dir.join(file)).is_ok_and(|key| is_same(&key, metadata)))
    });
    if is_key || is_named_key(path, &dirs) {
        return Err(refused());
    }
    Ok(())
}

// For a path that is handed to a program instead of being read here. A path that leads nowhere is left to the program.
pub fn refuse_key(path: &Path) -> Result<()> {
    std::fs::metadata(path).map_or(Ok(()), |metadata| check(path, &metadata))
}

// Moving a key file, or a folder around it, takes it from the place where this file looks for it.
pub fn refuse_move(path: &Path) -> Result<()> {
    if path.is_symlink() {
        return Ok(());
    }
    let holds_data = path
        .canonicalize()
        .is_ok_and(|real| data_dirs().iter().any(|dir| dir.starts_with(&real)));
    if holds_data {
        return Err(Error::new(
            ErrorKind::PermissionDenied,
            "Mood Code keeps its own data in this folder, so it cannot be moved.",
        ));
    }
    refuse_key(path)
}

// The check looks at the open file, so a link swapped in between has nothing to swap.
pub fn refuse_open_key(path: &Path, file: &File) -> Result<()> {
    check(path, &file.metadata()?)
}

pub fn open(path: &Path) -> Result<File> {
    let file = File::open(path)?;
    refuse_open_key(path, &file)?;
    Ok(file)
}

pub fn read(path: impl AsRef<Path>) -> Result<Vec<u8>> {
    let mut file = open(path.as_ref())?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    Ok(bytes)
}

pub fn read_to_string(path: impl AsRef<Path>) -> Result<String> {
    let mut file = open(path.as_ref())?;
    let mut text = String::new();
    file.read_to_string(&mut text)?;
    Ok(text)
}

pub fn copy(from: impl AsRef<Path>, to: impl AsRef<Path>) -> Result<u64> {
    refuse_key(from.as_ref())?;
    std::fs::copy(from, to)
}

#[cfg(all(test, unix))]
mod tests {
    use std::collections::HashMap;
    use std::sync::Mutex;
    use std::sync::atomic::AtomicBool;

    use super::*;
    use crate::workspace::fs::{Transfer, read_file, rename_item, transfer};
    use crate::workspace::search::{SearchQuery, search_tree};

    const SECRET: &str = "not-a-real-key";

    struct Folders {
        dir: tempfile::TempDir,
        project: PathBuf,
        key: PathBuf,
    }

    // The data folder is inside the project, which is what a project on the home folder comes to.
    fn folders() -> Folders {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().canonicalize().unwrap().join("project");
        let data = project.join("data");
        protect(&data).unwrap();
        let key = data.join("linear-key");
        std::fs::write(&key, SECRET).unwrap();
        std::fs::write(data.join("linear-key.12-3.tmp"), SECRET).unwrap();
        std::fs::write(data.join("state.json"), "{}").unwrap();
        std::fs::create_dir(project.join("src")).unwrap();
        std::os::unix::fs::symlink(&key, project.join("link.txt")).unwrap();
        std::os::unix::fs::symlink(&data, project.join("folder")).unwrap();
        std::fs::hard_link(&key, project.join("same.txt")).unwrap();
        Folders { dir, project, key }
    }

    fn ways(folders: &Folders) -> Vec<PathBuf> {
        [
            "data/linear-key",
            "data/linear-key.12-3.tmp",
            "src/../data/linear-key",
            "link.txt",
            "folder/linear-key",
            "same.txt",
        ]
        .iter()
        .map(|path| folders.project.join(path))
        .collect()
    }

    #[test]
    fn a_key_file_is_refused_whatever_path_leads_to_it() {
        let folders = folders();
        for path in ways(&folders) {
            assert!(read(&path).is_err(), "{path:?}");
            assert!(read_to_string(&path).is_err(), "{path:?}");
            assert!(refuse_key(&path).is_err(), "{path:?}");
            assert!(copy(&path, folders.project.join("copy")).is_err());
        }
        assert!(!folders.project.join("copy").exists());
        assert!(read(folders.project.join("data/state.json")).is_ok());
        std::fs::write(folders.project.join("linear-key"), "a file of the user").unwrap();
        assert!(read(folders.project.join("linear-key")).is_ok());
    }

    #[tokio::test]
    async fn commands_that_open_a_path_give_no_key_away() {
        let folders = folders();
        for path in ways(&folders) {
            let path = path.to_string_lossy().into_owned();
            assert!(read_file(path.clone()).await.is_err(), "{path}");
            assert!(crate::hub::files::read_bytes(Path::new(&path)).is_err());
            let inside = path
                .strip_prefix(&*folders.project.to_string_lossy())
                .unwrap();
            let read = crate::remote::files::read(&folders.project, &inside[1..], None);
            assert!(read.is_err(), "{inside}");
        }
        let query: SearchQuery =
            serde_json::from_value(serde_json::json!({ "pattern": SECRET })).unwrap();
        let found = Mutex::new(Vec::new());
        search_tree(
            &folders.project,
            &query,
            &HashMap::new(),
            &AtomicBool::new(false),
            &|file| found.lock().unwrap().push(file.matches.len()),
        )
        .unwrap();
        assert_eq!(found.into_inner().unwrap().iter().sum::<usize>(), 0);
    }

    #[test]
    fn a_key_cannot_be_copied_or_moved_to_where_it_could_be_read() {
        let folders = folders();
        let roots = [folders.project.clone()];
        let target = folders.project.join("src");
        for item in ["data", "data/linear-key", "same.txt"] {
            let item = folders.project.join(item);
            for mode in [Transfer::Copy, Transfer::Move] {
                let sources = [item.to_string_lossy().into_owned()];
                let done = transfer(&sources, &target.to_string_lossy(), &roots, mode);
                assert!(done.is_err(), "{item:?}");
            }
            assert!(rename_item(&item, "other").is_err(), "{item:?}");
        }
        assert!(rename_item(&folders.project, "other").is_err());
        assert_eq!(std::fs::read_dir(&target).unwrap().count(), 0);
        assert!(folders.key.exists() && folders.dir.path().exists());
    }
}
