use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::{Duration, Instant};

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::agents::SessionHost;
use crate::app::store::data_dir;
use crate::bots::work::{Begun, begin};
use crate::error::{AppError, AppResult, blocking};
use crate::git::fingerprint::fingerprint;
use crate::git::ignored_files::{self, IgnoredFiles};
use crate::git::source_control::GitProbe;
use crate::git::unused::{self, BroughtBack, Reason, Usage};
use crate::lsp::LanguageServers;
use crate::system::activity;
use crate::terminal::Terminals;

const INCLUDE_FILE: &str = ".worktreeinclude";
const DEFAULT_INCLUDE: &str = ".env*";
const SLUG_MAX: usize = 60;
const LOOSE_NAMED: usize = 5;
// Long enough for a slow network; offline, the fetch fails fast or this cuts it off and the local branch is used.
const FETCH_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreatedWorktree {
    // The project's folder inside the worktree: the worktree root unless the project is a subfolder of its repo.
    pub(super) path: String,
    pub(super) root: String,
    pub(super) branch: String,
    // The commit the branch was made at.
    start: String,
    copied: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeState {
    exists: bool,
    uncommitted: u32,
    // Commits on the worktree's branch that its base does not have; None without a base or a readable branch.
    unmerged: Option<u32>,
    ignored: IgnoredFiles,
    // The branch that is checked out, which can be another one than the worktree was made for; None when detached.
    head: Option<String>,
    loose: LooseCommits,
    tips: Tips,
}

// Commits on HEAD that no branch or tag has, so they go with the worktree.
#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LooseCommits {
    count: u32,
    // The newest first, and at most `LOOSE_NAMED`.
    named: Vec<NamedCommit>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NamedCommit {
    commit: String,
    summary: String,
}

#[derive(Serialize, Deserialize, Debug, Default, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tips {
    branch: Option<String>,
    base: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MergeResult {
    base: String,
    commit: String,
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MergeOptions {
    squash: bool,
    message: String,
    // The commits somebody agreed to. With others nothing is merged.
    shown: Option<Tips>,
}

#[derive(Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct RemoveOptions {
    force: bool,
    // The fingerprint of what somebody agreed to lose. With another one the worktree stays.
    shown: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RemoveResult {
    branch_deleted: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeEntry {
    path: String,
    branch: Option<String>,
    missing: bool,
    merged: bool,
    uncommitted: u32,
    unpushed: u32,
    ignored: IgnoredFiles,
    size: Option<u64>,
}

#[derive(Debug, PartialEq)]
pub(super) struct Listed {
    pub(super) path: PathBuf,
    pub(super) branch: Option<String>,
    pub(super) prunable: bool,
    pub(super) locked: bool,
}

fn worktrees_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(data_dir(app)?.join("worktrees"))
}

// An empty location is the data folder.
fn location_dir(app: &AppHandle, location: Option<&str>) -> AppResult<PathBuf> {
    match location.map(str::trim).filter(|text| !text.is_empty()) {
        Some(dir) if Path::new(dir).is_absolute() => Ok(PathBuf::from(dir)),
        Some(dir) => Err(AppError::msg(format!(
            "The worktree location {dir} is not a full path"
        ))),
        None => worktrees_dir(app),
    }
}

// The folder is named after the branch's last part, so a prefix like `feature/` never adds a level.
fn folder_slug(branch: &str) -> Option<String> {
    let last = branch.rsplit('/').next().unwrap_or(branch).to_lowercase();
    let mut slug = String::new();
    for char in last.chars() {
        if char.is_ascii_lowercase() || char.is_ascii_digit() {
            slug.push(char);
        } else if !slug.ends_with('-') {
            slug.push('-');
        }
    }
    let slug: String = slug.trim_matches('-').chars().take(SLUG_MAX).collect();
    let slug = slug.trim_end_matches('-').to_string();
    is_slug(&slug).then_some(slug)
}

fn is_slug(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= SLUG_MAX
        && !text.starts_with('-')
        && text
            .chars()
            .all(|char| char.is_ascii_lowercase() || char.is_ascii_digit() || char == '-')
}

fn git(dir: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .current_dir(dir)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env("GIT_TERMINAL_PROMPT", "0")
        // A status in the background must not hold the lock that somebody's own git command needs.
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null());
    command
}

pub(super) fn output(dir: &Path, args: &[&str]) -> AppResult<Output> {
    git(dir)
        .args(args)
        .output()
        .map_err(|error| AppError::msg(format!("Could not run git: {error}")))
}

pub(super) fn run(dir: &Path, args: &[&str]) -> AppResult<String> {
    let result = output(dir, args)?;
    if !result.status.success() {
        return Err(super::failure(&result, &format!("git {} failed", args[0])));
    }
    Ok(String::from_utf8_lossy(&result.stdout).into_owned())
}

pub(super) fn succeeds(dir: &Path, args: &[&str]) -> bool {
    matches!(output(dir, args), Ok(result) if result.status.success())
}

pub(super) fn trimmed(dir: &Path, args: &[&str]) -> AppResult<String> {
    Ok(run(dir, args)?.trim().to_string())
}

pub(super) fn same_path(a: &Path, b: &Path) -> bool {
    let a = fs::canonicalize(a).unwrap_or_else(|_| a.to_path_buf());
    let b = fs::canonicalize(b).unwrap_or_else(|_| b.to_path_buf());
    a == b
}

pub(super) fn check_ref(root: &Path, name: &str) -> AppResult<()> {
    if name.starts_with('-') || !succeeds(root, &["check-ref-format", "--branch", name]) {
        return Err(AppError::msg(format!("{name} is not a valid branch name")));
    }
    Ok(())
}

pub(super) fn commit_of(root: &Path, base: &str) -> AppResult<String> {
    if base.starts_with('-') {
        return Err(AppError::msg(format!("{base} is not a branch")));
    }
    let spec = format!("{base}^{{commit}}");
    trimmed(root, &["rev-parse", "--verify", "--quiet", &spec])
        .map_err(|_| AppError::msg(format!("The branch {base} does not exist")))
}

fn include_matcher(root: &Path) -> Gitignore {
    let file = root.join(INCLUDE_FILE);
    if !file.is_file() {
        return default_matcher(root);
    }
    let mut builder = GitignoreBuilder::new(root);
    builder.add(file);
    builder.build().unwrap_or_else(|_| Gitignore::empty())
}

#[cfg(unix)]
fn copy_link(from: &Path, to: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(fs::read_link(from)?, to)
}

// Making a link on Windows needs extra rights, so the file it points to is copied instead.
#[cfg(not(unix))]
fn copy_link(from: &Path, to: &Path) -> std::io::Result<()> {
    crate::system::guarded::copy(from, to).map(|_| ())
}

pub(crate) fn copy_entry(from: &Path, to: &Path) -> AppResult<()> {
    let meta = fs::symlink_metadata(from)?;
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    if meta.file_type().is_symlink() {
        if fs::symlink_metadata(to).is_err() {
            copy_link(from, to)?;
        }
    } else if meta.is_dir() {
        fs::create_dir_all(to)?;
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            copy_entry(&entry.path(), &to.join(entry.file_name()))?;
        }
    } else if meta.is_file() {
        crate::system::guarded::copy(from, to)?;
    }
    Ok(())
}

// Only files git ignores are copied: tracked files are already in the checkout. An ignored folder git lists as a
// whole is copied only when a pattern matches the folder itself.
fn copy_included(root: &Path, dest: &Path) -> AppResult<Vec<String>> {
    let found = included(root)?;
    for relative in &found {
        copy_entry(&root.join(relative), &dest.join(relative))?;
    }
    Ok(found)
}

pub(crate) fn included(root: &Path) -> AppResult<Vec<String>> {
    ignored_that_match(root, &[include_matcher(root)])
}

fn default_matcher(root: &Path) -> Gitignore {
    let mut builder = GitignoreBuilder::new(root);
    let _ = builder.add_line(None, DEFAULT_INCLUDE);
    builder.build().unwrap_or_else(|_| Gitignore::empty())
}

fn ignored_that_match(root: &Path, matchers: &[Gitignore]) -> AppResult<Vec<String>> {
    let listed = run(
        root,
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
    let mut found = Vec::new();
    for entry in listed.split('\0').filter(|entry| !entry.is_empty()) {
        let is_dir = entry.ends_with('/');
        let relative = entry.trim_end_matches('/');
        if relative
            .split('/')
            .any(|part| part == ".." || part == ".git")
        {
            continue;
        }
        let is_match = |matcher: &Gitignore| {
            matcher
                .matched_path_or_any_parents(relative, is_dir)
                .is_ignore()
        };
        if !matchers.iter().any(is_match) {
            continue;
        }
        found.push(relative.to_string());
    }
    Ok(found)
}

// The owner's ignored files that belong to a worktree, as paths in the repository. Those above the project's folder are
// in it too, as an agent can go there, and so is each `.env`, also when the owner has a list without it.
pub(crate) fn owner_files(root: &Path) -> AppResult<(PathBuf, Vec<String>)> {
    let top =
        PathBuf::from(run(root, &["rev-parse", "--show-toplevel"])?.trim_end_matches(['\r', '\n']));
    let prefix = run(root, &["rev-parse", "--show-prefix"])?;
    let all = |folder: &Path| {
        ignored_that_match(folder, &[include_matcher(folder), default_matcher(folder)])
    };
    let mut found = all(&top)?;
    for path in all(root)? {
        let path = format!("{}{path}", prefix.trim_end_matches(['\r', '\n']));
        if !found.contains(&path) {
            found.push(path);
        }
    }
    Ok((top, found))
}

pub(super) fn create(
    root: &Path,
    top: &Path,
    branch: &str,
    base: &str,
    copies: bool,
) -> AppResult<CreatedWorktree> {
    let start = commit_of(root, base)?;
    prepare(root, top, branch)?;
    let prefix = run(root, &["rev-parse", "--show-prefix"])?
        .trim_end_matches('\n')
        .to_string();
    add_worktree(root, top, branch, &start, &prefix, copies, |_| Ok(()))
}

fn prepare(root: &Path, top: &Path, branch: &str) -> AppResult<()> {
    check_ref(root, branch)?;
    if succeeds(
        root,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            &format!("refs/heads/{branch}"),
        ],
    ) {
        return Err(AppError::msg(format!("The branch {branch} already exists")));
    }
    if top.exists() {
        return Err(AppError::msg(format!(
            "A folder already exists at {}",
            top.display()
        )));
    }
    if let Some(parent) = top.parent() {
        fs::create_dir_all(parent)?;
    }
    Ok(())
}

// `fill` runs in the new worktree before the ignored files are copied; on any failure the worktree and branch go.
fn add_worktree(
    root: &Path,
    top: &Path,
    branch: &str,
    start: &str,
    prefix: &str,
    copies: bool,
    fill: impl FnOnce(&Path) -> AppResult<()>,
) -> AppResult<CreatedWorktree> {
    let top_text = top.to_string_lossy().into_owned();
    run(
        root,
        &["worktree", "add", "-b", branch, "--", &top_text, start],
    )?;
    let path = top.join(prefix.trim_end_matches('/'));
    let copied = fill(top).and_then(|()| {
        if copies {
            copy_included(root, &path)
        } else {
            Ok(Vec::new())
        }
    });
    let copied = match copied {
        Ok(copied) => copied,
        Err(error) => {
            let _ = remove_listed(root, top, true);
            let _ = run(root, &["branch", "-D", branch]);
            return Err(error);
        }
    };
    Ok(CreatedWorktree {
        path: path.to_string_lossy().into_owned(),
        root: top_text,
        branch: branch.to_string(),
        start: start.to_string(),
        copied,
    })
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SubWorktree {
    #[serde(flatten)]
    created: CreatedWorktree,
    // What the sub-thread's branch merges into: the parent's branch, or its commit on a detached HEAD.
    base: String,
}

// The branch starts at the parent's commit and the working tree gets the parent's snapshot on top, so the parent's
// uncommitted and untracked work shows as the sub-thread's own uncommitted changes.
fn create_from_parent(
    parent: &Path,
    top: &Path,
    branch: &str,
    sub_thread_id: &str,
    copies: bool,
) -> AppResult<SubWorktree> {
    prepare(parent, top, branch)?;
    let Some(snapshot) = super::snapshots::snapshot_for_sub(parent, sub_thread_id)? else {
        return Err(AppError::msg(
            "The parent's folder is not a git repository, so a sub-thread cannot get its own worktree. Use workspace \"shared\" instead.",
        ));
    };
    let fill = |top: &Path| {
        run(top, &["read-tree", "-u", "--reset", &snapshot.commit])?;
        run(top, &["reset", "-q"]).map(|_| ())
    };
    let created = add_worktree(
        parent,
        top,
        branch,
        &snapshot.head,
        &snapshot.prefix,
        copies,
        fill,
    )?;
    Ok(SubWorktree {
        created,
        base: snapshot.branch.unwrap_or(snapshot.head),
    })
}

// The flags pin what counts: a user's `status.showUntrackedFiles=no` would hide new files from the delete warning.
pub(super) fn uncommitted(dir: &Path) -> AppResult<u32> {
    let text = run(
        dir,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--untracked-files=normal",
            "--ignore-submodules=none",
        ],
    )?;
    let mut count = 0;
    let mut entries = text.split('\0').filter(|entry| !entry.is_empty());
    while let Some(entry) = entries.next() {
        count += 1;
        // A rename or copy carries its source path as the next entry.
        if entry.starts_with('R') || entry.starts_with('C') {
            entries.next();
        }
    }
    Ok(count)
}

fn ahead(dir: &Path, base: &str, tip: &str) -> Option<u32> {
    if base.starts_with('-') {
        return None;
    }
    let range = format!("{base}..{tip}");
    trimmed(dir, &["rev-list", "--count", &range])
        .ok()?
        .parse()
        .ok()
}

fn loose_commits(dir: &Path) -> AppResult<LooseCommits> {
    let held = ["--not", "--branches", "--remotes", "--tags"];
    let count = trimmed(dir, &[&["rev-list", "--count", "HEAD"][..], &held].concat())?
        .parse()
        .map_err(|_| AppError::msg("Git did not count the commits"))?;
    if count == 0 {
        return Ok(LooseCommits::default());
    }
    let most = format!("--max-count={LOOSE_NAMED}");
    let log = run(
        dir,
        &[
            &[
                "log",
                "--no-show-signature",
                &most,
                "--format=%H %s",
                "HEAD",
            ][..],
            &held,
        ]
        .concat(),
    )?;
    let named = log
        .lines()
        .filter_map(|line| line.split_once(' '))
        .map(|(commit, summary)| NamedCommit {
            commit: commit.to_string(),
            summary: summary.to_string(),
        })
        .collect();
    Ok(LooseCommits { count, named })
}

fn branch_ref(branch: &str) -> String {
    format!("refs/heads/{branch}")
}

// `branch` is the one the worktree was made for. Without one, what is checked out counts.
fn state(
    root: &Path,
    dir: &Path,
    base: Option<&str>,
    branch: Option<&str>,
) -> AppResult<WorktreeState> {
    let branch = branch.map(branch_ref);
    let tips = Tips {
        branch: branch
            .as_deref()
            .and_then(|name| commit_of(root, name).ok()),
        base: base.and_then(|name| commit_of(root, name).ok()),
    };
    if !dir.is_dir() {
        return Ok(WorktreeState {
            exists: false,
            uncommitted: 0,
            unmerged: None,
            ignored: IgnoredFiles::NONE,
            head: None,
            loose: LooseCommits::default(),
            tips,
        });
    }
    let head = output(dir, &["symbolic-ref", "--quiet", "--short", "HEAD"])?;
    Ok(WorktreeState {
        exists: true,
        uncommitted: uncommitted(dir)?,
        unmerged: base.and_then(|base| ahead(dir, base, branch.as_deref().unwrap_or("HEAD"))),
        ignored: ignored_files::at_risk(root, dir),
        head: head
            .status
            .success()
            .then(|| String::from_utf8_lossy(&head.stdout).trim().to_string()),
        loose: loose_commits(dir)?,
        tips,
    })
}

fn parse_list(text: &str) -> Vec<Listed> {
    text.split("\n\n")
        .filter_map(|block| {
            let mut path = None;
            let mut branch = None;
            let mut prunable = false;
            let mut locked = false;
            for line in block.lines() {
                if let Some(value) = line.strip_prefix("worktree ") {
                    path = Some(PathBuf::from(value));
                } else if let Some(value) = line.strip_prefix("branch ") {
                    branch = Some(
                        value
                            .strip_prefix("refs/heads/")
                            .unwrap_or(value)
                            .to_string(),
                    );
                } else if line.starts_with("prunable") {
                    prunable = true;
                } else if line == "locked" || line.starts_with("locked ") {
                    locked = true;
                }
            }
            Some(Listed {
                path: path?,
                branch,
                prunable,
                locked,
            })
        })
        .collect()
}

pub(super) fn listed(root: &Path) -> AppResult<Vec<Listed>> {
    Ok(parse_list(&run(
        root,
        &["worktree", "list", "--porcelain"],
    )?))
}

// Squash merges leave no ancestry, so a branch also counts as merged when merging it into `base` changes nothing.
fn is_merged(root: &Path, branch: &str, base: &str) -> bool {
    if branch.starts_with('-') || base.starts_with('-') {
        return false;
    }
    if succeeds(root, &["merge-base", "--is-ancestor", branch, base]) {
        return true;
    }
    let Ok(result) = output(root, &["merge-tree", "--write-tree", base, branch]) else {
        return false;
    };
    let tree = String::from_utf8_lossy(&result.stdout)
        .lines()
        .next()
        .unwrap_or("")
        .to_string();
    let base_tree = trimmed(root, &["rev-parse", &format!("{base}^{{tree}}")]).unwrap_or_default();
    result.status.success() && !tree.is_empty() && tree == base_tree
}

fn conflicts(root: &Path, base: &str, branch: &str) -> AppResult<Result<String, Vec<String>>> {
    let result = output(
        root,
        &[
            "merge-tree",
            "--write-tree",
            "--name-only",
            "--no-messages",
            base,
            branch,
        ],
    )?;
    let text = String::from_utf8_lossy(&result.stdout).into_owned();
    let mut lines = text.lines();
    let tree = lines.next().unwrap_or("").to_string();
    match result.status.code() {
        Some(0) => Ok(Ok(tree)),
        Some(1) => {
            let mut files: Vec<String> = lines
                .filter(|line| !line.is_empty())
                .map(str::to_string)
                .collect();
            files.dedup();
            Ok(Err(files))
        }
        _ => Err(super::failure(
            &result,
            "git merge-tree failed; merging needs git 2.38 or later",
        )),
    }
}

fn merge(
    root: &Path,
    worktree: &Path,
    branch: &str,
    base: &str,
    how: &MergeOptions,
) -> AppResult<MergeResult> {
    let MergeOptions {
        squash,
        message,
        shown,
    } = how;
    check_ref(root, branch)?;
    check_ref(root, base)?;
    let base_commit = commit_of(root, base)?;
    let tip = commit_of(root, &branch_ref(branch))?;
    let tip = tip.as_str();
    let is_shown = |shown: &Tips| {
        shown.branch.as_deref() == Some(tip) && shown.base.as_ref() == Some(&base_commit)
    };
    if !shown.as_ref().is_none_or(is_shown) {
        return Err(AppError::msg(format!(
            "{branch} or {base} has other commits since you looked. Nothing was merged."
        )));
    }
    if worktree.is_dir() {
        let count = uncommitted(worktree)?;
        if count > 0 {
            return Err(AppError::msg(format!(
                "The worktree has {count} uncommitted changes. Commit or discard them, then merge."
            )));
        }
    }
    if succeeds(root, &["merge-base", "--is-ancestor", tip, &base_commit]) {
        return Err(AppError::msg(format!(
            "Nothing to merge: {base} already has every commit of {branch}."
        )));
    }
    let tree = match conflicts(root, &base_commit, tip)? {
        Ok(tree) => tree,
        Err(files) => {
            let list = files.join(", ");
            return Err(AppError::msg(format!(
                "{branch} conflicts with {base} in {list}. Nothing was merged; resolve it in the worktree first."
            )));
        }
    };
    let checked_out = listed(root)?
        .into_iter()
        .find(|item| item.branch.as_deref() == Some(base) && !item.prunable);
    let commit = match checked_out {
        Some(item) => merge_in_checkout(&item.path, tip, (base, &base_commit), *squash, message)?,
        None => {
            let mut args = vec!["commit-tree", tree.as_str(), "-p", base_commit.as_str()];
            if !*squash {
                args.extend(["-p", tip]);
            }
            args.extend(["-m", message]);
            let commit = trimmed(root, &args)?;
            let target = format!("refs/heads/{base}");
            run(root, &["update-ref", &target, &commit, &base_commit])?;
            commit
        }
    };
    let short = trimmed(root, &["rev-parse", "--short", &commit])?;
    Ok(MergeResult {
        base: base.to_string(),
        commit: short,
    })
}

fn merge_in_checkout(
    checkout: &Path,
    tip: &str,
    (base, base_commit): (&str, &str),
    squash: bool,
    message: &str,
) -> AppResult<String> {
    let dirty = run(
        checkout,
        &["status", "--porcelain=v1", "--untracked-files=no"],
    )?;
    if !dirty.trim().is_empty() {
        return Err(AppError::msg(format!(
            "{} has uncommitted changes on {base}. Commit or stash them, then merge.",
            checkout.display()
        )));
    }
    if commit_of(checkout, "HEAD")? != base_commit {
        return Err(AppError::msg(format!(
            "{base} got other commits just now. Nothing was merged."
        )));
    }
    let merged = if squash {
        run(checkout, &["merge", "--squash", tip])
            .and_then(|_| run(checkout, &["commit", "--no-edit", "-m", message]))
    } else {
        run(checkout, &["merge", "--no-ff", "-m", message, tip])
    };
    if let Err(error) = merged {
        let _ = run(checkout, &["merge", "--abort"]);
        let _ = run(checkout, &["reset", "--merge"]);
        return Err(error);
    }
    trimmed(checkout, &["rev-parse", "HEAD"])
}

pub(super) fn remove_listed(root: &Path, worktree: &Path, force: bool) -> AppResult<()> {
    let items = listed(root)?;
    let Some((index, _)) = items
        .iter()
        .enumerate()
        .find(|(_, item)| same_path(&item.path, worktree))
    else {
        return Err(AppError::msg(format!(
            "{} is not a worktree of this project",
            worktree.display()
        )));
    };
    if index == 0 {
        return Err(AppError::msg("The project's own folder is not a worktree"));
    }
    let item = &items[index].path;
    let path = item.to_string_lossy().into_owned();
    // Git's own check for new files follows the user's settings, which can hide them.
    let mut args = vec![
        "-c",
        "status.showUntrackedFiles=normal",
        "worktree",
        "remove",
    ];
    if force {
        args.push("--force");
    }
    args.extend(["--", path.as_str()]);
    run(root, &args).map(drop).or_else(|error| {
        // Git drops the registration even when it could not delete every file, so the worktree can be gone after an error.
        let is_gone = listed(root).is_ok_and(|items| items.iter().all(|other| other.path != *item));
        if is_gone { Ok(()) } else { Err(error) }
    })
}

fn remove(
    root: &Path,
    worktree: &Path,
    branch: Option<&str>,
    base: Option<&str>,
    RemoveOptions { force, shown }: &RemoveOptions,
) -> AppResult<RemoveResult> {
    if let Some(branch) = branch {
        check_ref(root, branch)?;
    }
    if worktree.is_dir() {
        let count = uncommitted(worktree)?;
        if count > 0 && !*force {
            return Err(AppError::msg(format!(
                "The worktree has {count} uncommitted changes; confirm again to delete them."
            )));
        }
        match shown {
            Some(shown) => {
                if fingerprint(worktree)?.as_ref() != Some(shown) {
                    return Err(AppError::msg(
                        "The worktree changed since you looked, so nothing was deleted.",
                    ));
                }
            }
            None => {
                let LooseCommits { count, .. } = loose_commits(worktree)?;
                if count > 0 {
                    return Err(AppError::msg(format!(
                        "The worktree has {count} commits that are on no branch, so it was kept."
                    )));
                }
            }
        }
        // Our own check above stands in for git's, which also refuses over submodules.
        remove_listed(root, worktree, true)?;
    }
    run(root, &["worktree", "prune"])?;
    let target = base.unwrap_or("HEAD");
    let branch_deleted = branch.is_some_and(|branch| {
        is_merged(root, branch, target) && succeeds(root, &["branch", "-D", branch])
    });
    Ok(RemoveResult { branch_deleted })
}

fn dir_size(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return 0;
    };
    if !meta.is_dir() {
        return meta.len();
    }
    fs::read_dir(path)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .map(|entry| dir_size(&entry.path()))
                .sum()
        })
        .unwrap_or(0)
}

// Commits on the worktree's HEAD that would exist nowhere else: on no remote, not in the default branch or the
// project's own checkout, and not merged into the default branch by a squash.
fn unpushed(root: &Path, worktree: &Path, branch: Option<&str>) -> AppResult<u32> {
    let checkout = trimmed(root, &["rev-parse", "HEAD"]).ok();
    let default = default_branch(root).and_then(|name| commit_of(root, &name).ok());
    let mut args = vec!["rev-list", "--count", "HEAD", "--not", "--remotes"];
    args.extend(checkout.as_deref());
    args.extend(default.as_deref());
    let count = trimmed(worktree, &args)?.parse().unwrap_or(u32::MAX);
    if count > 0 && branch.is_some_and(|branch| merged_into_default(root, branch)) {
        return Ok(0);
    }
    Ok(count)
}

fn list(root: &Path, managed: &[PathBuf], with_size: bool) -> AppResult<Vec<WorktreeEntry>> {
    let managed: Vec<PathBuf> = managed
        .iter()
        .map(|dir| fs::canonicalize(dir).unwrap_or_else(|_| dir.clone()))
        .collect();
    let base =
        trimmed(root, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap_or_else(|_| "HEAD".into());
    Ok(listed(root)?
        .into_iter()
        .skip(1)
        .filter(|item| {
            let path = fs::canonicalize(&item.path).unwrap_or_else(|_| item.path.clone());
            managed.iter().any(|dir| path.starts_with(dir))
        })
        .map(|item| {
            let missing = item.prunable || !item.path.is_dir();
            WorktreeEntry {
                path: item.path.to_string_lossy().into_owned(),
                merged: item
                    .branch
                    .as_deref()
                    .is_some_and(|branch| is_merged(root, branch, &base)),
                unpushed: if missing {
                    0
                } else {
                    // An unreadable worktree must not pass for a clean one.
                    unpushed(root, &item.path, item.branch.as_deref()).unwrap_or(u32::MAX)
                },
                branch: item.branch,
                missing,
                ignored: if missing {
                    IgnoredFiles::NONE
                } else {
                    ignored_files::at_risk(root, &item.path)
                },
                uncommitted: if missing {
                    0
                } else {
                    uncommitted(&item.path).unwrap_or(0)
                },
                size: with_size.then(|| if missing { 0 } else { dir_size(&item.path) }),
            }
        })
        .collect())
}

fn fetch(root: &Path, remote: &str, branches: &[String]) -> bool {
    if remote.starts_with('-') || branches.iter().any(|branch| branch.starts_with('-')) {
        return false;
    }
    let mut command = git(root);
    command
        .args(["fetch", "--quiet", "--no-tags", "--", remote])
        .args(branches)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let Ok(mut child) = command.spawn() else {
        return false;
    };
    let deadline = Instant::now() + FETCH_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(100)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return false;
            }
        }
    }
}

// The remote and branch a base follows: its upstream, a remote-tracking name itself, or `origin` by the same name.
fn remote_of(root: &Path, base: &str) -> Option<(String, String)> {
    if base.starts_with('-') {
        return None;
    }
    let upstream = format!("{base}@{{upstream}}");
    if let Ok(name) = trimmed(
        root,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            &upstream,
        ],
    ) && let Some((remote, branch)) = name.split_once('/')
    {
        return Some((remote.to_string(), branch.to_string()));
    }
    let tracking = format!("refs/remotes/{base}");
    if succeeds(root, &["rev-parse", "--verify", "--quiet", &tracking])
        && let Some((remote, branch)) = base.split_once('/')
    {
        return Some((remote.to_string(), branch.to_string()));
    }
    let remotes = run(root, &["remote"]).ok()?;
    remotes
        .lines()
        .any(|name| name == "origin")
        .then(|| ("origin".to_string(), base.to_string()))
}

// The remote's version of a branch as it was last fetched.
pub(crate) fn upstream_ref(root: &Path, branch: &str) -> Option<String> {
    let (remote, branch) = remote_of(root, branch)?;
    let name = format!("refs/remotes/{remote}/{branch}");
    commit_of(root, &name).is_ok().then_some(name)
}

fn default_branch_of(root: &Path, remote: &str) -> Option<String> {
    let head = format!("refs/remotes/{remote}/HEAD");
    if let Ok(name) = trimmed(root, &["symbolic-ref", "--quiet", "--short", &head])
        && let Some(branch) = name.strip_prefix(&format!("{remote}/"))
    {
        return Some(branch.to_string());
    }
    ["main", "master"]
        .into_iter()
        .find(|name| {
            succeeds(
                root,
                &[
                    "rev-parse",
                    "--verify",
                    "--quiet",
                    &format!("refs/heads/{name}"),
                ],
            )
        })
        .map(str::to_string)
}

#[derive(Debug, PartialEq)]
enum FastForward {
    Done,
    UpToDate,
    LocalCommits,
    Uncommitted,
    Missing,
}

// Skips a branch with commits the remote lacks, and one checked out with uncommitted changes to tracked files.
fn fast_forward(root: &Path, remote: &str, branch: &str) -> AppResult<FastForward> {
    check_ref(root, branch)?;
    let local_ref = format!("refs/heads/{branch}");
    let (Ok(old), Ok(new)) = (
        commit_of(root, &local_ref),
        commit_of(root, &format!("refs/remotes/{remote}/{branch}")),
    ) else {
        return Ok(FastForward::Missing);
    };
    if old == new {
        return Ok(FastForward::UpToDate);
    }
    if !succeeds(root, &["merge-base", "--is-ancestor", &old, &new]) {
        return Ok(FastForward::LocalCommits);
    }
    let checkout = listed(root)?
        .into_iter()
        .find(|item| item.branch.as_deref() == Some(branch) && !item.prunable);
    match checkout {
        Some(item) => {
            let dirty = run(
                &item.path,
                &["status", "--porcelain=v1", "--untracked-files=no"],
            )?;
            if !dirty.trim().is_empty() {
                return Ok(FastForward::Uncommitted);
            }
            run(&item.path, &["merge", "--ff-only", "--quiet", &new])?;
        }
        None => {
            run(root, &["update-ref", &local_ref, &new, &old])?;
        }
    }
    Ok(FastForward::Done)
}

// What a new worktree branches from. Any failure (no remote, offline) falls back to the local base without a word.
// With `keeps_local`, the remote's version counts only while it has every commit of the local branch.
pub(crate) fn start_point(
    root: &Path,
    base: &str,
    from_remote: bool,
    keep_main: bool,
    keeps_local: bool,
) -> String {
    if !from_remote && !keep_main {
        return base.to_string();
    }
    let Some((remote, branch)) = remote_of(root, base) else {
        return base.to_string();
    };
    let default = keep_main
        .then(|| default_branch_of(root, &remote))
        .flatten();
    let mut branches = vec![branch.clone()];
    if let Some(default) = &default
        && *default != branch
    {
        branches.push(default.clone());
    }
    if !fetch(root, &remote, &branches) {
        return base.to_string();
    }
    if let Some(default) = default {
        let _ = fast_forward(root, &remote, &default);
    }
    let tip = format!("refs/remotes/{remote}/{branch}");
    let has_local = || succeeds(root, &["merge-base", "--is-ancestor", base, &tip]);
    if from_remote && commit_of(root, &tip).is_ok() && (!keeps_local || has_local()) {
        tip
    } else {
        base.to_string()
    }
}

// A new branch has a reflog of one entry; it counts as merged only once it moved (a commit or a reset).
fn has_moved(root: &Path, branch: &str) -> bool {
    let reference = format!("refs/heads/{branch}");
    run(root, &["reflog", "show", "--format=%H", &reference])
        .map(|text| text.lines().count() > 1)
        .unwrap_or(false)
}

fn origin(root: &Path) -> Option<String> {
    run(root, &["remote"]).ok().and_then(|text| {
        text.lines()
            .find(|name| *name == "origin")
            .map(str::to_string)
    })
}

fn default_branch(root: &Path) -> Option<String> {
    default_branch_of(root, origin(root).as_deref().unwrap_or("origin"))
}

fn merged_into_default(root: &Path, branch: &str) -> bool {
    let remote = origin(root);
    let Some(default) = default_branch(root) else {
        return false;
    };
    let mut targets = vec![default.clone()];
    if let Some(remote) = remote {
        let tracking = format!("{remote}/{default}");
        if commit_of(root, &tracking).is_ok() {
            targets.push(tracking);
        }
    }
    has_moved(root, branch) && targets.iter().any(|target| is_merged(root, branch, target))
}

#[derive(Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum CleanupRule {
    Clean,
    Merged,
    Pushed,
    // Also deletes the branch, which the others keep.
    Unused { branch: String, start: String },
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Cleanup {
    Removed,
    Missing,
    Uncommitted,
    NotMerged,
    Unpushed,
    IgnoredFiles { ignored: IgnoredFiles },
    Used { by: Reason },
    // Removed, but the branch moved while that happened.
    BranchKept,
    Gone { branch_kept: bool },
}

// Every check runs right before the removal, and only the rule for unused worktrees takes the branch.
#[cfg(test)]
fn cleanup(root: &Path, worktree: &Path, rule: &CleanupRule) -> AppResult<Cleanup> {
    cleanup_after(root, worktree, rule, || None, || ())
}

fn cleanup_after(
    root: &Path,
    worktree: &Path,
    rule: &CleanupRule,
    user: impl FnOnce() -> Option<Reason>,
    before_removal: impl FnOnce(),
) -> AppResult<Cleanup> {
    if let CleanupRule::Unused { branch, start } = rule {
        return unused::remove(root, worktree, branch, start, user, before_removal);
    }
    let found = listed(root)?
        .into_iter()
        .skip(1)
        .find(|item| same_path(&item.path, worktree));
    let Some(item) = found.filter(|item| !item.prunable && worktree.is_dir()) else {
        run(root, &["worktree", "prune"])?;
        return Ok(Cleanup::Missing);
    };
    let branch = item.branch.as_deref();
    if uncommitted(worktree)? > 0 {
        return Ok(Cleanup::Uncommitted);
    }
    match rule {
        CleanupRule::Clean => {
            if loose_commits(worktree)?.count > 0 {
                return Ok(Cleanup::Unpushed);
            }
        }
        CleanupRule::Unused { .. } => {}
        CleanupRule::Merged => {
            if !branch.is_some_and(|branch| merged_into_default(root, branch)) {
                return Ok(Cleanup::NotMerged);
            }
        }
        CleanupRule::Pushed => {
            if unpushed(root, worktree, branch)? > 0 {
                return Ok(Cleanup::Unpushed);
            }
        }
    }
    let ignored = ignored_files::at_risk(root, worktree);
    if !ignored.is_safe() {
        return Ok(Cleanup::IgnoredFiles { ignored });
    }
    before_removal();
    remove_listed(root, worktree, false)?;
    Ok(Cleanup::Removed)
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeOptions {
    location: Option<String>,
    from_remote: bool,
    keep_main_up_to_date: bool,
    #[serde(default)]
    keeps_local: bool,
    // Mood Code ends the work itself, so it notes how things are before the agent can write anything.
    #[serde(default)]
    for_bot: bool,
    // Somebody else asked for the work, and the owner's ignored files are not for them.
    #[serde(default)]
    leaves_private: bool,
}

#[tauri::command]
pub async fn worktree_create(
    app: AppHandle,
    root: String,
    project_id: String,
    branch: String,
    base: String,
    options: WorktreeOptions,
    probe: State<'_, GitProbe>,
) -> AppResult<CreatedWorktree> {
    probe.require().await?;
    if !is_slug(&project_id.to_lowercase()) {
        return Err(AppError::msg(
            "The project id is not usable as a folder name",
        ));
    }
    let Some(slug) = folder_slug(&branch) else {
        return Err(AppError::msg(format!(
            "{branch} is not a usable worktree name"
        )));
    };
    let top = location_dir(&app, options.location.as_deref())?
        .join(project_id.to_lowercase())
        .join(slug);
    let data = data_dir(&app)?;
    blocking(move || {
        let root = Path::new(&root);
        let start = start_point(
            root,
            &base,
            options.from_remote,
            options.keep_main_up_to_date,
            options.keeps_local,
        );
        let made = create(root, &top, &branch, &start, !options.leaves_private)?;
        if options.for_bot {
            let begun = Begun {
                project: root,
                worktree: Path::new(&made.root),
                folder: Path::new(&made.path),
                branch: &made.branch,
                start: &made.start,
                copied: &made.copied,
            };
            // The bot can work without it; only no pull request is opened for it then.
            if let Err(error) = begin(&data, &begun) {
                eprintln!("The start of a bot's run could not be noted: {error}");
            }
        }
        Ok(made)
    })
    .await
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SubWorktreeOptions {
    location: Option<String>,
    leaves_private: bool,
}

#[tauri::command]
pub async fn worktree_from_parent(
    app: AppHandle,
    parent: String,
    project_id: String,
    sub_thread_id: String,
    branch: String,
    options: SubWorktreeOptions,
    probe: State<'_, GitProbe>,
) -> AppResult<SubWorktree> {
    probe.require().await?;
    if !is_slug(&project_id.to_lowercase()) {
        return Err(AppError::msg(
            "The project id is not usable as a folder name",
        ));
    }
    let Some(slug) = folder_slug(&branch) else {
        return Err(AppError::msg(format!(
            "{branch} is not a usable worktree name"
        )));
    };
    let top = location_dir(&app, options.location.as_deref())?
        .join(project_id.to_lowercase())
        .join(slug);
    blocking(move || {
        create_from_parent(
            Path::new(&parent),
            &top,
            &branch,
            &sub_thread_id,
            !options.leaves_private,
        )
    })
    .await
}

#[tauri::command]
pub async fn worktree_merge_into_parent(
    parent: String,
    path: String,
    sub_thread_id: String,
    probe: State<'_, GitProbe>,
) -> AppResult<super::snapshots::MergedIntoParent> {
    probe.require().await?;
    blocking(move || {
        super::snapshots::merge_into_parent(Path::new(&parent), Path::new(&path), &sub_thread_id)
    })
    .await
}

#[tauri::command]
pub async fn worktree_unmerged(
    path: String,
    sub_thread_id: String,
    probe: State<'_, GitProbe>,
) -> AppResult<u32> {
    probe.require().await?;
    blocking(move || super::snapshots::unmerged_files(Path::new(&path), &sub_thread_id)).await
}

#[tauri::command]
pub async fn worktree_cleanup(
    root: String,
    path: String,
    rule: CleanupRule,
    probe: State<'_, GitProbe>,
    app: AppHandle,
) -> AppResult<Cleanup> {
    probe.require().await?;
    blocking(move || {
        let (root, path) = (Path::new(&root), Path::new(&path));
        let servers = app.state::<LanguageServers>();
        let user = || {
            if servers.runs_inside(path) {
                return Some(Reason::LanguageServer);
            }
            // Processes that cannot be read may well work there.
            activity::is_used_inside(path, &app.state::<SessionHost>(), &app.state::<Terminals>())
                .unwrap_or(true)
                .then_some(Reason::Process)
        };
        cleanup_after(root, path, &rule, user, || servers.end_inside(path))
    })
    .await
}

#[tauri::command]
pub async fn worktree_usage(
    root: String,
    path: String,
    branch: String,
    start: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Usage> {
    probe.require().await?;
    blocking(move || unused::usage(Path::new(&root), Path::new(&path), &branch, &start)).await
}

// `path` is the worktree's own root, as `worktree_create` returned it.
#[tauri::command]
pub async fn worktree_bring_back(
    root: String,
    path: String,
    branch: String,
    start: String,
    probe: State<'_, GitProbe>,
) -> AppResult<BroughtBack> {
    probe.require().await?;
    blocking(move || unused::bring_back(Path::new(&root), Path::new(&path), &branch, &start)).await
}

#[tauri::command]
pub async fn worktree_state(
    root: String,
    path: String,
    base: Option<String>,
    branch: Option<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<WorktreeState> {
    probe.require().await?;
    blocking(move || {
        state(
            Path::new(&root),
            Path::new(&path),
            base.as_deref(),
            branch.as_deref(),
        )
    })
    .await
}

#[tauri::command]
pub async fn worktree_merge(
    root: String,
    path: String,
    branch: String,
    base: String,
    options: MergeOptions,
    probe: State<'_, GitProbe>,
) -> AppResult<MergeResult> {
    probe.require().await?;
    blocking(move || merge(Path::new(&root), Path::new(&path), &branch, &base, &options)).await
}

#[tauri::command]
pub async fn worktree_remove(
    root: String,
    path: String,
    branch: Option<String>,
    base: Option<String>,
    options: RemoveOptions,
    probe: State<'_, GitProbe>,
    language_servers: State<'_, LanguageServers>,
) -> AppResult<RemoveResult> {
    probe.require().await?;
    language_servers.end_inside(Path::new(&path));
    blocking(move || {
        remove(
            Path::new(&root),
            Path::new(&path),
            branch.as_deref(),
            base.as_deref(),
            &options,
        )
    })
    .await
}

#[tauri::command]
pub async fn worktree_list(
    app: AppHandle,
    root: String,
    location: Option<String>,
    with_size: bool,
    probe: State<'_, GitProbe>,
) -> AppResult<Vec<WorktreeEntry>> {
    probe.require().await?;
    let mut managed = vec![worktrees_dir(&app)?];
    let chosen = location_dir(&app, location.as_deref())?;
    if !managed.contains(&chosen) {
        managed.push(chosen);
    }
    blocking(move || list(Path::new(&root), &managed, with_size)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const FORCED: RemoveOptions = RemoveOptions {
        force: true,
        shown: None,
    };
    const UNFORCED: RemoveOptions = RemoveOptions {
        force: false,
        shown: None,
    };

    fn landing(squash: bool, message: &str) -> MergeOptions {
        MergeOptions {
            squash,
            message: message.to_string(),
            shown: None,
        }
    }

    fn sh(dir: &Path, args: &[&str]) -> String {
        run(dir, args).unwrap()
    }

    fn repo() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        fs::create_dir_all(&root).unwrap();
        sh(
            &root,
            &["init", "-q", "-b", "main", "--object-format=sha256"],
        );
        sh(&root, &["config", "user.name", "Test"]);
        sh(&root, &["config", "user.email", "test@example.com"]);
        fs::write(root.join(".gitignore"), ".env*\nnode_modules/\n*.log\n").unwrap();
        fs::write(root.join("a.txt"), "one\n").unwrap();
        sh(&root, &["add", "-A"]);
        sh(&root, &["commit", "-q", "-m", "init"]);
        fs::write(root.join(".env"), "SECRET=1\n").unwrap();
        fs::write(root.join(".env.local"), "LOCAL=1\n").unwrap();
        fs::write(root.join("debug.log"), "noise\n").unwrap();
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::write(root.join("node_modules/pkg/index.js"), "x\n").unwrap();
        (dir, root)
    }

    fn top(dir: &tempfile::TempDir, slug: &str) -> PathBuf {
        dir.path().join("worktrees").join(slug)
    }

    fn create(root: &Path, top: &Path, branch: &str, base: &str) -> AppResult<CreatedWorktree> {
        super::create(root, top, branch, base, true)
    }

    #[test]
    fn work_for_somebody_else_gets_none_of_the_owners_ignored_files() {
        let (dir, root) = repo();
        fs::write(root.join(".gitignore"), ".env*\n").unwrap();
        fs::write(root.join(".env"), "KEY=1").unwrap();
        for (name, copies) in [("own", true), ("theirs", false)] {
            let branch = format!("mood/{name}");
            let made = super::create(&root, &top(&dir, name), &branch, "main", copies).unwrap();
            assert_eq!(Path::new(&made.path).join(".env").exists(), copies);
            assert_eq!(made.copied.is_empty(), !copies);
        }
    }

    #[test]
    fn create_checks_out_a_new_branch_and_copies_env_files_by_default() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "fix-login"), "mood/fix-login", "main").unwrap();
        let path = PathBuf::from(&made.path);
        assert_eq!(made.branch, "mood/fix-login");
        assert_eq!(fs::read_to_string(path.join("a.txt")).unwrap(), "one\n");
        assert_eq!(fs::read_to_string(path.join(".env")).unwrap(), "SECRET=1\n");
        assert!(path.join(".env.local").is_file());
        assert!(!path.join("debug.log").exists());
        assert!(!path.join("node_modules").exists());
        assert_eq!(
            sh(&path, &["rev-parse", "--abbrev-ref", "HEAD"]).trim(),
            "mood/fix-login"
        );
        let mut copied = made.copied.clone();
        copied.sort();
        assert_eq!(copied, vec![".env", ".env.local"]);
    }

    #[test]
    fn a_sub_thread_worktree_starts_from_the_parents_uncommitted_work() {
        let (dir, root) = repo();
        fs::write(root.join("a.txt"), "one\nedited by the parent\n").unwrap();
        fs::write(root.join("new.txt"), "untracked\n").unwrap();
        fs::write(root.join("gone.txt"), "x\n").unwrap();
        sh(&root, &["add", "gone.txt"]);
        sh(&root, &["commit", "-q", "-m", "gone"]);
        fs::remove_file(root.join("gone.txt")).unwrap();
        let head = sh(&root, &["rev-parse", "HEAD"]).trim().to_string();
        let index_before = sh(&root, &["status", "--porcelain"]);

        let made = create_from_parent(&root, &top(&dir, "sub"), "mood/sub", "sub-1", true).unwrap();
        let path = PathBuf::from(&made.created.path);
        assert_eq!(made.base, "main");
        assert_eq!(sh(&path, &["rev-parse", "HEAD"]).trim(), head);
        assert_eq!(
            fs::read_to_string(path.join("a.txt")).unwrap(),
            "one\nedited by the parent\n"
        );
        assert_eq!(
            fs::read_to_string(path.join("new.txt")).unwrap(),
            "untracked\n"
        );
        assert!(!path.join("gone.txt").exists());
        assert!(path.join(".env").is_file());
        let status = sh(&path, &["status", "--porcelain"]);
        assert!(status.contains(" M a.txt"), "{status}");
        assert!(status.contains("?? new.txt"), "{status}");
        assert!(status.contains(" D gone.txt"), "{status}");
        // The parent's own index and files are left as they were.
        assert_eq!(sh(&root, &["status", "--porcelain"]), index_before);
        assert!(
            sh(&root, &["for-each-ref", "refs/mood/sub-1/"]).contains("refs/mood/sub-1/parent")
        );
    }

    #[test]
    fn a_sub_thread_merges_into_the_parent_as_uncommitted_changes_once() {
        let (dir, root) = repo();
        fs::write(root.join("a.txt"), "one\nparent wip\n").unwrap();
        let made = create_from_parent(&root, &top(&dir, "sub"), "mood/sub", "sub-2", true).unwrap();
        let path = PathBuf::from(&made.created.path);
        let error = super::super::snapshots::merge_into_parent(&root, &path, "sub-2").unwrap_err();
        assert!(error.to_string().contains("Nothing to merge"));

        fs::write(path.join("b.txt"), "from the sub-thread\n").unwrap();
        fs::write(path.join("a.txt"), "one\nparent wip\nsub line\n").unwrap();
        let unmerged = || super::super::snapshots::unmerged_files(&path, "sub-2").unwrap();
        assert!(unmerged() > 0);
        let merged = super::super::snapshots::merge_into_parent(&root, &path, "sub-2").unwrap();
        assert_eq!(unmerged(), 0);
        assert_eq!(
            merged,
            super::super::snapshots::MergedIntoParent::for_test(2)
        );
        assert_eq!(
            fs::read_to_string(root.join("b.txt")).unwrap(),
            "from the sub-thread\n"
        );
        assert_eq!(
            fs::read_to_string(root.join("a.txt")).unwrap(),
            "one\nparent wip\nsub line\n"
        );
        assert_eq!(sh(&root, &["log", "--oneline"]).lines().count(), 1);
        let again = super::super::snapshots::merge_into_parent(&root, &path, "sub-2").unwrap_err();
        assert!(again.to_string().contains("Nothing to merge"));

        fs::write(root.join("b.txt"), "the parent changed it meanwhile\n").unwrap();
        fs::write(path.join("b.txt"), "the sub-thread changed it too\n").unwrap();
        let conflict =
            super::super::snapshots::merge_into_parent(&root, &path, "sub-2").unwrap_err();
        assert!(
            conflict.to_string().contains("do not apply cleanly"),
            "{conflict}"
        );
        assert_eq!(
            fs::read_to_string(root.join("b.txt")).unwrap(),
            "the parent changed it meanwhile\n"
        );
    }

    #[test]
    fn a_merge_leaves_files_the_sub_thread_only_came_to_ignore() {
        let (dir, root) = repo();
        fs::create_dir_all(root.join("cache")).unwrap();
        fs::write(root.join("cache/session.json"), "first\n").unwrap();
        let made = create_from_parent(&root, &top(&dir, "sub"), "mood/sub", "sub-3", true).unwrap();
        let path = PathBuf::from(&made.created.path);
        assert!(path.join("cache/session.json").is_file());

        let ignore = fs::read_to_string(path.join(".gitignore")).unwrap_or_default();
        fs::write(path.join(".gitignore"), format!("{ignore}cache/\n")).unwrap();
        fs::write(path.join("a.txt"), "one\nsub line\n").unwrap();
        fs::write(root.join("cache/session.json"), "the parent kept writing\n").unwrap();
        let merged = super::super::snapshots::merge_into_parent(&root, &path, "sub-3").unwrap();
        assert_eq!(
            merged,
            super::super::snapshots::MergedIntoParent::for_test(2)
        );
        assert_eq!(
            fs::read_to_string(root.join("cache/session.json")).unwrap(),
            "the parent kept writing\n"
        );
        assert_eq!(
            fs::read_to_string(root.join("a.txt")).unwrap(),
            "one\nsub line\n"
        );

        fs::remove_file(path.join("cache/session.json")).unwrap();
        fs::write(path.join("a.txt"), "one\nsub line\nmore\n").unwrap();
        super::super::snapshots::merge_into_parent(&root, &path, "sub-3").unwrap();
        assert_eq!(
            fs::read_to_string(root.join("cache/session.json")).unwrap(),
            "the parent kept writing\n"
        );
        assert_eq!(
            fs::read_to_string(root.join("a.txt")).unwrap(),
            "one\nsub line\nmore\n"
        );
    }

    #[test]
    fn a_sub_thread_worktree_needs_a_git_parent() {
        let dir = tempfile::tempdir().unwrap();
        let plain = dir.path().join("plain");
        fs::create_dir_all(&plain).unwrap();
        let error =
            create_from_parent(&plain, &top(&dir, "sub"), "mood/sub", "sub-3", true).unwrap_err();
        assert!(
            error.to_string().contains("not a git repository"),
            "{error}"
        );
    }

    #[test]
    fn create_follows_the_worktreeinclude_file() {
        let (dir, root) = repo();
        fs::write(root.join(INCLUDE_FILE), "node_modules/\n*.log\n").unwrap();
        let made = create(&root, &top(&dir, "deps"), "mood/deps", "main").unwrap();
        let path = PathBuf::from(&made.path);
        assert!(path.join("node_modules/pkg/index.js").is_file());
        assert!(path.join("debug.log").is_file());
        assert!(!path.join(".env").exists());
    }

    #[test]
    fn create_refuses_bad_names_unknown_bases_and_taken_branches() {
        let (dir, root) = repo();
        assert!(create(&root, &top(&dir, "x"), "mood/../x", "main").is_err());
        assert!(create(&root, &top(&dir, "x"), "mood/x", "nope").is_err());
        assert!(create(&root, &top(&dir, "x"), "mood/x", "--detach").is_err());
        create(&root, &top(&dir, "x"), "mood/x", "main").unwrap();
        assert!(create(&root, &top(&dir, "x2"), "mood/x", "main").is_err());
        assert!(create(&root, &top(&dir, "x3"), "mood x", "main").is_err());
    }

    #[test]
    fn state_counts_uncommitted_changes_and_unmerged_commits() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "work"), "mood/work", "main").unwrap();
        let path = PathBuf::from(&made.path);
        fs::write(path.join("b.txt"), "new\n").unwrap();
        sh(&path, &["add", "b.txt"]);
        sh(&path, &["commit", "-q", "-m", "b"]);
        fs::write(path.join("a.txt"), "changed\n").unwrap();
        fs::write(path.join("c.txt"), "untracked\n").unwrap();
        assert_eq!(
            state(&root, &path, Some("main"), Some("mood/work")).unwrap(),
            WorktreeState {
                exists: true,
                uncommitted: 2,
                unmerged: Some(1),
                ignored: IgnoredFiles::NONE,
                head: Some("mood/work".into()),
                loose: LooseCommits::default(),
                tips: Tips {
                    branch: Some(commit_of(&path, "HEAD").unwrap()),
                    base: Some(commit_of(&root, "main").unwrap()),
                },
            }
        );
        assert!(
            !state(&root, &dir.path().join("gone"), None, None)
                .unwrap()
                .exists
        );
    }

    #[test]
    fn remove_refuses_uncommitted_changes_without_force() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "dirty"), "mood/dirty", "main").unwrap();
        let path = PathBuf::from(&made.path);
        fs::write(path.join("a.txt"), "changed\n").unwrap();
        assert!(remove(&root, &path, Some(&made.branch), Some("main"), &UNFORCED).is_err());
        assert!(path.is_dir());
        let removed = remove(&root, &path, Some(&made.branch), Some("main"), &FORCED).unwrap();
        assert!(!path.exists());
        assert!(removed.branch_deleted);
        assert_eq!(listed(&root).unwrap().len(), 1);
    }

    fn shown(path: &Path) -> RemoveOptions {
        RemoveOptions {
            force: true,
            shown: fingerprint(path).unwrap(),
        }
    }

    #[test]
    fn remove_deletes_only_the_files_that_were_shown() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "shown"), "mood/shown", "main").unwrap();
        let path = PathBuf::from(&made.path);
        fs::create_dir(path.join("new")).unwrap();
        fs::write(path.join("new/a.txt"), "one\n").unwrap();
        let agreed = shown(&path);
        let count = uncommitted(&path).unwrap();
        for (file, text) in [("new/b.txt", "two\n"), ("new/a.txt", "other\n")] {
            fs::write(path.join(file), text).unwrap();
            assert_eq!(uncommitted(&path).unwrap(), count);
            let error = remove(&root, &path, Some(&made.branch), Some("main"), &agreed)
                .unwrap_err()
                .to_string();
            assert!(error.contains("changed since you looked"), "{error}");
            assert_eq!(fs::read_to_string(path.join(file)).unwrap(), text);
            let _ = fs::remove_file(path.join("new/b.txt"));
        }
        fs::write(path.join("new/a.txt"), "one\n").unwrap();
        remove(&root, &path, Some(&made.branch), Some("main"), &agreed).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn commits_on_a_detached_head_are_named_and_kept_until_somebody_agreed() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "loose"), "mood/loose", "main").unwrap();
        let path = PathBuf::from(&made.path);
        sh(&path, &["checkout", "-q", "--detach"]);
        fs::write(path.join("b.txt"), "new\n").unwrap();
        sh(&path, &["add", "b.txt"]);
        sh(&path, &["commit", "-q", "-m", "Only here"]);
        let now = state(&root, &path, Some("main"), Some("mood/loose")).unwrap();
        assert_eq!(
            (now.uncommitted, now.unmerged, now.head),
            (0, Some(0), None)
        );
        assert_eq!(now.loose.count, 1);
        assert_eq!(now.loose.named[0].summary, "Only here");
        let commit = now.loose.named[0].commit.clone();

        for how in [&FORCED, &UNFORCED] {
            assert!(remove(&root, &path, Some(&made.branch), Some("main"), how).is_err());
        }
        assert_eq!(
            cleanup(&root, &path, &CleanupRule::Clean).unwrap(),
            Cleanup::Unpushed
        );
        assert!(path.is_dir());
        // A branch that has it keeps it, also one the worktree was not made for.
        sh(&path, &["checkout", "-q", "-b", "mood/other"]);
        let now = state(&root, &path, Some("main"), Some("mood/loose")).unwrap();
        assert_eq!((now.unmerged, now.loose.count), (Some(0), 0));
        assert_eq!(now.head.as_deref(), Some("mood/other"));
        remove(&root, &path, Some(&made.branch), Some("main"), &UNFORCED).unwrap();
        assert_eq!(commit_of(&root, "mood/other").unwrap(), commit);
    }

    #[test]
    fn remove_takes_loose_commits_that_were_shown() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "agreed"), "mood/agreed", "main").unwrap();
        let path = PathBuf::from(&made.path);
        sh(&path, &["checkout", "-q", "--detach"]);
        sh(&path, &["commit", "-q", "--allow-empty", "-m", "one"]);
        let agreed = shown(&path);
        sh(&path, &["commit", "-q", "--allow-empty", "-m", "two"]);
        assert!(remove(&root, &path, None, None, &agreed).is_err());
        remove(&root, &path, None, None, &shown(&path)).unwrap();
        assert!(!path.exists());
    }

    #[test]
    fn a_merge_takes_only_the_commits_that_were_shown() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "tips"), "mood/tips", "main").unwrap();
        let path = PathBuf::from(&made.path);
        sh(&path, &["commit", "-q", "--allow-empty", "-m", "one"]);
        let look = || {
            state(&root, &path, Some("main"), Some("mood/tips"))
                .unwrap()
                .tips
        };
        let land = |shown| {
            let how = MergeOptions {
                shown: Some(shown),
                ..landing(false, "Land")
            };
            merge(&root, &path, &made.branch, "main", &how)
        };
        for moved in [&path, &root] {
            let old = look();
            sh(moved, &["commit", "-q", "--allow-empty", "-m", "more"]);
            let head = sh(&root, &["rev-parse", "main"]);
            let error = land(old).unwrap_err().to_string();
            assert!(error.contains("since you looked"), "{error}");
            assert_eq!(sh(&root, &["rev-parse", "main"]), head);
        }
        land(look()).unwrap();
        assert!(is_merged(&root, &made.branch, "main"));
    }

    #[test]
    fn a_squash_that_its_hook_stops_leaves_everything_as_it_was() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "hook"), "mood/hook", "main").unwrap();
        let path = PathBuf::from(&made.path);
        fs::write(path.join("b.txt"), "new\n").unwrap();
        sh(&path, &["add", "b.txt"]);
        sh(&path, &["commit", "-q", "-m", "b"]);
        let hooks = dir.path().join("hooks");
        fs::create_dir(&hooks).unwrap();
        fs::write(hooks.join("pre-commit"), "#!/bin/sh\nexit 1\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::Permissions::from_mode(0o755);
            fs::set_permissions(hooks.join("pre-commit"), mode).unwrap();
        }
        sh(
            &root,
            &["config", "core.hooksPath", &hooks.to_string_lossy()],
        );
        let head = sh(&root, &["rev-parse", "HEAD"]);
        assert!(merge(&root, &path, &made.branch, "main", &landing(true, "Land")).is_err());
        assert_eq!(sh(&root, &["rev-parse", "HEAD"]), head);
        assert_eq!(sh(&root, &["status", "--porcelain"]), "");
        assert!(!root.join("b.txt").exists());
        assert!(path.join("b.txt").is_file());
    }

    #[test]
    fn remove_keeps_an_unmerged_branch_and_never_the_main_folder() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "keep"), "mood/keep", "main").unwrap();
        let path = PathBuf::from(&made.path);
        fs::write(path.join("b.txt"), "new\n").unwrap();
        sh(&path, &["add", "b.txt"]);
        sh(&path, &["commit", "-q", "-m", "b"]);
        assert!(remove(&root, &root, Some(&made.branch), None, &FORCED).is_err());
        let removed = remove(&root, &path, Some(&made.branch), Some("main"), &UNFORCED).unwrap();
        assert!(!removed.branch_deleted);
        assert!(succeeds(
            &root,
            &["rev-parse", "--verify", "--quiet", "refs/heads/mood/keep"]
        ));
    }

    #[test]
    fn merge_and_squash_land_on_the_checked_out_base() {
        let (dir, root) = repo();
        for (slug, squash) in [("merge", false), ("squash", true)] {
            let made = create(&root, &top(&dir, slug), &format!("mood/{slug}"), "main").unwrap();
            let path = PathBuf::from(&made.path);
            fs::write(path.join(format!("{slug}.txt")), "x\n").unwrap();
            sh(&path, &["add", "-A"]);
            sh(&path, &["commit", "-q", "-m", slug]);
            merge(
                &root,
                &path,
                &made.branch,
                "main",
                &landing(squash, "Land it"),
            )
            .unwrap();
            assert!(root.join(format!("{slug}.txt")).is_file());
            let parents = sh(&root, &["rev-list", "--parents", "-n", "1", "HEAD"]);
            assert_eq!(
                parents.split_whitespace().count(),
                if squash { 2 } else { 3 }
            );
            assert!(is_merged(&root, &made.branch, "main"));
        }
    }

    #[test]
    fn merge_refuses_conflicts_and_leaves_both_sides_alone() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "clash"), "mood/clash", "main").unwrap();
        let path = PathBuf::from(&made.path);
        fs::write(path.join("a.txt"), "theirs\n").unwrap();
        sh(&path, &["commit", "-q", "-am", "theirs"]);
        fs::write(root.join("a.txt"), "ours\n").unwrap();
        sh(&root, &["commit", "-q", "-am", "ours"]);
        let head = sh(&root, &["rev-parse", "HEAD"]);
        let error = merge(&root, &path, &made.branch, "main", &landing(false, "Land"))
            .unwrap_err()
            .to_string();
        assert!(error.contains("a.txt"), "{error}");
        assert_eq!(sh(&root, &["rev-parse", "HEAD"]), head);
        assert_eq!(fs::read_to_string(root.join("a.txt")).unwrap(), "ours\n");
        assert!(path.is_dir());
    }

    #[test]
    fn merge_updates_a_base_that_is_not_checked_out() {
        let (dir, root) = repo();
        sh(&root, &["branch", "release"]);
        let made = create(&root, &top(&dir, "rel"), "mood/rel", "release").unwrap();
        let path = PathBuf::from(&made.path);
        fs::write(path.join("r.txt"), "x\n").unwrap();
        sh(&path, &["add", "-A"]);
        sh(&path, &["commit", "-q", "-m", "r"]);
        merge(
            &root,
            &path,
            &made.branch,
            "release",
            &landing(true, "Land"),
        )
        .unwrap();
        assert_eq!(sh(&root, &["show", "release:r.txt"]), "x\n");
        assert!(!root.join("r.txt").exists());
    }

    #[test]
    fn list_reports_only_managed_worktrees_with_size_and_status() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "one"), "mood/one", "main").unwrap();
        let elsewhere = dir.path().join("other");
        sh(
            &root,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "other",
                elsewhere.to_str().unwrap(),
            ],
        );
        let entries = list(&root, &[dir.path().join("worktrees")], true).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].branch.as_deref(), Some("mood/one"));
        assert!(entries[0].merged);
        assert!(entries[0].size.is_some_and(|size| size > 0));
        fs::remove_dir_all(&made.path).unwrap();
        let entries = list(&root, &[dir.path().join("worktrees")], true).unwrap();
        assert!(entries[0].missing);
    }

    #[test]
    fn parse_list_reads_branches_and_prunable_entries() {
        let text = "worktree /p\nHEAD abc\nbranch refs/heads/main\n\nworktree /w\nHEAD def\nbranch refs/heads/mood/x\nprunable gitdir file points to non-existent location\n\nworktree /d\nHEAD 123\ndetached\n";
        assert_eq!(
            parse_list(text),
            vec![
                Listed {
                    path: "/p".into(),
                    branch: Some("main".into()),
                    prunable: false,
                    locked: false
                },
                Listed {
                    path: "/w".into(),
                    branch: Some("mood/x".into()),
                    prunable: true,
                    locked: false
                },
                Listed {
                    path: "/d".into(),
                    branch: None,
                    prunable: false,
                    locked: false
                },
            ]
        );
    }

    #[test]
    fn folder_slug_takes_the_branch_s_last_part() {
        assert_eq!(folder_slug("mood/fix-login").as_deref(), Some("fix-login"));
        assert_eq!(folder_slug("fix-login").as_deref(), Some("fix-login"));
        assert_eq!(
            folder_slug("Feature/Fix Login!").as_deref(),
            Some("fix-login")
        );
        assert_eq!(folder_slug("mood/..."), None);
    }

    // A clone of `upstream` with main checked out, and one more commit on upstream's main.
    fn cloned() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let (dir, upstream) = repo();
        let root = dir.path().join("clone");
        sh(
            dir.path(),
            &[
                "clone",
                "-q",
                upstream.to_str().unwrap(),
                root.to_str().unwrap(),
            ],
        );
        sh(&root, &["config", "user.name", "Test"]);
        sh(&root, &["config", "user.email", "test@example.com"]);
        fs::write(upstream.join("a.txt"), "two\n").unwrap();
        sh(&upstream, &["commit", "-q", "-am", "two"]);
        (dir, upstream, root)
    }

    #[test]
    fn start_point_uses_the_fetched_remote_tip_and_keeps_local_main_up_to_date() {
        let (_dir, upstream, root) = cloned();
        let tip = sh(&upstream, &["rev-parse", "HEAD"]);
        let start = start_point(&root, "main", true, false, false);
        assert_eq!(start, "refs/remotes/origin/main");
        assert_eq!(sh(&root, &["rev-parse", &start]), tip);
        assert_ne!(sh(&root, &["rev-parse", "main"]), tip);

        fs::write(upstream.join("a.txt"), "three\n").unwrap();
        sh(&upstream, &["commit", "-q", "-am", "three"]);
        start_point(&root, "main", false, true, false);
        assert_eq!(
            sh(&root, &["rev-parse", "main"]),
            sh(&upstream, &["rev-parse", "HEAD"])
        );
        assert_eq!(fs::read_to_string(root.join("a.txt")).unwrap(), "three\n");
    }

    #[test]
    fn start_point_can_keep_what_only_the_local_branch_has() {
        let (_dir, _upstream, root) = cloned();
        let start = || start_point(&root, "main", true, false, true);
        assert_eq!(start(), "refs/remotes/origin/main");
        fs::write(root.join("b.txt"), "merged here\n").unwrap();
        sh(&root, &["add", "b.txt"]);
        sh(&root, &["commit", "-q", "-m", "not pushed"]);
        assert_eq!(start(), "main");
    }

    #[test]
    fn start_point_falls_back_to_the_local_branch_without_a_reachable_remote() {
        let (dir, root) = repo();
        assert_eq!(start_point(&root, "main", true, true, false), "main");
        let gone = dir.path().join("gone");
        sh(&root, &["remote", "add", "origin", gone.to_str().unwrap()]);
        assert_eq!(start_point(&root, "main", true, true, false), "main");
    }

    #[test]
    fn fast_forward_skips_local_commits_and_uncommitted_changes() {
        let (_dir, _upstream, root) = cloned();
        assert!(fetch(&root, "origin", &["main".to_string()]));
        fs::write(root.join("a.txt"), "edited\n").unwrap();
        assert_eq!(
            fast_forward(&root, "origin", "main").unwrap(),
            FastForward::Uncommitted
        );
        sh(&root, &["commit", "-q", "-am", "local"]);
        assert_eq!(
            fast_forward(&root, "origin", "main").unwrap(),
            FastForward::LocalCommits
        );
    }

    #[test]
    fn fast_forward_moves_a_branch_that_is_not_checked_out() {
        let (_dir, upstream, root) = cloned();
        sh(&root, &["checkout", "-q", "-b", "work"]);
        assert!(fetch(&root, "origin", &["main".to_string()]));
        assert_eq!(
            fast_forward(&root, "origin", "main").unwrap(),
            FastForward::Done
        );
        assert_eq!(
            sh(&root, &["rev-parse", "main"]),
            sh(&upstream, &["rev-parse", "HEAD"])
        );
        assert_eq!(
            fast_forward(&root, "origin", "main").unwrap(),
            FastForward::UpToDate
        );
    }

    #[test]
    fn cleanup_removes_only_clean_merged_worktrees_and_keeps_branches() {
        let (dir, root) = repo();
        let fresh = create(&root, &top(&dir, "fresh"), "mood/fresh", "main").unwrap();
        let landed = create(&root, &top(&dir, "landed"), "mood/landed", "main").unwrap();
        let dirty = create(&root, &top(&dir, "dirty"), "mood/dirty", "main").unwrap();
        for made in [&landed, &dirty] {
            let path = PathBuf::from(&made.path);
            fs::write(
                path.join(format!("{}.txt", made.branch.replace('/', "-"))),
                "x\n",
            )
            .unwrap();
            sh(&path, &["add", "-A"]);
            sh(&path, &["commit", "-q", "-m", "work"]);
            merge(&root, &path, &made.branch, "main", &landing(false, "Land")).unwrap();
        }
        fs::write(PathBuf::from(&dirty.path).join("a.txt"), "wip\n").unwrap();
        let clean_up = |made: &CreatedWorktree, rule| cleanup(&root, Path::new(&made.root), &rule);

        let results =
            [&fresh, &landed, &dirty].map(|made| clean_up(made, CleanupRule::Merged).unwrap());

        assert_eq!(
            results,
            [Cleanup::NotMerged, Cleanup::Removed, Cleanup::Uncommitted]
        );
        assert!(!Path::new(&landed.root).exists());
        assert!(Path::new(&fresh.root).is_dir());
        assert!(Path::new(&dirty.root).is_dir());
        assert!(succeeds(
            &root,
            &["rev-parse", "--verify", "--quiet", "refs/heads/mood/landed"]
        ));

        let results =
            [&fresh, &landed, &dirty].map(|made| clean_up(made, CleanupRule::Clean).unwrap());
        assert_eq!(
            results,
            [Cleanup::Removed, Cleanup::Missing, Cleanup::Uncommitted]
        );
        assert!(Path::new(&dirty.root).is_dir());
    }

    #[test]
    fn cleanup_keeps_a_worktree_whose_commits_are_nowhere_else() {
        let (dir, root) = repo();
        let remote = dir.path().join("remote.git");
        sh(
            dir.path(),
            &[
                "init",
                "-q",
                "--bare",
                "--object-format=sha256",
                "remote.git",
            ],
        );
        sh(
            &root,
            &["remote", "add", "origin", &remote.to_string_lossy()],
        );
        let made: Vec<CreatedWorktree> = ["fresh", "pushed", "ahead", "squashed"]
            .iter()
            .map(|name| {
                let branch = format!("mood/{name}");
                create(&root, &top(&dir, name), &branch, "main").unwrap()
            })
            .collect();
        for tree in &made[1..] {
            let path = PathBuf::from(&tree.path);
            let file = format!("{}.txt", tree.branch.replace('/', "-"));
            fs::write(path.join(file), "x\n").unwrap();
            sh(&path, &["add", "-A"]);
            sh(&path, &["commit", "-q", "-m", "work"]);
        }
        sh(&root, &["push", "-q", "origin", "mood/pushed"]);
        let squashed = &made[3];
        merge(
            &root,
            Path::new(&squashed.path),
            &squashed.branch,
            "main",
            &landing(true, "Land"),
        )
        .unwrap();

        let entries = list(&root, &[dir.path().join("worktrees")], false).unwrap();
        let counts: Vec<u32> = made
            .iter()
            .map(|tree| {
                let entry = entries
                    .iter()
                    .find(|entry| entry.branch.as_deref() == Some(tree.branch.as_str()));
                entry.unwrap().unpushed
            })
            .collect();
        assert_eq!(counts, vec![0, 0, 1, 0]);
        assert!(entries.iter().all(|entry| entry.size.is_none()));

        let results: Vec<Cleanup> = made
            .iter()
            .map(|tree| cleanup(&root, Path::new(&tree.root), &CleanupRule::Pushed).unwrap())
            .collect();
        assert_eq!(
            results,
            vec![
                Cleanup::Removed,
                Cleanup::Removed,
                Cleanup::Unpushed,
                Cleanup::Removed
            ]
        );
        assert!(Path::new(&made[2].root).is_dir());
    }

    #[test]
    fn cleanup_keeps_a_worktree_whose_ignored_files_would_be_lost() {
        let (dir, root) = repo();
        for (slug, rule) in [
            ("clean", CleanupRule::Clean),
            ("pushed", CleanupRule::Pushed),
        ] {
            let made = create(&root, &top(&dir, slug), &format!("mood/{slug}"), "main").unwrap();
            let path = PathBuf::from(&made.root);
            fs::write(path.join(".env"), "SECRET=2\n").unwrap();

            let kept = cleanup(&root, &path, &rule).unwrap();

            assert!(matches!(kept, Cleanup::IgnoredFiles { .. }), "{kept:?}");
            assert!(path.join(".env").is_file());
            let entries = list(&root, &[dir.path().join("worktrees")], false).unwrap();
            let entry = entries.iter().find(|entry| entry.path.ends_with(slug));
            assert!(!entry.unwrap().ignored.is_safe());

            fs::write(path.join(".env"), "SECRET=1\n").unwrap();
            assert_eq!(cleanup(&root, &path, &rule).unwrap(), Cleanup::Removed);
        }
    }

    #[test]
    fn cleanup_answers_in_the_shape_the_frontend_reads() {
        let kept = Cleanup::IgnoredFiles {
            ignored: IgnoredFiles::UNKNOWN,
        };
        assert_eq!(
            serde_json::to_value(kept).unwrap(),
            serde_json::json!({ "kind": "ignoredFiles", "ignored": { "count": 0, "complete": false } })
        );
    }

    #[cfg(unix)]
    #[test]
    fn no_removal_leaves_a_folder_behind_that_git_does_not_know() {
        use std::os::unix::fs::PermissionsExt;
        for by_hand in [false, true] {
            let (dir, root) = repo();
            let made = create(&root, &top(&dir, "gutted"), "mood/gutted", "main").unwrap();
            let path = PathBuf::from(&made.path);
            let held = path.join("node_modules/held");
            fs::create_dir_all(&held).unwrap();
            fs::write(held.join("blob"), "x\n").unwrap();
            fs::set_permissions(&held, fs::Permissions::from_mode(0o555)).unwrap();
            let is_done = if by_hand {
                remove(&root, &path, None, None, &FORCED).is_ok()
            } else {
                matches!(
                    cleanup(&root, &path, &CleanupRule::Pushed),
                    Ok(Cleanup::Removed)
                )
            };
            fs::set_permissions(&held, fs::Permissions::from_mode(0o755)).unwrap();
            assert!(is_done, "by hand: {by_hand}");
            assert_eq!(listed(&root).unwrap().len(), 1);
        }
    }
}
