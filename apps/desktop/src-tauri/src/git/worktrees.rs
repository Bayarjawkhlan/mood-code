use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use serde::Serialize;
use tauri::{AppHandle, State};

use crate::app::store::data_dir;
use crate::error::{AppError, AppResult, blocking};
use crate::git::source_control::GitProbe;

const INCLUDE_FILE: &str = ".worktreeinclude";
const DEFAULT_INCLUDE: &str = ".env*";
const BRANCH_PREFIX: &str = "mood/";
const SLUG_MAX: usize = 60;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CreatedWorktree {
    // The project's folder inside the worktree: the worktree root unless the project is a subfolder of its repo.
    path: String,
    root: String,
    branch: String,
    copied: Vec<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeState {
    exists: bool,
    uncommitted: u32,
    // Commits on the worktree's branch that its base does not have; None without a base or a readable branch.
    unmerged: Option<u32>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MergeResult {
    base: String,
    commit: String,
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
    size: u64,
}

#[derive(Debug, PartialEq)]
struct Listed {
    path: PathBuf,
    branch: Option<String>,
    prunable: bool,
}

fn worktrees_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(data_dir(app)?.join("worktrees"))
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
        .stdin(Stdio::null());
    command
}

fn output(dir: &Path, args: &[&str]) -> AppResult<Output> {
    git(dir)
        .args(args)
        .output()
        .map_err(|error| AppError::msg(format!("Could not run git: {error}")))
}

fn run(dir: &Path, args: &[&str]) -> AppResult<String> {
    let result = output(dir, args)?;
    if !result.status.success() {
        return Err(super::failure(&result, &format!("git {} failed", args[0])));
    }
    Ok(String::from_utf8_lossy(&result.stdout).into_owned())
}

fn succeeds(dir: &Path, args: &[&str]) -> bool {
    matches!(output(dir, args), Ok(result) if result.status.success())
}

fn trimmed(dir: &Path, args: &[&str]) -> AppResult<String> {
    Ok(run(dir, args)?.trim().to_string())
}

fn same_path(a: &Path, b: &Path) -> bool {
    let a = fs::canonicalize(a).unwrap_or_else(|_| a.to_path_buf());
    let b = fs::canonicalize(b).unwrap_or_else(|_| b.to_path_buf());
    a == b
}

fn check_ref(root: &Path, name: &str) -> AppResult<()> {
    if name.starts_with('-') || !succeeds(root, &["check-ref-format", "--branch", name]) {
        return Err(AppError::msg(format!("{name} is not a valid branch name")));
    }
    Ok(())
}

fn commit_of(root: &Path, base: &str) -> AppResult<String> {
    if base.starts_with('-') {
        return Err(AppError::msg(format!("{base} is not a branch")));
    }
    let spec = format!("{base}^{{commit}}");
    trimmed(root, &["rev-parse", "--verify", "--quiet", &spec])
        .map_err(|_| AppError::msg(format!("The branch {base} does not exist")))
}

fn include_matcher(root: &Path) -> Gitignore {
    let mut builder = GitignoreBuilder::new(root);
    let file = root.join(INCLUDE_FILE);
    if file.is_file() {
        builder.add(file);
    } else {
        let _ = builder.add_line(None, DEFAULT_INCLUDE);
    }
    builder.build().unwrap_or_else(|_| Gitignore::empty())
}

#[cfg(unix)]
fn copy_link(from: &Path, to: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(fs::read_link(from)?, to)
}

// Making a link on Windows needs extra rights, so the file it points to is copied instead.
#[cfg(not(unix))]
fn copy_link(from: &Path, to: &Path) -> std::io::Result<()> {
    fs::copy(from, to).map(|_| ())
}

fn copy_entry(from: &Path, to: &Path) -> AppResult<()> {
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
        fs::copy(from, to)?;
    }
    Ok(())
}

// Only files git ignores are copied: tracked files are already in the checkout. An ignored folder git lists as a
// whole is copied only when a pattern matches the folder itself.
fn copy_included(root: &Path, dest: &Path) -> AppResult<Vec<String>> {
    let matcher = include_matcher(root);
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
    let mut copied = Vec::new();
    for entry in listed.split('\0').filter(|entry| !entry.is_empty()) {
        let is_dir = entry.ends_with('/');
        let relative = entry.trim_end_matches('/');
        if relative
            .split('/')
            .any(|part| part == ".." || part == ".git")
        {
            continue;
        }
        if !matcher
            .matched_path_or_any_parents(relative, is_dir)
            .is_ignore()
        {
            continue;
        }
        copy_entry(&root.join(relative), &dest.join(relative))?;
        copied.push(relative.to_string());
    }
    Ok(copied)
}

fn create(root: &Path, top: &Path, slug: &str, base: &str) -> AppResult<CreatedWorktree> {
    if !is_slug(slug) {
        return Err(AppError::msg(format!(
            "{slug} is not a usable worktree name"
        )));
    }
    let branch = format!("{BRANCH_PREFIX}{slug}");
    check_ref(root, &branch)?;
    let start = commit_of(root, base)?;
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
    let prefix = run(root, &["rev-parse", "--show-prefix"])?
        .trim_end_matches('\n')
        .to_string();
    let top_text = top.to_string_lossy().into_owned();
    run(
        root,
        &["worktree", "add", "-b", &branch, "--", &top_text, &start],
    )?;
    let path = top.join(prefix.trim_end_matches('/'));
    let copied = match copy_included(root, &path) {
        Ok(copied) => copied,
        Err(error) => {
            let _ = remove_listed(root, top, true);
            let _ = run(root, &["branch", "-D", &branch]);
            return Err(error);
        }
    };
    Ok(CreatedWorktree {
        path: path.to_string_lossy().into_owned(),
        root: top_text,
        branch,
        copied,
    })
}

fn uncommitted(dir: &Path) -> AppResult<u32> {
    let text = run(dir, &["status", "--porcelain=v1", "-z"])?;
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

fn ahead(dir: &Path, base: &str) -> Option<u32> {
    if base.starts_with('-') {
        return None;
    }
    let range = format!("{base}..HEAD");
    trimmed(dir, &["rev-list", "--count", &range])
        .ok()?
        .parse()
        .ok()
}

fn state(dir: &Path, base: Option<&str>) -> AppResult<WorktreeState> {
    if !dir.is_dir() {
        return Ok(WorktreeState {
            exists: false,
            uncommitted: 0,
            unmerged: None,
        });
    }
    Ok(WorktreeState {
        exists: true,
        uncommitted: uncommitted(dir)?,
        unmerged: base.and_then(|base| ahead(dir, base)),
    })
}

fn parse_list(text: &str) -> Vec<Listed> {
    text.split("\n\n")
        .filter_map(|block| {
            let mut path = None;
            let mut branch = None;
            let mut prunable = false;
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
                }
            }
            Some(Listed {
                path: path?,
                branch,
                prunable,
            })
        })
        .collect()
}

fn listed(root: &Path) -> AppResult<Vec<Listed>> {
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
    squash: bool,
    message: &str,
) -> AppResult<MergeResult> {
    check_ref(root, branch)?;
    check_ref(root, base)?;
    let base_commit = commit_of(root, base)?;
    if worktree.is_dir() {
        let count = uncommitted(worktree)?;
        if count > 0 {
            return Err(AppError::msg(format!(
                "The worktree has {count} uncommitted changes. Commit or discard them, then merge."
            )));
        }
    }
    if succeeds(root, &["merge-base", "--is-ancestor", branch, base]) {
        return Err(AppError::msg(format!(
            "Nothing to merge: {base} already has every commit of {branch}."
        )));
    }
    let tree = match conflicts(root, base, branch)? {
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
        Some(item) => merge_in_checkout(&item.path, branch, base, squash, message)?,
        None => {
            let mut args = vec!["commit-tree", tree.as_str(), "-p", base_commit.as_str()];
            if !squash {
                args.extend(["-p", branch]);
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
    branch: &str,
    base: &str,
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
    let merged = if squash {
        run(checkout, &["merge", "--squash", branch])
            .and_then(|_| run(checkout, &["commit", "--no-edit", "-m", message]))
    } else {
        run(checkout, &["merge", "--no-ff", "-m", message, branch])
    };
    if let Err(error) = merged {
        let _ = run(checkout, &["merge", "--abort"]);
        let _ = run(checkout, &["reset", "--merge"]);
        return Err(error);
    }
    trimmed(checkout, &["rev-parse", "HEAD"])
}

fn remove_listed(root: &Path, worktree: &Path, force: bool) -> AppResult<()> {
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
    let path = items[index].path.to_string_lossy().into_owned();
    let mut args = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.extend(["--", path.as_str()]);
    run(root, &args).map(drop)
}

fn remove(
    root: &Path,
    worktree: &Path,
    branch: Option<&str>,
    base: Option<&str>,
    force: bool,
) -> AppResult<RemoveResult> {
    if let Some(branch) = branch {
        check_ref(root, branch)?;
    }
    if worktree.is_dir() {
        let count = uncommitted(worktree)?;
        if count > 0 && !force {
            return Err(AppError::msg(format!(
                "The worktree has {count} uncommitted changes; confirm again to delete them."
            )));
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

fn list(root: &Path, managed: &Path) -> AppResult<Vec<WorktreeEntry>> {
    let managed = fs::canonicalize(managed).unwrap_or_else(|_| managed.to_path_buf());
    let base =
        trimmed(root, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap_or_else(|_| "HEAD".into());
    Ok(listed(root)?
        .into_iter()
        .skip(1)
        .filter(|item| {
            let path = fs::canonicalize(&item.path).unwrap_or_else(|_| item.path.clone());
            path.starts_with(&managed)
        })
        .map(|item| {
            let missing = item.prunable || !item.path.is_dir();
            WorktreeEntry {
                path: item.path.to_string_lossy().into_owned(),
                merged: item
                    .branch
                    .as_deref()
                    .is_some_and(|branch| is_merged(root, branch, &base)),
                branch: item.branch,
                missing,
                uncommitted: if missing {
                    0
                } else {
                    uncommitted(&item.path).unwrap_or(0)
                },
                size: if missing { 0 } else { dir_size(&item.path) },
            }
        })
        .collect())
}

#[tauri::command]
pub async fn worktree_create(
    app: AppHandle,
    root: String,
    project_id: String,
    slug: String,
    base: String,
    probe: State<'_, GitProbe>,
) -> AppResult<CreatedWorktree> {
    probe.require().await?;
    if !is_slug(&project_id.to_lowercase()) {
        return Err(AppError::msg(
            "The project id is not usable as a folder name",
        ));
    }
    let top = worktrees_dir(&app)?
        .join(project_id.to_lowercase())
        .join(&slug);
    blocking(move || create(Path::new(&root), &top, &slug, &base)).await
}

#[tauri::command]
pub async fn worktree_state(
    path: String,
    base: Option<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<WorktreeState> {
    probe.require().await?;
    blocking(move || state(Path::new(&path), base.as_deref())).await
}

#[tauri::command]
pub async fn worktree_merge(
    root: String,
    path: String,
    branch: String,
    base: String,
    squash: bool,
    message: String,
    probe: State<'_, GitProbe>,
) -> AppResult<MergeResult> {
    probe.require().await?;
    blocking(move || {
        merge(
            Path::new(&root),
            Path::new(&path),
            &branch,
            &base,
            squash,
            &message,
        )
    })
    .await
}

#[tauri::command]
pub async fn worktree_remove(
    root: String,
    path: String,
    branch: Option<String>,
    base: Option<String>,
    force: bool,
    probe: State<'_, GitProbe>,
) -> AppResult<RemoveResult> {
    probe.require().await?;
    blocking(move || {
        remove(
            Path::new(&root),
            Path::new(&path),
            branch.as_deref(),
            base.as_deref(),
            force,
        )
    })
    .await
}

#[tauri::command]
pub async fn worktree_list(
    app: AppHandle,
    root: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Vec<WorktreeEntry>> {
    probe.require().await?;
    let managed = worktrees_dir(&app)?;
    blocking(move || list(Path::new(&root), &managed)).await
}

#[cfg(test)]
mod tests {
    use super::*;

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

    #[test]
    fn create_checks_out_a_new_branch_and_copies_env_files_by_default() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "fix-login"), "fix-login", "main").unwrap();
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
    fn create_follows_the_worktreeinclude_file() {
        let (dir, root) = repo();
        fs::write(root.join(INCLUDE_FILE), "node_modules/\n*.log\n").unwrap();
        let made = create(&root, &top(&dir, "deps"), "deps", "main").unwrap();
        let path = PathBuf::from(&made.path);
        assert!(path.join("node_modules/pkg/index.js").is_file());
        assert!(path.join("debug.log").is_file());
        assert!(!path.join(".env").exists());
    }

    #[test]
    fn create_refuses_bad_names_unknown_bases_and_taken_branches() {
        let (dir, root) = repo();
        assert!(create(&root, &top(&dir, "x"), "../x", "main").is_err());
        assert!(create(&root, &top(&dir, "x"), "x", "nope").is_err());
        assert!(create(&root, &top(&dir, "x"), "x", "--detach").is_err());
        create(&root, &top(&dir, "x"), "x", "main").unwrap();
        assert!(create(&root, &top(&dir, "x2"), "x", "main").is_err());
    }

    #[test]
    fn state_counts_uncommitted_changes_and_unmerged_commits() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "work"), "work", "main").unwrap();
        let path = PathBuf::from(&made.path);
        fs::write(path.join("b.txt"), "new\n").unwrap();
        sh(&path, &["add", "b.txt"]);
        sh(&path, &["commit", "-q", "-m", "b"]);
        fs::write(path.join("a.txt"), "changed\n").unwrap();
        fs::write(path.join("c.txt"), "untracked\n").unwrap();
        assert_eq!(
            state(&path, Some("main")).unwrap(),
            WorktreeState {
                exists: true,
                uncommitted: 2,
                unmerged: Some(1)
            }
        );
        assert!(!state(&dir.path().join("gone"), None).unwrap().exists);
    }

    #[test]
    fn remove_refuses_uncommitted_changes_without_force() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "dirty"), "dirty", "main").unwrap();
        let path = PathBuf::from(&made.path);
        fs::write(path.join("a.txt"), "changed\n").unwrap();
        assert!(remove(&root, &path, Some(&made.branch), Some("main"), false).is_err());
        assert!(path.is_dir());
        let removed = remove(&root, &path, Some(&made.branch), Some("main"), true).unwrap();
        assert!(!path.exists());
        assert!(removed.branch_deleted);
        assert_eq!(listed(&root).unwrap().len(), 1);
    }

    #[test]
    fn remove_keeps_an_unmerged_branch_and_never_the_main_folder() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "keep"), "keep", "main").unwrap();
        let path = PathBuf::from(&made.path);
        fs::write(path.join("b.txt"), "new\n").unwrap();
        sh(&path, &["add", "b.txt"]);
        sh(&path, &["commit", "-q", "-m", "b"]);
        assert!(remove(&root, &root, Some(&made.branch), None, true).is_err());
        let removed = remove(&root, &path, Some(&made.branch), Some("main"), false).unwrap();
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
            let made = create(&root, &top(&dir, slug), slug, "main").unwrap();
            let path = PathBuf::from(&made.path);
            fs::write(path.join(format!("{slug}.txt")), "x\n").unwrap();
            sh(&path, &["add", "-A"]);
            sh(&path, &["commit", "-q", "-m", slug]);
            merge(&root, &path, &made.branch, "main", squash, "Land it").unwrap();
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
        let made = create(&root, &top(&dir, "clash"), "clash", "main").unwrap();
        let path = PathBuf::from(&made.path);
        fs::write(path.join("a.txt"), "theirs\n").unwrap();
        sh(&path, &["commit", "-q", "-am", "theirs"]);
        fs::write(root.join("a.txt"), "ours\n").unwrap();
        sh(&root, &["commit", "-q", "-am", "ours"]);
        let head = sh(&root, &["rev-parse", "HEAD"]);
        let error = merge(&root, &path, &made.branch, "main", false, "Land")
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
        let made = create(&root, &top(&dir, "rel"), "rel", "release").unwrap();
        let path = PathBuf::from(&made.path);
        fs::write(path.join("r.txt"), "x\n").unwrap();
        sh(&path, &["add", "-A"]);
        sh(&path, &["commit", "-q", "-m", "r"]);
        merge(&root, &path, &made.branch, "release", true, "Land").unwrap();
        assert_eq!(sh(&root, &["show", "release:r.txt"]), "x\n");
        assert!(!root.join("r.txt").exists());
    }

    #[test]
    fn list_reports_only_managed_worktrees_with_size_and_status() {
        let (dir, root) = repo();
        let made = create(&root, &top(&dir, "one"), "one", "main").unwrap();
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
        let entries = list(&root, &dir.path().join("worktrees")).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].branch.as_deref(), Some("mood/one"));
        assert!(entries[0].merged);
        assert!(entries[0].size > 0);
        fs::remove_dir_all(&made.path).unwrap();
        let entries = list(&root, &dir.path().join("worktrees")).unwrap();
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
                    prunable: false
                },
                Listed {
                    path: "/w".into(),
                    branch: Some("mood/x".into()),
                    prunable: true
                },
                Listed {
                    path: "/d".into(),
                    branch: None,
                    prunable: false
                },
            ]
        );
    }
}
