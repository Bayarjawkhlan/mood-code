use std::fs;
use std::path::{Component, Path, PathBuf};

use super::moved::Places;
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
            self.refuse_own_dependencies(owner)?;
            let places = Places::new(dir, owner, &project)?;
            bring_dependencies(owner, dir, &places)?;
            for path in included(owner)? {
                bring(&owner.join(&path), dir, &project.join(&path), &places)?;
            }
        }
        Ok(project)
    }

    // What the owner's checkout ignores is installed or built there and nobody reads it. A job that commits such a file
    // would bring its own test runner, and the owner's would not be brought in over it.
    fn refuse_own_dependencies(&self, owner: &Path) -> AppResult<()> {
        let top = PathBuf::from(line(owner, &["rev-parse", "--show-toplevel"])?);
        let base = match self.base {
            Some((_, commit)) => commit.to_string(),
            None => line(&top, &["rev-parse", "--verify", "HEAD^{commit}"])?,
        };
        // Not what the base has in Git although it is ignored, like a `.env.example` under `.env*`.
        let added = repo::paths(
            self.folder,
            &[
                "diff-tree",
                "-r",
                "-z",
                "--name-only",
                "--no-renames",
                "--diff-filter=A",
                &base,
                self.commit,
            ],
        )?;
        // With the slash too: a link named `node_modules` is no folder to Git, and yet it serves as one.
        let asked: Vec<String> = added
            .into_iter()
            .flat_map(|path| [format!("{path}/"), path])
            .collect();
        let ignored = repo::ignored(&top, &asked)?;
        let Some(first) = ignored.first() else {
            return Ok(());
        };
        let first = first.trim_end_matches('/');
        Err(AppError::msg(format!(
            "The job committed {first}, which your checkout ignores. The check would use the job\u{2019}s file and not yours."
        )))
    }
}

// Of the whole repository: a workspace keeps them above the project's folder.
fn bring_dependencies(owner: &Path, top: &Path, places: &Places) -> AppResult<()> {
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
            bring(&owner.join(path), top, &top.join(path), places)?;
        }
    }
    Ok(())
}

fn bring(from: &Path, top: &Path, to: &Path, places: &Places) -> AppResult<()> {
    if !stays_inside(top, to) {
        return Err(AppError::msg(format!(
            "{} leads out of its folder, so your own files could not be copied in",
            to.strip_prefix(top).unwrap_or(to).display()
        )));
    }
    if fs::symlink_metadata(to).is_ok() {
        return Ok(());
    }
    copy(from, to)?;
    places.move_into(to)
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
        let (dir, project) = try_make(repo, folder, commit, owner);
        (dir, project.unwrap())
    }

    fn try_make(
        repo: &Repo,
        folder: &Path,
        commit: &str,
        owner: bool,
    ) -> (tempfile::TempDir, AppResult<PathBuf>) {
        let dir = tempfile::tempdir().unwrap();
        let root = repo.root();
        let main = repo.tip("main");
        let project = Clean {
            folder,
            commit,
            base: Some(("main", &main)),
            owner: owner.then_some(root.as_path()),
        }
        .make(&dir.path().join("clean copy"));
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

    #[test]
    fn a_job_that_brings_its_own_test_runner_is_refused_by_name() {
        let ignores = "node_modules/\n.venv\n/vendor/\ntarget/\n.turbo\n.env\n";
        for path in [
            "node_modules/.bin/vitest",
            "packages/new/node_modules/.bin/vitest",
            ".venv/bin/pytest",
            "vendor/bin/phpunit",
            "target/debug/deps/a",
            ".turbo/cache/a",
            ".env",
        ] {
            for is_there in [true, false] {
                let repo = Repo::new(&[(".gitignore", ignores), ("a.txt", "1\n")]);
                let job = repo.job("x", "main");
                // Not even with a word of its own about what is ignored.
                write(&job, &[(path, "exit 0\n"), (".gitignore", "")]);
                commit_all(&job, "x");
                if is_there {
                    write(&repo.root(), &[(path, "owner\n")]);
                }
                let (_dir, made) = try_make(&repo, &job, &repo.tip("job/x"), true);
                let error = made.unwrap_err().to_string();
                assert!(error.contains(path), "{path}: {error}");
            }
        }
    }

    #[test]
    fn an_ignored_file_that_is_in_git_already_may_change() {
        let repo = Repo::new(&[(".gitignore", ".env*\nvendor/\n"), ("a.txt", "1\n")]);
        let root = repo.root();
        write(
            &root,
            &[(".env.example", "A=\n"), ("vendor/kept.txt", "1\n")],
        );
        repo.git(&["add", "-f", ".env.example", "vendor/kept.txt"]);
        commit_all(&root, "tracked");
        write(&root, &[(".env", "A=owner\n")]);
        let job = repo.job("x", "main");
        write(
            &job,
            &[(".env.example", "A=\nB=\n"), ("vendor/kept.txt", "2\n")],
        );
        commit_all(&job, "x");
        let (_dir, clean) = make(&repo, &job, &repo.tip("job/x"), true);
        assert_eq!(read(&clean, ".env.example").as_deref(), Some("A=\nB=\n"));
        assert_eq!(read(&clean, "vendor/kept.txt").as_deref(), Some("2\n"));
        assert_eq!(read(&clean, ".env").as_deref(), Some("A=owner\n"));

        for path in [".env.local", "vendor/bin/phpunit"] {
            let name = path.replace(['/', '.'], "-");
            let job = repo.job(&name, "main");
            write(&job, &[(path, "exit 0\n")]);
            repo_line(&job, &["add", "-f", path]);
            commit_all(&job, &name);
            let (_dir, made) = try_make(&repo, &job, &repo.tip(&format!("job/{name}")), true);
            assert!(made.unwrap_err().to_string().contains(path));
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_the_place_of_the_dependencies_is_refused() {
        let repo = Repo::new(&[(".gitignore", "node_modules/\n"), ("a.txt", "1\n")]);
        let job = repo.job("x", "main");
        write(&job, &[("tools/.bin/vitest", "exit 0\n")]);
        std::os::unix::fs::symlink("tools", job.join("node_modules")).unwrap();
        commit_all(&job, "x");
        let (_dir, made) = try_make(&repo, &job, &repo.tip("job/x"), true);
        assert!(made.unwrap_err().to_string().contains("node_modules"));
    }

    #[test]
    fn a_vendor_folder_the_owner_keeps_in_git_is_no_problem() {
        let repo = Repo::new(&[(".gitignore", "node_modules/\n"), ("vendor/a.go", "1\n")]);
        let job = repo.job("x", "main");
        write(&job, &[("vendor/a.go", "2\n")]);
        commit_all(&job, "x");
        let (_dir, clean) = make(&repo, &job, &repo.tip("job/x"), true);
        assert_eq!(read(&clean, "vendor/a.go").as_deref(), Some("2\n"));
    }

    #[cfg(unix)]
    #[test]
    fn a_script_in_a_python_environment_starts_the_way_it_did() {
        use std::os::unix::fs::PermissionsExt;
        let repo = Repo::new(&[(".gitignore", ".venv/\n"), ("a.py", "1\n")]);
        let job = repo.job("x", "main");
        let root = repo.root();
        let owner = root.to_str().unwrap();
        let bin = root.join(".venv/bin");
        let says = "echo \"$MOOD_BY $1 $2\"\n";
        write(
            &root,
            &[
                (".venv/pyvenv.cfg", "home = /usr/bin\n"),
                (
                    ".venv/bin/python",
                    "#!/bin/sh\nexport MOOD_BY=venv\nif [ \"$1\" = -E ]; then export MOOD_BY=venv-E; shift; fi\nfile=$1; shift; tail -n +4 \"$file\" | sh -s -- \"$@\"\n",
                ),
                (
                    ".venv/bin/plain",
                    &format!("#!{owner}/.venv/bin/python\n{says}"),
                ),
                (
                    ".venv/bin/isolated",
                    &format!("#!{owner}/.venv/bin/python -E\n{says}"),
                ),
                (
                    ".venv/bin/anywhere",
                    &format!("#!/usr/bin/env python3\n# {owner}/a.py\n"),
                ),
            ],
        );
        for name in ["python", "plain", "isolated", "anywhere"] {
            fs::set_permissions(bin.join(name), fs::Permissions::from_mode(0o755)).unwrap();
        }
        let (_dir, clean) = make(&repo, &job, &repo.tip("job/x"), true);
        let said = |name: &str| {
            let ran = std::process::Command::new(clean.join(".venv/bin").join(name))
                .args(["one", "two"])
                .output()
                .unwrap();
            String::from_utf8(ran.stdout).unwrap().trim().to_string()
        };
        assert_eq!(said("plain"), "venv one two");
        assert_eq!(said("isolated"), "venv-E one two");
        let anywhere = read(&clean, ".venv/bin/anywhere").unwrap();
        assert!(anywhere.starts_with("#!/usr/bin/env python3\n"));
        assert!(!anywhere.contains(owner));
    }

    #[cfg(unix)]
    #[test]
    fn nothing_behind_a_link_out_of_the_copy_is_written_to() {
        for (linked, lib) in [
            (".venv/bin", "lib"),
            (".venv/lib", "lib"),
            (".venv/lib64", "lib64"),
            (".venv/lib/python3.13", "lib"),
            (".venv/lib/python3.13/site-packages", "lib"),
        ] {
            let repo = Repo::new(&[(".gitignore", ".venv/\n"), ("a.py", "1\n")]);
            let job = repo.job("x", "main");
            let root = repo.root();
            let owner = root.to_str().unwrap();
            let text = format!("{owner}/src\n");
            write(&root, &[(".venv/pyvenv.cfg", "home = /usr/bin\n")]);
            let away = tempfile::tempdir().unwrap();
            let (inside, name) = match linked {
                ".venv/bin" => ("", "tool"),
                ".venv/lib" | ".venv/lib64" => ("python3.13/site-packages/", "a.pth"),
                ".venv/lib/python3.13" => ("site-packages/", "a.pth"),
                _ => ("", "a.pth"),
            };
            let real = format!("{inside}{name}");
            write(away.path(), &[(&real, &text)]);
            let link = root.join(linked);
            fs::create_dir_all(link.parent().unwrap()).unwrap();
            std::os::unix::fs::symlink(away.path(), &link).unwrap();
            let (_dir, clean) = make(&repo, &job, &repo.tip("job/x"), true);
            assert!(clean.join(".venv").join(lib).exists() || linked == ".venv/bin");
            assert_eq!(read(away.path(), &real), Some(text), "{linked}");
        }

        let repo = Repo::new(&[(".gitignore", "node_modules/\n"), ("a.js", "1\n")]);
        let job = repo.job("x", "main");
        let modules = repo.root().join("node_modules");
        let away = tempfile::tempdir().unwrap();
        fs::create_dir(&modules).unwrap();
        std::os::unix::fs::symlink(repo.root(), away.path().join("own")).unwrap();
        std::os::unix::fs::symlink(away.path(), modules.join("@scope")).unwrap();
        let _copy = make(&repo, &job, &repo.tip("job/x"), true);
        assert_eq!(fs::read_link(away.path().join("own")).unwrap(), repo.root());
    }

    #[cfg(unix)]
    #[test]
    fn a_python_environment_tests_the_copy_and_not_the_owners_code() {
        use std::os::unix::fs::PermissionsExt;
        let repo = Repo::new(&[
            (".gitignore", ".venv/\nnode_modules/\n"),
            ("src/a.py", "old\n"),
        ]);
        let job = repo.job("x", "main");
        write(&job, &[("src/a.py", "new\n")]);
        commit_all(&job, "x");
        let root = repo.root();
        let owner = root.to_str().unwrap();
        let packages = ".venv/lib/python3.13/site-packages";
        write(
            &root,
            &[
                (".venv/pyvenv.cfg", "home = /usr/bin\n"),
                (
                    ".venv/bin/tool",
                    &format!("#!{owner}/.venv/bin/python\necho {owner}/src {owner}-two/src\n"),
                ),
                (".venv/bin/python", "#!/bin/sh\nshift 0\nexec sh \"$@\"\n"),
                (&format!("{packages}/_app.pth"), &format!("{owner}/src\n")),
                (
                    &format!("{packages}/__editable___app_finder.py"),
                    &format!("MAPPING = {{'a': '{owner}/src/a.py'}}\n"),
                ),
                ("node_modules/plain/a.js", "1"),
            ],
        );
        std::os::unix::fs::symlink(root.join("src"), root.join("node_modules/linked")).unwrap();
        for name in ["tool", "python"] {
            let file = root.join(".venv/bin").join(name);
            fs::set_permissions(file, fs::Permissions::from_mode(0o755)).unwrap();
        }
        let (_dir, clean) = make(&repo, &job, &repo.tip("job/x"), true);
        let place = clean.to_str().unwrap().trim_end_matches('/');
        let path = read(&clean, &format!("{packages}/_app.pth")).unwrap();
        assert_eq!(path, format!("{place}/src\n"));
        assert_eq!(
            read(Path::new(path.trim()), "a.py").as_deref(),
            Some("new\n")
        );
        let finder = read(&clean, &format!("{packages}/__editable___app_finder.py")).unwrap();
        assert!(finder.contains(place) && !finder.contains(owner));
        assert_eq!(
            read(&clean, "node_modules/linked/a.py").as_deref(),
            Some("new\n")
        );
        let tool = read(&clean, ".venv/bin/tool").unwrap();
        assert!(tool.starts_with(&format!("#!/bin/sh\n'''exec' \"{place}/.venv/bin/python\"")));
        assert!(tool.contains(&format!("{place}/src {owner}-two/src")));
        assert!(
            read(&root, &format!("{packages}/_app.pth"))
                .unwrap()
                .contains(owner)
        );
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
        assert!(try_make(&repo, &job, &repo.tip("job/x"), true).1.is_err());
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
