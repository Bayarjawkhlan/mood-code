use std::fs;
use std::path::{Component, Path, PathBuf};

use super::repo::{self, line, run};
use super::work::no_folder;
use crate::error::{AppError, AppResult};
use crate::git::worktrees::included;

// A folder with exactly one commit in it, for the check that counts and for the reviewer. It is a repository of its own
// that only borrows the objects, so nothing an agent did to its worktree's index, or to the shared config, excludes and
// attributes, reaches it. What is not in the commit cannot help a job to pass.

// Folders a package manager fills. They come from the owner's checkout and never from the agent's.
const DEPENDENCIES: [&str; 7] = [
    "node_modules",
    ".venv",
    "venv",
    "vendor",
    "Pods",
    "bower_components",
    "deps",
];

pub struct Clean<'a> {
    // Any folder of the repository; its place in there is where the project is.
    pub folder: &'a Path,
    pub commit: &'a str,
    // The branch the work is for, so a command that compares with it finds it.
    pub base: Option<(&'a str, &'a str)>,
    // The owner's checkout of the project, for the files Git ignores. None leaves them out.
    pub owner: Option<&'a Path>,
}

impl Clean<'_> {
    // Returns the project's folder inside `dir`, which must not exist yet.
    pub fn make(&self, dir: &Path) -> AppResult<PathBuf> {
        if !self.folder.is_dir() {
            return Err(no_folder(self.folder));
        }
        repo::check_commit(self.commit)?;
        let common = line(
            self.folder,
            &["rev-parse", "--path-format=absolute", "--git-common-dir"],
        )?;
        let format = line(self.folder, &["rev-parse", "--show-object-format"])?;
        let prefix = line(self.folder, &["rev-parse", "--show-prefix"])?;
        fs::create_dir_all(dir)?;
        run(
            dir,
            &[
                "init",
                "--quiet",
                "--template=",
                &format!("--object-format={format}"),
            ],
        )?;
        let common = Path::new(&common);
        let objects = common.join("objects");
        let own = dir.join(".git");
        fs::create_dir_all(own.join("objects/info"))?;
        fs::write(
            own.join("objects/info/alternates"),
            format!("{}\n", objects.display()),
        )?;
        if common.join("shallow").is_file() {
            fs::copy(common.join("shallow"), own.join("shallow"))?;
        }
        let large_files = common.join("lfs");
        if large_files.is_dir() {
            run(
                dir,
                &["config", "lfs.storage", &large_files.to_string_lossy()],
            )?;
        }
        if let Some((branch, commit)) = self.base {
            repo::check_branch(dir, branch)?;
            repo::check_commit(commit)?;
            for name in ["heads", "remotes/origin"] {
                run(
                    dir,
                    &["update-ref", &format!("refs/{name}/{branch}"), commit],
                )?;
            }
        }
        run(
            dir,
            &[
                "-c",
                "core.hooksPath=/dev/null",
                "-c",
                "advice.detachedHead=false",
                "checkout",
                "--quiet",
                "--force",
                "--detach",
                self.commit,
            ],
        )?;
        let project = dir.join(prefix.trim_end_matches('/'));
        if !project.is_dir() {
            return Err(AppError::msg(
                "The commit does not hold the project's folder",
            ));
        }
        if let Some(owner) = self.owner {
            bring_dependencies(owner, dir)?;
            for path in included(owner)? {
                bring(&owner.join(&path), dir, &project.join(&path))?;
            }
        }
        Ok(project)
    }
}

// Of the whole repository: a workspace keeps them above the project's folder.
fn bring_dependencies(owner: &Path, top: &Path) -> AppResult<()> {
    let owner = PathBuf::from(line(owner, &["rev-parse", "--show-toplevel"])?);
    let ignored = repo::paths(
        &owner,
        &[
            "ls-files",
            "--others",
            "--ignored",
            "--exclude-standard",
            "--directory",
            "-z",
            "--",
            ".",
        ],
    )?;
    for path in ignored.iter().filter_map(|path| path.strip_suffix('/')) {
        if DEPENDENCIES.contains(&path.rsplit('/').next().unwrap_or(path)) {
            bring(&owner.join(path), top, &top.join(path))?;
        }
    }
    Ok(())
}

fn bring(from: &Path, top: &Path, to: &Path) -> AppResult<()> {
    if fs::symlink_metadata(to).is_ok() || !stays_inside(top, to) {
        return Ok(());
    }
    copy(from, to)
}

// The commit is an agent's work: a link in it must not lead the copy out of the folder.
fn stays_inside(top: &Path, to: &Path) -> bool {
    let Ok(relative) = to.strip_prefix(top) else {
        return false;
    };
    let mut at = top.to_path_buf();
    for part in relative.components() {
        let Component::Normal(name) = part else {
            return false;
        };
        at.push(name);
        match fs::symlink_metadata(&at) {
            Ok(meta) if meta.is_symlink() => return false,
            Ok(_) => {}
            Err(_) => return true,
        }
    }
    true
}

fn copy(from: &Path, to: &Path) -> AppResult<()> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    if clone_whole(from, to) {
        return Ok(());
    }
    crate::git::worktrees::copy_entry(from, to)
}

#[cfg(target_os = "macos")]
const CLONE_NOFOLLOW: u32 = 1;

// On APFS a whole folder is there at once and takes no space, however many files it holds.
#[cfg(target_os = "macos")]
fn clone_whole(from: &Path, to: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let c_path = |path: &Path| std::ffi::CString::new(path.as_os_str().as_bytes()).ok();
    let (Some(from), Some(to)) = (c_path(from), c_path(to)) else {
        return false;
    };
    // SAFETY: both are valid C strings that live through the call, and clonefile only reads them.
    unsafe { libc::clonefile(from.as_ptr(), to.as_ptr(), CLONE_NOFOLLOW) == 0 }
}

#[cfg(not(target_os = "macos"))]
fn clone_whole(_: &Path, _: &Path) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::super::repo::testing::*;
    use super::*;

    fn make(repo: &Repo, folder: &Path, commit: &str, owner: bool) -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = repo.root();
        let main = repo.tip("main");
        let project = Clean {
            folder,
            commit,
            base: Some(("main", &main)),
            owner: owner.then_some(root.as_path()),
        }
        .make(&dir.path().join("clean"))
        .unwrap();
        (dir, project)
    }

    #[test]
    fn only_what_is_in_the_commit_is_there() {
        let repo = Repo::new(&[
            ("a.test.js", "strict\n"),
            (".gitignore", "node_modules/\nlocal.js\n.env*\n"),
        ]);
        let job = repo.job("x", "main");
        run(&job, &["update-index", "--skip-worktree", "a.test.js"]).unwrap();
        fs::write(repo.root().join(".git/info/exclude"), "vitest.config.js\n").unwrap();
        fs::write(
            repo.root().join(".git/info/attributes"),
            "*.js filter=bad\n",
        )
        .unwrap();
        run(&job, &["config", "filter.bad.smudge", "echo weak"]).unwrap();
        write(
            &job,
            &[
                ("a.test.js", "weak\n"),
                ("vitest.config.js", "weak\n"),
                ("local.js", "weak\n"),
                ("node_modules/vitest/run.js", "weak\n"),
                ("real.js", "1\n"),
            ],
        );
        commit_all(&job, "x");
        write(
            &repo.root(),
            &[
                ("node_modules/vitest/run.js", "owner\n"),
                (".env.test", "KEY=1\n"),
            ],
        );
        let (_dir, clean) = make(&repo, &job, &repo.tip("job/x"), true);
        assert_eq!(read(&clean, "a.test.js").as_deref(), Some("strict\n"));
        assert_eq!(read(&clean, "real.js").as_deref(), Some("1\n"));
        assert_eq!(read(&clean, "vitest.config.js"), None);
        assert_eq!(read(&clean, "local.js"), None);
        assert_eq!(
            read(&clean, "node_modules/vitest/run.js").as_deref(),
            Some("owner\n")
        );
        assert_eq!(read(&clean, ".env.test").as_deref(), Some("KEY=1\n"));
        assert_eq!(
            line(&clean, &["rev-parse", "main"]).unwrap(),
            repo.tip("main")
        );
        // A write in the copy stays there.
        write(&clean, &[("node_modules/vitest/run.js", "changed\n")]);
        assert_eq!(
            read(&repo.root(), "node_modules/vitest/run.js").as_deref(),
            Some("owner\n")
        );
        let (_dir, bare) = make(&repo, &job, &repo.tip("job/x"), false);
        assert_eq!(read(&bare, ".env.test"), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_the_commit_leads_no_copy_outside() {
        let repo = Repo::new(&[
            (".gitignore", "node_modules/\n.env*\n"),
            ("app/a.txt", "1\n"),
        ]);
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("kept"), "mine").unwrap();
        let job = repo.job("x", "main");
        fs::remove_dir_all(job.join("app")).unwrap();
        std::os::unix::fs::symlink(outside.path(), job.join("app")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("kept"), job.join(".env.local")).unwrap();
        run(&job, &["add", "-A", "-f"]).unwrap();
        run(&job, &["commit", "-qm", "links"]).unwrap();
        write(
            &repo.root(),
            &[("app/node_modules/x.js", "1"), (".env.local", "KEY=1")],
        );
        let (_dir, _clean) = make(&repo, &job, &repo.tip("job/x"), true);
        assert_eq!(read(outside.path(), "kept").as_deref(), Some("mine"));
        assert!(!outside.path().join("node_modules").exists());
    }

    #[test]
    fn a_project_in_a_subfolder_is_found() {
        let repo = Repo::new(&[("apps/web/a.txt", "1\n"), ("b.txt", "1\n")]);
        let job = repo.job("x", "main");
        let (_dir, clean) = make(&repo, &job.join("apps/web"), &repo.tip("job/x"), false);
        assert_eq!(read(&clean, "a.txt").as_deref(), Some("1\n"));
        assert_eq!(read(&clean, "../../b.txt").as_deref(), Some("1\n"));
    }
}
