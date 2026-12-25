use std::collections::{BTreeMap, BTreeSet};
use std::fs::File;
use std::io::{ErrorKind, Read};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, UNIX_EPOCH};

use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::time::timeout;

use super::ssh::{self, SshTarget};
use crate::error::{AppError, AppResult, blocking};

const STATE_FILE: &str = "state.json";
const STAGING: &str = "staging";
const CONFLICTS: &str = "conflicts";
const MIRRORS: &str = "mirrors";
// A first sync of a large project over a slow link takes a while; a hung ssh must still end.
const RSYNC_WAIT: Duration = Duration::from_secs(30 * 60);
const SSH_WAIT: Duration = Duration::from_secs(60);
const TEMP_SUFFIX: &str = ".mood-tmp";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub hash: String,
    pub size: u64,
    pub mtime_ns: u64,
    pub mode: u32,
}

pub type Manifest = BTreeMap<String, Entry>;

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncState {
    // What this Mac and the mirror last agreed on, per path.
    #[serde(default)]
    base: Manifest,
    // The pulled mirror's manifest, kept so unchanged staged files are not hashed again.
    #[serde(default)]
    staged: Manifest,
    // Turns synced out and not yet back; a full resync waits until none is open.
    #[serde(default)]
    open_turns: BTreeSet<String>,
    // Set when a turn ended without a sync back: the mirror may hold changes this Mac never applied.
    #[serde(default)]
    dirty: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ConflictKind {
    // Both sides changed the file: the agent's version is saved as a copy.
    Changed,
    // The agent deleted a file that changed here: this Mac's file is kept.
    Deleted,
    // The path is a symlink or under one here, so nothing is written through it.
    Unsafe,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    Write(String),
    Delete(String),
    Conflict(String, ConflictKind),
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub path: String,
    pub kind: ConflictKind,
    // Absolute path of the agent's version, when there is one.
    pub copy: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncOutReport {
    pub files: usize,
    pub sent: usize,
    pub deleted: usize,
    pub full: bool,
    // The agent's versions from turns that were cut off, saved here before the mirror is reset.
    pub kept: Vec<Conflict>,
    // Some of the agent's versions could not be read over there, so they are not in `kept`.
    pub missed: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncBackReport {
    pub written: Vec<String>,
    pub deleted: Vec<String>,
    pub conflicts: Vec<Conflict>,
}

pub struct Paths {
    pub root: PathBuf,
    pub state_dir: PathBuf,
    pub remote_dir: String,
}

pub fn state_dir(data_dir: &Path, environment_id: &str, project_id: &str) -> AppResult<PathBuf> {
    if !is_key(environment_id) || !is_key(project_id) {
        return Err(AppError::msg("That project cannot be synced."));
    }
    Ok(data_dir.join(MIRRORS).join(environment_id).join(project_id))
}

pub fn is_key(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 128
        && !text.starts_with('-')
        && text
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '-' | '_'))
}

// The other machine names the folder; it reaches rsync and a remote shell, so only plain characters pass.
pub fn valid_remote_dir(path: &str, project_id: &str) -> bool {
    path.starts_with('/')
        && path.ends_with(&format!("/{MIRRORS}/{project_id}"))
        && !path.split('/').any(|part| part == "..")
        && path
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '/' | '.' | '-' | '_'))
}

// Folders count too: rsync's `- .env*` rule drops a `.envs/` folder whole, and a file the scan kept but rsync never
// sent would look deleted by the agent at sync back.
pub fn is_env_file(relative: &str) -> bool {
    relative.split('/').any(|name| name.starts_with(".env"))
}

fn relative_of(root: &Path, path: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?;
    let mut parts = Vec::new();
    for component in relative.components() {
        match component {
            Component::Normal(part) => parts.push(part.to_str()?.to_owned()),
            _ => return None,
        }
    }
    let joined = parts.join("/");
    // rsync's file list is one path per line.
    (!joined.is_empty() && !joined.contains(['\n', '\r'])).then_some(joined)
}

fn hash_file(path: &Path) -> std::io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn mtime_ns(metadata: &std::fs::Metadata) -> u64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |since| {
            u64::try_from(since.as_nanos()).unwrap_or(u64::MAX)
        })
}

#[cfg(unix)]
fn mode_of(metadata: &std::fs::Metadata) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    metadata.permissions().mode() & 0o777
}

#[cfg(not(unix))]
fn mode_of(_metadata: &std::fs::Metadata) -> u32 {
    0o644
}

// Regular files the project's ignore rules keep; `.git`, symlinks and our temp files never take part.
pub fn scan(root: &Path, cache: &Manifest, env_files: bool) -> AppResult<Manifest> {
    let mut manifest = Manifest::new();
    let walker = WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .require_git(false)
        .follow_links(false)
        .filter_entry(|entry| entry.file_name() != ".git")
        .build();
    for entry in walker {
        let Ok(entry) = entry else { continue };
        if !entry.file_type().is_some_and(|kind| kind.is_file()) {
            continue;
        }
        let Some(relative) = relative_of(root, entry.path()) else {
            continue;
        };
        if relative.ends_with(TEMP_SUFFIX) || (!env_files && is_env_file(&relative)) {
            continue;
        }
        let Ok(metadata) = std::fs::symlink_metadata(entry.path()) else {
            continue;
        };
        let size = metadata.len();
        let mtime_ns = mtime_ns(&metadata);
        let hash = match cache.get(&relative) {
            Some(known) if known.size == size && known.mtime_ns == mtime_ns => known.hash.clone(),
            _ => match hash_file(entry.path()) {
                Ok(hash) => hash,
                Err(error) if error.kind() == ErrorKind::NotFound => continue,
                Err(error) => return Err(error.into()),
            },
        };
        manifest.insert(
            relative,
            Entry {
                hash,
                size,
                mtime_ns,
                mode: mode_of(&metadata),
            },
        );
    }
    Ok(manifest)
}

fn hash_at<'a>(manifest: &'a Manifest, path: &str) -> Option<&'a str> {
    manifest.get(path).map(|entry| entry.hash.as_str())
}

// `base` is what both sides last agreed on, `staged` the mirror after the turn, `local` this Mac now.
pub fn plan(base: &Manifest, staged: &Manifest, local: &Manifest) -> Vec<Action> {
    let paths: BTreeSet<&String> = base.keys().chain(staged.keys()).collect();
    let mut actions = Vec::new();
    for path in paths {
        let b = hash_at(base, path);
        let s = hash_at(staged, path);
        let l = hash_at(local, path);
        if s == b || s == l {
            continue;
        }
        let action = match (l == b, s.is_some()) {
            (true, true) => Action::Write(path.clone()),
            (true, false) => Action::Delete(path.clone()),
            (false, true) => Action::Conflict(path.clone(), ConflictKind::Changed),
            (false, false) => Action::Conflict(path.clone(), ConflictKind::Deleted),
        };
        actions.push(action);
    }
    actions
}

// Paths where both sides now hold the same content move the base forward; conflicts keep it.
pub fn next_base(
    base: &Manifest,
    staged: &Manifest,
    local: &Manifest,
    done: &BTreeSet<String>,
) -> Manifest {
    let mut next = base.clone();
    let paths: BTreeSet<&String> = base.keys().chain(staged.keys()).collect();
    for path in paths {
        let s = hash_at(staged, path);
        let agreed =
            done.contains(path.as_str()) || (s != hash_at(base, path) && s == hash_at(local, path));
        if !agreed {
            continue;
        }
        match staged.get(path) {
            Some(entry) => {
                let local_entry = local
                    .get(path)
                    .filter(|entry| Some(entry.hash.as_str()) == s);
                next.insert(
                    path.clone(),
                    local_entry.cloned().unwrap_or_else(|| entry.clone()),
                );
            }
            None => {
                next.remove(path);
            }
        }
    }
    next
}

// Walks the parent folders from the root, creating missing ones, and refuses any symlink on the way.
fn safe_parent(root: &Path, relative: &str) -> Option<PathBuf> {
    let mut current = root.to_path_buf();
    let mut parts: Vec<&str> = relative.split('/').collect();
    parts.pop();
    for part in parts {
        if part.is_empty() || part == "." || part == ".." {
            return None;
        }
        current.push(part);
        match std::fs::symlink_metadata(&current) {
            Ok(metadata) if metadata.is_dir() => {}
            Ok(_) => return None,
            Err(error) if error.kind() == ErrorKind::NotFound => {
                std::fs::create_dir(&current).ok()?;
            }
            Err(_) => return None,
        }
    }
    Some(current)
}

fn is_symlink(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink())
}

// Changed since the local scan (an edit while the turn was pulled) counts as a local change.
fn unchanged_since_scan(path: &Path, scanned: Option<&Entry>) -> bool {
    match (std::fs::symlink_metadata(path), scanned) {
        (Err(error), None) => error.kind() == ErrorKind::NotFound,
        (Ok(metadata), Some(entry)) => {
            metadata.is_file()
                && metadata.len() == entry.size
                && mtime_ns(&metadata) == entry.mtime_ns
        }
        _ => false,
    }
}

fn write_from(staged_file: &Path, target: &Path) -> std::io::Result<()> {
    let parent = target.parent().ok_or(ErrorKind::InvalidInput)?;
    let name = target
        .file_name()
        .ok_or(ErrorKind::InvalidInput)?
        .to_string_lossy();
    let temp = parent.join(format!(".{name}.{}{TEMP_SUFFIX}", std::process::id()));
    let copied = std::fs::copy(staged_file, &temp).and_then(|_| std::fs::rename(&temp, target));
    if copied.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    copied
}

fn save_copy(staged_file: &Path, copies: &Path, relative: &str) -> Option<String> {
    let target = copies.join(relative);
    std::fs::create_dir_all(target.parent()?).ok()?;
    std::fs::copy(staged_file, &target).ok()?;
    Some(target.to_string_lossy().into_owned())
}

pub fn apply(
    root: &Path,
    staging: &Path,
    copies: &Path,
    local: &Manifest,
    actions: &[Action],
) -> (SyncBackReport, BTreeSet<String>) {
    let mut report = SyncBackReport::default();
    let mut done = BTreeSet::new();
    let conflict = |report: &mut SyncBackReport, path: &str, kind: ConflictKind| {
        let staged_file = staging.join(path);
        let copy = match kind {
            ConflictKind::Deleted => None,
            ConflictKind::Changed | ConflictKind::Unsafe => save_copy(&staged_file, copies, path),
        };
        report.conflicts.push(Conflict {
            path: path.to_owned(),
            kind,
            copy,
        });
    };
    for action in actions {
        match action {
            Action::Write(path) | Action::Delete(path) => {
                let is_write = matches!(action, Action::Write(_));
                let Some(parent) = safe_parent(root, path) else {
                    conflict(&mut report, path, ConflictKind::Unsafe);
                    continue;
                };
                let Some(name) = path.rsplit('/').next() else {
                    continue;
                };
                let target = parent.join(name);
                if is_symlink(&target) {
                    conflict(&mut report, path, ConflictKind::Unsafe);
                    continue;
                }
                if !unchanged_since_scan(&target, local.get(path)) {
                    let kind = if is_write {
                        ConflictKind::Changed
                    } else {
                        ConflictKind::Deleted
                    };
                    conflict(&mut report, path, kind);
                    continue;
                }
                let result = if is_write {
                    write_from(&staging.join(path), &target)
                } else {
                    std::fs::remove_file(&target).or_else(|error| {
                        if error.kind() == ErrorKind::NotFound {
                            Ok(())
                        } else {
                            Err(error)
                        }
                    })
                };
                match result {
                    Ok(()) if is_write => report.written.push(path.clone()),
                    Ok(()) => report.deleted.push(path.clone()),
                    Err(_) => {
                        conflict(&mut report, path, ConflictKind::Changed);
                        continue;
                    }
                }
                done.insert(path.clone());
            }
            Action::Conflict(path, kind) => conflict(&mut report, path, *kind),
        }
    }
    (report, done)
}

// Without a readable state nobody knows what the mirror holds, so it counts as having work this Mac never got.
fn load_state(state_dir: &Path) -> SyncState {
    let unknown = || SyncState {
        dirty: true,
        ..SyncState::default()
    };
    match std::fs::read(state_dir.join(STATE_FILE)) {
        Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_else(|_| unknown()),
        Err(error) if error.kind() == ErrorKind::NotFound => SyncState::default(),
        Err(_) => unknown(),
    }
}

fn save_state(state_dir: &Path, state: &SyncState) -> AppResult<()> {
    std::fs::create_dir_all(state_dir)?;
    crate::workspace::fs::write_atomic(&state_dir.join(STATE_FILE), &serde_json::to_vec(state)?)
}

fn rsync_shell(target: &SshTarget) -> String {
    let mut parts = vec![ssh::program().to_string_lossy().into_owned()];
    parts.extend(ssh::connection_args(target));
    parts.join(" ")
}

fn remote_spec(target: &SshTarget, remote_dir: &str) -> AppResult<String> {
    if target.host.contains(':') {
        return Err(AppError::msg(
            "Syncing to a host written with a colon is not supported yet. Use an alias from ~/.ssh/config.",
        ));
    }
    Ok(format!("{}:{remote_dir}/", target.host))
}

// One `.gitignore` as rsync exclude rules. openrsync cannot read `.gitignore` files on the far side, so this Mac
// sends the rules. Excluding less than git only pulls more; the scan still applies the real rules.
pub fn translate_gitignore(dir: &str, text: &str, dirs_only: bool) -> Vec<String> {
    let mut rules = Vec::new();
    for line in text.lines() {
        let line = line.trim_end();
        if line.is_empty() || line.starts_with('#') || line.starts_with('!') {
            continue;
        }
        let line = line.strip_prefix('\\').unwrap_or(line);
        let is_dir = line.ends_with('/');
        if dirs_only && !is_dir {
            continue;
        }
        let core = line.trim_end_matches('/');
        let is_anchored = core.trim_start_matches('/').contains('/') || core.starts_with('/');
        let core = core.trim_start_matches('/');
        if core.is_empty() || core.contains('\n') {
            continue;
        }
        let suffix = if is_dir { "/" } else { "" };
        let prefix = if dir.is_empty() {
            "/".to_owned()
        } else {
            format!("/{dir}/")
        };
        if is_anchored {
            rules.push(format!("- {prefix}{core}{suffix}"));
        } else if dir.is_empty() {
            rules.push(format!("- {core}{suffix}"));
        } else {
            rules.push(format!("- {prefix}{core}{suffix}"));
            rules.push(format!("- {prefix}**/{core}{suffix}"));
        }
    }
    rules
}

fn has_negation(text: &str) -> bool {
    text.lines().any(|line| line.trim_start().starts_with('!'))
}

// A negated pattern can bring back a file a plain pattern excluded, but never one inside an excluded folder, so
// with any negation only folder patterns are sent.
pub fn exclude_rules(root: &Path, env_files: bool) -> Vec<String> {
    let mut found = Vec::new();
    let walker = WalkBuilder::new(root)
        .hidden(false)
        .git_ignore(true)
        .require_git(false)
        .follow_links(false)
        .filter_entry(|entry| entry.file_name() != ".git")
        .build();
    for entry in walker.flatten() {
        if entry.file_name() != ".gitignore"
            || !entry.file_type().is_some_and(|kind| kind.is_file())
        {
            continue;
        }
        let Some(dir) = entry.path().parent().and_then(|parent| {
            relative_of(root, parent).or_else(|| (parent == root).then(String::new))
        }) else {
            continue;
        };
        if let Ok(text) = std::fs::read_to_string(entry.path()) {
            found.push((dir, text));
        }
    }
    let dirs_only = found.iter().any(|(_, text)| has_negation(text));
    let mut rules = vec!["- .git/".to_owned(), format!("- *{TEMP_SUFFIX}")];
    if !env_files {
        rules.push("- .env*".into());
    }
    for (dir, text) in &found {
        rules.extend(translate_gitignore(dir, text, dirs_only));
    }
    rules
}

fn exclude_file(root: &Path, env_files: bool) -> AppResult<tempfile::NamedTempFile> {
    let file = tempfile::NamedTempFile::new()?;
    let mut text = exclude_rules(root, env_files).join("\n");
    text.push('\n');
    std::fs::write(file.path(), text)?;
    Ok(file)
}

async fn run(
    program: &str,
    args: Vec<String>,
    input: Option<Vec<u8>>,
    wait: Duration,
    host: &str,
) -> AppResult<()> {
    match run_or_partial(program, args, input, wait, host).await? {
        Finish::Whole => Ok(()),
        Finish::Partial(error) => Err(error),
    }
}

enum Finish {
    Whole,
    // rsync copied what it could: some files were unreadable or vanished meanwhile.
    Partial(AppError),
}

const RSYNC_PARTIAL: [i32; 2] = [23, 24];

async fn run_or_partial(
    program: &str,
    args: Vec<String>,
    input: Option<Vec<u8>>,
    wait: Duration,
    host: &str,
) -> AppResult<Finish> {
    let mut child = Command::new(program)
        .args(&args)
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not run {program}: {error}")))?;
    if let (Some(bytes), Some(mut stdin)) = (input, child.stdin.take()) {
        stdin.write_all(&bytes).await?;
    }
    let output = timeout(wait, child.wait_with_output())
        .await
        .map_err(|_| AppError::msg(format!("Syncing with {host} took too long.")))??;
    if output.status.success() {
        return Ok(Finish::Whole);
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    let is_partial = output
        .status
        .code()
        .is_some_and(|code| RSYNC_PARTIAL.contains(&code));
    if program == "rsync" && is_partial {
        return Ok(Finish::Partial(ssh::ssh_error(&stderr, host)));
    }
    if program == "rsync" && stderr.contains("command not found") {
        return Err(AppError::msg(format!("rsync is not installed on {host}.")));
    }
    Err(ssh::ssh_error(&stderr, host))
}

async fn remote_delete(target: &SshTarget, remote_dir: &str, paths: &[String]) -> AppResult<()> {
    if paths.is_empty() {
        return Ok(());
    }
    let mut args = ssh::connection_args(target);
    args.extend([
        "-T".into(),
        "--".into(),
        target.host.clone(),
        format!("cd '{remote_dir}' && xargs -0 rm -f --"),
    ]);
    let mut input = Vec::new();
    for path in paths {
        input.extend_from_slice(path.as_bytes());
        input.push(0);
    }
    run(
        &ssh::program().to_string_lossy(),
        args,
        Some(input),
        SSH_WAIT,
        &target.host,
    )
    .await
}

fn ensure_open(state: &mut SyncState, turn_id: &str) -> AppResult<()> {
    if !is_key(turn_id) {
        return Err(AppError::msg("That turn cannot be synced."));
    }
    state.open_turns.insert(turn_id.to_owned());
    Ok(())
}

async fn pull(
    target: &SshTarget,
    paths: &Paths,
    staging: &Path,
    env_files: bool,
) -> AppResult<Finish> {
    std::fs::create_dir_all(staging)?;
    let root = paths.root.clone();
    let excludes = blocking(move || exclude_file(&root, env_files)).await?;
    let mut args = vec![
        "-a".into(),
        "--delete".into(),
        format!("--exclude-from={}", excludes.path().to_string_lossy()),
    ];
    args.extend([
        "-e".into(),
        rsync_shell(target),
        remote_spec(target, &paths.remote_dir)?,
        format!("{}/", staging.to_string_lossy()),
    ]);
    run_or_partial("rsync", args, None, RSYNC_WAIT, &target.host).await
}

// Applies nothing: the user was told that turn changed nothing here, so its files only become copies to compare.
fn keep_unsent(
    staging: &Path,
    copies: &Path,
    base: &Manifest,
    staged: &Manifest,
    local: &Manifest,
) -> AppResult<Vec<Conflict>> {
    let mut kept = Vec::new();
    for action in plan(base, staged, local) {
        let (Action::Write(path) | Action::Conflict(path, ConflictKind::Changed)) = action else {
            continue;
        };
        let copy = save_copy(&staging.join(&path), copies, &path).ok_or_else(|| {
            AppError::msg(format!(
                "The agent's version of {path} could not be saved, so its folder was not reset."
            ))
        })?;
        kept.push(Conflict {
            path,
            kind: ConflictKind::Changed,
            copy: Some(copy),
        });
    }
    Ok(kept)
}

pub async fn sync_out(
    target: &SshTarget,
    paths: &Paths,
    env_files: bool,
    turn_id: &str,
) -> AppResult<SyncOutReport> {
    if !is_key(turn_id) {
        return Err(AppError::msg("That turn cannot be synced."));
    }
    let state = load_state(&paths.state_dir);
    let root = paths.root.clone();
    let cache = state.base.clone();
    let local = blocking(move || scan(&root, &cache, env_files)).await?;
    // A full resync could overwrite another turn's work in the mirror, so it waits until no turn is open.
    let full = state.base.is_empty() || (state.dirty && state.open_turns.is_empty());
    let remote = remote_spec(target, &paths.remote_dir)?;
    let mut report = SyncOutReport {
        files: local.len(),
        full,
        ..SyncOutReport::default()
    };
    if full {
        if state.dirty {
            let staging = paths.state_dir.join(STAGING);
            // One unreadable file must not hold up every later turn, so what did arrive is kept and the rest is named.
            report.missed = matches!(
                pull(target, paths, &staging, env_files).await?,
                Finish::Partial(_)
            );
            let copies = paths.state_dir.join(CONFLICTS).join(turn_id);
            let (base, cache, local) = (state.base.clone(), state.staged.clone(), local.clone());
            report.kept = blocking(move || {
                let staged = scan(&staging, &cache, env_files)?;
                keep_unsent(&staging, &copies, &base, &staged, &local)
            })
            .await?;
        }
        let root = paths.root.clone();
        let excludes = blocking(move || exclude_file(&root, env_files)).await?;
        let mut args = vec![
            "-a".into(),
            "-c".into(),
            "--delete".into(),
            format!("--exclude-from={}", excludes.path().to_string_lossy()),
        ];
        args.extend(["-e".into(), rsync_shell(target)]);
        args.extend([format!("{}/", paths.root.to_string_lossy()), remote]);
        run("rsync", args, None, RSYNC_WAIT, &target.host).await?;
        report.sent = local.len();
    } else {
        let gone: Vec<String> = state
            .base
            .keys()
            .filter(|path| !local.contains_key(*path))
            .cloned()
            .collect();
        remote_delete(target, &paths.remote_dir, &gone).await?;
        report.deleted = gone.len();
        let changed: Vec<&String> = local
            .iter()
            .filter(|(path, entry)| hash_at(&state.base, path) != Some(entry.hash.as_str()))
            .map(|(path, _)| path)
            .collect();
        if !changed.is_empty() {
            let list = tempfile::NamedTempFile::new()?;
            let text: String = changed.iter().map(|path| format!("{path}\n")).collect();
            std::fs::write(list.path(), text)?;
            let args = vec![
                "-a".into(),
                "-c".into(),
                format!("--files-from={}", list.path().to_string_lossy()),
                "-e".into(),
                rsync_shell(target),
                format!("{}/", paths.root.to_string_lossy()),
                remote,
            ];
            run("rsync", args, None, RSYNC_WAIT, &target.host).await?;
        }
        report.sent = changed.len();
    }
    // Read again: another turn's sync may have saved while this one ran.
    let mut saved = load_state(&paths.state_dir);
    if full {
        saved.dirty = false;
    }
    saved.base = local;
    ensure_open(&mut saved, turn_id)?;
    save_state(&paths.state_dir, &saved)?;
    Ok(report)
}

pub async fn sync_back(
    target: &SshTarget,
    paths: &Paths,
    env_files: bool,
    turn_id: &str,
) -> AppResult<SyncBackReport> {
    if !is_key(turn_id) {
        return Err(AppError::msg("That turn cannot be synced."));
    }
    let staging = paths.state_dir.join(STAGING);
    // Nothing is compared or applied unless the whole pull finished.
    if let Finish::Partial(error) = pull(target, paths, &staging, env_files).await? {
        return Err(error);
    }

    let state_dir = paths.state_dir.clone();
    let root = paths.root.clone();
    let turn = turn_id.to_owned();
    blocking(move || {
        let mut state = load_state(&state_dir);
        let staged = scan(&staging, &state.staged, env_files)?;
        let local = scan(&root, &state.base, env_files)?;
        let actions = plan(&state.base, &staged, &local);
        let copies = state_dir.join(CONFLICTS).join(&turn);
        let (report, done) = apply(&root, &staging, &copies, &local, &actions);
        state.base = next_base(&state.base, &staged, &local, &done);
        state.staged = staged;
        state.open_turns.remove(&turn);
        save_state(&state_dir, &state)?;
        Ok(report)
    })
    .await
}

// The turn ended without a sync back (the environment dropped): the next quiet sync out resets the mirror.
pub fn abandon(state_dir: &Path, turn_id: &str) -> AppResult<()> {
    let mut state = load_state(state_dir);
    state.open_turns.remove(turn_id);
    state.dirty = true;
    save_state(state_dir, &state)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(hash: &str) -> Entry {
        Entry {
            hash: hash.into(),
            size: 1,
            mtime_ns: 1,
            mode: 0o644,
        }
    }

    fn manifest(pairs: &[(&str, &str)]) -> Manifest {
        pairs
            .iter()
            .map(|(path, hash)| ((*path).to_owned(), entry(hash)))
            .collect()
    }

    #[test]
    fn untouched_and_already_equal_files_do_nothing() {
        let base = manifest(&[("a", "1"), ("b", "1")]);
        let staged = manifest(&[("a", "1"), ("b", "2")]);
        let local = manifest(&[("a", "9"), ("b", "2")]);
        assert!(plan(&base, &staged, &local).is_empty());
    }

    #[test]
    fn agent_changes_apply_when_this_mac_did_not_touch_the_file() {
        let base = manifest(&[("edit", "1"), ("gone", "1")]);
        let staged = manifest(&[("edit", "2"), ("new", "3")]);
        let local = base.clone();
        assert_eq!(
            plan(&base, &staged, &local),
            vec![
                Action::Write("edit".into()),
                Action::Delete("gone".into()),
                Action::Write("new".into()),
            ]
        );
    }

    #[test]
    fn a_local_change_since_sync_out_becomes_a_conflict() {
        let base = manifest(&[("both", "1"), ("deleted", "1"), ("removed_here", "1")]);
        let staged = manifest(&[("both", "2"), ("created", "5"), ("removed_here", "2")]);
        let local = manifest(&[("both", "3"), ("deleted", "4"), ("created", "6")]);
        assert_eq!(
            plan(&base, &staged, &local),
            vec![
                Action::Conflict("both".into(), ConflictKind::Changed),
                Action::Conflict("created".into(), ConflictKind::Changed),
                Action::Conflict("deleted".into(), ConflictKind::Deleted),
                Action::Conflict("removed_here".into(), ConflictKind::Changed),
            ]
        );
    }

    #[test]
    fn the_base_moves_only_where_both_sides_agree() {
        let base = manifest(&[
            ("applied", "1"),
            ("same", "1"),
            ("conflict", "1"),
            ("gone", "1"),
        ]);
        let staged = manifest(&[("applied", "2"), ("same", "3"), ("conflict", "2")]);
        let local = manifest(&[
            ("applied", "1"),
            ("same", "3"),
            ("conflict", "4"),
            ("gone", "1"),
        ]);
        let done: BTreeSet<String> = ["applied".to_owned(), "gone".to_owned()].into();
        let next = next_base(&base, &staged, &local, &done);
        assert_eq!(hash_at(&next, "applied"), Some("2"));
        assert_eq!(hash_at(&next, "same"), Some("3"));
        assert_eq!(hash_at(&next, "conflict"), Some("1"));
        assert_eq!(hash_at(&next, "gone"), None);
    }

    #[test]
    fn work_from_a_cut_off_turn_is_copied_and_not_applied() {
        let dir = tempfile::tempdir().unwrap();
        let (root, staging, copies) = (
            dir.path().join("root"),
            dir.path().join("staging"),
            dir.path().join("copies"),
        );
        write(&root, "same.ts", "one");
        write(&root, "edited.ts", "before");
        let base = scan(&root, &Manifest::new(), false).unwrap();
        write(&staging, "same.ts", "one");
        write(&staging, "edited.ts", "by the agent");
        write(&staging, "src/new.ts", "new");
        let staged = scan(&staging, &Manifest::new(), false).unwrap();

        let kept = keep_unsent(&staging, &copies, &base, &staged, &base).unwrap();

        let paths: Vec<&str> = kept.iter().map(|file| file.path.as_str()).collect();
        assert_eq!(paths, ["edited.ts", "src/new.ts"]);
        let copy = std::fs::read_to_string(kept[0].copy.as_ref().unwrap()).unwrap();
        assert_eq!(copy, "by the agent");
        let here = std::fs::read_to_string(root.join("edited.ts")).unwrap();
        assert_eq!(here, "before");
        assert!(!root.join("src/new.ts").exists());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_file_rsync_cannot_read_leaves_a_partial_copy() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "from/ok.txt", "ok");
        write(dir.path(), "from/locked.txt", "no");
        let locked = dir.path().join("from/locked.txt");
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).unwrap();
        // Root reads it anyway, as in some CI containers, and a machine may have no rsync.
        if std::fs::read(&locked).is_ok()
            || Command::new("rsync")
                .arg("--version")
                .output()
                .await
                .is_err()
        {
            return;
        }
        let args = || {
            vec![
                "-a".into(),
                format!("{}/", dir.path().join("from").to_string_lossy()),
                format!("{}/", dir.path().join("to").to_string_lossy()),
            ]
        };
        let finish = run_or_partial("rsync", args(), None, RSYNC_WAIT, "pi").await;
        assert!(matches!(finish, Ok(Finish::Partial(_))));
        assert!(dir.path().join("to/ok.txt").exists());
        assert!(run("rsync", args(), None, RSYNC_WAIT, "pi").await.is_err());
    }

    #[test]
    fn a_sync_state_that_cannot_be_read_counts_as_unsent_work() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!load_state(dir.path()).dirty);
        std::fs::write(dir.path().join(STATE_FILE), "{ broken").unwrap();
        assert!(load_state(dir.path()).dirty);
    }

    #[test]
    fn env_files_and_odd_keys_are_recognised() {
        assert!(is_env_file(".env"));
        assert!(is_env_file("apps/web/.env.local"));
        assert!(is_env_file(".envs/local/django"));
        assert!(!is_env_file("src/environment.ts"));
        assert!(is_key("3f2b-aa_1"));
        assert!(!is_key("../x"));
        assert!(!is_key("-rf"));
        assert!(valid_remote_dir("/Users/me/.mood-code/mirrors/p1", "p1"));
        assert!(!valid_remote_dir("/Users/me/.mood-code/mirrors/p1", "p2"));
        assert!(!valid_remote_dir("/home/a b/.mood-code/mirrors/p1", "p1"));
        assert!(!valid_remote_dir("/x/../mirrors/p1", "p1"));
        assert!(!valid_remote_dir("/x/'$(rm)'/mirrors/p1", "p1"));
    }

    #[test]
    fn gitignore_patterns_become_rsync_excludes() {
        let text = "# build\nnode_modules/\n/target\n*.log\nsrc/gen/\n\n!keep.log\n";
        assert_eq!(
            translate_gitignore("", text, false),
            vec!["- node_modules/", "- /target", "- *.log", "- /src/gen/"]
        );
        assert_eq!(
            translate_gitignore("apps/web", "dist/\n", false),
            vec!["- /apps/web/dist/", "- /apps/web/**/dist/"]
        );
        assert_eq!(
            translate_gitignore("", text, true),
            vec!["- node_modules/", "- /src/gen/"]
        );
    }

    fn write(root: &Path, relative: &str, text: &str) {
        let path = root.join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    #[test]
    fn scans_skip_ignored_git_env_and_symlinked_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        write(root, ".gitignore", "build/\n");
        write(root, "src/a.ts", "a");
        write(root, "build/out.js", "x");
        write(root, ".git/HEAD", "ref");
        write(root, ".env", "SECRET=1");
        write(root, ".envs/local/django", "SECRET=1");
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join("src/a.ts"), root.join("link.ts")).unwrap();
        let without = scan(root, &Manifest::new(), false).unwrap();
        assert_eq!(
            without.keys().collect::<Vec<_>>(),
            vec![".gitignore", "src/a.ts"]
        );
        let with = scan(root, &Manifest::new(), true).unwrap();
        assert!(with.contains_key(".env"));
    }

    #[test]
    fn a_scan_reuses_hashes_of_unchanged_files() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a", "one");
        let first = scan(dir.path(), &Manifest::new(), false).unwrap();
        let mut cache = first.clone();
        if let Some(known) = cache.get_mut("a") {
            known.hash = "cached".into();
        }
        assert_eq!(
            hash_at(&scan(dir.path(), &cache, false).unwrap(), "a"),
            Some("cached")
        );
    }

    #[test]
    fn applying_writes_deletes_and_keeps_conflicting_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        let staging = dir.path().join("staging");
        let copies = dir.path().join("copies");
        write(&root, "edit.txt", "old");
        write(&root, "gone.txt", "old");
        write(&root, "mine.txt", "my edit");
        write(&staging, "edit.txt", "agent");
        write(&staging, "deep/new.txt", "agent new");
        write(&staging, "mine.txt", "agent edit");
        let base = scan(&root, &Manifest::new(), false).unwrap();
        let mut local = base.clone();
        write(&root, "mine.txt", "my edit, longer now");
        local.insert(
            "mine.txt".into(),
            scan(&root, &Manifest::new(), false).unwrap()["mine.txt"].clone(),
        );
        let staged = scan(&staging, &Manifest::new(), false).unwrap();
        let mut base_with_mine = base.clone();
        base_with_mine.insert("mine.txt".into(), entry("before"));
        let actions = plan(&base_with_mine, &staged, &local);
        let (report, done) = apply(&root, &staging, &copies, &local, &actions);
        assert_eq!(report.written, vec!["deep/new.txt", "edit.txt"]);
        assert_eq!(report.deleted, vec!["gone.txt"]);
        assert_eq!(
            std::fs::read_to_string(root.join("edit.txt")).unwrap(),
            "agent"
        );
        assert!(!root.join("gone.txt").exists());
        assert_eq!(
            std::fs::read_to_string(root.join("mine.txt")).unwrap(),
            "my edit, longer now"
        );
        let conflict = &report.conflicts[0];
        assert_eq!(conflict.path, "mine.txt");
        let copy = conflict.copy.as_ref().unwrap();
        assert_eq!(std::fs::read_to_string(copy).unwrap(), "agent edit");
        assert!(!done.contains("mine.txt"));
    }

    #[test]
    fn a_file_edited_after_the_scan_is_not_overwritten() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        let staging = dir.path().join("staging");
        write(&root, "a.txt", "old");
        write(&staging, "a.txt", "agent");
        let local = scan(&root, &Manifest::new(), false).unwrap();
        write(&root, "a.txt", "typed meanwhile");
        let actions = vec![Action::Write("a.txt".into())];
        let (report, done) = apply(
            &root,
            &staging,
            &dir.path().join("copies"),
            &local,
            &actions,
        );
        assert!(report.written.is_empty());
        assert_eq!(report.conflicts[0].kind, ConflictKind::Changed);
        assert_eq!(
            std::fs::read_to_string(root.join("a.txt")).unwrap(),
            "typed meanwhile"
        );
        assert!(done.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn writes_never_follow_a_symlinked_folder_out_of_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        let outside = dir.path().join("outside");
        let staging = dir.path().join("staging");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, root.join("linked")).unwrap();
        write(&staging, "linked/evil.txt", "x");
        let actions = vec![Action::Write("linked/evil.txt".into())];
        let (report, _) = apply(
            &root,
            &staging,
            &dir.path().join("copies"),
            &Manifest::new(),
            &actions,
        );
        assert!(!outside.join("evil.txt").exists());
        assert_eq!(report.conflicts[0].kind, ConflictKind::Unsafe);
    }
}
