use std::path::Path;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::State;

use super::repo::{self, Hooked, branch_commit, line, run, tree_of};
use crate::error::{AppError, AppResult, blocking};
use crate::git::snapshots::{start_commit, whole_tree};
use crate::git::source_control::GitProbe;
use crate::git::worktrees::upstream_ref;

const MAX_PATHS: usize = 20;

#[derive(Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Operation {
    Merge,
    Rebase,
    CherryPick,
    Revert,
    Bisect,
    Other,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Committed {
    Done { commit: String, tree: String },
    HookFailed { output: String },
    // The agent left a merge half done, or another branch checked out.
    Unfinished { operation: Operation },
    OtherBranch { branch: Option<String> },
    TooLarge { paths: Vec<String> },
}

pub fn cut(mut paths: Vec<String>) -> Vec<String> {
    paths.truncate(MAX_PATHS);
    paths
}

pub fn operation_in(git_dir: &Path) -> Option<Operation> {
    let has = |name: &str| git_dir.join(name).exists();
    if has("rebase-merge") || has("rebase-apply") {
        Some(Operation::Rebase)
    } else if has("MERGE_HEAD") {
        Some(Operation::Merge)
    } else if has("CHERRY_PICK_HEAD") {
        Some(Operation::CherryPick)
    } else if has("REVERT_HEAD") {
        Some(Operation::Revert)
    } else if has("BISECT_LOG") {
        Some(Operation::Bisect)
    } else if has("sequencer") {
        Some(Operation::Other)
    } else {
        None
    }
}

pub fn changed_paths(dir: &Path) -> AppResult<Vec<String>> {
    let status = run(
        dir,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--no-renames",
            "--untracked-files=all",
            "--ignore-submodules=none",
        ],
    )?;
    Ok(status
        .split('\0')
        .filter_map(|entry| entry.get(3..))
        .map(str::to_string)
        .collect())
}

pub fn head_of(dir: &Path) -> AppResult<(String, String)> {
    let commit = line(dir, &["rev-parse", "--verify", "HEAD^{commit}"])?;
    let tree = tree_of(dir, &commit)?;
    Ok((commit, tree))
}

pub fn current_branch(dir: &Path) -> AppResult<Option<String>> {
    let name = repo::output(dir, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    Ok(name
        .status
        .success()
        .then(|| String::from_utf8_lossy(&name.stdout).trim().to_string()))
}

// Everything the job left in its worktree, with the repository's own hooks and the user's name.
pub fn commit(worktree: &Path, branch: &str, message: &str) -> AppResult<Committed> {
    let on = current_branch(worktree)?;
    let git_dir = repo::git_dir(worktree)?;
    let has_open_files = !run(worktree, &["ls-files", "--unmerged", "-z"])?.is_empty();
    match operation_in(&git_dir) {
        // A merge the agent resolved but did not commit is finished by the commit below.
        Some(Operation::Merge) if !has_open_files => {}
        Some(operation) => return Ok(Committed::Unfinished { operation }),
        None if has_open_files => {
            return Ok(Committed::Unfinished {
                operation: Operation::Other,
            });
        }
        None => {}
    }
    if on.as_deref() != Some(branch) {
        return Ok(Committed::OtherBranch { branch: on });
    }
    let is_merging = git_dir.join("MERGE_HEAD").exists();
    if is_merging || !changed_paths(worktree)?.is_empty() {
        let large = whole_tree(worktree)?.skipped;
        if !large.is_empty() {
            return Ok(Committed::TooLarge { paths: cut(large) });
        }
        let top = line(worktree, &["rev-parse", "--show-toplevel"])?;
        let top = Path::new(&top);
        run(top, &["add", "-A"])?;
        // Line endings alone can show as a change that adds nothing.
        if is_merging || !repo::is_true(top, &["diff", "--cached", "--quiet"])? {
            let message = message.trim();
            let message = if message.is_empty() {
                "Work of a job"
            } else {
                message
            };
            let made = repo::run_hooked(top, &["commit", "--cleanup=whitespace", "-m", message])?;
            if let Hooked::Failed(output) = made {
                return Ok(Committed::HookFailed { output });
            }
        }
    }
    let (commit, tree) = head_of(worktree)?;
    Ok(Committed::Done { commit, tree })
}

// Where a job's change starts: the state its thread began with, else where its branch left the base or the remote's
// version of it, else the commit that is checked out now. Null in a folder without Git.
pub fn start(
    folder: &Path,
    base: Option<&str>,
    thread_id: Option<&str>,
) -> AppResult<Option<String>> {
    let inside = repo::output(folder, &["rev-parse", "--is-inside-work-tree"])?;
    if !inside.status.success() {
        let said = String::from_utf8_lossy(&inside.stderr).into_owned();
        // Any other failure must not pass for "there is no Git here".
        return if said.contains("not a git repository") {
            Ok(None)
        } else {
            Err(crate::git::failure(&inside, "git rev-parse failed"))
        };
    }
    if let Some(base) = base {
        repo::check_branch(folder, base)?;
        if branch_commit(folder, base)?.is_some() {
            let spec = format!("refs/heads/{base}");
            let upstream = upstream_ref(folder, base);
            let mut args = vec!["merge-base", "HEAD", spec.as_str()];
            args.extend(upstream.as_deref());
            return line(folder, &args).map(Some);
        }
    } else if let Some(id) = thread_id
        && let Some(commit) = start_commit(folder, id)?
    {
        return Ok(Some(commit));
    }
    head_of(folder).map(|(commit, _)| Some(commit))
}

#[tauri::command]
pub async fn job_commit(
    worktree: String,
    branch: String,
    message: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Committed> {
    probe.require().await?;
    blocking(move || commit(Path::new(&worktree), &branch, &message)).await
}

#[tauri::command]
pub async fn job_start(
    folder: String,
    base: Option<String>,
    thread_id: Option<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<Option<String>> {
    probe.require().await?;
    blocking(move || start(Path::new(&folder), base.as_deref(), thread_id.as_deref())).await
}

// Whether the work in a folder has taken a commit in.
#[tauri::command]
pub async fn job_holds(
    folder: String,
    commit: String,
    probe: State<'_, GitProbe>,
) -> AppResult<bool> {
    probe.require().await?;
    blocking(move || {
        repo::check_commit(&commit)?;
        repo::is_ancestor(Path::new(&folder), &commit, "HEAD")
    })
    .await
}

// Changes with every commit and file that a deleted worktree would take along, but for the files Git ignores. Large new
// files are not in the tree, so their size and time stand for them. Null when the folder is not there.
fn fingerprint(worktree: &Path) -> AppResult<Option<String>> {
    if !worktree.is_dir() {
        return Ok(None);
    }
    let (commit, _) = head_of(worktree)?;
    let whole = whole_tree(worktree)?;
    let mut parts = vec![commit, whole.id];
    for path in whole.skipped {
        let meta = std::fs::symlink_metadata(worktree.join(&path))?;
        let modified = meta.modified()?.duration_since(UNIX_EPOCH);
        let nanos = modified.map_or(0, |since| since.as_nanos());
        parts.push(format!("{path}:{}:{nanos}", meta.len()));
    }
    Ok(Some(parts.join("\n")))
}

#[tauri::command]
pub async fn job_fingerprint(
    worktree: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Option<String>> {
    probe.require().await?;
    blocking(move || fingerprint(Path::new(&worktree))).await
}

pub fn no_folder(folder: &Path) -> AppError {
    AppError::msg(format!("The folder {} is not there", folder.display()))
}

#[cfg(test)]
mod tests {
    use super::super::repo::testing::*;
    use super::*;

    #[test]
    fn what_is_left_is_committed_with_the_hooks_and_the_users_name() {
        let repo = Repo::new(&[("a.txt", "1\n")]);
        let job = repo.job("x", "main");
        write(&job, &[("a.txt", "2\n"), ("new/b.txt", "b\n")]);
        repo.hook("commit-msg", "echo hooked >> \"$1\"");
        let Committed::Done { commit: made, tree } = commit(&job, "job/x", "Fix #12: a").unwrap()
        else {
            panic!("not committed");
        };
        assert_eq!(repo.tip("job/x"), made);
        assert_eq!(tree, whole_tree(&job).unwrap().id);
        let said = repo.git(&["log", "-1", "--format=%an|%B", "job/x"]);
        assert_eq!(said, "Owner|Fix #12: a\nhooked");
        // Nothing left to commit is no new commit.
        let again = commit(&job, "job/x", "x").unwrap();
        assert_eq!(again, Committed::Done { commit: made, tree });
    }

    #[test]
    fn a_failing_hook_and_half_done_work_are_told_and_nothing_is_lost() {
        let repo = Repo::new(&[("a.txt", "1\n")]);
        let job = repo.job("x", "main");
        repo.hook("pre-commit", "echo 'lint: a.txt is wrong'; exit 1");
        write(&job, &[("a.txt", "2\n")]);
        assert_eq!(
            commit(&job, "job/x", "x").unwrap(),
            Committed::HookFailed {
                output: "lint: a.txt is wrong".into()
            }
        );
        assert_eq!(read(&job, "a.txt").as_deref(), Some("2\n"));
        repo.hook("pre-commit", "exit 0");
        commit(&job, "job/x", "x").unwrap();
        write(&repo.root(), &[("a.txt", "3\n")]);
        commit_all(&repo.root(), "other");
        assert!(run(&job, &["merge", "main"]).is_err());
        assert_eq!(
            commit(&job, "job/x", "x").unwrap(),
            Committed::Unfinished {
                operation: Operation::Merge
            }
        );
        // Resolved, but not committed.
        write(&job, &[("a.txt", "both\n")]);
        run(&job, &["add", "a.txt"]).unwrap();
        assert!(matches!(
            commit(&job, "job/x", "x").unwrap(),
            Committed::Done { .. }
        ));
        assert!(repo::is_ancestor(&job, "main", "job/x").unwrap());
        run(&job, &["checkout", "-q", "--detach"]).unwrap();
        assert_eq!(
            commit(&job, "job/x", "x").unwrap(),
            Committed::OtherBranch { branch: None }
        );
    }

    #[test]
    fn a_fingerprint_tells_two_states_with_as_many_files_apart() {
        let repo = Repo::new(&[("a.txt", "1\n")]);
        let job = repo.job("x", "main");
        write(&job, &[("b.txt", "one\n")]);
        let shown = fingerprint(&job).unwrap();
        assert_eq!(fingerprint(&job).unwrap(), shown);
        write(&job, &[("b.txt", "two\n")]);
        assert_ne!(fingerprint(&job).unwrap(), shown);
        write(&job, &[("b.txt", "one\n")]);
        assert_eq!(fingerprint(&job).unwrap(), shown);
        commit(&job, "job/x", "x").unwrap();
        assert_ne!(fingerprint(&job).unwrap(), shown);
        std::fs::remove_file(job.join(".git")).unwrap();
        assert!(fingerprint(&job).is_err());
    }

    #[test]
    fn a_fingerprint_covers_new_files_too_large_for_the_tree() {
        let repo = Repo::new(&[("a.txt", "1\n")]);
        let job = repo.job("x", "main");
        let large = std::fs::File::create(job.join("large.bin")).unwrap();
        large.set_len(200 * 1024 * 1024).unwrap();
        let shown = fingerprint(&job).unwrap().unwrap();
        assert!(shown.contains("large.bin"));
        large.set_len(200 * 1024 * 1024 + 1).unwrap();
        assert_ne!(fingerprint(&job).unwrap().unwrap(), shown);
        std::fs::remove_dir_all(&job).unwrap();
        assert_eq!(fingerprint(&job).unwrap(), None);
    }

    #[test]
    fn the_start_stays_where_the_branch_began() {
        let repo = Repo::new(&[("a.txt", "1\n")]);
        let began = repo.tip("main");
        let job = repo.job("x", "main");
        write(&repo.root(), &[("a.txt", "3\n")]);
        commit_all(&repo.root(), "other");
        assert_eq!(start(&job, Some("main"), None).unwrap(), Some(began));
        assert_eq!(
            start(&repo.root(), None, Some("no-snapshot")).unwrap(),
            Some(repo.tip("main"))
        );
        let plain = tempfile::tempdir().unwrap();
        assert_eq!(start(plain.path(), None, None).unwrap(), None);
    }
}
