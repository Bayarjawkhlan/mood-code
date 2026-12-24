use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

use crate::error::{AppError, AppResult};
use crate::system::process::kill_group;
use crate::system::shell::clean_env;

const POLL: Duration = Duration::from_millis(50);
const HOOK_LIMIT: Duration = Duration::from_secs(30 * 60);
const HOOK_OUTPUT_BYTES: u64 = 16 * 1024;

fn command(dir: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .current_dir(dir)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE")
        .env("GIT_TERMINAL_PROMPT", "0")
        // Paths are data here: a file named `:(top)x` is that file.
        .env("GIT_LITERAL_PATHSPECS", "1")
        .stdin(Stdio::null());
    command
}

pub fn output(dir: &Path, args: &[&str]) -> AppResult<Output> {
    command(dir)
        .args(args)
        .output()
        .map_err(|error| AppError::msg(format!("Could not run git: {error}")))
}

pub fn run(dir: &Path, args: &[&str]) -> AppResult<String> {
    let result = output(dir, args)?;
    if !result.status.success() {
        return Err(crate::git::failure(
            &result,
            &format!("git {} failed", args[0]),
        ));
    }
    Ok(String::from_utf8_lossy(&result.stdout).into_owned())
}

fn output_with(mut command: Command, input: &[u8]) -> AppResult<Output> {
    let mut file = tempfile::tempfile()?;
    file.write_all(input)?;
    file.seek(SeekFrom::Start(0))?;
    command
        .stdin(file)
        .output()
        .map_err(|error| AppError::msg(format!("Could not run git: {error}")))
}

// Those of the paths that `dir` ignores, tracked or not.
pub fn ignored(dir: &Path, paths: &[String]) -> AppResult<Vec<String>> {
    let mut asking = command(dir);
    // This command knows no literal paths. With `./` in front none is taken for a pattern.
    asking.env_remove("GIT_LITERAL_PATHSPECS").args([
        "check-ignore",
        "--no-index",
        "-z",
        "--stdin",
    ]);
    let list: String = paths.iter().map(|path| format!("./{path}\0")).collect();
    let result = output_with(asking, list.as_bytes())?;
    // 1 says that there are none.
    if !matches!(result.status.code(), Some(0 | 1)) {
        return Err(crate::git::failure(&result, "git check-ignore failed"));
    }
    Ok(String::from_utf8_lossy(&result.stdout)
        .split('\0')
        .filter_map(|path| path.strip_prefix("./"))
        .map(str::to_string)
        .collect())
}

pub fn run_with(dir: &Path, args: &[&str], input: &[u8]) -> AppResult<String> {
    let mut running = command(dir);
    running.args(args);
    let result = output_with(running, input)?;
    if !result.status.success() {
        return Err(crate::git::failure(
            &result,
            &format!("git {} failed", args[0]),
        ));
    }
    Ok(String::from_utf8_lossy(&result.stdout).into_owned())
}

pub fn line(dir: &Path, args: &[&str]) -> AppResult<String> {
    Ok(run(dir, args)?.trim_end_matches(['\n', '\r']).to_string())
}

pub fn is_true(dir: &Path, args: &[&str]) -> AppResult<bool> {
    let result = output(dir, args)?;
    match result.status.code() {
        Some(0) => Ok(true),
        Some(1) => Ok(false),
        _ => Err(crate::git::failure(
            &result,
            &format!("git {} failed", args[0]),
        )),
    }
}

pub fn paths(dir: &Path, args: &[&str]) -> AppResult<Vec<String>> {
    Ok(run(dir, args)?
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_string)
        .collect())
}

pub fn check_branch(root: &Path, name: &str) -> AppResult<()> {
    if name.starts_with('-') || !is_valid_branch(root, name)? {
        return Err(AppError::msg(format!("{name} is not a valid branch name")));
    }
    Ok(())
}

fn is_valid_branch(root: &Path, name: &str) -> AppResult<bool> {
    Ok(
        output(root, &["check-ref-format", &format!("refs/heads/{name}")])?
            .status
            .success(),
    )
}

pub fn check_commit(id: &str) -> AppResult<()> {
    if (id.len() == 40 || id.len() == 64) && id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Ok(());
    }
    Err(AppError::msg(format!("{id} is not a commit")))
}

// None when there is no such branch; an error when Git could not say.
pub fn branch_commit(root: &Path, branch: &str) -> AppResult<Option<String>> {
    let name = format!("refs/heads/{branch}");
    if !is_true(root, &["show-ref", "--verify", "--quiet", &name])? {
        return Ok(None);
    }
    line(
        root,
        &["rev-parse", "--verify", &format!("{name}^{{commit}}")],
    )
    .map(Some)
}

pub fn tree_of(root: &Path, commit: &str) -> AppResult<String> {
    line(
        root,
        &["rev-parse", "--verify", &format!("{commit}^{{tree}}")],
    )
}

pub fn is_ancestor(root: &Path, commit: &str, of: &str) -> AppResult<bool> {
    is_true(root, &["merge-base", "--is-ancestor", commit, of])
}

pub fn git_dir(dir: &Path) -> AppResult<PathBuf> {
    line(dir, &["rev-parse", "--absolute-git-dir"]).map(PathBuf::from)
}

pub fn count(root: &Path, revisions: &[&str]) -> AppResult<u32> {
    let mut args = vec!["rev-list", "--count"];
    args.extend(revisions);
    line(root, &args)?
        .parse()
        .map_err(|_| AppError::msg("git rev-list gave no number"))
}

pub struct Checkout {
    pub path: PathBuf,
    pub branch: Option<String>,
    pub is_gone: bool,
}

// The first one is the project's own checkout.
pub fn checkouts(root: &Path) -> AppResult<Vec<Checkout>> {
    let text = run(root, &["worktree", "list", "--porcelain", "-z"])?;
    Ok(text
        .split("\0\0")
        .filter_map(|block| {
            let mut found = Checkout {
                path: PathBuf::new(),
                branch: None,
                is_gone: false,
            };
            for field in block.split('\0') {
                if let Some(path) = field.strip_prefix("worktree ") {
                    found.path = PathBuf::from(path);
                } else if let Some(name) = field.strip_prefix("branch refs/heads/") {
                    found.branch = Some(name.to_string());
                } else if field.starts_with("prunable") || field == "bare" {
                    found.is_gone = true;
                }
            }
            (!found.path.as_os_str().is_empty()).then_some(found)
        })
        .collect())
}

pub enum Hooked {
    Done,
    Failed(String),
}

// For the commands that run the repository's hooks. A hook is code from the repository, so it gets what the check gets:
// no secrets of the app, a limit, and an end of its whole process group.
pub fn run_hooked(dir: &Path, args: &[&str]) -> AppResult<Hooked> {
    run_hooked_within(dir, args, HOOK_LIMIT)
}

fn run_hooked_within(dir: &Path, args: &[&str], limit: Duration) -> AppResult<Hooked> {
    let mut log = tempfile::tempfile()?;
    let mut command = command(dir);
    let signs_with_ssh = config(dir, "gpg.format").as_deref() == Some("ssh");
    command.args(args).env_clear().envs(clean_env());
    command
        // Some hooks skip themselves in CI, and these commits are the user's own.
        .env_remove("CI")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .env("GIT_MERGE_AUTOEDIT", "no")
        .stdin(Stdio::null())
        .stdout(log.try_clone()?)
        .stderr(log.try_clone()?);
    if signs_with_ssh && let Some(agent) = std::env::var_os("SSH_AUTH_SOCK") {
        command.env("SSH_AUTH_SOCK", agent);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not run git: {error}")))?;
    let until = Instant::now() + limit;
    let status = loop {
        if let Some(status) = child.try_wait()? {
            break status;
        }
        if Instant::now() > until {
            kill_group(Some(child.id()));
            let _ = child.wait();
            return Ok(Hooked::Failed(format!(
                "It took longer than {} minutes and was stopped.\n{}",
                limit.as_secs() / 60,
                end_of(&mut log)?
            )));
        }
        std::thread::sleep(POLL);
    };
    if status.success() {
        return Ok(Hooked::Done);
    }
    let text = end_of(&mut log)?;
    Ok(Hooked::Failed(if text.is_empty() {
        format!("git {} failed without a word", args[0])
    } else {
        text
    }))
}

fn end_of(log: &mut File) -> AppResult<String> {
    let length = log.seek(SeekFrom::End(0))?;
    log.seek(SeekFrom::Start(length.saturating_sub(HOOK_OUTPUT_BYTES)))?;
    let mut bytes = Vec::new();
    log.read_to_end(&mut bytes)?;
    Ok(super::check::plain(&String::from_utf8_lossy(&bytes))
        .trim()
        .to_string())
}

pub fn config(dir: &Path, key: &str) -> Option<String> {
    line(dir, &["config", "--get", key]).ok()
}

#[cfg(test)]
pub mod testing {
    use super::{Path, PathBuf, branch_commit, line};

    pub struct Repo {
        dir: tempfile::TempDir,
    }

    impl Repo {
        pub fn new(files: &[(&str, &str)]) -> Self {
            let repo = Self {
                dir: tempfile::tempdir().unwrap(),
            };
            std::fs::create_dir(repo.root()).unwrap();
            repo.git(&["init", "-q", "-b", "main"]);
            repo.git(&["config", "user.name", "Owner"]);
            repo.git(&["config", "user.email", "owner@example.com"]);
            repo.git(&["config", "commit.gpgsign", "false"]);
            write(&repo.root(), files);
            commit_all(&repo.root(), "start");
            repo
        }

        pub fn root(&self) -> PathBuf {
            self.dir.path().canonicalize().unwrap().join("main")
        }

        pub fn git(&self, args: &[&str]) -> String {
            line(&self.root(), args).unwrap()
        }

        pub fn job(&self, name: &str, base: &str) -> PathBuf {
            let path = self.dir.path().canonicalize().unwrap().join(name);
            let branch = format!("job/{name}");
            self.git(&[
                "worktree",
                "add",
                "-q",
                "-b",
                &branch,
                path.to_str().unwrap(),
                base,
            ]);
            path
        }

        pub fn tip(&self, branch: &str) -> String {
            branch_commit(&self.root(), branch).unwrap().unwrap()
        }

        pub fn hook(&self, name: &str, script: &str) {
            let path = self.root().join(".git/hooks").join(name);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
    }

    pub fn write(dir: &Path, files: &[(&str, &str)]) {
        for (path, text) in files {
            let path = dir.join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        }
    }

    pub fn commit_all(dir: &Path, message: &str) {
        line(dir, &["add", "-A"]).unwrap();
        line(dir, &["commit", "-q", "-m", message]).unwrap();
    }

    pub fn repo_line(dir: &Path, args: &[&str]) -> String {
        line(dir, args).unwrap()
    }

    pub fn read(dir: &Path, path: &str) -> Option<String> {
        crate::system::guarded::read_to_string(dir.join(path)).ok()
    }
}

#[cfg(test)]
mod tests {
    use super::testing::*;
    use super::*;

    #[test]
    fn a_hook_that_hangs_is_ended_and_sees_no_secrets() {
        let repo = Repo::new(&[("a.txt", "1")]);
        repo.hook("pre-commit", "env > ../env.txt; echo waiting; sleep 30");
        write(&repo.root(), &[("a.txt", "2")]);
        repo.git(&["add", "-A"]);
        let started = Instant::now();
        let ended = run_hooked_within(
            &repo.root(),
            &["commit", "-m", "x"],
            // Long enough for the hook to start on a busy machine.
            Duration::from_secs(3),
        )
        .unwrap();
        assert!(matches!(ended, Hooked::Failed(text) if text.contains("waiting")));
        assert!(started.elapsed() < Duration::from_secs(10));
        let seen = read(&repo.root(), "../env.txt").unwrap();
        assert!(seen.contains("PATH=") && !seen.contains("CARGO_MANIFEST_DIR"));
    }

    #[test]
    fn checkouts_are_told_apart() {
        let repo = Repo::new(&[("a.txt", "1")]);
        repo.job("x", "main");
        let found: Vec<_> = checkouts(&repo.root())
            .unwrap()
            .into_iter()
            .map(|checkout| checkout.branch)
            .collect();
        assert_eq!(found, [Some("main".into()), Some("job/x".into())]);
        assert_eq!(branch_commit(&repo.root(), "gone").unwrap(), None);
        assert!(check_commit("HEAD").is_err() && check_branch(&repo.root(), "-x").is_err());
    }
}
