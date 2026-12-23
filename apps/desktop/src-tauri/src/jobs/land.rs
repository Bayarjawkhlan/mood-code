use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, State};

use super::mend::{self, Change, Mark, TakenBack, changes_between};
use super::repo::{self, Checkout, Hooked, branch_commit, is_ancestor, line, run, tree_of};
use super::work::{Operation, changed_paths, current_branch, cut, head_of, operation_in};
use crate::app::store::data_dir;
use crate::error::{AppError, AppResult, blocking};
use crate::git::source_control::GitProbe;
use crate::git::worktrees::upstream_ref;

// How finished work gets onto a branch. A branch only ever moves forward to a commit that already holds everything it
// had, and only from the commit the caller saw. Merging itself happens in the job's worktree or in one of its own, so
// what lands is the very commit the check and the review were about.

const NO_COMMIT: &str = "0000000000000000000000000000000000000000";

// What keeps a branch from moving while it is checked out. Nothing in the folder has been touched.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Obstacle {
    Changes {
        folder: String,
        paths: Vec<String>,
        count: usize,
    },
    Operation {
        folder: String,
        operation: Operation,
    },
    // Another Git command holds the index, or one that was cut off left its lock.
    Locked {
        folder: String,
    },
    // Files Git ignores or does not know, where the new version has a file of its own.
    InTheWay {
        folder: String,
        paths: Vec<String>,
    },
    Submodule {
        folder: String,
        paths: Vec<String>,
    },
    // Two files whose names differ only in case cannot both be in the folder.
    SameName {
        folder: String,
        paths: Vec<String>,
    },
    Sparse {
        folder: String,
    },
    SeveralCheckouts {
        folder: String,
    },
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Moved {
    Done { commit: String },
    // The branch had it already, for example after a crash right behind the move.
    Already { commit: String },
    // It is not where the caller saw it.
    Elsewhere { commit: Option<String> },
    Blocked { obstacle: Obstacle },
    // The branch stays, and these files of the checkout could not be brought back to it.
    Left { folder: String, paths: Vec<String> },
}

// What became of a move that was written down and may have been cut off.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Recovered {
    Done {
        commit: String,
    },
    // Nothing of it is left: the branch and the checkout are as they were before.
    Nothing {
        restored: Vec<String>,
    },
    Blocked {
        obstacle: Obstacle,
    },
    Left {
        folder: String,
        paths: Vec<String>,
        restored: Vec<String>,
    },
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Updated {
    Done { commit: String, tree: String },
    Conflict { files: Vec<String> },
    HookFailed { output: String },
}

// Commits the work holds that are nobody's job: the remote's version of the target has them, or the branch a landing
// branch began on.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FromOthers {
    name: String,
    count: u32,
    tip: String,
    // The target has no commit of its own beside them.
    can_forward: bool,
    is_on_base: bool,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LandLook {
    // None when the branch is gone.
    target: Option<String>,
    commit: Option<String>,
    tree: Option<String>,
    // None when the worktree is gone.
    uncommitted: Option<usize>,
    behind: u32,
    ahead: u32,
    conflicts: Vec<String>,
    is_landed: bool,
    // The change is counted from exactly what the target has now, so it shows all that would land and nothing else.
    is_start_current: bool,
    // Commits that would land and were there before the job began, so its own change does not show them.
    foreign: u32,
    others: Option<FromOthers>,
    // The folder the target is checked out in, and what stands in the way there.
    checkout: Option<String>,
    obstacle: Option<Obstacle>,
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

// A rebase or a bisect detaches HEAD, so Git no longer lists the branch it will write back to.
fn holds_branch(git_dir: &Path, branch: &str) -> bool {
    [
        "rebase-merge/head-name",
        "rebase-apply/head-name",
        "BISECT_START",
    ]
    .iter()
    .filter_map(|name| std::fs::read_to_string(git_dir.join(name)).ok())
    .any(|name| name.trim().trim_start_matches("refs/heads/") == branch)
}

struct Place {
    checkout: Option<Checkout>,
    obstacle: Option<Obstacle>,
}

fn place_of(root: &Path, branch: &str) -> AppResult<Place> {
    let mut holders = Vec::new();
    for checkout in repo::checkouts(root)? {
        if checkout.is_gone || !checkout.path.is_dir() {
            continue;
        }
        let git_dir = repo::git_dir(&checkout.path)?;
        if checkout.branch.as_deref() == Some(branch) || holds_branch(&git_dir, branch) {
            holders.push((checkout, git_dir));
        }
    }
    let Some((checkout, git_dir)) = holders.pop() else {
        return Ok(Place {
            checkout: None,
            obstacle: None,
        });
    };
    let folder = text(&checkout.path);
    let obstacle = if holders.is_empty() {
        state_obstacle(&checkout.path, &git_dir)?
    } else {
        Some(Obstacle::SeveralCheckouts { folder })
    };
    Ok(Place {
        checkout: Some(checkout),
        obstacle,
    })
}

fn state_obstacle(dir: &Path, git_dir: &Path) -> AppResult<Option<Obstacle>> {
    let folder = text(dir);
    if let Some(operation) = operation_in(git_dir) {
        return Ok(Some(Obstacle::Operation { folder, operation }));
    }
    if git_dir.join("index.lock").exists() {
        return Ok(Some(Obstacle::Locked { folder }));
    }
    let paths = changed_paths(dir)?;
    if !paths.is_empty() {
        let count = paths.len();
        return Ok(Some(Obstacle::Changes {
            folder,
            paths: cut(paths),
            count,
        }));
    }
    if repo::config(dir, "core.sparseCheckout").as_deref() == Some("true") {
        return Ok(Some(Obstacle::Sparse { folder }));
    }
    Ok(None)
}

// Whatever Git would write over without a word: ignored files, and files under or above a path that is new.
fn in_the_way(dir: &Path, changes: &[Change]) -> AppResult<Vec<String>> {
    let gone: HashSet<String> = changes
        .iter()
        .filter(|change| change.status == 'D')
        .map(|change| change.path.to_lowercase())
        .collect();
    let mut found = Vec::new();
    for change in changes.iter().filter(|change| change.status == 'A') {
        if let Some(parent) = mend::blocker(dir, &change.path) {
            if !gone.contains(&parent.to_lowercase()) {
                found.push(parent);
            }
            continue;
        }
        if let Ok(meta) = std::fs::symlink_metadata(dir.join(&change.path)) {
            let is_taken = if meta.is_dir() {
                !repo::paths(dir, &["ls-files", "--others", "-z", "--", &change.path])?.is_empty()
            } else {
                // On a disk that ignores case, a file that only changes its case is there already.
                !gone.contains(&change.path.to_lowercase())
            };
            if is_taken {
                found.push(change.path.clone());
            }
        }
    }
    found.dedup();
    Ok(found)
}

// Git was told not to look at these files (`--assume-unchanged`, `--skip-worktree`), so `git status` keeps quiet about
// edits in them and a checkout may write over them.
fn unwatched(dir: &Path, changes: &[Change]) -> AppResult<Vec<String>> {
    let changed: HashSet<&str> = changes.iter().map(|change| change.path.as_str()).collect();
    Ok(repo::paths(dir, &["ls-files", "-v", "-z"])?
        .into_iter()
        .filter(|entry| entry.starts_with(|tag: char| tag == 'S' || tag.is_ascii_lowercase()))
        .filter_map(|entry| entry.get(2..).map(str::to_string))
        .filter(|path| changed.contains(path.as_str()))
        .collect())
}

fn same_names(dir: &Path, commit: &str) -> AppResult<Vec<String>> {
    if repo::config(dir, "core.ignorecase").as_deref() != Some("true") {
        return Ok(Vec::new());
    }
    let mut seen = HashSet::new();
    Ok(repo::paths(
        dir,
        &["ls-tree", "-r", "-z", "--name-only", "--full-tree", commit],
    )?
    .into_iter()
    .filter(|path| !seen.insert(path.to_lowercase()))
    .collect())
}

fn files_obstacle(dir: &Path, to: &str, changes: &[Change]) -> AppResult<Option<Obstacle>> {
    let folder = text(dir);
    let submodules: Vec<String> = changes
        .iter()
        .filter(|change| change.is_submodule() || change.path == ".gitmodules")
        .map(|change| change.path.clone())
        .collect();
    if !submodules.is_empty() {
        return Ok(Some(Obstacle::Submodule {
            folder,
            paths: cut(submodules),
        }));
    }
    let names = same_names(dir, to)?;
    if !names.is_empty() {
        return Ok(Some(Obstacle::SameName {
            folder,
            paths: cut(names),
        }));
    }
    let mut paths = unwatched(dir, changes)?;
    paths.extend(in_the_way(dir, changes)?);
    Ok((!paths.is_empty()).then(|| Obstacle::InTheWay {
        folder,
        paths: cut(paths),
    }))
}

fn set_branch(root: &Path, branch: &str, to: &str, from: &str, why: &str) -> AppResult<()> {
    let name = format!("refs/heads/{branch}");
    run(root, &["update-ref", "-m", why, &name, to, from]).map(drop)
}

fn move_branch(root: &Path, branch: &str, from: &str, to: &str, why: &str) -> AppResult<Moved> {
    let place = place_of(root, branch)?;
    let Some(checkout) = place.checkout else {
        return match set_branch(root, branch, to, from, why) {
            Ok(()) => Ok(Moved::Done {
                commit: to.to_string(),
            }),
            Err(error) => moved_elsewhere(root, branch, from, error),
        };
    };
    let dir = checkout.path;
    if let Some(obstacle) = place.obstacle {
        return Ok(Moved::Blocked { obstacle });
    }
    let changes = changes_between(&dir, from, to)?;
    if let Some(obstacle) = files_obstacle(&dir, to, &changes)? {
        return Ok(Moved::Blocked { obstacle });
    }
    let left = |paths: Vec<String>| Moved::Left {
        folder: text(&dir),
        paths: cut(paths),
    };
    let _mark = Mark::new(repo::git_dir(&dir)?, from, to)?;
    // Moves only what differs between the two, and refuses as a whole when a file was edited since the look above. It
    // can still fail halfway, at a filter or a full disk.
    if let Err(error) = run(&dir, &["read-tree", "-m", "-u", from, to]) {
        let back = mend::take_back(&dir, &changes, None);
        if !back.left.is_empty() {
            return Ok(left(back.left));
        }
        return match place_of(root, branch)?.obstacle {
            Some(obstacle) => Ok(Moved::Blocked { obstacle }),
            None => Err(error),
        };
    }
    if let Err(error) = set_branch(&dir, branch, to, from, why) {
        if run(&dir, &["read-tree", "-m", "-u", to, from]).is_err() {
            return Ok(left(mend::apart(&dir, &changes)));
        }
        return moved_elsewhere(root, branch, from, error);
    }
    Ok(Moved::Done {
        commit: to.to_string(),
    })
}

// Takes a move back that was cut off, and never carries it on: whoever asked for it may not want it any more. What the
// owner changed since stays.
fn recover(root: &Path, target: &str, from: &str, to: &str) -> AppResult<Recovered> {
    repo::check_branch(root, target)?;
    repo::check_commit(from)?;
    repo::check_commit(to)?;
    let nothing = || {
        Ok(Recovered::Nothing {
            restored: Vec::new(),
        })
    };
    let Some(now) = branch_commit(root, target)? else {
        return nothing();
    };
    if now == to || (is_ancestor(root, from, to)? && is_ancestor(root, to, &now)?) {
        if let Some(checkout) = place_of(root, target)?.checkout {
            mend::drop_mark(&repo::git_dir(&checkout.path)?);
        }
        return Ok(Recovered::Done { commit: now });
    }
    let place = place_of(root, target)?;
    let (true, Some(checkout)) = (now == from, place.checkout) else {
        return nothing();
    };
    match place.obstacle {
        Some(Obstacle::Changes { .. }) => {}
        Some(
            obstacle @ (Obstacle::Operation { .. }
            | Obstacle::Locked { .. }
            | Obstacle::SeveralCheckouts { .. }),
        ) => return Ok(Recovered::Blocked { obstacle }),
        _ => return nothing(),
    }
    let dir = checkout.path;
    let git_dir = repo::git_dir(&dir)?;
    let Some(until) = mend::wrote_until(&git_dir, from, to) else {
        return nothing();
    };
    let changes = changes_between(&dir, from, to)?;
    // Git writes the files first and the index last, in one piece.
    if mend::is_staged_as(&dir, to, &changes)? {
        run(&dir, &["read-tree", "-i", "-m", to, from])?;
    } else if !mend::is_staged_as(&dir, from, &changes)? {
        mend::drop_mark(&git_dir);
        return nothing();
    }
    let TakenBack { restored, left } = mend::take_back(&dir, &changes, Some(until));
    mend::drop_mark(&git_dir);
    let restored = cut(restored);
    Ok(if left.is_empty() {
        Recovered::Nothing { restored }
    } else {
        Recovered::Left {
            folder: text(&dir),
            paths: cut(left),
            restored,
        }
    })
}

fn moved_elsewhere(root: &Path, branch: &str, from: &str, error: AppError) -> AppResult<Moved> {
    let commit = branch_commit(root, branch)?;
    if commit.as_deref() == Some(from) {
        return Err(error);
    }
    Ok(Moved::Elsewhere { commit })
}

// `tree` is the one the check and the review passed on.
fn land(
    root: &Path,
    target: &str,
    from: &str,
    commit: &str,
    tree: Option<&str>,
    why: &str,
) -> AppResult<Moved> {
    repo::check_branch(root, target)?;
    repo::check_commit(from)?;
    repo::check_commit(commit)?;
    let Some(now) = branch_commit(root, target)? else {
        return Ok(Moved::Elsewhere { commit: None });
    };
    if is_ancestor(root, commit, &now)? {
        return Ok(Moved::Already { commit: now });
    }
    if now != from {
        return Ok(Moved::Elsewhere { commit: Some(now) });
    }
    if !is_ancestor(root, from, commit)? {
        return Err(AppError::msg(format!(
            "The work does not hold everything {target} has, so nothing was merged"
        )));
    }
    if let Some(tree) = tree
        && tree_of(root, commit)? != tree
    {
        return Err(AppError::msg(
            "The files are not the ones that were checked, so nothing was merged",
        ));
    }
    move_branch(root, target, from, commit, why)
}

fn conflicts(root: &Path, target: &str, commit: &str) -> AppResult<Vec<String>> {
    let result = repo::output(
        root,
        &[
            "merge-tree",
            "--write-tree",
            "--name-only",
            "--no-messages",
            "-z",
            commit,
            target,
        ],
    )?;
    match result.status.code() {
        Some(0) => Ok(Vec::new()),
        Some(1) => {
            let mut files: Vec<String> = String::from_utf8_lossy(&result.stdout)
                .split('\0')
                .skip(1)
                .filter(|path| !path.is_empty())
                .map(str::to_string)
                .collect();
            files.dedup();
            Ok(files)
        }
        _ => Err(crate::git::failure(
            &result,
            "git merge-tree failed; merging needs git 2.38 or later",
        )),
    }
}

fn from_others(
    root: &Path,
    target: &str,
    base: Option<&str>,
    (onto, commit): (&str, &str),
    ahead: u32,
) -> AppResult<Option<FromOthers>> {
    let mut refs: Vec<String> = [Some(target), base]
        .into_iter()
        .flatten()
        .filter_map(|branch| upstream_ref(root, branch))
        .collect();
    let local = match base {
        Some(base) if branch_commit(root, base)?.is_some() => Some(format!("refs/heads/{base}")),
        _ => None,
    };
    refs.extend(local.clone());
    let known: Vec<String> = std::iter::once(onto)
        .chain(refs.iter().map(String::as_str))
        .map(|name| format!("^{name}"))
        .collect();
    let mut own = vec![commit];
    own.extend(known.iter().map(String::as_str));
    let count = ahead - repo::count(root, &own)?;
    if count == 0 {
        return Ok(None);
    }
    let mut newest: Option<(String, &str)> = None;
    for name in &refs {
        for tip in run(root, &["merge-base", "--all", commit, name])?.lines() {
            let is_newer = match &newest {
                Some((known, _)) => known != tip && is_ancestor(root, known, tip)?,
                None => !is_ancestor(root, tip, onto)?,
            };
            if is_newer {
                newest = Some((tip.to_string(), name));
            }
        }
    }
    let Some((tip, name)) = newest else {
        return Ok(None);
    };
    Ok(Some(FromOthers {
        name: name
            .trim_start_matches("refs/remotes/")
            .trim_start_matches("refs/heads/")
            .to_string(),
        count,
        can_forward: is_ancestor(root, onto, &tip)?,
        is_on_base: match &local {
            Some(local) => is_ancestor(root, &tip, local)?,
            None => false,
        },
        tip,
    }))
}

fn look(
    root: &Path,
    worktree: Option<&Path>,
    branch: &str,
    target: &str,
    start: Option<&str>,
    base: Option<&str>,
) -> AppResult<LandLook> {
    repo::check_branch(root, branch)?;
    repo::check_branch(root, target)?;
    if let Some(base) = base {
        repo::check_branch(root, base)?;
    }
    let commit = branch_commit(root, branch)?;
    let onto = branch_commit(root, target)?;
    let place = place_of(root, target)?;
    let mut found = LandLook {
        tree: commit
            .as_deref()
            .map(|commit| tree_of(root, commit))
            .transpose()?,
        uncommitted: match worktree {
            Some(dir) if dir.is_dir() => Some(changed_paths(dir)?.len()),
            _ => None,
        },
        behind: 0,
        ahead: 0,
        conflicts: Vec::new(),
        is_landed: false,
        is_start_current: false,
        foreign: 0,
        others: None,
        checkout: place.checkout.map(|checkout| text(&checkout.path)),
        obstacle: place.obstacle,
        commit,
        target: onto,
    };
    if let (Some(commit), Some(onto)) = (&found.commit, &found.target) {
        found.behind = repo::count(root, &[&format!("{commit}..{onto}")])?;
        found.ahead = repo::count(root, &[&format!("{onto}..{commit}")])?;
        found.is_landed = found.ahead == 0;
        found.others = from_others(root, target, base, (onto, commit), found.ahead)?;
        if let Some(start) = start {
            repo::check_commit(start)?;
            found.is_start_current = start == onto && is_ancestor(root, start, commit)?;
            let (onto, start) = (format!("^{onto}"), format!("^{start}"));
            let own = [commit.as_str(), &onto, &start];
            let before = found.ahead - repo::count(root, &own)?;
            let others = found.others.as_ref().map_or(0, |others| others.count);
            found.foreign = before.saturating_sub(others);
        }
        if found.behind > 0 && found.ahead > 0 {
            found.conflicts = conflicts(root, onto, commit)?;
        }
        if found.obstacle.is_none()
            && !found.is_landed
            && found.behind == 0
            && let Some(dir) = &found.checkout
        {
            let dir = Path::new(dir);
            found.obstacle = files_obstacle(dir, commit, &changes_between(dir, onto, commit)?)?;
        }
    }
    Ok(found)
}

fn merge_into(worktree: &Path, onto: &str, name: &str, into: &str) -> AppResult<Updated> {
    let (commit, _) = head_of(worktree)?;
    if !is_ancestor(worktree, onto, &commit)? {
        let files = conflicts(worktree, onto, &commit)?;
        if !files.is_empty() {
            return Ok(Updated::Conflict { files: cut(files) });
        }
        let message = format!("Merge branch '{name}' into {into}");
        let merged = repo::run_hooked(
            worktree,
            &[
                "merge",
                "--ff",
                "--no-edit",
                "--no-stat",
                "-m",
                &message,
                onto,
            ],
        )?;
        if let Hooked::Failed(output) = merged {
            let files = repo::paths(worktree, &["diff", "--name-only", "--diff-filter=U", "-z"])?;
            if repo::git_dir(worktree)?.join("MERGE_HEAD").exists() {
                run(worktree, &["merge", "--abort"])?;
            }
            return Ok(if files.is_empty() {
                Updated::HookFailed { output }
            } else {
                Updated::Conflict { files: cut(files) }
            });
        }
    }
    let (commit, tree) = head_of(worktree)?;
    Ok(Updated::Done { commit, tree })
}

// Takes in what the target got meanwhile. The worktree is clean and on its branch: `commit` came before.
fn update(worktree: &Path, branch: &str, target: &str, onto: &str) -> AppResult<Updated> {
    repo::check_commit(onto)?;
    repo::check_branch(worktree, target)?;
    if current_branch(worktree)?.as_deref() != Some(branch) || !changed_paths(worktree)?.is_empty()
    {
        return Err(AppError::msg(
            "The worktree changed while its work was being merged. Try again.",
        ));
    }
    merge_into(worktree, onto, target, branch)
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StartedBranch {
    branch: String,
    commit: String,
}

const MAX_NAMES: usize = 50;

// A new branch at the tip of `base`. One of that name that is somebody else's is left alone.
fn start_branch(root: &Path, wanted: &str, base: &str) -> AppResult<StartedBranch> {
    repo::check_branch(root, wanted)?;
    repo::check_branch(root, base)?;
    let commit = branch_commit(root, base)?
        .ok_or_else(|| AppError::msg(format!("The branch {base} is not there any more")))?;
    let zero = NO_COMMIT.repeat(2)[..commit.len()].to_string();
    for number in 1..=MAX_NAMES {
        let branch = if number == 1 {
            wanted.to_string()
        } else {
            format!("{wanted}-{number}")
        };
        let known = branch_commit(root, &branch)?;
        // Made right before a crash, with nothing on it yet.
        if known.as_deref() == Some(commit.as_str()) {
            return Ok(StartedBranch { branch, commit });
        }
        if known.is_none() {
            set_branch(root, &branch, &commit, &zero, "job: start a landing branch")?;
            return Ok(StartedBranch { branch, commit });
        }
    }
    Err(AppError::msg(format!(
        "There are already {MAX_NAMES} branches called {wanted}"
    )))
}

// Takes the base's new commits into the landing branch, in a worktree nobody else uses.
fn refresh_branch(root: &Path, dir: &Path, branch: &str, target: &str) -> AppResult<Updated> {
    repo::check_branch(root, branch)?;
    repo::check_branch(root, target)?;
    let missing = |name: &str| AppError::msg(format!("The branch {name} is not there any more"));
    let onto = branch_commit(root, target)?.ok_or_else(|| missing(target))?;
    let tip = branch_commit(root, branch)?.ok_or_else(|| missing(branch))?;
    if is_ancestor(root, &onto, &tip)? {
        let tree = tree_of(root, &tip)?;
        return Ok(Updated::Done { commit: tip, tree });
    }
    drop_worktree(root, dir)?;
    if let Some(parent) = dir.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let folder = text(dir);
    run(
        root,
        &[
            "worktree", "add", "--quiet", "--detach", "--", &folder, &tip,
        ],
    )?;
    let merged = merge_into(dir, &onto, target, branch);
    drop_worktree(root, dir)?;
    let updated = merged?;
    if let Updated::Done { commit, .. } = &updated {
        match move_branch(root, branch, &tip, commit, "job: merge the base")? {
            Moved::Done { .. } | Moved::Already { .. } => {}
            Moved::Left { folder, paths } => {
                return Err(AppError::msg(format!(
                    "Git could not update {folder} and left these files changed: {}",
                    paths.join(", ")
                )));
            }
            _ => {
                return Err(AppError::msg(format!(
                    "{branch} is in use somewhere else, so it was left as it is"
                )));
            }
        }
    }
    Ok(updated)
}

// Only for the folder the app makes for a merge. It never holds anything that is not in a commit.
fn drop_worktree(root: &Path, dir: &Path) -> AppResult<()> {
    let is_same = |path: &Path| {
        let parents = [path, dir].map(|path| path.parent().and_then(|dir| dir.canonicalize().ok()));
        path.file_name() == dir.file_name() && parents[0].is_some() && parents[0] == parents[1]
    };
    let known = repo::checkouts(root)?
        .into_iter()
        .find(|checkout| checkout.path == dir || is_same(&checkout.path));
    // Not `worktree prune`, which would also forget the owner's worktrees on a disk that is not connected.
    let forget = |path: &Path| {
        let folder = text(path);
        run(
            root,
            &["worktree", "remove", "--force", "--force", "--", &folder],
        )
    };
    let is_gone = known
        .as_ref()
        .is_none_or(|checkout| forget(&checkout.path).is_ok());
    if dir.exists() {
        std::fs::remove_dir_all(dir)?;
    }
    match known {
        Some(checkout) if !is_gone => forget(&checkout.path).map(drop),
        _ => Ok(()),
    }
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Undone {
    Done,
    Pushed { remote: String },
    Elsewhere,
    Blocked { obstacle: Obstacle },
    Left { folder: String, paths: Vec<String> },
}

fn pushed_to(root: &Path, target: &str, from: &str, to: &str) -> AppResult<Option<String>> {
    let mut refs: Vec<String> = run(
        root,
        &["for-each-ref", "--format=%(refname)", "refs/remotes"],
    )?
    .lines()
    .filter(|name| !name.ends_with("/HEAD"))
    .map(str::to_string)
    .collect();
    // The one of the same name is the one to name.
    refs.sort_by_key(|name| !name.ends_with(&format!("/{target}")));
    for suffix in ["upstream", "push"] {
        let spec = format!("{target}@{{{suffix}}}");
        if let Ok(name) = line(root, &["rev-parse", "--symbolic-full-name", &spec])
            && name.starts_with("refs/")
        {
            refs.push(name);
        }
    }
    let range = format!("{from}..{to}");
    let all = repo::count(root, &[&range])?;
    let known: Vec<String> = refs.iter().map(|name| format!("^{name}")).collect();
    let mut wanted = vec![range.as_str()];
    wanted.extend(known.iter().map(String::as_str));
    if repo::count(root, &wanted)? == all {
        return Ok(None);
    }
    for name in refs {
        if repo::count(root, &[&range, &format!("^{name}")])? != all {
            let short = name.trim_start_matches("refs/remotes/");
            return Ok(Some(short.to_string()));
        }
    }
    Ok(None)
}

// Puts the branch back where it was before the merges, as long as it is still where they left it. The merged commits
// stay reachable, and every branch in `keep` that was cleaned up since is made again.
fn undo(
    root: &Path,
    target: &str,
    from: &str,
    to: &str,
    keep: &[(String, String)],
) -> AppResult<Undone> {
    repo::check_branch(root, target)?;
    repo::check_commit(from)?;
    repo::check_commit(to)?;
    let now = branch_commit(root, target)?;
    // Undone already, for example right before a crash.
    if now.as_deref() == Some(from) {
        return Ok(Undone::Done);
    }
    if now.as_deref() != Some(to) || !is_ancestor(root, from, to)? {
        return Ok(Undone::Elsewhere);
    }
    if let Some(remote) = pushed_to(root, target, from, to)? {
        return Ok(Undone::Pushed { remote });
    }
    run(
        root,
        &["update-ref", &format!("refs/mood-code/undone/{to}"), to],
    )?;
    for (branch, commit) in keep {
        repo::check_branch(root, branch)?;
        repo::check_commit(commit)?;
        if branch_commit(root, branch)?.is_none() {
            run(
                root,
                &["update-ref", &format!("refs/heads/{branch}"), commit],
            )?;
        }
    }
    Ok(
        match move_branch(root, target, to, from, "job: undo the merge")? {
            Moved::Done { .. } | Moved::Already { .. } => Undone::Done,
            Moved::Elsewhere { .. } => Undone::Elsewhere,
            Moved::Blocked { obstacle } => Undone::Blocked { obstacle },
            Moved::Left { folder, paths } => Undone::Left { folder, paths },
        },
    )
}

// Only when it still ends at the commit the user was shown.
fn delete_branch(root: &Path, branch: &str, commit: &str) -> AppResult<bool> {
    repo::check_branch(root, branch)?;
    repo::check_commit(commit)?;
    if repo::checkouts(root)?
        .iter()
        .any(|checkout| !checkout.is_gone && checkout.branch.as_deref() == Some(branch))
    {
        return Err(AppError::msg(format!(
            "{branch} is checked out, so it was kept"
        )));
    }
    let name = format!("refs/heads/{branch}");
    if branch_commit(root, branch)?.as_deref() != Some(commit) {
        return Ok(false);
    }
    run(root, &["update-ref", "-d", &name, commit]).map(|_| true)
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct JobCommit {
    commit: String,
    summary: String,
    author: String,
    at: i64,
}

const MAX_COMMITS: &str = "--max-count=200";

fn commits(root: &Path, base: &str, tip: &str) -> AppResult<Vec<JobCommit>> {
    for name in [base, tip] {
        if name.is_empty() || name.starts_with('-') {
            return Err(AppError::msg(format!("{name} is not a branch")));
        }
    }
    let listed = run(
        root,
        &[
            "log",
            "-z",
            MAX_COMMITS,
            "--no-color",
            "--format=%H%x1f%s%x1f%an%x1f%ct",
            &format!("{base}..{tip}"),
            "--",
        ],
    )?;
    Ok(listed
        .split('\0')
        .filter_map(|entry| {
            let mut fields = entry.split('\u{1f}');
            Some(JobCommit {
                commit: fields.next().filter(|id| !id.is_empty())?.to_string(),
                summary: fields.next()?.to_string(),
                author: fields.next()?.to_string(),
                at: fields.next()?.trim().parse::<i64>().ok()? * 1000,
            })
        })
        .collect())
}

#[tauri::command]
pub async fn job_land_look(
    root: String,
    worktree: Option<String>,
    branch: String,
    target: String,
    start: Option<String>,
    base: Option<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<LandLook> {
    probe.require().await?;
    blocking(move || {
        look(
            Path::new(&root),
            worktree.as_deref().map(Path::new),
            &branch,
            &target,
            start.as_deref(),
            base.as_deref(),
        )
    })
    .await
}

#[tauri::command]
pub async fn job_land_update(
    worktree: String,
    branch: String,
    target: String,
    onto: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Updated> {
    probe.require().await?;
    blocking(move || update(Path::new(&worktree), &branch, &target, &onto)).await
}

#[tauri::command]
pub async fn job_land_move(
    root: String,
    target: String,
    from: String,
    commit: String,
    tree: Option<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<Moved> {
    probe.require().await?;
    blocking(move || {
        land(
            Path::new(&root),
            &target,
            &from,
            &commit,
            tree.as_deref(),
            "job: merge",
        )
    })
    .await
}

#[tauri::command]
pub async fn job_land_recover(
    root: String,
    target: String,
    from: String,
    to: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Recovered> {
    probe.require().await?;
    blocking(move || recover(Path::new(&root), &target, &from, &to)).await
}

#[tauri::command]
pub async fn job_land_undo(
    root: String,
    target: String,
    from: String,
    to: String,
    keep: Vec<(String, String)>,
    probe: State<'_, GitProbe>,
) -> AppResult<Undone> {
    probe.require().await?;
    blocking(move || undo(Path::new(&root), &target, &from, &to, &keep)).await
}

#[tauri::command]
pub async fn job_landing_start(
    root: String,
    branch: String,
    base: String,
    probe: State<'_, GitProbe>,
) -> AppResult<StartedBranch> {
    probe.require().await?;
    blocking(move || start_branch(Path::new(&root), &branch, &base)).await
}

#[tauri::command]
pub async fn job_landing_refresh(
    app: AppHandle,
    root: String,
    project_id: String,
    branch: String,
    target: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Updated> {
    probe.require().await?;
    let dir = merge_dir(&app, &project_id)?;
    blocking(move || refresh_branch(Path::new(&root), &dir, &branch, &target)).await
}

fn merge_dir(app: &AppHandle, project_id: &str) -> AppResult<PathBuf> {
    if project_id.is_empty()
        || !project_id
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || char == '-' || char == '_')
    {
        return Err(AppError::msg("That is not a project"));
    }
    Ok(data_dir(app)?.join("merges").join(project_id))
}

#[tauri::command]
pub async fn job_branch_delete(
    root: String,
    branch: String,
    commit: String,
    probe: State<'_, GitProbe>,
) -> AppResult<bool> {
    probe.require().await?;
    blocking(move || delete_branch(Path::new(&root), &branch, &commit)).await
}

#[tauri::command]
pub async fn job_commits(
    root: String,
    base: String,
    tip: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Vec<JobCommit>> {
    probe.require().await?;
    blocking(move || commits(Path::new(&root), &base, &tip)).await
}

#[cfg(test)]
#[path = "land_tests.rs"]
mod tests;
