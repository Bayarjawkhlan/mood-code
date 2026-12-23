mod credits;
pub mod ignored_files;
pub mod issues;
pub mod pull_requests;
pub mod snapshots;
pub mod source_control;
pub mod worktrees;

use crate::agents::acp_kinds;
use std::path::{Component, Path};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use tauri::State;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use crate::agents::{AccountRef, AgentKind};
use crate::error::{AppError, AppResult};
use crate::git::source_control::GitProbe;
use crate::system::process;
use crate::workspace::fs::MAX_FILE_BYTES;
use crate::workspace::text::{TextFile, Unreadable};

const GIT_TIMEOUT: Duration = Duration::from_secs(30);
const COMMIT_TIMEOUT: Duration = Duration::from_secs(120);
const NETWORK_TIMEOUT: Duration = Duration::from_secs(180);
const MESSAGE_TIMEOUT: Duration = Duration::from_secs(45);
const DIFF_BUDGET: usize = 24_000;
const HUNK_CAP: usize = 6_000;
const UNTRACKED_COUNT_LIMIT: u64 = 8 * 1024 * 1024;
// Untracked text sent for a commit message: enough to fill the diff budget, never the whole tree.
const UNTRACKED_READ_FILES: usize = 40;
const UNTRACKED_READ_BYTES: u64 = 4 * DIFF_BUDGET as u64;
const UNTRACKED_FILE_BYTES: u64 = 64 * 1024;
// One file's diff for the phone; the reply frame is 4 MiB and the phone renders every line.
const PATCH_LIMIT: usize = 512 * 1024;
pub(crate) const CLAUDE_CHEAP_MODEL: &str = "haiku";
// The cheapest model the Codex CLI lists ("Fast and affordable model for easier tasks").
pub(crate) const CODEX_CHEAP_MODEL: &str = "gpt-6-luna";
// The staged diff can carry a prompt injection, and `--sandbox read-only` still lets shell commands read any file.
// `-c features.*` rather than `--disable`, which fails on a key an older CLI does not know.
pub(crate) const CODEX_TOOLS_OFF: [&str; 11] = [
    "features.shell_tool=false",
    "features.unified_exec=false",
    "features.code_mode_host=false",
    "features.multi_agent=false",
    "features.apps=false",
    "features.plugins=false",
    "features.browser_use=false",
    "features.computer_use=false",
    "features.view_image=false",
    "features.hooks=false",
    "web_search=\"disabled\"",
];
const NOISY_FILES: [&str; 6] = [
    "pnpm-lock.yaml",
    "package-lock.json",
    "yarn.lock",
    "bun.lock",
    "Cargo.lock",
    "go.sum",
];
const MESSAGE_SYSTEM_PROMPT: &str = "You write git commit messages. Reply with exactly one commit message in the \
Conventional Commits format: `type(scope): summary` in the imperative mood, summary under 72 characters, types \
feat, fix, refactor, perf, docs, style, test, build, ci or chore. Add a blank line and a short bullet list body only \
when the summary cannot carry the change. Wrap the message in <commit> and </commit>. Write nothing else.";

const PR_SYSTEM_PROMPT: &str = "You write GitHub pull request titles and descriptions. Reply with a title under 72 \
characters on the first line, a blank line, then a short Markdown description of what changed and why. When a pull \
request template is given, fill in its sections and keep its headings. Wrap the reply in <pr> and </pr>. Write \
nothing else.";

// Where GitHub looks for a pull request template, in its order; a folder of templates offers its first file.
const PR_TEMPLATES: [&str; 6] = [
    ".github/pull_request_template.md",
    ".github/PULL_REQUEST_TEMPLATE.md",
    "pull_request_template.md",
    "PULL_REQUEST_TEMPLATE.md",
    "docs/pull_request_template.md",
    "docs/PULL_REQUEST_TEMPLATE.md",
];
const PR_TEMPLATE_DIR: &str = ".github/PULL_REQUEST_TEMPLATE";
const PR_TEMPLATE_BYTES: u64 = 16 * 1024;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    path: String,
    code: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    is_repo: bool,
    // Set when Git could not tell; `is_repo` false then does not mean there is no repository.
    problem: Option<String>,
    branch: Option<String>,
    files: Vec<GitFile>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FileStat {
    pub(crate) path: String,
    // None for binary files.
    pub(crate) added: Option<u64>,
    pub(crate) removed: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeStats {
    // Against HEAD, untracked files included, relative to the project folder.
    files: Vec<FileStat>,
    // The remote a push without an upstream goes to.
    remote: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FilePatch {
    // From the first hunk; None for a binary file.
    patch: Option<String>,
    binary: bool,
    truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiffSummary {
    // The remote branch compared with; None when the repo has no remote, so the numbers are uncommitted changes.
    base: Option<String>,
    added: u64,
    removed: u64,
    files: usize,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    name: String,
    is_remote: bool,
    is_current: bool,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
    committed_at: i64,
    worktree_path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Branches {
    current: Option<String>,
    // The branch the remote's HEAD points at, else a local main or master.
    default_branch: Option<String>,
    branches: Vec<Branch>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileVersions {
    original: Option<String>,
    modified: Option<TextFile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitResult {
    hash: String,
    summary: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GhStatus {
    installed: bool,
    pub(crate) authenticated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PushResult {
    branch: String,
    remote: String,
    set_upstream: bool,
}

fn git(root: &str) -> Command {
    let mut command = Command::new("git");
    command
        .current_dir(root)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    command
}

pub(crate) async fn output(
    mut command: Command,
    input: Option<&str>,
    limit: Duration,
) -> AppResult<std::process::Output> {
    command
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    process::in_own_group(&mut command);
    let program = command.as_std().get_program().to_string_lossy().to_string();
    let mut child = command
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not run {program}: {error}")))?;
    let pid = child.id();
    let stdin = child.stdin.take();
    // Input is written while the output is read, and a child that exits before reading it all is judged by its own
    // output, not by the broken pipe.
    let run = async move {
        let write = async move {
            if let (Some(text), Some(mut stdin)) = (input, stdin) {
                let _ = stdin.write_all(text.as_bytes()).await;
            }
        };
        let (_, output) = tokio::join!(write, child.wait_with_output());
        output
    };
    match tokio::time::timeout(limit, run).await {
        Ok(result) => Ok(result?),
        Err(_) => {
            process::kill_group(pid);
            Err(AppError::msg(format!(
                "{program} did not finish within {} seconds",
                limit.as_secs()
            )))
        }
    }
}

pub(crate) fn failure(output: &std::process::Output, fallback: &str) -> AppError {
    let stderr = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    let text = if stderr.trim().is_empty() {
        stdout.trim()
    } else {
        stderr.trim()
    };
    AppError::msg(if text.is_empty() {
        fallback.to_string()
    } else {
        text.lines()
            .filter(|line| !line.starts_with("hint:"))
            .collect::<Vec<_>>()
            .join("\n")
    })
}

pub(crate) async fn run(root: &str, args: &[&str]) -> AppResult<String> {
    run_with(root, args, None, GIT_TIMEOUT).await
}

async fn run_with(
    root: &str,
    args: &[&str],
    input: Option<&str>,
    limit: Duration,
) -> AppResult<String> {
    let mut command = git(root);
    command.args(args);
    let result = output(command, input, limit).await?;
    if !result.status.success() {
        return Err(failure(&result, &format!("git {} failed", args[0])));
    }
    Ok(String::from_utf8_lossy(&result.stdout).into_owned())
}

async fn succeeds(root: &str, args: &[&str]) -> bool {
    let mut command = git(root);
    command.args(args);
    matches!(output(command, None, GIT_TIMEOUT).await, Ok(result) if result.status.success())
}

async fn optional(root: &str, args: &[&str]) -> Option<String> {
    let text = run(root, args).await.ok()?;
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_string())
}

// None only when there is certainly no repository. Callers put an agent into the project folder itself on that answer,
// so a repository Git could not read has to be an error.
async fn prefix(root: &str) -> AppResult<Option<String>> {
    if !tokio::fs::metadata(root)
        .await
        .is_ok_and(|folder| folder.is_dir())
    {
        return Err(AppError::msg(format!("The folder {root} is not there")));
    }
    let mut command = git(root);
    command
        .args(["rev-parse", "--show-prefix"])
        .env("LC_ALL", "C");
    let result = output(command, None, GIT_TIMEOUT).await?;
    if result.status.success() {
        let text = String::from_utf8_lossy(&result.stdout);
        return Ok(Some(text.trim_end_matches('\n').to_string()));
    }
    let says_none = result.status.code() == Some(128)
        && String::from_utf8_lossy(&result.stderr).contains("not a git repository");
    if says_none && !has_dot_git(Path::new(root)) {
        return Ok(None);
    }
    Err(failure(&result, "Git could not read this folder"))
}

// Git calls a damaged repository "not a git repository" too. What cannot be looked at counts as found.
fn has_dot_git(folder: &Path) -> bool {
    let real = folder.canonicalize().ok();
    folder
        .ancestors()
        .chain(real.iter().flat_map(|real| real.ancestors()))
        .any(|dir| match dir.join(".git").symlink_metadata() {
            Ok(_) => true,
            Err(error) => !matches!(
                error.kind(),
                std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory
            ),
        })
}

async fn has_head(root: &str) -> bool {
    succeeds(root, &["rev-parse", "--verify", "--quiet", "HEAD"]).await
}

async fn current_branch(root: &str) -> Option<String> {
    optional(root, &["symbolic-ref", "--quiet", "--short", "HEAD"]).await
}

async fn upstream(root: &str) -> Option<String> {
    optional(
        root,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    )
    .await
}

fn project_relative(path: &str, prefix: &str) -> Option<String> {
    path.strip_prefix(prefix)
        .filter(|rest| !rest.is_empty())
        .map(str::to_string)
}

fn parse_status(text: &str, prefix: &str) -> (Option<String>, Vec<GitFile>) {
    let mut branch = None;
    let mut files = Vec::new();
    let mut entries = text.split('\0');
    while let Some(entry) = entries.next() {
        if let Some(header) = entry.strip_prefix("## ") {
            let name = header
                .split("...")
                .next()
                .unwrap_or(header)
                .split(" [")
                .next()
                .unwrap_or(header);
            let name = name.trim_start_matches("No commits yet on ");
            branch = (name != "HEAD (no branch)").then(|| name.to_string());
            continue;
        }
        if entry.len() < 4 || !entry.is_char_boundary(3) {
            continue;
        }
        let code = &entry[..2];
        // With -z a rename or copy is followed by its original path as a separate entry.
        if code.contains('R') || code.contains('C') {
            entries.next();
        }
        if let Some(path) = project_relative(&entry[3..], prefix) {
            files.push(GitFile {
                path,
                code: code.to_string(),
            });
        }
    }
    (branch, files)
}

fn parse_count(text: &str) -> Option<u64> {
    text.parse().ok()
}

pub(crate) fn parse_numstat(text: &str) -> Vec<FileStat> {
    let mut stats = Vec::new();
    let mut tokens = text.split('\0');
    while let Some(token) = tokens.next() {
        let mut fields = token.splitn(3, '\t');
        let (Some(added), Some(removed), Some(path)) =
            (fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        // A rename leaves the path field empty and puts the old and new paths in the next two tokens.
        let path = if path.is_empty() {
            tokens.next();
            match tokens.next() {
                Some(new_path) => new_path,
                None => continue,
            }
        } else {
            path
        };
        stats.push(FileStat {
            path: path.to_string(),
            added: parse_count(added),
            removed: parse_count(removed),
        });
    }
    stats
}

fn parse_branches(text: &str) -> Vec<Branch> {
    text.lines()
        .filter_map(|line| {
            let fields: Vec<&str> = line.split('\0').collect();
            let [refname, short, head, upstream, track, date, worktree] = fields[..] else {
                return None;
            };
            let is_remote = refname.starts_with("refs/remotes/");
            if is_remote && refname.ends_with("/HEAD") {
                return None;
            }
            let (ahead, behind) = parse_track(track);
            Some(Branch {
                name: short.to_string(),
                is_remote,
                is_current: head == "*",
                upstream: (!upstream.is_empty()).then(|| upstream.to_string()),
                ahead,
                behind,
                committed_at: date.parse().unwrap_or(0),
                worktree_path: (!worktree.is_empty()).then(|| worktree.to_string()),
            })
        })
        .collect()
}

fn parse_track(track: &str) -> (u32, u32) {
    let mut ahead = 0;
    let mut behind = 0;
    for part in track.split(", ") {
        if let Some(count) = part.strip_prefix("ahead ") {
            ahead = count.parse().unwrap_or(0);
        } else if let Some(count) = part.strip_prefix("behind ") {
            behind = count.parse().unwrap_or(0);
        }
    }
    (ahead, behind)
}

fn is_safe_relative(path: &str) -> bool {
    !path.is_empty()
        && Path::new(path)
            .components()
            .all(|component| matches!(component, Component::Normal(_) | Component::CurDir))
}

fn check_paths(paths: &[String]) -> AppResult<()> {
    match paths.iter().find(|path| !is_safe_relative(path)) {
        Some(path) => Err(AppError::msg(format!(
            "{path} is not a path inside the project"
        ))),
        None => Ok(()),
    }
}

async fn check_branch_name(root: &str, name: &str) -> AppResult<()> {
    if name.starts_with('-') || !succeeds(root, &["check-ref-format", "--branch", name]).await {
        return Err(AppError::msg(format!("{name} is not a valid branch name")));
    }
    Ok(())
}

fn line_count(bytes: &[u8]) -> Option<u64> {
    if bytes[..bytes.len().min(8000)].contains(&0) {
        return None;
    }
    let newlines = bytes.iter().filter(|byte| **byte == b'\n').count() as u64;
    Some(newlines + u64::from(!bytes.is_empty() && !bytes.ends_with(b"\n")))
}

async fn untracked_stats(root: &str) -> AppResult<Vec<FileStat>> {
    let text = run(root, &["ls-files", "--others", "--exclude-standard", "-z"]).await?;
    let mut stats = Vec::new();
    for path in text.split('\0').filter(|path| !path.is_empty()) {
        let full = Path::new(root).join(path);
        let added = match tokio::fs::metadata(&full).await {
            Ok(meta) if meta.is_file() && meta.len() <= UNTRACKED_COUNT_LIMIT => {
                tokio::fs::read(&full)
                    .await
                    .ok()
                    .and_then(|bytes| line_count(&bytes))
            }
            _ => None,
        };
        stats.push(FileStat {
            path: path.to_string(),
            added,
            removed: added.map(|_| 0),
        });
    }
    Ok(stats)
}

#[tauri::command]
pub async fn git_status(root: String, probe: State<'_, GitProbe>) -> AppResult<GitStatus> {
    probe.require().await?;
    let prefix = match prefix(&root).await {
        Ok(Some(prefix)) => prefix,
        none => {
            return Ok(GitStatus {
                is_repo: false,
                problem: none.err().map(|error| error.to_string()),
                branch: None,
                files: Vec::new(),
            });
        }
    };
    let text = run(
        &root,
        &[
            "status",
            "--porcelain=v1",
            "-z",
            "--branch",
            "--untracked-files=all",
            "--",
            ".",
        ],
    )
    .await?;
    let (branch, files) = parse_status(&text, &prefix);
    Ok(GitStatus {
        is_repo: true,
        problem: None,
        branch,
        files,
    })
}

async fn diff_base(root: &str) -> Option<String> {
    if let Some(name) = upstream(root).await {
        return Some(name);
    }
    if let Some(name) = optional(
        root,
        &[
            "symbolic-ref",
            "--quiet",
            "--short",
            "refs/remotes/origin/HEAD",
        ],
    )
    .await
    {
        return Some(name);
    }
    for candidate in ["origin/main", "origin/master"] {
        let full = format!("refs/remotes/{candidate}");
        if succeeds(root, &["rev-parse", "--verify", "--quiet", &full]).await {
            return Some(candidate.to_string());
        }
    }
    None
}

#[tauri::command]
pub async fn git_diff_summary(root: String, probe: State<'_, GitProbe>) -> AppResult<DiffSummary> {
    probe.require().await?;
    let base = diff_base(&root).await;
    let mut stats = Vec::new();
    let merge_base = match &base {
        Some(name) => optional(&root, &["merge-base", name, "HEAD"]).await,
        None => None,
    };
    // Unrelated or shallow history shares no commit with the base: count against the last commit and name no base.
    let base = base.filter(|_| merge_base.is_some());
    let against = match merge_base {
        Some(rev) => Some(rev),
        None if has_head(&root).await => Some("HEAD".to_string()),
        None => None,
    };
    match &against {
        Some(rev) => {
            let text = run(&root, &["diff", "--numstat", "-z", "--relative", rev, "--"]).await?;
            stats.extend(parse_numstat(&text));
        }
        None => {
            let text = run(
                &root,
                &["diff", "--cached", "--numstat", "-z", "--relative"],
            )
            .await?;
            stats.extend(parse_numstat(&text));
        }
    }
    stats.extend(untracked_stats(&root).await?);
    Ok(DiffSummary {
        base,
        added: stats.iter().filter_map(|stat| stat.added).sum(),
        removed: stats.iter().filter_map(|stat| stat.removed).sum(),
        files: stats.len(),
    })
}

async fn push_remote(root: &str) -> AppResult<Option<String>> {
    let remotes = run(root, &["remote"]).await?;
    Ok(remotes
        .lines()
        .find(|name| *name == "origin")
        .or_else(|| remotes.lines().next())
        .map(str::to_string))
}

#[tauri::command]
pub async fn git_changes(root: String, probe: State<'_, GitProbe>) -> AppResult<ChangeStats> {
    probe.require().await?;
    let text = if has_head(&root).await {
        run(
            &root,
            &["diff", "HEAD", "--numstat", "-z", "--relative", "--"],
        )
        .await?
    } else {
        run(
            &root,
            &["diff", "--cached", "--numstat", "-z", "--relative"],
        )
        .await?
    };
    let mut files = parse_numstat(&text);
    files.extend(untracked_stats(&root).await?);
    Ok(ChangeStats {
        files,
        remote: push_remote(&root).await?,
    })
}

fn patch_body(text: &str) -> FilePatch {
    let start = if text.starts_with("@@") {
        Some(0)
    } else {
        text.find("\n@@").map(|at| at + 1)
    };
    let Some(start) = start else {
        let binary = text.lines().any(|line| line.starts_with("Binary files "));
        return FilePatch {
            patch: (!binary).then(String::new),
            binary,
            truncated: false,
        };
    };
    let body = &text[start..];
    if body.len() <= PATCH_LIMIT {
        return FilePatch {
            patch: Some(body.to_string()),
            binary: false,
            truncated: false,
        };
    }
    let mut end = PATCH_LIMIT;
    while !body.is_char_boundary(end) {
        end -= 1;
    }
    let end = body[..end].rfind('\n').map_or(end, |at| at + 1);
    FilePatch {
        patch: Some(body[..end].to_string()),
        binary: false,
        truncated: true,
    }
}

#[tauri::command]
pub async fn git_file_patch(
    root: String,
    path: String,
    probe: State<'_, GitProbe>,
) -> AppResult<FilePatch> {
    probe.require().await?;
    check_paths(std::slice::from_ref(&path))?;
    // A staged deletion is gone from the index and still in the last commit.
    let tracked = succeeds(&root, &["ls-files", "--error-unmatch", "--", &path]).await
        || succeeds(&root, &["cat-file", "-e", &format!("HEAD:./{path}")]).await;
    let mut command = git(&root);
    command.args(["diff", "--no-color", "--no-ext-diff", "--no-textconv"]);
    if !tracked {
        command.args(["--no-index", "--", "/dev/null", &path]);
    } else if has_head(&root).await {
        command.args(["HEAD", "--", &path]);
    } else {
        command.args(["--cached", "--", &path]);
    }
    let result = output(command, None, GIT_TIMEOUT).await?;
    // `--no-index` exits 1 when the files differ, which is always for an untracked file.
    if !matches!(result.status.code(), Some(0 | 1)) {
        return Err(failure(&result, "git diff failed"));
    }
    Ok(patch_body(&String::from_utf8_lossy(&result.stdout)))
}

#[tauri::command]
pub async fn git_branches(root: String, probe: State<'_, GitProbe>) -> AppResult<Branches> {
    probe.require().await?;
    let text = run(
        &root,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname)%00%(refname:short)%00%(HEAD)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:unix)%00%(worktreepath)",
            "refs/heads",
            "refs/remotes",
        ],
    )
    .await?;
    let branches = parse_branches(&text);
    Ok(Branches {
        current: current_branch(&root).await,
        default_branch: default_branch(&root, &branches).await,
        branches,
    })
}

async fn default_branch(root: &str, branches: &[Branch]) -> Option<String> {
    let remote_head = optional(
        root,
        &[
            "symbolic-ref",
            "--quiet",
            "--short",
            "refs/remotes/origin/HEAD",
        ],
    )
    .await;
    if let Some(name) = remote_head
        .as_deref()
        .and_then(|name| name.strip_prefix("origin/"))
    {
        return Some(name.to_string());
    }
    ["main", "master"]
        .into_iter()
        .find(|name| {
            branches
                .iter()
                .any(|branch| !branch.is_remote && branch.name == *name)
        })
        .map(str::to_string)
}

#[tauri::command]
pub async fn git_init(root: String, probe: State<'_, GitProbe>) -> AppResult<()> {
    probe.require().await?;
    run(&root, &["init"]).await.map(drop)
}

#[tauri::command]
pub async fn git_checkout(
    root: String,
    branch: String,
    probe: State<'_, GitProbe>,
) -> AppResult<()> {
    probe.require().await?;
    check_branch_name(&root, &branch).await?;
    run(&root, &["switch", &branch]).await.map(drop)
}

#[tauri::command]
pub async fn git_create_branch(
    root: String,
    name: String,
    checkout: bool,
    probe: State<'_, GitProbe>,
) -> AppResult<()> {
    probe.require().await?;
    check_branch_name(&root, &name).await?;
    let args: &[&str] = if checkout {
        &["switch", "-c", &name]
    } else {
        &["branch", &name]
    };
    run(&root, args).await.map(drop)
}

async fn run_on_paths(root: &str, args: &[&str], paths: &[String]) -> AppResult<()> {
    let mut all: Vec<&str> = args.to_vec();
    all.push("--");
    all.extend(paths.iter().map(String::as_str));
    run(root, &all).await.map(drop)
}

#[tauri::command]
pub async fn git_stage(
    root: String,
    paths: Vec<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<()> {
    probe.require().await?;
    check_paths(&paths)?;
    if paths.is_empty() {
        return Ok(());
    }
    run_on_paths(&root, &["add", "-A"], &paths).await
}

#[tauri::command]
pub async fn git_unstage(
    root: String,
    paths: Vec<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<()> {
    probe.require().await?;
    check_paths(&paths)?;
    if paths.is_empty() {
        return Ok(());
    }
    if has_head(&root).await {
        run_on_paths(&root, &["restore", "--staged"], &paths).await
    } else {
        run_on_paths(&root, &["rm", "--cached", "-r", "-q"], &paths).await
    }
}

#[tauri::command]
pub async fn git_discard(
    root: String,
    paths: Vec<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<()> {
    probe.require().await?;
    check_paths(&paths)?;
    if paths.is_empty() {
        return Ok(());
    }
    let mut args = vec!["ls-files", "--others", "--exclude-standard", "-z", "--"];
    args.extend(paths.iter().map(String::as_str));
    let untracked = run(&root, &args).await?;
    let untracked: Vec<&str> = untracked
        .split('\0')
        .filter(|path| !path.is_empty())
        .collect();
    for path in &untracked {
        tokio::fs::remove_file(Path::new(&root).join(path)).await?;
    }
    let tracked: Vec<String> = paths
        .into_iter()
        .filter(|path| !untracked.contains(&path.as_str()))
        .collect();
    if tracked.is_empty() {
        return Ok(());
    }
    run_on_paths(&root, &["restore", "--worktree"], &tracked).await
}

pub fn text_version(bytes: &[u8]) -> AppResult<TextFile> {
    TextFile::from_bytes(bytes).map_err(|error| match error {
        Unreadable::Binary => AppError::msg("Binary files have no text diff"),
        _ => AppError::msg("This file is not UTF-8 or UTF-16 text"),
    })
}

#[tauri::command]
pub async fn git_file_versions(
    root: String,
    path: String,
    probe: State<'_, GitProbe>,
) -> AppResult<FileVersions> {
    probe.require().await?;
    check_paths(std::slice::from_ref(&path))?;
    let too_large = || AppError::msg("Too large to diff");
    // "./" makes the path relative to the project folder instead of the repository root.
    let object = format!("HEAD:./{path}");
    let original = match run(&root, &["cat-file", "-s", &object]).await {
        Ok(size)
            if size
                .trim()
                .parse::<u64>()
                .map_or(true, |size| size > MAX_FILE_BYTES) =>
        {
            return Err(too_large());
        }
        Ok(_) => {
            let mut command = git(&root);
            command.args(["cat-file", "blob", &object]);
            let head = output(command, None, GIT_TIMEOUT).await?;
            if !head.status.success() {
                return Err(failure(&head, "git cat-file failed"));
            }
            Some(text_version(&head.stdout)?.text)
        }
        Err(_) => None,
    };
    let file = Path::new(&root).join(&path);
    let modified = match tokio::fs::metadata(&file).await {
        Ok(meta) if meta.len() > MAX_FILE_BYTES => return Err(too_large()),
        Ok(_) => Some(text_version(&tokio::fs::read(&file).await?)?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.into()),
    };
    Ok(FileVersions { original, modified })
}

// Of `paths`, the ones `.gitattributes` marks `linguist-generated`.
#[tauri::command]
pub async fn git_generated_files(
    root: String,
    paths: Vec<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<Vec<String>> {
    probe.require().await?;
    generated_files(&root, &paths).await
}

async fn generated_files(root: &str, paths: &[String]) -> AppResult<Vec<String>> {
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    let input: String = paths.iter().map(|path| format!("{path}\0")).collect();
    let text = run_with(
        root,
        &["check-attr", "-z", "--stdin", "linguist-generated"],
        Some(&input),
        GIT_TIMEOUT,
    )
    .await?;
    let fields: Vec<&str> = text.split('\0').collect();
    Ok(fields
        .as_chunks::<3>()
        .0
        .iter()
        .filter(|[_, _, value]| matches!(*value, "set" | "true"))
        .map(|[path, ..]| (*path).to_string())
        .collect())
}

#[tauri::command]
pub async fn git_commit(
    root: String,
    message: String,
    stage_all: bool,
    amend: bool,
    leave_out_credits: Option<bool>,
    probe: State<'_, GitProbe>,
) -> AppResult<CommitResult> {
    probe.require().await?;
    commit(
        &root,
        &message,
        stage_all,
        amend,
        leave_out_credits.unwrap_or(false),
    )
    .await
}

async fn commit(
    root: &str,
    message: &str,
    stage_all: bool,
    amend: bool,
    leave_out_credits: bool,
) -> AppResult<CommitResult> {
    // Amending rewrites a commit that exists already, so its credits stay.
    let message = if leave_out_credits && !amend {
        credits::without_agent_credits(message)
    } else {
        message.to_string()
    };
    let message = message.trim();
    if message.is_empty() && !amend {
        return Err(AppError::msg("The commit message is empty"));
    }
    if amend && !has_head(root).await {
        return Err(AppError::msg("There is no commit to amend yet"));
    }
    if stage_all {
        run(root, &["add", "-A", "--", "."]).await?;
    }
    if !amend && succeeds(root, &["diff", "--cached", "--quiet"]).await {
        return Err(AppError::msg("Nothing to commit: no changes are staged"));
    }
    match (amend, message.is_empty()) {
        (true, true) => {
            run_with(
                root,
                &["commit", "--amend", "--no-edit"],
                None,
                COMMIT_TIMEOUT,
            )
            .await?
        }
        (true, false) => {
            run_with(
                root,
                &["commit", "--amend", "-F", "-"],
                Some(message),
                COMMIT_TIMEOUT,
            )
            .await?
        }
        (false, _) => run_with(root, &["commit", "-F", "-"], Some(message), COMMIT_TIMEOUT).await?,
    };
    let head = run(root, &["log", "-1", "--format=%h%x00%s"]).await?;
    let (hash, summary) = head
        .trim_end()
        .split_once('\0')
        .unwrap_or((head.trim(), ""));
    Ok(CommitResult {
        hash: hash.to_string(),
        summary: summary.to_string(),
    })
}

#[tauri::command]
pub async fn git_push(root: String, probe: State<'_, GitProbe>) -> AppResult<PushResult> {
    probe.require().await?;
    let branch = current_branch(&root)
        .await
        .ok_or_else(|| AppError::msg("Check out a branch before pushing (HEAD is detached)"))?;
    if let Some(upstream) = upstream(&root).await {
        run_with(&root, &["push"], None, NETWORK_TIMEOUT).await?;
        let remote = upstream.split('/').next().unwrap_or(&upstream).to_string();
        return Ok(PushResult {
            branch,
            remote,
            set_upstream: false,
        });
    }
    let remote = push_remote(&root)
        .await?
        .ok_or_else(|| AppError::msg("This repository has no remote to push to"))?;
    run_with(
        &root,
        &["push", "-u", &remote, &branch],
        None,
        NETWORK_TIMEOUT,
    )
    .await?;
    Ok(PushResult {
        branch,
        remote,
        set_upstream: true,
    })
}

fn is_noisy(header: &str) -> bool {
    let path = header.lines().next().unwrap_or(header);
    NOISY_FILES
        .iter()
        .any(|name| path.ends_with(&format!("/{name}")) || path.ends_with(name))
}

fn cap(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((index, _)) => format!("{}\n[hunk truncated]\n", &text[..index]),
        None => text.to_string(),
    }
}

// Keeps the largest hunks that fit the budget, in their original order, so the model sees the bulk of the change.
fn condense_diff(diff: &str, budget: usize) -> String {
    let files: Vec<(&str, Vec<&str>)> = diff
        .split("\ndiff --git ")
        .enumerate()
        .map(|(index, chunk)| {
            let chunk = if index == 0 {
                chunk.strip_prefix("diff --git ").unwrap_or(chunk)
            } else {
                chunk
            };
            let mut parts = chunk.split("\n@@");
            let header = parts.next().unwrap_or_default();
            (header, parts.collect())
        })
        .filter(|(header, _)| !header.is_empty())
        .collect();
    let mut hunks: Vec<(usize, usize, usize)> = files
        .iter()
        .enumerate()
        .filter(|(_, (header, _))| !is_noisy(header))
        .flat_map(|(file, (_, hunks))| {
            hunks
                .iter()
                .enumerate()
                .map(move |(hunk, text)| (file, hunk, text.len().min(HUNK_CAP)))
        })
        .collect();
    hunks.sort_by_key(|hunk| std::cmp::Reverse(hunk.2));
    let mut used: usize = files.iter().map(|(header, _)| header.len() + 12).sum();
    let mut keep = std::collections::HashSet::new();
    for (file, hunk, size) in hunks {
        if used + size > budget {
            continue;
        }
        used += size;
        keep.insert((file, hunk));
    }
    let mut out = String::new();
    for (file, (header, hunks)) in files.iter().enumerate() {
        out.push_str("diff --git ");
        out.push_str(header);
        out.push('\n');
        let mut omitted = 0;
        for (hunk, text) in hunks.iter().enumerate() {
            if keep.contains(&(file, hunk)) {
                out.push_str("@@");
                out.push_str(&cap(text, HUNK_CAP));
                out.push('\n');
            } else {
                omitted += 1;
            }
        }
        if omitted > 0 {
            out.push_str(&format!("[{omitted} hunks omitted]\n"));
        }
    }
    out
}

fn message_input(heading: &str, stat: &str, diff: &str, style_hint: &str) -> String {
    let mut input = String::new();
    if !style_hint.trim().is_empty() {
        input.push_str("Style to follow: ");
        input.push_str(style_hint.trim());
        input.push_str("\n\n");
    }
    input.push_str(heading);
    input.push_str(":\n");
    input.push_str(stat.trim_end());
    input.push_str("\n\n");
    input.push_str(&condense_diff(diff, DIFF_BUDGET.saturating_sub(stat.len())));
    input
}

fn clean_message(raw: &str) -> Option<String> {
    let text = match raw.find("<commit>") {
        Some(start) => {
            let rest = &raw[start + "<commit>".len()..];
            rest.find("</commit>").map_or(rest, |end| &rest[..end])
        }
        None => raw,
    };
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim_end)
        .filter(|line| !line.trim_start().starts_with("```"))
        .collect();
    let start = lines.iter().position(|line| !line.trim().is_empty())?;
    let end = lines.iter().rposition(|line| !line.trim().is_empty())?;
    let mut message = lines[start..=end].join("\n");
    for label in ["Commit message:", "commit message:"] {
        if let Some(rest) = message.strip_prefix(label) {
            message = rest.trim_start().to_string();
        }
    }
    if !message.contains('\n') {
        message = message
            .trim_matches(|c| c == '`' || c == '"' || c == '\'')
            .to_string();
    }
    (!message.trim().is_empty()).then_some(message)
}

// The model name becomes a CLI argument, so it must not read as a flag.
pub(crate) fn is_safe_model(model: &str) -> bool {
    !model.is_empty()
        && !model.starts_with('-')
        && model.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '/' | '[' | ']' | '@')
        })
}

#[derive(Clone, Copy, PartialEq)]
enum MessageCli {
    Claude,
    Codex,
}

impl MessageCli {
    fn of(kind: AgentKind) -> Option<Self> {
        match kind {
            AgentKind::Claude => Some(Self::Claude),
            AgentKind::Codex => Some(Self::Codex),
            AgentKind::OpenCode | AgentKind::Ollama | acp_kinds!() => None,
        }
    }
}

fn message_command(
    cli: MessageCli,
    config_dir: Option<&str>,
    model: Option<&str>,
    system_prompt: &str,
    cwd: &Path,
    output_file: &Path,
) -> Command {
    let (program, env) = match cli {
        MessageCli::Claude => ("claude", "CLAUDE_CONFIG_DIR"),
        MessageCli::Codex => ("codex", "CODEX_HOME"),
    };
    let mut command = Command::new(program);
    match cli {
        // Only project settings load, and the cwd is an empty folder, so no CLAUDE.md reaches the model.
        MessageCli::Claude => command.args([
            "-p",
            "--model",
            model.unwrap_or(CLAUDE_CHEAP_MODEL),
            "--output-format",
            "text",
            "--max-turns",
            "1",
            "--tools",
            "",
            "--no-session-persistence",
            "--strict-mcp-config",
            "--disable-slash-commands",
            "--setting-sources",
            "project",
            "--system-prompt",
            system_prompt,
        ]),
        MessageCli::Codex => command
            .args([
                "exec",
                "--ephemeral",
                "--skip-git-repo-check",
                "--ignore-user-config",
                "--ignore-rules",
                "--sandbox",
                "read-only",
                "-m",
                model.unwrap_or(CODEX_CHEAP_MODEL),
                "-c",
                "model_reasoning_effort=\"low\"",
            ])
            .args(CODEX_TOOLS_OFF.iter().flat_map(|setting| ["-c", setting]))
            .arg("-o")
            .arg(output_file)
            .arg("-"),
    };
    match config_dir {
        Some(dir) => command.env(env, dir),
        None => command.env_remove(env),
    };
    command.current_dir(cwd).kill_on_drop(true);
    command
}

struct Changes {
    heading: &'static str,
    stat: String,
    diff: String,
}

fn untracked_hunk(path: &str, bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let lines: Vec<&str> = text.lines().collect();
    let mut hunk = format!(
        "diff --git a/{path} b/{path}\nnew file\n@@ -0,0 +1,{} @@\n",
        lines.len()
    );
    for line in lines {
        hunk.push('+');
        hunk.push_str(line);
        hunk.push('\n');
    }
    hunk
}

// Untracked files the user never staged that usually hold keys; only their names reach the model.
fn looks_secret(path: &str) -> bool {
    let name = Path::new(path)
        .file_name()
        .map(|name| name.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    name.starts_with(".env")
        || name.starts_with("id_")
        || name.contains("secret")
        || name.contains("credential")
        || matches!(name.as_str(), ".npmrc" | ".netrc" | ".pypirc")
        || [".pem", ".key", ".p12", ".pfx", ".keystore"]
            .iter()
            .any(|extension| name.ends_with(extension))
}

// Nothing staged: tracked changes against HEAD plus the text of untracked files, without touching the index.
async fn unstaged_changes(root: &str) -> AppResult<Changes> {
    let base: &[&str] = if has_head(root).await { &["HEAD"] } else { &[] };
    let mut stat_args = vec!["diff", "--stat", "--no-color"];
    stat_args.extend(base);
    let mut stat = run(root, &stat_args).await?;
    let mut diff_args = vec!["diff", "--no-color", "--no-ext-diff", "-U2"];
    diff_args.extend(base);
    let mut diff = run(root, &diff_args).await?;
    let untracked = run(root, &["ls-files", "--others", "--exclude-standard", "-z"]).await?;
    let (mut files_read, mut bytes_read) = (0, 0);
    for path in untracked.split('\0').filter(|path| !path.is_empty()) {
        stat.push_str(&format!(" {path} (new file)\n"));
        if files_read >= UNTRACKED_READ_FILES
            || bytes_read >= UNTRACKED_READ_BYTES
            || looks_secret(path)
        {
            continue;
        }
        let full = Path::new(root).join(path);
        // symlink_metadata: an untracked link to a file outside the repo is never read.
        let bytes = match tokio::fs::symlink_metadata(&full).await {
            Ok(meta) if meta.is_file() && meta.len() <= UNTRACKED_FILE_BYTES => {
                tokio::fs::read(&full).await.unwrap_or_default()
            }
            _ => continue,
        };
        files_read += 1;
        bytes_read += bytes.len() as u64;
        if line_count(&bytes).is_some() {
            if !diff.is_empty() && !diff.ends_with('\n') {
                diff.push('\n');
            }
            diff.push_str(&untracked_hunk(path, &bytes));
        }
    }
    Ok(Changes {
        heading: "Uncommitted changes",
        stat,
        diff,
    })
}

async fn changes_to_describe(root: &str) -> AppResult<Changes> {
    let stat = run(root, &["diff", "--cached", "--stat", "--no-color"]).await?;
    if !stat.trim().is_empty() {
        let diff = run(
            root,
            &["diff", "--cached", "--no-color", "--no-ext-diff", "-U2"],
        )
        .await?;
        return Ok(Changes {
            heading: "Staged changes",
            stat,
            diff,
        });
    }
    let changes = unstaged_changes(root).await?;
    if changes.stat.trim().is_empty() {
        return Err(AppError::msg("There are no changes to describe"));
    }
    Ok(changes)
}

#[tauri::command]
pub async fn git_generate_commit_message(
    root: String,
    account: AccountRef,
    model: Option<String>,
    style_hint: Option<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<String> {
    probe.require().await?;
    let Some(cli) = MessageCli::of(account.provider) else {
        return Err(AppError::msg(
            "Commit messages need a Claude or Codex instance for now",
        ));
    };
    let model = model.filter(|name| !name.trim().is_empty());
    if let Some(name) = &model
        && !is_safe_model(name)
    {
        return Err(AppError::msg(format!("{name} is not a valid model name")));
    }
    let changes = changes_to_describe(&root).await?;
    let input = message_input(
        changes.heading,
        &changes.stat,
        &changes.diff,
        style_hint.as_deref().unwrap_or(""),
    );
    let raw = ask_agent(
        cli,
        &account,
        model.as_deref(),
        MESSAGE_SYSTEM_PROMPT,
        &input,
    )
    .await
    .map_err(|error| AppError::msg(format!("Could not write the commit message: {error}")))?;
    clean_message(&raw).ok_or_else(|| AppError::msg("The agent returned an empty commit message"))
}

async fn ask_agent(
    cli: MessageCli,
    account: &AccountRef,
    model: Option<&str>,
    system_prompt: &str,
    input: &str,
) -> AppResult<String> {
    let input = match cli {
        MessageCli::Codex => format!("{system_prompt}\n\n{input}"),
        MessageCli::Claude => input.to_string(),
    };
    let cwd = tempfile::tempdir()?;
    let output_file = cwd.path().join("message.txt");
    let command = message_command(
        cli,
        account.config_dir.as_deref(),
        model,
        system_prompt,
        cwd.path(),
        &output_file,
    );
    let result = output(command, Some(&input), MESSAGE_TIMEOUT).await?;
    if !result.status.success() {
        return Err(failure(&result, "The agent CLI could not answer"));
    }
    match cli {
        MessageCli::Claude => Ok(String::from_utf8_lossy(&result.stdout).into_owned()),
        MessageCli::Codex => Ok(tokio::fs::read_to_string(&output_file).await?),
    }
}

fn gh_program(program: &str) -> Command {
    let mut command = Command::new(program);
    command
        .env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("NO_COLOR", "1")
        .kill_on_drop(true);
    command
}

pub(crate) fn gh() -> Command {
    gh_program("gh")
}

async fn gh_status_of(program: &str) -> GhStatus {
    let mut version = gh_program(program);
    version.arg("--version");
    let installed =
        matches!(output(version, None, GIT_TIMEOUT).await, Ok(result) if result.status.success());
    let authenticated = installed && {
        let mut auth = gh_program(program);
        auth.args(["auth", "status", "--hostname", "github.com"]);
        matches!(output(auth, None, GIT_TIMEOUT).await, Ok(result) if result.status.success())
    };
    GhStatus {
        installed,
        authenticated,
    }
}

#[tauri::command]
pub async fn gh_status() -> GhStatus {
    gh_status_of("gh").await
}

fn find_url(text: &str) -> Option<String> {
    text.split_whitespace()
        .rev()
        .find(|word| word.starts_with("https://"))
        .map(str::to_string)
}

#[derive(serde::Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PrAgent {
    account: AccountRef,
    model: Option<String>,
}

#[derive(serde::Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct PrOptions {
    draft: bool,
    use_template: bool,
    // Set when the commit message agent writes the title and description.
    describe_with: Option<PrAgent>,
    #[serde(default)]
    leave_out_credits: bool,
    #[serde(default)]
    mention: Option<PrMention>,
}

#[derive(serde::Deserialize, Debug)]
struct PrMention {
    title: String,
    line: String,
}

fn with_mention(text: Option<PrText>, mention: Option<PrMention>) -> Option<PrText> {
    let Some(PrMention { title, line }) = mention else {
        return text;
    };
    Some(match text {
        Some(PrText { title, body }) => PrText {
            title,
            body: format!("{}\n\n{line}", body.trim_end())
                .trim_start()
                .to_string(),
        },
        None => PrText { title, body: line },
    })
}

#[derive(Debug, PartialEq)]
struct PrText {
    title: String,
    body: String,
}

async fn pr_template(root: &str) -> Option<String> {
    let top = optional(root, &["rev-parse", "--show-toplevel"]).await?;
    let top = Path::new(&top);
    let mut candidates: Vec<std::path::PathBuf> =
        PR_TEMPLATES.iter().map(|name| top.join(name)).collect();
    if let Ok(mut entries) = tokio::fs::read_dir(top.join(PR_TEMPLATE_DIR)).await {
        let mut files = Vec::new();
        while let Ok(Some(entry)) = entries.next_entry().await {
            let path = entry.path();
            if path.extension().is_some_and(|extension| extension == "md") {
                files.push(path);
            }
        }
        files.sort();
        candidates.extend(files);
    }
    for path in candidates {
        match tokio::fs::symlink_metadata(&path).await {
            Ok(meta) if meta.is_file() && meta.len() <= PR_TEMPLATE_BYTES => {
                let text = tokio::fs::read_to_string(&path).await.ok()?;
                if !text.trim().is_empty() {
                    return Some(text);
                }
            }
            _ => {}
        }
    }
    None
}

async fn pr_base(root: &str) -> String {
    match optional(
        root,
        &[
            "symbolic-ref",
            "--quiet",
            "--short",
            "refs/remotes/origin/HEAD",
        ],
    )
    .await
    {
        Some(name) => name,
        None => {
            let has_main = optional(
                root,
                &["rev-parse", "--verify", "--quiet", "refs/heads/main"],
            )
            .await
            .is_some();
            if has_main { "main" } else { "master" }.to_string()
        }
    }
}

fn parse_pr_text(raw: &str) -> Option<PrText> {
    let text = match raw.find("<pr>") {
        Some(start) => {
            let rest = &raw[start + "<pr>".len()..];
            rest.find("</pr>").map_or(rest, |end| &rest[..end])
        }
        None => raw,
    };
    let text = text.trim();
    let (first, rest) = text.split_once('\n').unwrap_or((text, ""));
    let title = first
        .trim()
        .trim_start_matches('#')
        .trim()
        .trim_start_matches("Title:")
        .trim()
        .trim_matches(|c| c == '`' || c == '"' || c == '*')
        .to_string();
    (!title.is_empty()).then(|| PrText {
        title,
        body: rest.trim().to_string(),
    })
}

async fn describe_pr(root: &str, agent: &PrAgent, template: Option<&str>) -> AppResult<PrText> {
    let Some(cli) = MessageCli::of(agent.account.provider) else {
        return Err(AppError::msg("Pull request text needs Claude or Codex"));
    };
    let model = agent.model.as_deref().filter(|name| is_safe_model(name));
    let base = pr_base(root).await;
    if base.starts_with('-') {
        return Err(AppError::msg("The default branch is not usable"));
    }
    let range = format!("{base}...HEAD");
    let log = run(
        root,
        &[
            "log",
            "--no-merges",
            "--format=- %s%n%b",
            &format!("{base}..HEAD"),
        ],
    )
    .await
    .unwrap_or_default();
    let stat = run(root, &["diff", "--stat", "--no-color", &range])
        .await
        .unwrap_or_default();
    let diff = run(
        root,
        &["diff", "--no-color", "--no-ext-diff", "-U2", &range],
    )
    .await
    .unwrap_or_default();
    let mut input = String::new();
    if let Some(template) = template {
        input.push_str("Pull request template:\n");
        input.push_str(template.trim());
        input.push_str("\n\n");
    }
    input.push_str("Commits:\n");
    input.push_str(log.trim());
    input.push_str("\n\nChanges:\n");
    input.push_str(stat.trim_end());
    input.push_str("\n\n");
    input.push_str(&condense_diff(
        &diff,
        DIFF_BUDGET.saturating_sub(stat.len() + log.len()),
    ));
    let raw = ask_agent(cli, &agent.account, model, PR_SYSTEM_PROMPT, &input).await?;
    parse_pr_text(&raw).ok_or_else(|| AppError::msg("The agent returned no pull request title"))
}

// The text the pull request opens with; None lets `gh --fill` take it from the commits.
async fn pr_text(root: &str, options: &PrOptions) -> Option<PrText> {
    let template = if options.use_template {
        pr_template(root).await
    } else {
        None
    };
    if let Some(agent) = &options.describe_with {
        match describe_pr(root, agent, template.as_deref()).await {
            Ok(text) => return Some(text),
            // The pull request still opens, with the template or the commits' text.
            Err(error) => eprintln!("Could not write the pull request text: {error}"),
        }
    }
    if let Some(body) = template {
        let title = optional(root, &["log", "-1", "--format=%s"]).await?;
        return Some(PrText { title, body });
    }
    if options.leave_out_credits {
        return only_commit_text(root).await;
    }
    None
}

// `gh --fill` copies the message of a branch's only commit, credits included; with more commits it lists their titles.
async fn only_commit_text(root: &str) -> Option<PrText> {
    let base = pr_base(root).await;
    if base.starts_with('-') {
        return None;
    }
    let range = format!("{base}..HEAD");
    let log = run(root, &["log", "-2", "--format=%s%x00%b%x01", &range])
        .await
        .ok()?;
    let mut commits = log
        .split('\u{1}')
        .filter(|commit| !commit.trim().is_empty());
    let (title, body) = commits.next()?.split_once('\0')?;
    if commits.next().is_some() {
        return None;
    }
    Some(PrText {
        title: title.trim().to_string(),
        body: body.trim().to_string(),
    })
}

#[tauri::command]
pub async fn gh_pr_create(
    root: String,
    options: Option<PrOptions>,
    probe: State<'_, GitProbe>,
) -> AppResult<String> {
    probe.require().await?;
    let options = options.unwrap_or_default();
    let mut text = pr_text(&root, &options).await;
    if options.leave_out_credits
        && let Some(text) = &mut text
    {
        text.body = credits::without_agent_credits(&text.body);
    }
    let text = with_mention(text, options.mention);
    let mut command = gh();
    command.args(["pr", "create"]).current_dir(&root);
    if options.draft {
        command.arg("--draft");
    }
    // The body goes through stdin, so text starting with `-` never reads as a flag.
    let stdin = match &text {
        Some(text) => {
            command
                .arg(format!("--title={}", text.title))
                .args(["--body-file", "-"]);
            Some(text.body.as_str())
        }
        None => {
            command.arg("--fill");
            None
        }
    };
    let result = output(command, stdin, NETWORK_TIMEOUT).await?;
    let stdout = String::from_utf8_lossy(&result.stdout);
    let stderr = String::from_utf8_lossy(&result.stderr);
    if result.status.success() {
        return find_url(&stdout)
            .ok_or_else(|| AppError::msg("gh did not print the pull request URL"));
    }
    // An existing pull request for the branch is reported as an error that carries its URL.
    if stderr.contains("already exists")
        && let Some(url) = find_url(&stderr)
    {
        return Ok(url);
    }
    Err(failure(&result, "gh could not create the pull request"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn init(dir: &Path) {
        let made = std::process::Command::new("git")
            .args(["init", "--quiet"])
            .current_dir(dir)
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .status()
            .unwrap();
        assert!(made.success());
    }

    async fn prefix_in(dir: &Path) -> AppResult<Option<String>> {
        prefix(&dir.to_string_lossy()).await
    }

    #[test]
    fn a_pull_request_ends_with_what_it_is_for() {
        let mention = || {
            Some(PrMention {
                title: "Fix it".into(),
                line: "For x".into(),
            })
        };
        let text = |title: &str, body: &str| {
            Some(PrText {
                title: title.into(),
                body: body.into(),
            })
        };
        assert_eq!(with_mention(None, None), None);
        assert_eq!(with_mention(None, mention()), text("Fix it", "For x"));
        assert_eq!(
            with_mention(text("Mine", "Why\n"), mention()),
            text("Mine", "Why\n\nFor x")
        );
        assert_eq!(
            with_mention(text("Mine", ""), mention()),
            text("Mine", "For x")
        );
    }

    #[tokio::test]
    async fn only_a_folder_without_any_repository_counts_as_none() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(prefix_in(dir.path()).await.unwrap(), None);
        assert!(prefix_in(&dir.path().join("not-mounted")).await.is_err());
        init(dir.path());
        let inside = dir.path().join("app");
        std::fs::create_dir(&inside).unwrap();
        assert_eq!(prefix_in(dir.path()).await.unwrap().as_deref(), Some(""));
        assert_eq!(prefix_in(&inside).await.unwrap().as_deref(), Some("app/"));
    }

    #[tokio::test]
    async fn a_damaged_repository_is_an_error_also_from_a_folder_inside() {
        let dir = tempfile::tempdir().unwrap();
        init(dir.path());
        let inside = dir.path().join("app");
        std::fs::create_dir(&inside).unwrap();
        std::fs::remove_file(dir.path().join(".git/HEAD")).unwrap();
        assert!(prefix_in(dir.path()).await.is_err());
        assert!(prefix_in(&inside).await.is_err());
        std::fs::remove_dir_all(dir.path().join(".git")).unwrap();
        std::fs::write(dir.path().join(".git"), "gitdir: /not/there").unwrap();
        assert!(prefix_in(dir.path()).await.is_err());
    }

    #[test]
    fn pr_text_takes_the_first_line_as_title_and_the_rest_as_body() {
        assert_eq!(
            parse_pr_text("<pr>\n# Add the Worktrees page\n\n## Summary\n- New page\n</pr>"),
            Some(PrText {
                title: "Add the Worktrees page".into(),
                body: "## Summary\n- New page".into()
            })
        );
        assert_eq!(
            parse_pr_text("Title: Fix login").map(|text| text.title),
            Some("Fix login".into())
        );
        assert_eq!(parse_pr_text("<pr>  </pr>"), None);
    }

    #[test]
    fn patches_start_at_the_first_hunk() {
        let text = "diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n";
        assert_eq!(
            patch_body(text),
            FilePatch {
                patch: Some("@@ -1 +1 @@\n-a\n+b\n".into()),
                binary: false,
                truncated: false,
            }
        );
        let binary = "diff --git a/l.png b/l.png\nBinary files a/l.png and b/l.png differ\n";
        assert!(patch_body(binary).binary);
        assert_eq!(patch_body("").patch.as_deref(), Some(""));
    }

    #[test]
    fn long_patches_are_cut_on_a_line() {
        let line = "+0123456789\n";
        let text = format!(
            "@@ -0,0 +1 @@\n{}",
            line.repeat(PATCH_LIMIT / line.len() + 10)
        );
        let cut = patch_body(&text);
        let patch = cut.patch.unwrap();
        assert!(cut.truncated);
        assert!(patch.len() <= PATCH_LIMIT && patch.ends_with('\n'));
    }

    // `git status --porcelain=v1 -z --branch --untracked-files=all` run in the `app/` subfolder of a scratch repo.
    const STATUS: &str = "## main...origin/main\0M  README.md\0 M app/src/math.ts\0 M app/src/na\u{ef}ve file.txt\0 D other/notes.txt\0?? app/src/new.ts\0?? other/\u{fc}n\u{ef}.txt\0";

    #[test]
    fn status_keeps_project_files_relative_to_the_project() {
        let (branch, files) = parse_status(STATUS, "app/");
        assert_eq!(branch.as_deref(), Some("main"));
        assert_eq!(
            files,
            vec![
                GitFile {
                    path: "src/math.ts".into(),
                    code: " M".into()
                },
                GitFile {
                    path: "src/na\u{ef}ve file.txt".into(),
                    code: " M".into()
                },
                GitFile {
                    path: "src/new.ts".into(),
                    code: "??".into()
                },
            ]
        );
    }

    #[test]
    fn status_at_the_root_keeps_every_file() {
        let (_, files) = parse_status(STATUS, "");
        assert_eq!(files.len(), 6);
        assert_eq!(files[5].path, "other/\u{fc}n\u{ef}.txt");
    }

    #[test]
    fn status_skips_the_original_path_of_a_rename() {
        let (branch, files) =
            parse_status("## No commits yet on dev\0R  new.ts\0old.ts\0A  b.ts\0", "");
        assert_eq!(branch.as_deref(), Some("dev"));
        assert_eq!(
            files
                .iter()
                .map(|file| file.path.as_str())
                .collect::<Vec<_>>(),
            ["new.ts", "b.ts"]
        );
    }

    #[test]
    fn status_header_variants() {
        assert_eq!(parse_status("## HEAD (no branch)\0", "").0, None);
        assert_eq!(
            parse_status("## feat/x [gone]\0", "").0.as_deref(),
            Some("feat/x")
        );
        assert_eq!(
            parse_status("## main...origin/main [ahead 2]\0", "")
                .0
                .as_deref(),
            Some("main")
        );
    }

    #[test]
    fn numstat_reads_counts_binaries_and_renames() {
        // `git diff --numstat -z` from a real repo, plus a rename and a binary in git's documented -z form.
        let text = [
            "1\t1\tapp/src/math.ts",
            "1\t0\tapp/src/na\u{ef}ve file.txt",
            "0\t2\tother/notes.txt",
            "-\t-\tlogo.bin",
            "3\t1\t",
            "old name.ts",
            "new name.ts",
            "",
        ]
        .join("\0");
        let text = text.as_str();
        assert_eq!(
            parse_numstat(text),
            vec![
                FileStat {
                    path: "app/src/math.ts".into(),
                    added: Some(1),
                    removed: Some(1)
                },
                FileStat {
                    path: "app/src/na\u{ef}ve file.txt".into(),
                    added: Some(1),
                    removed: Some(0)
                },
                FileStat {
                    path: "other/notes.txt".into(),
                    added: Some(0),
                    removed: Some(2)
                },
                FileStat {
                    path: "logo.bin".into(),
                    added: None,
                    removed: None
                },
                FileStat {
                    path: "new name.ts".into(),
                    added: Some(3),
                    removed: Some(1)
                },
            ]
        );
    }

    #[test]
    fn branches_from_for_each_ref() {
        let text = "refs/heads/feat/x\0feat/x\0 \0\0\x001796354026\0/tmp/wt/x\nrefs/heads/main\0main\0*\0origin/main\0ahead 2, behind 1\x001796354026\0/tmp/project\nrefs/remotes/origin/HEAD\0origin\0 \0\0\x001796354026\0\nrefs/remotes/origin/main\0origin/main\0 \0\0\x001796354026\0\n";
        let branches = parse_branches(text);
        assert_eq!(branches.len(), 3);
        assert_eq!(
            branches[1],
            Branch {
                name: "main".into(),
                is_remote: false,
                is_current: true,
                upstream: Some("origin/main".into()),
                ahead: 2,
                behind: 1,
                committed_at: 1_796_354_026,
                worktree_path: Some("/tmp/project".into()),
            }
        );
        assert_eq!(branches[0].worktree_path.as_deref(), Some("/tmp/wt/x"));
        assert!(branches[2].is_remote);
        assert_eq!(branches[2].worktree_path, None);
        assert_eq!(parse_track("gone"), (0, 0));
    }

    #[test]
    fn untracked_line_counts() {
        assert_eq!(line_count(b"a\nb\n"), Some(2));
        assert_eq!(line_count(b"a\nb"), Some(2));
        assert_eq!(line_count(b""), Some(0));
        assert_eq!(line_count(b"\x00\x01"), None);
    }

    #[test]
    fn paths_must_stay_inside_the_project() {
        assert!(is_safe_relative("src/a.ts"));
        assert!(!is_safe_relative("../a.ts"));
        assert!(!is_safe_relative("/etc/passwd"));
        assert!(!is_safe_relative(""));
    }

    #[test]
    fn message_cleanup() {
        assert_eq!(
            clean_message("<commit>\nfeat(git): add push\n</commit>\n\n**Corrected prompt:** ...")
                .as_deref(),
            Some("feat(git): add push")
        );
        assert_eq!(
            clean_message("```\nfix: handle empty diff\n\n- guard the stat\n```\n").as_deref(),
            Some("fix: handle empty diff\n\n- guard the stat")
        );
        assert_eq!(
            clean_message("`chore: bump deps`").as_deref(),
            Some("chore: bump deps")
        );
        assert_eq!(
            clean_message("Commit message: docs: fix typo").as_deref(),
            Some("docs: fix typo")
        );
        assert_eq!(clean_message("<commit>\n\n</commit>"), None);
    }

    #[test]
    fn condensed_diff_keeps_largest_hunks_and_skips_lockfiles() {
        let big = "+".repeat(300);
        let other = "-".repeat(250);
        let diff = format!(
            "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-x\n+y\n@@ -9 +9 @@\n{big}\n@@ -40 +40 @@\n{other}\ndiff --git a/pnpm-lock.yaml b/pnpm-lock.yaml\n@@ -1 +1 @@\n{big}"
        );
        let out = condense_diff(&diff, 500);
        assert_eq!(out.matches(&big).count(), 1);
        assert!(!out.contains(&other));
        assert!(out.contains("+y"));
        assert!(out.contains("[1 hunks omitted]"));
        assert!(out.contains("diff --git a/pnpm-lock.yaml"));
    }

    #[test]
    fn model_names_cannot_become_flags() {
        assert!(is_safe_model("haiku"));
        assert!(is_safe_model("claude-haiku-4-5[1m]"));
        assert!(is_safe_model("gpt-6-luna"));
        assert!(!is_safe_model("--dangerously-skip-permissions"));
        assert!(!is_safe_model("haiku extra"));
        assert!(!is_safe_model(""));
    }

    #[tokio::test]
    async fn a_child_that_exits_before_reading_its_input_reports_its_own_output() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "echo refused >&2; exit 3"]);
        let input = "x".repeat(4 * 1024 * 1024);
        let result = output(command, Some(&input), Duration::from_secs(10))
            .await
            .unwrap();
        assert_eq!(result.status.code(), Some(3));
        assert_eq!(String::from_utf8_lossy(&result.stderr).trim(), "refused");
    }

    #[tokio::test]
    async fn untracked_links_and_key_files_are_named_but_never_read() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("repo");
        std::fs::create_dir_all(&root).unwrap();
        let outside = dir.path().join("id_rsa");
        std::fs::write(&outside, "PRIVATE-OUTSIDE\n").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside, root.join("link.txt")).unwrap();
        std::fs::write(root.join(".env.local"), "TOKEN=PRIVATE-ENV\n").unwrap();
        std::fs::write(root.join("notes.txt"), "plain text\n").unwrap();
        let root = root.to_string_lossy().into_owned();
        run(&root, &["init"]).await.unwrap();
        let changes = unstaged_changes(&root).await.unwrap();
        #[cfg(unix)]
        assert!(changes.stat.contains("link.txt (new file)"));
        assert!(changes.stat.contains(".env.local (new file)"));
        assert!(changes.diff.contains("+plain text"));
        assert!(!changes.diff.contains("PRIVATE"));
        assert!(looks_secret("config/prod.pem"));
        assert!(!looks_secret("src/key_handler.rs"));
    }

    #[test]
    fn untracked_file_reads_as_a_new_file_hunk() {
        let hunk = untracked_hunk("src/a.ts", b"one\ntwo\n");
        assert_eq!(
            hunk,
            "diff --git a/src/a.ts b/src/a.ts\nnew file\n@@ -0,0 +1,2 @@\n+one\n+two\n"
        );
        assert!(condense_diff(&hunk, 1000).contains("+two"));
    }

    #[tokio::test]
    async fn missing_gh_is_reported_as_not_installed() {
        let status = gh_status_of("mood-code-no-such-gh").await;
        assert!(!status.installed);
        assert!(!status.authenticated);
    }

    async fn scratch_repo(dir: &Path) -> String {
        let root = dir.to_string_lossy().into_owned();
        run(&root, &["init", "-b", "main"]).await.unwrap();
        for (key, value) in [("user.name", "T"), ("user.email", "t@t.dev")] {
            run(&root, &["config", key, value]).await.unwrap();
        }
        root
    }

    #[tokio::test]
    async fn a_commit_leaves_out_agents_but_never_people_and_never_an_older_commit() {
        let dir = tempfile::tempdir().unwrap();
        let root = scratch_repo(dir.path()).await;
        let body =
            |root: String| async move { run(&root, &["log", "-1", "--format=%B"]).await.unwrap() };
        let ada = "Co-authored-by: Ada <ada@example.com>";
        let claude = "Co-Authored-By: Claude <noreply@anthropic.com>";
        let message = format!("feat: one\n\n{claude}\n{ada}");

        std::fs::write(dir.path().join("a.txt"), "one\n").unwrap();
        commit(&root, &message, true, false, false).await.unwrap();
        assert_eq!(body(root.clone()).await.trim(), message);
        commit(&root, "", false, true, true).await.unwrap();
        assert_eq!(body(root.clone()).await.trim(), message);

        std::fs::write(dir.path().join("a.txt"), "two\n").unwrap();
        commit(&root, &message, true, false, true).await.unwrap();
        assert_eq!(
            body(root.clone()).await.trim(),
            format!("feat: one\n\n{ada}")
        );
        let refused = commit(&root, claude, true, false, true).await;
        assert!(refused.is_err());
    }

    #[tokio::test]
    async fn a_pull_request_takes_its_text_from_the_only_commit() {
        let dir = tempfile::tempdir().unwrap();
        let root = scratch_repo(dir.path()).await;
        let add = |name: &str, message: &str| {
            std::fs::write(dir.path().join(name), "x\n").unwrap();
            let (root, message) = (root.clone(), message.to_string());
            async move { commit(&root, &message, true, false, false).await.unwrap() }
        };
        add("a", "init").await;
        run(&root, &["checkout", "-b", "work"]).await.unwrap();
        assert_eq!(only_commit_text(&root).await, None);
        add("b", "feat: b\n\nWhy.\n\nGenerated with Codex.").await;
        let text = only_commit_text(&root).await.unwrap();
        assert_eq!(text.title, "feat: b");
        assert_eq!(credits::without_agent_credits(&text.body), "Why.");
        add("c", "fix: c").await;
        assert_eq!(only_commit_text(&root).await, None);
    }

    #[tokio::test]
    async fn gitattributes_name_the_generated_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = scratch_repo(dir.path()).await;
        std::fs::write(
            dir.path().join(".gitattributes"),
            "src/gen/** linguist-generated\n*.pb.ts linguist-generated=true\nsrc/gen/keep.ts -linguist-generated\n",
        )
        .unwrap();
        let paths = [
            "src/gen/a.ts",
            "src/gen/keep.ts",
            "api.pb.ts",
            "\u{fc}n\u{ef}.ts",
        ]
        .map(String::from);
        assert_eq!(
            generated_files(&root, &paths).await.unwrap(),
            ["src/gen/a.ts", "api.pb.ts"]
        );
        assert!(generated_files(&root, &[]).await.unwrap().is_empty());
    }
}
