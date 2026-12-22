use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::error::{AppError, AppResult};

// Folders a tool writes again on its next run.
const GENERATED: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "coverage",
    "venv",
    "Pods",
    "DerivedData",
    "__pycache__",
    ".next",
    ".nuxt",
    ".output",
    ".svelte-kit",
    ".turbo",
    ".cache",
    ".parcel-cache",
    ".expo",
    ".gradle",
    ".dart_tool",
    ".venv",
    ".tox",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
];

const CHUNK: usize = 64 * 1024;

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IgnoredFiles {
    count: u32,
    // False when the check hit a limit, so there may be more than `count`.
    complete: bool,
}

impl IgnoredFiles {
    pub const NONE: Self = Self {
        count: 0,
        complete: true,
    };
    pub const UNKNOWN: Self = Self {
        count: 0,
        complete: false,
    };

    pub fn is_safe(self) -> bool {
        self == Self::NONE
    }
}

#[derive(Clone, Copy)]
struct Limits {
    entries: u32,
    bytes: u64,
    found: u32,
    time: Duration,
}

const LIMITS: Limits = Limits {
    entries: 20_000,
    bytes: 256 * 1024 * 1024,
    found: 1_000,
    time: Duration::from_secs(3),
};

struct Check<'a> {
    worktree: &'a Path,
    project: &'a Path,
    left: Limits,
    deadline: Instant,
    count: u32,
}

// A limit was reached; what is left unchecked counts as at risk.
struct Stopped;

fn is_generated_folder(name: &str) -> bool {
    GENERATED.contains(&name)
}

fn is_generated_file(name: &str) -> bool {
    name == ".DS_Store" || name.ends_with(".log") || name.ends_with(".tsbuildinfo")
}

fn name_of(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn fill(file: &mut File, buffer: &mut [u8]) -> std::io::Result<usize> {
    let mut filled = 0;
    while filled < buffer.len() {
        match file.read(&mut buffer[filled..]) {
            Ok(0) => break,
            Ok(read) => filled += read,
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => {}
            Err(error) => return Err(error),
        }
    }
    Ok(filled)
}

impl Check<'_> {
    fn spend_entry(&mut self) -> Result<(), Stopped> {
        if self.left.entries == 0 || Instant::now() >= self.deadline {
            return Err(Stopped);
        }
        self.left.entries -= 1;
        Ok(())
    }

    fn lose(&mut self) -> Result<(), Stopped> {
        if self.count >= self.left.found {
            return Err(Stopped);
        }
        self.count += 1;
        Ok(())
    }

    // The copy as it would be after the removal: a link in the project that leads into the worktree is no copy.
    fn copy_of(&self, relative: &Path) -> Option<PathBuf> {
        let copy = fs::canonicalize(self.project.join(relative)).ok()?;
        (copy.is_file() && !copy.starts_with(self.worktree)).then_some(copy)
    }

    fn is_same(&mut self, file: &Path, size: u64, copy: &Path) -> Result<bool, Stopped> {
        if fs::metadata(copy).map(|meta| meta.len()).ok() != Some(size) {
            return Ok(false);
        }
        let (Ok(mut file), Ok(mut copy)) = (File::open(file), File::open(copy)) else {
            return Ok(false);
        };
        let mut ours = vec![0; CHUNK];
        let mut theirs = vec![0; CHUNK];
        loop {
            if self.left.bytes < CHUNK as u64 || Instant::now() >= self.deadline {
                return Err(Stopped);
            }
            self.left.bytes -= CHUNK as u64;
            let (Ok(read), Ok(other)) = (fill(&mut file, &mut ours), fill(&mut copy, &mut theirs))
            else {
                return Ok(false);
            };
            if ours[..read] != theirs[..other] {
                return Ok(false);
            }
            if read == 0 {
                return Ok(true);
            }
        }
    }

    fn visit(&mut self, relative: &Path) -> Result<(), Stopped> {
        self.spend_entry()?;
        let path = self.worktree.join(relative);
        let name = name_of(relative);
        let Ok(meta) = fs::symlink_metadata(&path) else {
            return self.lose();
        };
        // Removing a link leaves what it points to.
        if meta.is_symlink() {
            return Ok(());
        }
        if meta.is_dir() {
            if is_generated_folder(&name) {
                return Ok(());
            }
            let Ok(entries) = fs::read_dir(&path) else {
                return self.lose();
            };
            for entry in entries {
                let Ok(entry) = entry else {
                    self.lose()?;
                    continue;
                };
                self.visit(&relative.join(entry.file_name()))?;
            }
            return Ok(());
        }
        // Opening a pipe or a socket could block, and neither holds data on disk.
        if !meta.is_file() || is_generated_file(&name) {
            return Ok(());
        }
        let kept = match self.copy_of(relative) {
            Some(copy) => self.is_same(&path, meta.len(), &copy)?,
            None => false,
        };
        if kept { Ok(()) } else { self.lose() }
    }
}

fn top_level(dir: &Path) -> AppResult<PathBuf> {
    let top = super::worktrees::trimmed(dir, &["rev-parse", "--show-toplevel"])?;
    Ok(fs::canonicalize(top)?)
}

fn check(root: &Path, worktree: &Path, limits: Limits) -> AppResult<IgnoredFiles> {
    let worktree = top_level(worktree)?;
    let project = top_level(root)?;
    if worktree == project {
        return Err(AppError::msg("The project's own folder is not a worktree"));
    }
    // `traditional` names a wholly ignored folder once instead of listing what is in it.
    let text = super::worktrees::run(
        &worktree,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--ignored=traditional",
            "--untracked-files=normal",
        ],
    )?;
    let mut check = Check {
        worktree: &worktree,
        project: &project,
        left: limits,
        deadline: Instant::now() + limits.time,
        count: 0,
    };
    let mut complete = true;
    for path in text
        .split('\0')
        .filter_map(|entry| entry.strip_prefix("!! "))
    {
        if check.visit(Path::new(path.trim_end_matches('/'))).is_err() {
            complete = false;
            break;
        }
    }
    Ok(IgnoredFiles {
        count: check.count,
        complete,
    })
}

// Files git ignores that exist only in the worktree: `git worktree remove` deletes them without a word.
pub fn at_risk(root: &Path, worktree: &Path) -> IgnoredFiles {
    check(root, worktree, LIMITS).unwrap_or(IgnoredFiles::UNKNOWN)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::worktrees::run;

    const IGNORES: &str =
        ".env*\nnode_modules/\nbuild/\ndata/\n*.log\n*.sqlite\n.DS_Store\n*.tsbuildinfo\n";

    fn write(dir: &Path, name: &str, text: &str) {
        let path = dir.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn worktree() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        fs::create_dir_all(&root).unwrap();
        run(&root, &["init", "-q", "-b", "main"]).unwrap();
        run(&root, &["config", "user.name", "Test"]).unwrap();
        run(&root, &["config", "user.email", "test@example.com"]).unwrap();
        write(&root, ".gitignore", IGNORES);
        write(&root, "app/main.txt", "one\n");
        run(&root, &["add", "-A"]).unwrap();
        run(&root, &["commit", "-q", "-m", "init"]).unwrap();
        let path = dir.path().join("work");
        run(
            &root,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "work",
                path.to_str().unwrap(),
            ],
        )
        .unwrap();
        (dir, root, path)
    }

    fn found(count: u32) -> IgnoredFiles {
        IgnoredFiles {
            count,
            complete: true,
        }
    }

    #[test]
    fn an_identical_copy_in_the_project_is_safe_and_any_other_file_is_not() {
        let (_dir, root, path) = worktree();
        assert_eq!(at_risk(&root, &path), found(0));
        write(&root, ".env", "A=1\n");
        write(&path, ".env", "A=1\n");
        assert_eq!(at_risk(&root, &path), found(0));
        write(&path, ".env", "A=2\n");
        assert_eq!(at_risk(&root, &path), found(1));
        write(&path, "app/local.sqlite", "rows");
        assert_eq!(at_risk(&root, &path), found(2));
    }

    #[test]
    fn a_thread_in_a_subfolder_still_checks_the_whole_worktree() {
        let (_dir, root, path) = worktree();
        write(&path, ".env", "A=2\n");
        assert_eq!(at_risk(&root.join("app"), &path.join("app")), found(1));
    }

    #[test]
    fn generated_folders_and_files_do_not_count_but_other_ignored_folders_do() {
        let (_dir, root, path) = worktree();
        write(&path, "node_modules/pkg/index.js", "x");
        write(&path, "app/build/out.js", "x");
        write(&path, "debug.log", "x");
        write(&path, "app/.DS_Store", "x");
        write(&path, "tsconfig.tsbuildinfo", "x");
        assert_eq!(at_risk(&root, &path), found(0));

        fs::create_dir_all(path.join("data/empty")).unwrap();
        assert_eq!(at_risk(&root, &path), found(0));
        write(&path, "data/a.bin", "x");
        write(&path, "data/deep/b.bin", "x");
        write(&path, "data/node_modules/c.js", "x");
        write(&path, "data/run.log", "x");
        assert_eq!(at_risk(&root, &path), found(2));
    }

    #[test]
    fn an_ignored_file_in_a_tracked_build_folder_counts() {
        let (_dir, root, path) = worktree();
        write(&path, "build/keep.txt", "x");
        run(&path, &["add", "-f", "build/keep.txt"]).unwrap();
        run(&path, &["commit", "-q", "-m", "keep"]).unwrap();
        write(&path, "build/.env", "A=1\n");
        assert_eq!(at_risk(&root, &path), found(1));
    }

    #[cfg(unix)]
    #[test]
    fn links_do_not_count_and_a_link_back_into_the_worktree_is_no_copy() {
        use std::os::unix::fs::symlink;
        let (dir, root, path) = worktree();
        let outside = dir.path().join("outside");
        write(&outside, "big.bin", "x");
        fs::create_dir_all(path.join("data")).unwrap();
        symlink(&outside, path.join("data/link")).unwrap();
        assert_eq!(at_risk(&root, &path), found(0));

        write(&path, ".env", "A=1\n");
        symlink(path.join(".env"), root.join(".env")).unwrap();
        assert_eq!(at_risk(&root, &path), found(1));
    }

    #[test]
    fn a_limit_ends_the_check_and_the_rest_counts_as_at_risk() {
        let (_dir, root, path) = worktree();
        for index in 0..20 {
            write(&root, &format!("data/{index}.bin"), "same");
            write(&path, &format!("data/{index}.bin"), "same");
        }
        assert_eq!(at_risk(&root, &path), found(0));
        for limits in [
            Limits {
                entries: 5,
                ..LIMITS
            },
            Limits { bytes: 1, ..LIMITS },
            Limits {
                time: Duration::ZERO,
                ..LIMITS
            },
        ] {
            assert_eq!(check(&root, &path, limits).unwrap(), IgnoredFiles::UNKNOWN);
        }
        for index in 0..20 {
            write(&path, &format!("data/{index}.bin"), "edit");
        }
        let few = Limits { found: 3, ..LIMITS };
        assert_eq!(
            check(&root, &path, few).unwrap(),
            IgnoredFiles {
                count: 3,
                complete: false
            }
        );
    }

    #[test]
    fn a_folder_git_cannot_read_is_not_safe() {
        let (dir, root, _path) = worktree();
        assert!(!at_risk(&root, dir.path()).is_safe());
    }
}
