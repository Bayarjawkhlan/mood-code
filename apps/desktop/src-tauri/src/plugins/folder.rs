use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use super::{LanguageCount, catalog, sorted_counts};
use crate::error::{AppResult, blocking};

const MAX_DEPTH: usize = 8;
const MAX_ENTRIES: usize = 20_000;
const MAX_TIME: Duration = Duration::from_secs(2);

// Packages and build output: somebody else's files, or generated ones.
const SKIPPED: [&str; 15] = [
    "node_modules",
    "bower_components",
    "vendor",
    "target",
    "dist",
    "build",
    "out",
    "coverage",
    "venv",
    "site-packages",
    "__pycache__",
    "Pods",
    "Carthage",
    "DerivedData",
    "deps",
];

// macOS asks for a permission as soon as an app lists one of these, and somebody who picked the home folder did not
// ask for that.
const ASKED_FOR: [&str; 7] = [
    "Desktop",
    "Documents",
    "Downloads",
    "Library",
    "Movies",
    "Music",
    "Pictures",
];

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FolderLanguages {
    languages: Vec<LanguageCount>,
    readable: bool,
    complete: bool,
}

struct Limits {
    depth: usize,
    entries: usize,
    time: Duration,
}

fn read_names(root: &Path, left_out: &[PathBuf], limits: &Limits) -> FolderLanguages {
    let started = Instant::now();
    let mut counts: HashMap<&'static str, usize> = HashMap::new();
    let mut seen = 0;
    let mut readable = true;
    let mut complete = true;
    // Level by level, so a limit cuts off the deepest folders and not the last ones in the alphabet.
    let mut folders = VecDeque::from([(root.to_path_buf(), 1)]);
    'folders: while let Some((folder, depth)) = folders.pop_front() {
        let Ok(entries) = std::fs::read_dir(&folder) else {
            if depth == 1 {
                readable = false;
            }
            continue;
        };
        for entry in entries.filter_map(Result::ok) {
            if seen >= limits.entries || started.elapsed() >= limits.time {
                complete = false;
                break 'folders;
            }
            seen += 1;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if name.starts_with('.') {
                continue;
            }
            if kind.is_file() {
                if let Some(plugin) = catalog::for_file(&name) {
                    *counts.entry(plugin.id).or_default() += 1;
                }
            } else if kind.is_dir() && !SKIPPED.contains(&name.as_ref()) {
                let path = entry.path();
                if left_out.contains(&path) {
                    continue;
                }
                if depth < limits.depth {
                    folders.push_back((path, depth + 1));
                } else {
                    complete = false;
                }
            }
        }
    }
    FolderLanguages {
        languages: sorted_counts(counts),
        readable,
        complete,
    }
}

#[tauri::command]
pub async fn plugins_folder_languages(
    app: AppHandle,
    folder: String,
) -> AppResult<FolderLanguages> {
    let left_out: Vec<PathBuf> = match app.path().home_dir() {
        Ok(home) if cfg!(target_os = "macos") => {
            ASKED_FOR.iter().map(|name| home.join(name)).collect()
        }
        _ => Vec::new(),
    };
    blocking(move || {
        let limits = Limits {
            depth: MAX_DEPTH,
            entries: MAX_ENTRIES,
            time: MAX_TIME,
        };
        Ok(read_names(Path::new(&folder), &left_out, &limits))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIMITS: Limits = Limits {
        depth: 4,
        entries: 1000,
        time: Duration::from_secs(60),
    };

    fn folder(files: &[&str]) -> tempfile::TempDir {
        let temp = tempfile::tempdir().unwrap();
        for file in files {
            let path = temp.path().join(file);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, "").unwrap();
        }
        temp
    }

    fn plugins(found: &FolderLanguages) -> Vec<(&str, usize)> {
        found
            .languages
            .iter()
            .map(|count| (count.plugin, count.files))
            .collect()
    }

    #[test]
    fn languages_are_counted_without_packages_build_output_and_hidden_folders() {
        let temp = folder(&[
            "a.go",
            "cmd/b.go",
            "tool.py",
            "node_modules/x/index.js",
            "web/node_modules/y/index.js",
            "target/debug/build.rs",
            ".venv/lib/z.py",
        ]);
        let found = read_names(temp.path(), &[], &LIMITS);
        assert_eq!(plugins(&found), [("go", 2), ("python", 1)]);
        assert!(found.readable && found.complete);
    }

    #[test]
    fn a_folder_that_is_named_like_build_output_can_be_chosen_itself() {
        let temp = folder(&["build/a.go"]);
        let found = read_names(&temp.path().join("build"), &[], &LIMITS);
        assert_eq!(plugins(&found), [("go", 1)]);
    }

    #[test]
    fn an_empty_folder_is_readable_and_has_no_languages() {
        let found = read_names(folder(&[]).path(), &[], &LIMITS);
        assert_eq!(plugins(&found), []);
        assert!(found.readable && found.complete);
    }

    #[test]
    fn a_folder_that_cannot_be_listed_says_so() {
        let temp = folder(&["a.go"]);
        assert!(!read_names(&temp.path().join("gone"), &[], &LIMITS).readable);
    }

    #[cfg(unix)]
    #[test]
    fn a_closed_folder_inside_does_not_stop_the_rest() {
        use std::os::unix::fs::PermissionsExt;
        let temp = folder(&["a/closed.rs", "b/open.go"]);
        let closed = temp.path().join("a");
        std::fs::set_permissions(&closed, std::fs::Permissions::from_mode(0o000)).unwrap();
        let found = read_names(temp.path(), &[], &LIMITS);
        std::fs::set_permissions(&closed, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(found.readable);
        assert!(plugins(&found).contains(&("go", 1)));
    }

    #[test]
    fn a_limit_ends_the_reading_and_keeps_what_was_found() {
        let temp = folder(&["a.go", "b/c/d/e/deep.py", "b/f.go"]);
        let shallow = read_names(temp.path(), &[], &Limits { depth: 2, ..LIMITS });
        assert_eq!(plugins(&shallow), [("go", 2)]);
        assert!(!shallow.complete);

        let few = Limits {
            entries: 1,
            ..LIMITS
        };
        assert!(!read_names(temp.path(), &[], &few).complete);

        let no_time = Limits {
            time: Duration::ZERO,
            ..LIMITS
        };
        let late = read_names(temp.path(), &[], &no_time);
        assert_eq!(plugins(&late), []);
        assert!(late.readable && !late.complete);
    }

    #[test]
    fn a_folder_the_system_asks_about_is_read_only_when_it_was_chosen() {
        let temp = folder(&["Documents/a.go", "code/b.py"]);
        let left_out = [temp.path().join("Documents")];
        let home = read_names(temp.path(), &left_out, &LIMITS);
        assert_eq!(plugins(&home), [("python", 1)]);
        let chosen = read_names(&left_out[0], &left_out, &LIMITS);
        assert_eq!(plugins(&chosen), [("go", 1)]);
    }

    #[cfg(unix)]
    #[test]
    fn links_are_not_followed() {
        let temp = folder(&["a.go"]);
        std::os::unix::fs::symlink(temp.path(), temp.path().join("loop")).unwrap();
        let found = read_names(temp.path(), &[], &LIMITS);
        assert_eq!(plugins(&found), [("go", 1)]);
        assert!(found.complete);
    }
}
