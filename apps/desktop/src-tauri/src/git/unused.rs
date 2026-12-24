use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::ignored_files;
use super::worktrees::{
    Cleanup, CreatedWorktree, check_ref, commit_of, create, listed, output, remove_listed, run,
    same_path, succeeds, trimmed, uncommitted,
};
use crate::error::{AppError, AppResult};

// A git operation that is not finished, or one that runs right now.
const UNDER_WAY: &[&str] = &[
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "BISECT_LOG",
    "rebase-merge",
    "rebase-apply",
    "sequencer",
    "index.lock",
    "HEAD.lock",
];

const NAMES_TRIED: u32 = 100;

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    Files,
    // Files whose changes `git status` was told not to show.
    HiddenChanges,
    Commits,
    // No other branch or tag holds the commit it started from.
    LastHolder,
    OtherBranch,
    Pushed,
    Stash,
    UnderWay,
    Submodules,
    Locked,
    Shared,
    LanguageServer,
    Process,
    Unclear,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Usage {
    Unused,
    Used { by: Reason },
    // No checkout and not known to git, as after a removal that did not finish. The folder may still hold remains.
    Gone { branch_kept: bool },
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct BroughtBack {
    // None when the commit it started from is gone.
    worktree: Option<CreatedWorktree>,
    branch_taken: bool,
    folder_taken: bool,
}

fn has_branch(root: &Path, branch: &str) -> bool {
    let reference = format!("refs/heads/{branch}");
    succeeds(root, &["rev-parse", "--verify", "--quiet", &reference])
}

// A branch that got a commit and was reset, or a commit on a detached HEAD, lives on only in a reflog.
fn only_ever_at(dir: &Path, reference: &str, start: &str) -> AppResult<Option<usize>> {
    let log = run(dir, &["reflog", "show", "--format=%H", reference])?;
    let is_only = log.lines().all(|commit| commit == start);
    Ok(is_only.then(|| log.lines().count()))
}

fn has_stash(root: &Path, branch: &str) -> AppResult<bool> {
    let (wip, named) = (format!("WIP on {branch}: "), format!("On {branch}: "));
    Ok(run(root, &["stash", "list", "--format=%gs"])?
        .lines()
        .any(|line| line.starts_with(&wip) || line.starts_with(&named)))
}

fn is_pushed(root: &Path, branch: &str) -> AppResult<bool> {
    let setting = format!("branch.{branch}.remote");
    let upstream = output(root, &["config", "--get", &setting])?;
    match upstream.status.code() {
        Some(0) => return Ok(true),
        Some(1) => {}
        _ => return Err(super::failure(&upstream, "git config failed")),
    }
    let tracking = format!("refs/remotes/**/{branch}");
    Ok(!run(root, &["for-each-ref", "--count=1", &tracking])?.is_empty())
}

fn is_held_elsewhere(root: &Path, branch: &str, start: &str) -> AppResult<bool> {
    if succeeds(root, &["merge-base", "--is-ancestor", start, "HEAD"]) {
        return Ok(true);
    }
    let own = format!("refs/heads/{branch}");
    let holders = run(
        root,
        &[
            "for-each-ref",
            "--count=2",
            "--format=%(refname)",
            "--contains",
            start,
            "refs/heads",
            "refs/remotes",
            "refs/tags",
        ],
    )?;
    Ok(holders.lines().any(|holder| holder != own))
}

fn has_hidden_changes(worktree: &Path) -> AppResult<bool> {
    let files = run(worktree, &["ls-files", "-v", "-z"])?;
    Ok(files.split('\0').any(|entry| {
        let Some((tag, path)) = entry.split_once(' ') else {
            return false;
        };
        // A sparse checkout also marks files with S, but leaves them off the disk.
        tag.starts_with(|tag: char| tag.is_ascii_lowercase())
            || (tag == "S" && fs::symlink_metadata(worktree.join(path)).is_ok())
    }))
}

// Every error, and every answer that is not plain, has to end as "used".
pub fn usage(root: &Path, worktree: &Path, branch: &str, start: &str) -> AppResult<Usage> {
    check_ref(root, branch)?;
    if start.len() < 40 || !start.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(AppError::msg(format!("{start} is not a commit")));
    }
    let used = |by| Ok(Usage::Used { by });
    let items = listed(root)?;
    let Some(index) = items
        .iter()
        .position(|item| same_path(&item.path, worktree))
    else {
        return if fs::symlink_metadata(worktree.join(".git")).is_ok() {
            used(Reason::Unclear)
        } else {
            Ok(Usage::Gone {
                branch_kept: has_branch(root, branch),
            })
        };
    };
    let item = &items[index];
    let is_own_folder =
        fs::canonicalize(root)?.starts_with(fs::canonicalize(&item.path).unwrap_or_default());
    if index == 0 || item.prunable || !item.path.is_dir() || is_own_folder {
        return used(Reason::Unclear);
    }
    if item.locked {
        return used(Reason::Locked);
    }
    if item.branch.as_deref() != Some(branch) {
        return used(Reason::OtherBranch);
    }
    let is_shared = items.iter().enumerate().any(|(at, other)| {
        at != index
            && (other.branch.as_deref() == Some(branch) || other.path.starts_with(&item.path))
    });
    if is_shared {
        return used(Reason::Shared);
    }

    if trimmed(worktree, &["rev-parse", "HEAD"])? != start {
        return used(Reason::Commits);
    }
    match (
        only_ever_at(root, &format!("refs/heads/{branch}"), start)?,
        only_ever_at(worktree, "HEAD", start)?,
    ) {
        (Some(1), Some(1..)) => {}
        (Some(0), _) | (_, Some(0)) => return used(Reason::Unclear),
        _ => return used(Reason::Commits),
    }

    let git_dir = PathBuf::from(trimmed(worktree, &["rev-parse", "--absolute-git-dir"])?);
    let has = |name: &str| fs::symlink_metadata(git_dir.join(name)).is_ok();
    if UNDER_WAY.iter().any(|name| has(name)) {
        return used(Reason::UnderWay);
    }
    if has("modules") {
        return used(Reason::Submodules);
    }
    let own_refs = [
        "for-each-ref",
        "--count=1",
        "refs/worktree",
        "refs/bisect",
        "refs/rewritten",
    ];
    if !run(worktree, &own_refs)?.is_empty() {
        return used(Reason::UnderWay);
    }
    if has_stash(root, branch)? {
        return used(Reason::Stash);
    }
    if is_pushed(root, branch)? {
        return used(Reason::Pushed);
    }
    if !is_held_elsewhere(root, branch, start)? {
        return used(Reason::LastHolder);
    }
    if uncommitted(worktree)? > 0 {
        return used(Reason::Files);
    }
    if has_hidden_changes(worktree)? {
        return used(Reason::HiddenChanges);
    }
    Ok(Usage::Unused)
}

// Git deletes the branch only while it still points at `start`, so a commit made meanwhile stays on it.
fn delete_branch(root: &Path, branch: &str, start: &str) -> bool {
    let is_free = listed(root).is_ok_and(|items| {
        items
            .iter()
            .all(|item| item.branch.as_deref() != Some(branch))
    });
    let reference = format!("refs/heads/{branch}");
    is_free && succeeds(root, &["update-ref", "-d", &reference, start])
}

pub fn remove(
    root: &Path,
    worktree: &Path,
    branch: &str,
    start: &str,
    user: impl FnOnce() -> Option<Reason>,
    before_removal: impl FnOnce(),
) -> AppResult<Cleanup> {
    let kept = || {
        Ok::<_, AppError>(match usage(root, worktree, branch, start)? {
            Usage::Unused => None,
            Usage::Used { by } => Some(Cleanup::Used { by }),
            Usage::Gone { branch_kept } => Some(Cleanup::Gone { branch_kept }),
        })
    };
    if let Some(kept) = kept()? {
        return Ok(kept);
    }
    let ignored = ignored_files::at_risk(root, worktree);
    if !ignored.is_safe() {
        return Ok(Cleanup::IgnoredFiles { ignored });
    }
    if let Some(by) = user() {
        return Ok(Cleanup::Used { by });
    }
    before_removal();
    // The checks above can take seconds, so everything in the worktree is looked at once more.
    let ignored = ignored_files::at_risk(root, worktree);
    if !ignored.is_safe() {
        return Ok(Cleanup::IgnoredFiles { ignored });
    }
    if let Some(kept) = kept()? {
        return Ok(kept);
    }
    remove_listed(root, worktree, false)?;
    Ok(if delete_branch(root, branch, start) {
        Cleanup::Removed
    } else {
        Cleanup::BranchKept
    })
}

fn numbered(name: &str, is_free: impl Fn(&str) -> bool) -> AppResult<String> {
    std::iter::once(name.to_string())
        .chain((2..NAMES_TRIED).map(|number| format!("{name}-{number}")))
        .find(|name| is_free(name))
        .ok_or_else(|| AppError::msg(format!("Every name like {name} is taken")))
}

// Git keeps branches like files, so `mood` and `mood/x` cannot both exist.
fn is_blocked(root: &Path, branch: &str) -> bool {
    branch
        .match_indices('/')
        .any(|(end, _)| has_branch(root, &branch[..end]))
}

fn is_free_branch(root: &Path, branch: &str) -> bool {
    let below = format!("refs/heads/{branch}/");
    !has_branch(root, branch)
        && run(root, &["for-each-ref", "--count=1", &below]).is_ok_and(|found| found.is_empty())
}

fn is_free_folder(root: &Path, folder: &Path) -> bool {
    // Removes the folder only when it is empty.
    if fs::symlink_metadata(folder).is_ok() && fs::remove_dir(folder).is_err() {
        return false;
    }
    let real = match (folder.parent().map(fs::canonicalize), folder.file_name()) {
        (Some(Ok(parent)), Some(name)) => parent.join(name),
        _ => folder.to_path_buf(),
    };
    let Ok(items) = listed(root) else {
        return false;
    };
    let Some(item) = items.iter().skip(1).find(|item| item.path == real) else {
        return true;
    };
    // Its folder is gone. Without a branch, the registration may be all that still knows its commits.
    let path = item.path.to_string_lossy();
    !item.locked && item.branch.is_some() && succeeds(root, &["worktree", "remove", "--", &path])
}

// Whatever took the branch or the folder meanwhile is somebody else's, so the worktree gets new ones.
pub fn bring_back(root: &Path, top: &Path, branch: &str, start: &str) -> AppResult<BroughtBack> {
    if !top.is_absolute() {
        return Err(AppError::msg("The worktree's folder is not a full path"));
    }
    let Ok(start) = commit_of(root, start) else {
        return Ok(BroughtBack {
            worktree: None,
            branch_taken: false,
            folder_taken: false,
        });
    };
    let wanted = if is_blocked(root, branch) {
        branch.replace('/', "-")
    } else {
        branch.to_string()
    };
    let name = numbered(&wanted, |name| is_free_branch(root, name))?;
    let folder = top.to_string_lossy().into_owned();
    let place = numbered(&folder, |place| is_free_folder(root, Path::new(place)))?;
    let made = create(root, Path::new(&place), &name, &start)?;
    Ok(BroughtBack {
        branch_taken: made.branch != branch,
        folder_taken: made.root != folder,
        worktree: Some(made),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const BRANCH: &str = "mood/ask-abcd";

    struct Fixture {
        _dir: tempfile::TempDir,
        root: PathBuf,
        top: PathBuf,
        path: PathBuf,
        start: String,
    }

    fn sh(dir: &Path, args: &[&str]) -> String {
        run(dir, args).unwrap()
    }

    fn commit(dir: &Path, name: &str) {
        fs::write(dir.join(name), "text\n").unwrap();
        sh(dir, &["add", "--", name]);
        sh(dir, &["commit", "-q", "-m", name]);
    }

    fn made() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap().join("project");
        fs::create_dir_all(&root).unwrap();
        sh(&root, &["init", "-q", "-b", "main"]);
        sh(&root, &["config", "user.name", "Test"]);
        sh(&root, &["config", "user.email", "test@example.com"]);
        fs::write(
            root.join(".gitignore"),
            ".env*\nnode_modules/\nnotes/\n.cache/\n",
        )
        .unwrap();
        sh(&root, &["add", ".gitignore"]);
        commit(&root, "a.txt");
        fs::write(root.join(".env"), "SECRET=1\n").unwrap();
        let start = trimmed(&root, &["rev-parse", "HEAD"]).unwrap();
        let top = root.parent().unwrap().join("worktrees/ask-abcd");
        let path = PathBuf::from(create(&root, &top, BRANCH, "main").unwrap().path);
        Fixture {
            _dir: dir,
            root,
            top,
            path,
            start,
        }
    }

    impl Fixture {
        fn usage(&self) -> Usage {
            usage(&self.root, &self.path, BRANCH, &self.start).unwrap()
        }

        fn remove(&self) -> Cleanup {
            self.remove_after(|| ())
        }

        fn remove_after(&self, before: impl FnOnce()) -> Cleanup {
            remove(&self.root, &self.path, BRANCH, &self.start, || None, before).unwrap()
        }

        #[track_caller]
        fn assert_kept(&self, by: Reason) {
            assert_eq!(self.usage(), Usage::Used { by });
            assert_eq!(self.remove(), Cleanup::Used { by });
            assert!(self.path.is_dir());
            assert!(has_branch(&self.root, BRANCH));
        }
    }

    #[test]
    fn an_unused_worktree_goes_with_its_branch_and_comes_back_as_it_was() {
        let at = made();
        fs::create_dir_all(at.path.join("node_modules/pkg")).unwrap();
        fs::write(at.path.join("node_modules/pkg/index.js"), "x\n").unwrap();
        assert_eq!(at.usage(), Usage::Unused);
        assert_eq!(at.remove(), Cleanup::Removed);
        assert!(!at.path.exists());
        assert!(!has_branch(&at.root, BRANCH));
        assert_eq!(at.usage(), Usage::Gone { branch_kept: false });

        commit(&at.root, "later.txt");
        let back = bring_back(&at.root, &at.top, BRANCH, &at.start).unwrap();
        assert!(!back.branch_taken && !back.folder_taken);
        let worktree = back.worktree.unwrap();
        assert_eq!(Path::new(&worktree.path), at.path);
        assert_eq!(Path::new(&worktree.root), at.top);
        assert_eq!(worktree.branch, BRANCH);
        assert_eq!(sh(&at.path, &["rev-parse", "HEAD"]).trim(), at.start);
        assert_eq!(
            fs::read_to_string(at.path.join(".env")).unwrap(),
            "SECRET=1\n"
        );
        assert!(!at.path.join("later.txt").exists());
        assert_eq!(at.usage(), Usage::Unused);
    }

    #[test]
    fn a_turn_can_be_rolled_back_after_the_worktree_went_and_came_back() {
        use crate::git::snapshots::{SnapshotRef, restore, take};
        let at = made();
        fs::write(at.path.join("a.txt"), "edited\n").unwrap();
        take(&at.path, "t", 1).unwrap();
        fs::write(at.path.join("a.txt"), "text\n").unwrap();
        take(&at.path, "t", 2).unwrap();
        assert_eq!(at.remove(), Cleanup::Removed);
        bring_back(&at.root, &at.top, BRANCH, &at.start).unwrap();
        restore(&at.path, "t", &SnapshotRef::Turn { turn: 1 }).unwrap();
        assert_eq!(
            fs::read_to_string(at.path.join("a.txt")).unwrap(),
            "edited\n"
        );
        restore(&at.path, "t", &SnapshotRef::Turn { turn: 2 }).unwrap();
        assert_eq!(at.usage(), Usage::Unused);
    }

    #[test]
    fn a_changed_a_staged_and_a_new_file_keep_it() {
        let at = made();
        fs::write(at.path.join("a.txt"), "edited\n").unwrap();
        at.assert_kept(Reason::Files);
        sh(&at.path, &["add", "-A"]);
        at.assert_kept(Reason::Files);

        let at = made();
        sh(&at.root, &["config", "status.showUntrackedFiles", "no"]);
        fs::write(at.path.join("new.txt"), "x\n").unwrap();
        at.assert_kept(Reason::Files);
        // Git's own check in the removal has to see it as well.
        assert!(remove_listed(&at.root, &at.path, false).is_err());
        assert!(at.path.join("new.txt").is_file());
    }

    #[test]
    fn a_change_git_was_told_to_overlook_keeps_it() {
        for flag in ["--assume-unchanged", "--skip-worktree"] {
            let at = made();
            sh(&at.path, &["update-index", flag, "a.txt"]);
            fs::write(at.path.join("a.txt"), "edited\n").unwrap();
            at.assert_kept(Reason::HiddenChanges);
        }
    }

    #[test]
    fn a_commit_keeps_it_also_when_only_a_reflog_still_knows_it() {
        let at = made();
        commit(&at.path, "b.txt");
        at.assert_kept(Reason::Commits);
        sh(&at.path, &["reset", "-q", "--hard", &at.start]);
        at.assert_kept(Reason::Commits);

        let at = made();
        sh(&at.path, &["checkout", "-q", "--detach"]);
        commit(&at.path, "b.txt");
        sh(&at.path, &["checkout", "-q", BRANCH]);
        at.assert_kept(Reason::Commits);
    }

    #[test]
    fn a_branch_of_its_own_choice_keeps_it() {
        let at = made();
        sh(&at.path, &["branch", "-m", "my-name"]);
        assert_eq!(
            at.remove(),
            Cleanup::Used {
                by: Reason::OtherBranch
            }
        );
        assert!(at.path.is_dir() && has_branch(&at.root, "my-name"));

        let at = made();
        sh(&at.path, &["checkout", "-q", "--detach"]);
        at.assert_kept(Reason::OtherBranch);
    }

    #[test]
    fn an_operation_under_way_keeps_it() {
        for name in ["MERGE_HEAD", "rebase-merge", "CHERRY_PICK_HEAD"] {
            let at = made();
            let git_dir = trimmed(&at.path, &["rev-parse", "--absolute-git-dir"]).unwrap();
            fs::write(Path::new(&git_dir).join(name), &at.start).unwrap();
            at.assert_kept(Reason::UnderWay);
        }
        let at = made();
        sh(&at.path, &["bisect", "start"]);
        at.assert_kept(Reason::UnderWay);
    }

    #[test]
    fn a_stash_made_on_the_branch_keeps_it_and_one_made_elsewhere_does_not() {
        for args in [&["stash"][..], &["stash", "push", "-m", "later"]] {
            let at = made();
            fs::write(at.path.join("a.txt"), "edited\n").unwrap();
            sh(&at.path, args);
            at.assert_kept(Reason::Stash);
        }
        let at = made();
        fs::write(at.root.join("a.txt"), "edited\n").unwrap();
        sh(&at.root, &["stash"]);
        assert_eq!(at.usage(), Usage::Unused);
    }

    #[test]
    fn a_pushed_branch_keeps_it() {
        for args in [
            &["push", "-q", "-u", "far/away", BRANCH][..],
            &["push", "-q", "far/away", BRANCH],
        ] {
            let at = made();
            let remote = at.root.parent().unwrap().join("remote.git");
            let remote = remote.to_string_lossy().into_owned();
            sh(&at.root, &["init", "-q", "--bare", &remote]);
            sh(&at.root, &["remote", "add", "far/away", &remote]);
            sh(&at.path, args);
            at.assert_kept(Reason::Pushed);
        }
    }

    #[test]
    fn the_last_branch_that_holds_a_commit_is_kept() {
        let at = made();
        sh(&at.root, &["commit", "-q", "--amend", "-m", "reworded"]);
        at.assert_kept(Reason::LastHolder);
        sh(&at.root, &["branch", "also", &at.start]);
        assert_eq!(at.usage(), Usage::Unused);
    }

    #[test]
    fn a_locked_worktree_and_one_with_another_inside_are_kept() {
        let at = made();
        sh(
            &at.root,
            &[
                "worktree",
                "lock",
                "--reason",
                "mine",
                at.top.to_str().unwrap(),
            ],
        );
        at.assert_kept(Reason::Locked);

        let at = made();
        let inner = at.path.join("node_modules/inner");
        sh(
            &at.root,
            &["worktree", "add", "-q", "--detach", inner.to_str().unwrap()],
        );
        at.assert_kept(Reason::Shared);
    }

    #[test]
    fn ignored_files_that_exist_only_there_keep_it() {
        let at = made();
        fs::create_dir_all(at.path.join("notes")).unwrap();
        fs::write(at.path.join("notes/plan.md"), "mine\n").unwrap();
        assert_eq!(at.usage(), Usage::Unused);
        assert!(matches!(at.remove(), Cleanup::IgnoredFiles { .. }));
        assert!(at.path.join("notes/plan.md").is_file());
    }

    #[test]
    fn a_language_server_or_a_process_in_it_keeps_it() {
        let at = made();
        for by in [Reason::LanguageServer, Reason::Process] {
            let result = remove(
                &at.root,
                &at.path,
                BRANCH,
                &at.start,
                || Some(by),
                || panic!("removed although it is used"),
            );
            assert_eq!(result.unwrap(), Cleanup::Used { by });
        }
        assert!(at.path.is_dir());
    }

    #[test]
    fn what_happens_between_the_check_and_the_removal_is_kept() {
        let at = made();
        assert_eq!(
            at.remove_after(|| commit(&at.path, "b.txt")),
            Cleanup::Used {
                by: Reason::Commits
            }
        );
        assert!(at.path.join("b.txt").is_file());

        let at = made();
        let file = at.path.join("new.txt");
        assert_eq!(
            at.remove_after(|| fs::write(&file, "x\n").unwrap()),
            Cleanup::Used { by: Reason::Files }
        );
        assert!(file.is_file());
    }

    #[test]
    fn a_branch_that_moved_after_the_last_check_stays() {
        let at = made();
        commit(&at.path, "b.txt");
        let moved = trimmed(&at.path, &["rev-parse", "HEAD"]).unwrap();
        remove_listed(&at.root, &at.path, false).unwrap();
        assert!(!delete_branch(&at.root, BRANCH, &at.start));
        assert_eq!(sh(&at.root, &["rev-parse", BRANCH]).trim(), moved);
        assert_eq!(at.usage(), Usage::Gone { branch_kept: true });
        assert_eq!(at.remove(), Cleanup::Gone { branch_kept: true });
    }

    #[test]
    fn an_unclear_answer_never_reads_as_unused() {
        let at = made();
        assert!(usage(&at.root, &at.path, BRANCH, "main").is_err());
        assert!(usage(&at.root, &at.path, "--all", &at.start).is_err());
        let own = usage(&at.root, &at.root, "main", &at.start).unwrap();
        assert_eq!(
            own,
            Usage::Used {
                by: Reason::Unclear
            }
        );
        let log = trimmed(
            &at.root,
            &[
                "rev-parse",
                "--path-format=absolute",
                "--git-path",
                "logs/refs/heads/mood/ask-abcd",
            ],
        )
        .unwrap();
        fs::remove_file(log).unwrap();
        at.assert_kept(Reason::Unclear);
        fs::remove_dir_all(&at.path).unwrap();
        assert_eq!(
            at.usage(),
            Usage::Used {
                by: Reason::Unclear
            }
        );
    }

    #[test]
    fn a_name_or_folder_taken_meanwhile_is_left_alone() {
        let at = made();
        at.remove();
        sh(&at.root, &["branch", BRANCH]);
        fs::create_dir_all(&at.top).unwrap();
        fs::write(at.top.join("mine.txt"), "x\n").unwrap();
        let back = bring_back(&at.root, &at.top, BRANCH, &at.start).unwrap();
        assert!(back.branch_taken && back.folder_taken);
        let worktree = back.worktree.unwrap();
        assert_eq!(worktree.branch, format!("{BRANCH}-2"));
        assert!(worktree.root.ends_with("ask-abcd-2"));
        assert!(at.top.join("mine.txt").is_file());

        let at = made();
        at.remove();
        fs::create_dir_all(&at.top).unwrap();
        let back = bring_back(&at.root, &at.top, BRANCH, &at.start).unwrap();
        assert!(!back.folder_taken);
    }

    #[test]
    fn a_start_that_is_gone_is_told() {
        let at = made();
        at.remove();
        let gone = "0123456789".repeat(4);
        let back = bring_back(&at.root, &at.top, BRANCH, &gone).unwrap();
        assert!(back.worktree.is_none());
        assert!(!at.top.exists());
    }

    // Git takes the files and the registration, and fails at the end over what it may not delete.
    #[cfg(unix)]
    #[test]
    fn a_removal_that_fails_half_way_counts_as_done() {
        use std::os::unix::fs::PermissionsExt;
        let at = made();
        let held = at.path.join(".cache/held");
        fs::create_dir_all(&held).unwrap();
        fs::write(held.join("blob"), "x\n").unwrap();
        fs::set_permissions(&held, fs::Permissions::from_mode(0o555)).unwrap();
        let result = at.remove();
        let usage = at.usage();
        fs::set_permissions(&held, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(result, Cleanup::Removed);
        assert_eq!(usage, Usage::Gone { branch_kept: false });
        assert!(!at.path.join("a.txt").exists());
        let back = bring_back(&at.root, &at.top, BRANCH, &at.start).unwrap();
        assert!(back.folder_taken);
        assert!(
            Path::new(&back.worktree.unwrap().path)
                .join("a.txt")
                .is_file()
        );
    }

    #[test]
    fn an_ignored_file_written_after_the_first_look_keeps_it() {
        let at = made();
        let note = at.path.join("notes/plan.md");
        let result = at.remove_after(|| {
            fs::create_dir_all(note.parent().unwrap()).unwrap();
            fs::write(&note, "mine\n").unwrap();
        });
        assert!(matches!(result, Cleanup::IgnoredFiles { .. }), "{result:?}");
        assert!(note.is_file());
    }

    #[test]
    fn a_branch_that_blocks_the_name_does_not_block_the_worktree() {
        for (blocker, name) in [
            ("mood", "mood-ask-abcd"),
            ("mood/ask-abcd/x", "mood/ask-abcd-2"),
        ] {
            let at = made();
            at.remove();
            sh(&at.root, &["branch", blocker]);
            let back = bring_back(&at.root, &at.top, BRANCH, &at.start).unwrap();
            assert!(back.branch_taken && !back.folder_taken);
            assert_eq!(back.worktree.unwrap().branch, name);
        }
    }

    #[test]
    fn a_missing_worktree_registered_there_gives_way_unless_it_would_lose_something() {
        for (args, gives_way) in [(&["-b", "theirs"][..], true), (&["--detach"], false)] {
            let at = made();
            at.remove();
            let top = at.top.to_str().unwrap();
            let other = at.top.with_file_name("other");
            for place in [top, other.to_str().unwrap()] {
                let own = format!("{}-{}", args.last().unwrap(), place.len());
                let args = if args.len() == 2 {
                    vec!["-b", &own]
                } else {
                    args.to_vec()
                };
                sh(
                    &at.root,
                    &[&["worktree", "add", "-q"], &args[..], &[place]].concat(),
                );
                fs::remove_dir_all(place).unwrap();
            }
            let back = bring_back(&at.root, &at.top, BRANCH, &at.start).unwrap();
            assert_eq!(back.folder_taken, !gives_way);
            // Only that one registration went.
            assert!(sh(&at.root, &["worktree", "list"]).contains("/other "));
        }
    }
}
