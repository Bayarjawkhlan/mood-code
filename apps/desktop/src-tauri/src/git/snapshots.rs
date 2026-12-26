use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, SystemTime};

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::error::{AppError, AppResult, blocking};
use crate::git::source_control::GitProbe;

const REF_ROOT: &str = "refs/mood";
// Before turn snapshots, prompts were snapshotted under their message id; those refs stay restorable.
const LEGACY_REF_ROOT: &str = "refs/mood-code/checkpoints";
const GITLINK_MODE: &str = "160000";
// Large untracked files (build output, datasets, videos) would bloat `.git` on every turn.
const MAX_UNTRACKED_BYTES: u64 = 20 * 1024 * 1024;
const MAX_HASHED_FOLDERS: usize = 16;
// Some file systems keep times to 2 seconds, so a file changed this recently can change again and look the same.
const SETTLED: Duration = Duration::from_secs(2);

#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SnapshotRef {
    Turn { turn: u32 },
    Checkpoint { turn_id: String },
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SkippedFile {
    path: String,
    bytes: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TakenSnapshot {
    skipped: Vec<SkippedFile>,
}

#[tauri::command]
pub async fn snapshot_take(
    root: String,
    thread_id: String,
    turn: u32,
    probe: State<'_, GitProbe>,
) -> AppResult<Option<TakenSnapshot>> {
    if !probe.is_ready().await {
        return Ok(None);
    }
    blocking(move || take(Path::new(&root), &thread_id, turn)).await
}

#[tauri::command]
pub async fn snapshot_restore(
    root: String,
    thread_id: String,
    snapshot: SnapshotRef,
    probe: State<'_, GitProbe>,
) -> AppResult<()> {
    probe.require().await?;
    blocking(move || restore(Path::new(&root), &thread_id, &snapshot)).await
}

#[tauri::command]
pub async fn snapshots_prune(
    root: String,
    thread_id: String,
    probe: State<'_, GitProbe>,
) -> AppResult<()> {
    if !probe.is_ready().await {
        return Ok(());
    }
    blocking(move || prune(Path::new(&root), &thread_id)).await
}

pub(super) struct Repo {
    pub(super) toplevel: PathBuf,
    git_dir: PathBuf,
    // Pathspec for the project folder relative to the top level, so a project inside a larger repo
    // never snapshots or restores files outside itself.
    pub(super) scope: String,
}

pub(super) struct Tree {
    pub(super) id: String,
    pub(super) skipped: Vec<SkippedFile>,
}

impl Repo {
    pub(super) fn open(root: &Path) -> AppResult<Option<Self>> {
        let output = Command::new("git")
            .args([
                "rev-parse",
                "--path-format=absolute",
                "--show-toplevel",
                "--git-dir",
                "--show-prefix",
            ])
            .current_dir(root)
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .output()
            .map_err(|error| AppError::msg(format!("git is not available: {error}")))?;
        if !output.status.success() {
            return Ok(None);
        }
        let text = String::from_utf8_lossy(&output.stdout);
        let mut lines = text.lines();
        let (Some(toplevel), Some(git_dir)) = (lines.next(), lines.next()) else {
            return Ok(None);
        };
        let prefix = lines.next().unwrap_or("").trim_end_matches('/');
        Ok(Some(Self {
            toplevel: PathBuf::from(toplevel),
            git_dir: PathBuf::from(git_dir),
            scope: if prefix.is_empty() {
                ".".into()
            } else {
                prefix.into()
            },
        }))
    }

    fn project_dir(&self) -> PathBuf {
        if self.scope == "." {
            self.toplevel.clone()
        } else {
            self.toplevel.join(&self.scope)
        }
    }

    pub(super) fn git(&self, index: Option<&Path>) -> Command {
        let mut command = Command::new("git");
        command
            .current_dir(&self.toplevel)
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env("GIT_LITERAL_PATHSPECS", "1")
            .stdin(Stdio::null());
        if let Some(index) = index {
            // The checksum of a temporary index is never read, and it is written several times for one snapshot.
            command
                .args(["-c", "index.skipHash=true"])
                .env("GIT_INDEX_FILE", index);
        }
        command
    }

    pub(super) fn run(&self, index: Option<&Path>, args: &[&str]) -> AppResult<String> {
        let output = self.git(index).args(args).output()?;
        checked(args, output)
    }

    fn run_with_input(
        &self,
        index: Option<&Path>,
        args: &[&str],
        input: &[u8],
    ) -> AppResult<String> {
        let mut command = self.git(index);
        command.args(args);
        checked(args, output_with_input(command, input)?)
    }

    pub(super) fn head(&self) -> Option<String> {
        self.run(None, &["rev-parse", "-q", "--verify", "HEAD^{commit}"])
            .ok()
            .map(|id| id.trim().to_string())
            .filter(|id| !id.is_empty())
    }

    // Starts from a copy of the user's index so `git add` can skip unchanged files by their stat data;
    // the copy is the only index git writes to. Falls back to an empty index if the copy is unusable.
    pub(super) fn snapshot_tree(&self) -> AppResult<Tree> {
        let dir = tempfile::tempdir()?;
        let index = dir.path().join("index");
        let real_index = self.git_dir.join("index");
        if real_index.is_file() {
            loop {
                if copy_index(&real_index, &index).is_ok()
                    && let Ok(tree) = self.write_tree(&index)
                {
                    return Ok(tree);
                }
                // A remembered blob may be gone since, after a `git gc`.
                if !forget_hashed(&self.toplevel)? {
                    break;
                }
            }
            if index.exists() {
                std::fs::remove_file(&index)?;
            }
        }
        self.write_tree(&index)
    }

    // A path the folder ignores is in no snapshot of it, so its absence is no deletion: keep its entry from
    // `start`, or a merge would delete the parent's copy of a cache the sub-thread merely stopped tracking.
    pub(super) fn without_ignored_deletions(&self, start: &str, tree: &str) -> AppResult<String> {
        let deleted = parse_raw_diff(&self.run(
            None,
            &[
                "diff-tree",
                "-r",
                "-z",
                "--no-renames",
                "--diff-filter=D",
                start,
                tree,
            ],
        )?);
        if deleted.is_empty() {
            return Ok(tree.to_string());
        }
        let paths: String = deleted
            .iter()
            .map(|change| format!("{}\0", change.path))
            .collect();
        // check-ignore refuses to run with literal pathspecs.
        let mut check = self.git(None);
        check
            .env_remove("GIT_LITERAL_PATHSPECS")
            .args(["check-ignore", "-z", "--stdin"]);
        let output = output_with_input(check, paths.as_bytes())?;
        // check-ignore exits 1 when no path is ignored.
        if output.status.code() == Some(1) {
            return Ok(tree.to_string());
        }
        let ignored = checked(&["check-ignore"], output)?;
        let ignored: HashSet<&str> = ignored.split('\0').collect();
        let entries: String = deleted
            .iter()
            .filter(|change| ignored.contains(change.path.as_str()))
            .map(|change| index_entry(&change.old_mode, &change.old_id, &change.path))
            .collect();
        if entries.is_empty() {
            return Ok(tree.to_string());
        }
        self.tree_with(Some(tree), &entries)
    }

    pub(super) fn tree_with(&self, base: Option<&str>, entries: &str) -> AppResult<String> {
        let dir = tempfile::tempdir()?;
        let index = dir.path().join("index");
        if let Some(base) = base {
            self.run(Some(&index), &["read-tree", base])?;
        }
        if !entries.is_empty() {
            self.add_entries(&index, entries)?;
        }
        Ok(self.run(Some(&index), &["write-tree"])?.trim().to_string())
    }

    fn add_entries(&self, index: &Path, entries: &str) -> AppResult<()> {
        self.run_with_input(
            Some(index),
            &["update-index", "-z", "--index-info"],
            entries.as_bytes(),
        )?;
        Ok(())
    }

    // `git add -A` would hash every untracked file each time: the index it starts from does not have them.
    fn write_tree(&self, index: &Path) -> AppResult<Tree> {
        let listed_at = SystemTime::now();
        // The list is the same before and after `git add -u`, and both walk the whole folder.
        let (listed, updated) = std::thread::scope(|scope| {
            let listed = scope.spawn(|| self.untracked(index));
            let updated = self.update_tracked(index);
            (listed.join(), updated)
        });
        updated?;
        let listed = listed.map_err(|_| AppError::msg("Could not list the new files"))??;
        let known = hashed_in(&self.toplevel)?;
        let mut entries = String::new();
        let mut unknown: HashMap<&str, Stamp> = HashMap::new();
        let mut hashed: HashMap<String, Hashed> = HashMap::new();
        for (path, stamp) in &listed.files {
            match known.get(path).filter(|file| file.stamp == *stamp) {
                Some(file) => {
                    entries.push_str(&index_entry(&file.mode, &file.id, path));
                    hashed.insert(path.clone(), file.clone());
                }
                None => {
                    unknown.insert(path, *stamp);
                }
            }
        }
        if !entries.is_empty() {
            self.add_entries(index, &entries)?;
        }
        if !unknown.is_empty() {
            // `--remove` lets a file that is gone by now pass.
            self.run_with_input(
                Some(index),
                &["update-index", "--add", "--remove", "-z", "--stdin"],
                nul_ended(unknown.keys().copied()).as_bytes(),
            )?;
            let staged = self.run(Some(index), &["ls-files", "-s", "-z", "--", &self.scope])?;
            for (path, mode, id) in staged.split('\0').filter_map(parse_staged) {
                if let Some(stamp) = unknown
                    .get(path)
                    .filter(|stamp| stamp.is_settled(listed_at))
                {
                    hashed.insert(
                        path.to_string(),
                        Hashed {
                            stamp: *stamp,
                            mode: mode.to_string(),
                            id: id.to_string(),
                        },
                    );
                }
            }
        }
        if !listed.repositories.is_empty() {
            self.run_with_input(
                Some(index),
                &["add", "--pathspec-from-file=-", "--pathspec-file-nul"],
                nul_ended(listed.repositories.iter().map(String::as_str)).as_bytes(),
            )?;
        }
        let id = self.run(Some(index), &["write-tree"])?.trim().to_string();
        remember_hashed(&self.toplevel, hashed)?;
        Ok(Tree {
            id,
            skipped: listed.skipped,
        })
    }

    fn update_tracked(&self, index: &Path) -> AppResult<()> {
        if self.scope == "." {
            self.run(Some(index), &["add", "-u"])?;
            return Ok(());
        }
        // `git add -u` fails on a folder that holds nothing tracked.
        let tracked = self.run(Some(index), &["ls-files", "-z", "--", &self.scope])?;
        if !tracked.is_empty() {
            self.run(Some(index), &["add", "-u", "--", &self.scope])?;
        }
        Ok(())
    }

    fn untracked(&self, index: &Path) -> AppResult<Untracked> {
        let listed = self.run(
            Some(index),
            &[
                "ls-files",
                "--others",
                "--exclude-standard",
                "-z",
                "--",
                &self.scope,
            ],
        )?;
        let mut untracked = Untracked::default();
        for path in listed.split('\0').filter(|path| !path.is_empty()) {
            // Git lists a repository inside this one as a folder.
            if path.ends_with('/') {
                untracked.repositories.push(path.to_string());
                continue;
            }
            let Ok(metadata) = std::fs::symlink_metadata(self.toplevel.join(path)) else {
                continue;
            };
            if metadata.is_file() && metadata.len() > MAX_UNTRACKED_BYTES {
                untracked.skipped.push(SkippedFile {
                    path: path.to_string(),
                    bytes: metadata.len(),
                });
            } else {
                untracked
                    .files
                    .push((path.to_string(), Stamp::of(&metadata)));
            }
        }
        untracked.skipped.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(untracked)
    }
}

#[derive(Default)]
struct Untracked {
    files: Vec<(String, Stamp)>,
    skipped: Vec<SkippedFile>,
    repositories: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Stamp {
    len: u64,
    modified: Option<SystemTime>,
    // An edit that puts the old modification time back still moves these.
    changed: (i64, i64),
    inode: u64,
}

impl Stamp {
    #[cfg(unix)]
    fn of(metadata: &std::fs::Metadata) -> Self {
        use std::os::unix::fs::MetadataExt;
        Self {
            len: metadata.len(),
            modified: metadata.modified().ok(),
            changed: (metadata.ctime(), metadata.ctime_nsec()),
            inode: metadata.ino(),
        }
    }

    #[cfg(not(unix))]
    fn of(metadata: &std::fs::Metadata) -> Self {
        Self {
            len: metadata.len(),
            modified: metadata.modified().ok(),
            changed: (0, 0),
            inode: 0,
        }
    }

    fn is_settled(&self, now: SystemTime) -> bool {
        self.modified
            .and_then(|modified| now.duration_since(modified).ok())
            .is_some_and(|age| age > SETTLED)
    }
}

#[derive(Clone)]
struct Hashed {
    stamp: Stamp,
    mode: String,
    id: String,
}

type HashedFiles = HashMap<String, Hashed>;

static HASHED: LazyLock<Mutex<HashMap<PathBuf, HashedFiles>>> = LazyLock::new(Mutex::default);

fn hashed_folders() -> AppResult<std::sync::MutexGuard<'static, HashMap<PathBuf, HashedFiles>>> {
    HASHED
        .lock()
        .map_err(|error| AppError::msg(error.to_string()))
}

fn hashed_in(toplevel: &Path) -> AppResult<HashedFiles> {
    Ok(hashed_folders()?.get(toplevel).cloned().unwrap_or_default())
}

fn remember_hashed(toplevel: &Path, files: HashedFiles) -> AppResult<()> {
    let mut folders = hashed_folders()?;
    if folders.len() >= MAX_HASHED_FOLDERS && !folders.contains_key(toplevel) {
        folders.clear();
    }
    folders.insert(toplevel.to_path_buf(), files);
    Ok(())
}

fn forget_hashed(toplevel: &Path) -> AppResult<bool> {
    Ok(hashed_folders()?
        .remove(toplevel)
        .is_some_and(|files| !files.is_empty()))
}

pub(super) fn index_entry(mode: &str, id: &str, path: &str) -> String {
    format!("{mode} {id}\t{path}\0")
}

fn nul_ended<'a>(paths: impl Iterator<Item = &'a str>) -> String {
    paths.map(|path| format!("{path}\0")).collect()
}

// `ls-files -s -z`: "<mode> <id> <stage>\t<path>".
fn parse_staged(record: &str) -> Option<(&str, &str, &str)> {
    let (meta, path) = record.split_once('\t')?;
    let mut fields = meta.split(' ');
    Some((path, fields.next()?, fields.next()?))
}

pub(crate) struct WholeTree {
    // New files too large to be in it.
    pub skipped: Vec<String>,
    pub id: String,
}

// The folder's repository as it is now, commits or not, as one tree. The user's index is not touched.
pub(crate) fn whole_tree(folder: &Path) -> AppResult<WholeTree> {
    let Some(repo) = Repo::open(folder)? else {
        return Err(AppError::msg(format!(
            "Git could not read {}",
            folder.display()
        )));
    };
    let repo = Repo {
        scope: ".".into(),
        ..repo
    };
    let tree = repo.snapshot_tree()?;
    Ok(WholeTree {
        id: tree.id,
        skipped: tree.skipped.into_iter().map(|file| file.path).collect(),
    })
}

// Git re-reads only entries not older than the index file, so a copy with a fresh mtime would hide a same-size
// edit made in the index's last second.
fn copy_index(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::copy(from, to)?;
    let modified = std::fs::metadata(from)?.modified()?;
    std::fs::File::options()
        .write(true)
        .open(to)?
        .set_modified(modified)
}

// Git answers while it still reads, so writing all of a long input first would fill both pipes and wait forever.
fn output_with_input(mut command: Command, input: &[u8]) -> AppResult<Output> {
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let stdin = child.stdin.take();
    let output = std::thread::scope(|scope| {
        // A git that stops reading early says why on stderr, so its broken pipe is no error of its own.
        scope.spawn(move || stdin.map(|mut stdin| stdin.write_all(input)));
        child.wait_with_output()
    });
    Ok(output?)
}

fn checked(args: &[&str], output: Output) -> AppResult<String> {
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(AppError::msg(format!(
        "git {} failed: {}",
        args.first().copied().unwrap_or_default(),
        stderr.trim()
    )))
}

pub(super) fn snapshot_ref(thread_id: &str, snapshot: &SnapshotRef) -> AppResult<String> {
    let thread = ref_component(thread_id)?;
    Ok(match snapshot {
        SnapshotRef::Turn { turn } => format!("{REF_ROOT}/{thread}/turn-{turn}"),
        SnapshotRef::Checkpoint { turn_id } => {
            format!("{LEGACY_REF_ROOT}/{thread}/{}", ref_component(turn_id)?)
        }
    })
}

// The folder as the turn left it. The next turn's snapshot also holds what the user changed in between.
pub(super) fn end_ref(thread_id: &str, turn: u32) -> AppResult<String> {
    let thread = ref_component(thread_id)?;
    Ok(format!("{REF_ROOT}/{thread}/turn-{turn}-end"))
}

fn ref_component(value: &str) -> AppResult<&str> {
    let valid = !value.is_empty()
        && !value.starts_with('.')
        && !value.ends_with(".lock")
        && !value.contains("..")
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if valid {
        Ok(value)
    } else {
        Err(AppError::msg(format!("Invalid snapshot id: {value}")))
    }
}

pub(super) fn take(root: &Path, thread_id: &str, turn: u32) -> AppResult<Option<TakenSnapshot>> {
    let reference = snapshot_ref(thread_id, &SnapshotRef::Turn { turn })?;
    let Some(repo) = Repo::open(root)? else {
        return Ok(None);
    };
    let (_, skipped) = repo.commit_snapshot(&reference, &format!("mood-code turn {turn}"))?;
    // After a rewind the number is used again, and the end of the rewound turn is not the end of this one.
    repo.run(None, &["update-ref", "-d", &end_ref(thread_id, turn)?])?;
    Ok(Some(TakenSnapshot { skipped }))
}

impl Repo {
    pub(super) fn commit_tree(&self, tree: &str, message: &str) -> AppResult<String> {
        let mut args = vec!["commit-tree", "--no-gpg-sign", tree, "-m", message];
        let head = self.head();
        if let Some(head) = head.as_deref() {
            args.extend(["-p", head]);
        }
        // commit-tree needs an identity; a fixed one keeps it from failing in repos with no user.email.
        let output = self
            .git(None)
            .args(&args)
            .env("GIT_AUTHOR_NAME", "Mood Code")
            .env("GIT_AUTHOR_EMAIL", "mood-code@localhost")
            .env("GIT_COMMITTER_NAME", "Mood Code")
            .env("GIT_COMMITTER_EMAIL", "mood-code@localhost")
            .output()?;
        Ok(checked(&args, output)?.trim().to_string())
    }

    fn commit_snapshot(
        &self,
        reference: &str,
        message: &str,
    ) -> AppResult<(String, Vec<SkippedFile>)> {
        let tree = self.snapshot_tree()?;
        let commit = self.commit_tree(&tree.id, message)?;
        self.run(None, &["update-ref", reference, &commit])?;
        Ok((commit, tree.skipped))
    }
}

// A sub-thread's start point: the parent's folder as it was when the sub-thread was made, kept in the sub-thread's
// own refs so it is pruned with them. "Merge into parent" moves it forward after each merge.
fn parent_ref(sub_thread_id: &str) -> AppResult<String> {
    Ok(format!(
        "{REF_ROOT}/{}/parent",
        ref_component(sub_thread_id)?
    ))
}

pub struct ParentSnapshot {
    pub commit: String,
    pub head: String,
    // The parent's branch, or None on a detached HEAD.
    pub branch: Option<String>,
    pub prefix: String,
}

// None when the parent's folder is not a git repository. Fails when the repository has no commit yet.
pub fn snapshot_for_sub(parent: &Path, sub_thread_id: &str) -> AppResult<Option<ParentSnapshot>> {
    let reference = parent_ref(sub_thread_id)?;
    let Some(repo) = Repo::open(parent)? else {
        return Ok(None);
    };
    let Some(head) = repo.head() else {
        return Err(AppError::msg(
            "The parent's repository has no commit yet, so a sub-thread cannot get its own worktree",
        ));
    };
    let (commit, _) = repo.commit_snapshot(&reference, "mood-code sub-thread start")?;
    let branch = repo
        .run(None, &["symbolic-ref", "--short", "-q", "HEAD"])
        .ok()
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty());
    let prefix = if repo.scope == "." {
        String::new()
    } else {
        repo.scope.clone()
    };
    Ok(Some(ParentSnapshot {
        commit,
        head,
        branch,
        prefix,
    }))
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MergedIntoParent {
    files: u32,
}

#[cfg(test)]
impl MergedIntoParent {
    pub fn for_test(files: u32) -> Self {
        Self { files }
    }
}

struct SubChanges {
    start: String,
    current: String,
    files: u32,
}

fn sub_changes(repo: &Repo, reference: &str) -> AppResult<SubChanges> {
    let start = repo
        .run(
            None,
            &[
                "rev-parse",
                "-q",
                "--verify",
                &format!("{reference}^{{tree}}"),
            ],
        )
        .map_err(|_| AppError::msg("This sub-thread has no start point to merge from"))?
        .trim()
        .to_string();
    let snapshot = repo.snapshot_tree()?;
    let current = repo.without_ignored_deletions(&start, &snapshot.id)?;
    let names = repo.run(
        None,
        &[
            "diff-tree",
            "-r",
            "--name-only",
            &start,
            &current,
            "--",
            &repo.scope,
        ],
    )?;
    let files = names.lines().filter(|line| !line.is_empty()).count() as u32;
    Ok(SubChanges {
        start,
        current,
        files,
    })
}

pub fn unmerged_files(sub: &Path, sub_thread_id: &str) -> AppResult<u32> {
    let reference = parent_ref(sub_thread_id)?;
    let repo = Repo::open(sub)?
        .ok_or_else(|| AppError::msg("The sub-thread's folder is not a git repository"))?;
    Ok(sub_changes(&repo, &reference)?.files)
}

// The sub-thread's changes since its start point, applied to the parent's folder as uncommitted changes. `git apply`
// is all or nothing, so a change that does not fit leaves the parent's folder untouched.
pub fn merge_into_parent(
    parent: &Path,
    sub: &Path,
    sub_thread_id: &str,
) -> AppResult<MergedIntoParent> {
    let reference = parent_ref(sub_thread_id)?;
    let sub_repo = Repo::open(sub)?
        .ok_or_else(|| AppError::msg("The sub-thread's folder is not a git repository"))?;
    let parent_repo = Repo::open(parent)?
        .ok_or_else(|| AppError::msg("The parent's folder is not a git repository"))?;
    let SubChanges {
        start,
        current,
        files,
    } = sub_changes(&sub_repo, &reference)?;
    let scope = sub_repo.scope.clone();
    if files == 0 {
        return Err(AppError::msg(
            "Nothing to merge: the sub-thread changed no files since its start or its last merge.",
        ));
    }
    let patch = sub_repo.run(
        None,
        &[
            "diff",
            "--binary",
            "--full-index",
            "--no-renames",
            &start,
            &current,
            "--",
            &scope,
        ],
    )?;
    parent_repo
        .run_with_input(None, &["apply", "--whitespace=nowarn", "-"], patch.as_bytes())
        .map_err(|error| {
            AppError::msg(format!(
                "The sub-thread's changes do not apply cleanly to the parent's folder, so nothing was changed. {error}"
            ))
        })?;
    let merged = sub_repo.commit_tree(&current, "mood-code sub-thread merged")?;
    sub_repo.run(None, &["update-ref", &reference, &merged])?;
    Ok(MergedIntoParent { files })
}

pub(super) fn restore(root: &Path, thread_id: &str, snapshot: &SnapshotRef) -> AppResult<()> {
    let reference = snapshot_ref(thread_id, snapshot)?;
    let repo =
        Repo::open(root)?.ok_or_else(|| AppError::msg("This folder is not a git repository"))?;
    let target = repo
        .run(
            None,
            &[
                "rev-parse",
                "-q",
                "--verify",
                &format!("{reference}^{{tree}}"),
            ],
        )
        .map_err(|_| AppError::msg("This snapshot no longer exists"))?
        .trim()
        .to_string();
    // Untracked files over the size limit are left out of both trees, so a restore never touches them.
    let current = repo.snapshot_tree()?;
    let diff = repo.run(
        None,
        &[
            "diff-tree",
            "-r",
            "-z",
            "--no-renames",
            &current.id,
            &target,
            "--",
            &repo.scope,
        ],
    )?;
    let changes = parse_raw_diff(&diff);

    let project = repo.project_dir();
    for change in changes.iter().filter(|change| change.removes_file()) {
        let path = repo.toplevel.join(&change.path);
        match std::fs::remove_file(&path) {
            Ok(()) => remove_empty_parents(&path, &project),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }

    let restored: Vec<&str> = changes
        .iter()
        .filter(|change| change.writes_file())
        .map(|change| change.path.as_str())
        .collect();
    if restored.is_empty() {
        return Ok(());
    }
    let dir = tempfile::tempdir()?;
    let index = dir.path().join("index");
    repo.run(Some(&index), &["read-tree", &target])?;
    let mut input = Vec::new();
    for path in restored {
        input.extend_from_slice(path.as_bytes());
        input.push(0);
    }
    repo.run_with_input(
        Some(&index),
        &["checkout-index", "-f", "-z", "--stdin"],
        &input,
    )?;
    Ok(())
}

fn prune(root: &Path, thread_id: &str) -> AppResult<()> {
    let thread = ref_component(thread_id)?;
    let Some(repo) = Repo::open(root)? else {
        return Ok(());
    };
    let refs = repo.run(
        None,
        &[
            "for-each-ref",
            "--format=%(refname)",
            &format!("{REF_ROOT}/{thread}/"),
            &format!("{LEGACY_REF_ROOT}/{thread}/"),
        ],
    )?;
    let commands: String = refs
        .lines()
        .filter(|line| !line.is_empty())
        .map(|reference| format!("delete {reference}\n"))
        .collect();
    if commands.is_empty() {
        return Ok(());
    }
    repo.run_with_input(None, &["update-ref", "--stdin"], commands.as_bytes())?;
    Ok(())
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FileChange {
    Added,
    Modified,
    Deleted,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    pub change: FileChange,
}

// The commit that holds the files as they were before the thread's first turn.
pub(crate) fn start_commit(root: &Path, thread_id: &str) -> AppResult<Option<String>> {
    let reference = snapshot_ref(thread_id, &SnapshotRef::Turn { turn: 0 })?;
    let Some(repo) = Repo::open(root)? else {
        return Ok(None);
    };
    let spec = format!("{reference}^{{commit}}");
    let found = repo.run(None, &["rev-parse", "-q", "--verify", &spec]);
    Ok(found.ok().map(|commit| commit.trim().to_string()))
}

// None when the folder is not a git repository or the thread has no start point (`turn-0`). Paths are relative
// to the thread's folder; untracked files over the size limit are left out, as in every snapshot.
pub fn changes_since_start(root: &Path, thread_id: &str) -> AppResult<Option<Vec<ChangedFile>>> {
    let reference = snapshot_ref(thread_id, &SnapshotRef::Turn { turn: 0 })?;
    let Some(repo) = Repo::open(root)? else {
        return Ok(None);
    };
    let Ok(start) = repo.run(
        None,
        &[
            "rev-parse",
            "-q",
            "--verify",
            &format!("{reference}^{{tree}}"),
        ],
    ) else {
        return Ok(None);
    };
    let current = repo.snapshot_tree()?;
    let diff = repo.run(
        None,
        &[
            "diff-tree",
            "-r",
            "-z",
            "--no-renames",
            start.trim(),
            &current.id,
            "--",
            &repo.scope,
        ],
    )?;
    let prefix = format!("{}/", repo.scope);
    Ok(Some(
        parse_raw_diff(&diff)
            .into_iter()
            .filter_map(|change| {
                let kind = match (
                    is_file_mode(&change.old_mode),
                    is_file_mode(&change.new_mode),
                ) {
                    (false, true) => FileChange::Added,
                    (true, false) => FileChange::Deleted,
                    (true, true) => FileChange::Modified,
                    (false, false) => return None,
                };
                let path = change
                    .path
                    .strip_prefix(&prefix)
                    .map_or_else(|| change.path.clone(), str::to_string);
                Some(ChangedFile { path, change: kind })
            })
            .collect(),
    ))
}

#[derive(Debug, PartialEq)]
struct Change {
    old_mode: String,
    new_mode: String,
    old_id: String,
    path: String,
}

impl Change {
    fn removes_file(&self) -> bool {
        is_file_mode(&self.old_mode) && !is_file_mode(&self.new_mode)
    }

    fn writes_file(&self) -> bool {
        is_file_mode(&self.new_mode)
    }
}

// Gitlinks (nested repos) and absent entries are never touched; only blobs and symlinks are.
pub(super) fn is_file_mode(mode: &str) -> bool {
    mode != GITLINK_MODE && mode.chars().any(|c| c != '0')
}

// `diff-tree -r -z` raw format: ":<old mode> <new mode> <old id> <new id> <status>\0<path>\0".
fn parse_raw_diff(output: &str) -> Vec<Change> {
    let mut fields = output.split('\0');
    let mut changes = Vec::new();
    while let Some(meta) = fields.next() {
        let Some(meta) = meta.strip_prefix(':') else {
            continue;
        };
        let Some(path) = fields.next() else {
            break;
        };
        let mut parts = meta.split(' ');
        if let (Some(old_mode), Some(new_mode), Some(old_id)) =
            (parts.next(), parts.next(), parts.next())
        {
            changes.push(Change {
                old_mode: old_mode.to_string(),
                new_mode: new_mode.to_string(),
                old_id: old_id.to_string(),
                path: path.to_string(),
            });
        }
    }
    changes
}

// Stops at the project folder: a restore that empties it must not remove the folder the project lives in.
fn remove_empty_parents(path: &Path, project: &Path) {
    let mut dir = path.parent();
    while let Some(current) = dir {
        if current == project
            || !current.starts_with(project)
            || std::fs::remove_dir(current).is_err()
        {
            break;
        }
        dir = current.parent();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn git(dir: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .args(args)
            .current_dir(dir)
            .env("GIT_AUTHOR_NAME", "Test")
            .env("GIT_AUTHOR_EMAIL", "test@example.com")
            .env("GIT_COMMITTER_NAME", "Test")
            .env("GIT_COMMITTER_EMAIL", "test@example.com")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    fn repo(object_format: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        git(
            dir.path(),
            &["init", "-q", &format!("--object-format={object_format}")],
        );
        fs::write(dir.path().join(".gitignore"), "ignored.log\nbuild/\n").unwrap();
        fs::write(dir.path().join("kept.txt"), "kept v1\n").unwrap();
        fs::write(dir.path().join("edited.txt"), "edited v1\n").unwrap();
        fs::write(dir.path().join("removed.txt"), "removed v1\n").unwrap();
        git(dir.path(), &["add", "-A"]);
        git(dir.path(), &["commit", "-q", "-m", "init"]);
        dir
    }

    fn turn(turn: u32) -> SnapshotRef {
        SnapshotRef::Turn { turn }
    }

    fn index_state(dir: &Path) -> (String, String, Vec<u8>) {
        (
            git(dir, &["diff", "--cached"]),
            git(dir, &["ls-files", "-s"]),
            fs::read(dir.join(".git/index")).unwrap(),
        )
    }

    fn read(dir: &Path, name: &str) -> Option<String> {
        fs::read_to_string(dir.join(name)).ok()
    }

    fn snapshot_files(dir: &Path, reference: &str) -> Vec<String> {
        git(dir, &["ls-tree", "-r", "--name-only", reference])
            .lines()
            .map(str::to_string)
            .collect()
    }

    fn round_trip(object_format: &str) {
        let dir = repo(object_format);
        let root = dir.path();
        fs::write(root.join("edited.txt"), "edited staged\n").unwrap();
        git(root, &["add", "edited.txt"]);
        fs::write(root.join("untracked.txt"), "untracked v1\n").unwrap();
        fs::write(root.join("ignored.log"), "log v1\n").unwrap();
        let head_before = git(root, &["rev-parse", "HEAD"]);
        let branch_before = git(root, &["symbolic-ref", "HEAD"]);
        let index_before = index_state(root);

        take(root, "s1", 0).unwrap().unwrap();
        assert_eq!(index_state(root), index_before);
        assert_eq!(git(root, &["rev-parse", "HEAD"]), head_before);
        assert_eq!(git(root, &["symbolic-ref", "HEAD"]), branch_before);
        assert!(snapshot_files(root, "refs/mood/s1/turn-0").contains(&"untracked.txt".into()));

        fs::write(root.join("edited.txt"), "edited by agent\n").unwrap();
        fs::remove_file(root.join("removed.txt")).unwrap();
        fs::remove_file(root.join("untracked.txt")).unwrap();
        fs::write(root.join("added.txt"), "added by agent\n").unwrap();
        fs::create_dir_all(root.join("new/deep")).unwrap();
        fs::write(root.join("new/deep/file.txt"), "nested\n").unwrap();
        fs::write(root.join("ignored.log"), "log v2\n").unwrap();
        fs::create_dir_all(root.join("build")).unwrap();
        fs::write(root.join("build/out.bin"), "artifact\n").unwrap();

        restore(root, "s1", &turn(0)).unwrap();

        assert_eq!(read(root, "kept.txt").as_deref(), Some("kept v1\n"));
        assert_eq!(read(root, "edited.txt").as_deref(), Some("edited staged\n"));
        assert_eq!(read(root, "removed.txt").as_deref(), Some("removed v1\n"));
        assert_eq!(
            read(root, "untracked.txt").as_deref(),
            Some("untracked v1\n")
        );
        assert_eq!(read(root, "added.txt"), None);
        assert!(!root.join("new").exists());
        assert_eq!(read(root, "ignored.log").as_deref(), Some("log v2\n"));
        assert_eq!(read(root, "build/out.bin").as_deref(), Some("artifact\n"));
        assert_eq!(git(root, &["rev-parse", "HEAD"]), head_before);
        assert_eq!(index_state(root), index_before);
        assert_eq!(git(root, &["stash", "list"]), "");
        assert_eq!(
            git(root, &["branch", "--format=%(refname)"])
                .lines()
                .count(),
            1
        );
    }

    #[test]
    fn restores_files_in_sha1_repo() {
        round_trip("sha1");
    }

    #[test]
    fn restores_files_in_sha256_repo() {
        round_trip("sha256");
    }

    #[test]
    fn restores_any_turn_not_just_the_start() {
        let dir = repo("sha1");
        let root = dir.path();
        take(root, "s1", 0).unwrap();
        fs::write(root.join("turn1.txt"), "one\n").unwrap();
        take(root, "s1", 1).unwrap();
        fs::write(root.join("turn2.txt"), "two\n").unwrap();
        fs::write(root.join("kept.txt"), "kept v2\n").unwrap();
        take(root, "s1", 2).unwrap();
        fs::write(root.join("turn3.txt"), "three\n").unwrap();

        restore(root, "s1", &turn(1)).unwrap();
        assert_eq!(read(root, "turn1.txt").as_deref(), Some("one\n"));
        assert_eq!(read(root, "turn2.txt"), None);
        assert_eq!(read(root, "turn3.txt"), None);
        assert_eq!(read(root, "kept.txt").as_deref(), Some("kept v1\n"));

        restore(root, "s1", &turn(2)).unwrap();
        assert_eq!(read(root, "turn2.txt").as_deref(), Some("two\n"));
        assert_eq!(read(root, "kept.txt").as_deref(), Some("kept v2\n"));

        restore(root, "s1", &turn(0)).unwrap();
        assert_eq!(read(root, "turn1.txt"), None);
    }

    #[test]
    fn a_same_size_edit_in_the_index_second_is_still_seen() {
        let dir = repo("sha1");
        let root = dir.path();
        git(root, &["config", "core.trustctime", "false"]);
        let set_mtime = |path: &Path, time: std::time::SystemTime| {
            fs::File::options()
                .write(true)
                .open(path)
                .unwrap()
                .set_modified(time)
                .unwrap();
        };
        let past = std::time::SystemTime::now() - std::time::Duration::from_secs(100);
        set_mtime(&root.join("kept.txt"), past);
        git(root, &["update-index", "--refresh"]);
        fs::write(root.join("kept.txt"), "kept v2\n").unwrap();
        set_mtime(&root.join("kept.txt"), past);
        set_mtime(&root.join(".git/index"), past);

        take(root, "s1", 1).unwrap();
        assert_eq!(
            git(root, &["show", "refs/mood/s1/turn-1:kept.txt"]),
            "kept v2\n"
        );
    }

    #[test]
    fn snapshot_parent_is_head_and_ref_is_per_turn() {
        let dir = repo("sha1");
        let root = dir.path();
        take(root, "s1", 3).unwrap().unwrap();
        let commit = git(root, &["rev-parse", "refs/mood/s1/turn-3"]);
        assert_eq!(
            git(root, &["rev-parse", &format!("{}^", commit.trim())]),
            git(root, &["rev-parse", "HEAD"])
        );
    }

    #[test]
    fn skips_large_untracked_files_and_leaves_them_alone() {
        let dir = repo("sha1");
        let root = dir.path();
        let big = vec![b'x'; (MAX_UNTRACKED_BYTES + 1) as usize];
        fs::create_dir_all(root.join("data")).unwrap();
        fs::write(root.join("data/big.bin"), &big).unwrap();
        fs::write(root.join("small.txt"), "small\n").unwrap();
        let objects_before = git(root, &["count-objects"]);

        let taken = take(root, "s1", 0).unwrap().unwrap();
        assert_eq!(
            taken.skipped,
            vec![SkippedFile {
                path: "data/big.bin".into(),
                bytes: MAX_UNTRACKED_BYTES + 1,
            }]
        );
        let files = snapshot_files(root, "refs/mood/s1/turn-0");
        assert!(files.contains(&"small.txt".into()));
        assert!(!files.contains(&"data/big.bin".into()));
        let size_kb = |text: &str| -> u64 {
            text.split(", ")
                .nth(1)
                .and_then(|part| part.split(' ').next())
                .and_then(|n| n.parse().ok())
                .unwrap_or(0)
        };
        assert!(size_kb(&git(root, &["count-objects"])) < size_kb(&objects_before) + 1024);

        fs::write(root.join("later.txt"), "later\n").unwrap();
        restore(root, "s1", &turn(0)).unwrap();
        assert_eq!(read(root, "later.txt"), None);
        assert_eq!(
            fs::read(root.join("data/big.bin")).unwrap().len(),
            big.len()
        );
    }

    #[cfg(unix)]
    fn added_with_git(root: &Path) -> String {
        let dir = tempfile::tempdir().unwrap();
        let index = dir.path().join("index");
        fs::copy(root.join(".git/index"), &index).unwrap();
        let run = |args: &[&str]| {
            let output = Command::new("git")
                .args(args)
                .current_dir(root)
                .env("GIT_INDEX_FILE", &index)
                .output()
                .unwrap();
            assert!(output.status.success());
            String::from_utf8(output.stdout).unwrap().trim().to_string()
        };
        run(&["add", "-A"]);
        run(&["write-tree"])
    }

    fn snapshot_id(root: &Path) -> String {
        Repo::open(root)
            .unwrap()
            .unwrap()
            .snapshot_tree()
            .unwrap()
            .id
    }

    #[cfg(unix)]
    #[test]
    fn a_snapshot_holds_what_git_add_would() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let dir = repo("sha1");
        let root = dir.path();
        fs::create_dir(root.join("folder")).unwrap();
        fs::write(root.join("folder/a.txt"), "a\n").unwrap();
        git(root, &["add", "-A"]);
        git(root, &["commit", "-q", "-m", "folder"]);
        fs::remove_file(root.join("kept.txt")).unwrap();
        fs::create_dir(root.join("kept.txt")).unwrap();
        fs::write(root.join("kept.txt/inside"), "a folder now\n").unwrap();
        fs::remove_dir_all(root.join("folder")).unwrap();
        fs::write(root.join("folder"), "a file now\n").unwrap();
        symlink("edited.txt", root.join("link")).unwrap();
        fs::write(root.join("run.sh"), "#!/bin/sh\n").unwrap();
        fs::set_permissions(root.join("run.sh"), fs::Permissions::from_mode(0o755)).unwrap();
        fs::write(root.join("only-added.txt"), "x\n").unwrap();
        git(root, &["add", "-N", "only-added.txt"]);
        let nested = root.join("nested");
        fs::create_dir(&nested).unwrap();
        git(&nested, &["init", "-q"]);
        git(
            &nested,
            &["commit", "-q", "--allow-empty", "-m", "a repository inside"],
        );
        // The second one takes the hashes from the first.
        for _ in 0..2 {
            assert_eq!(snapshot_id(root), added_with_git(root));
        }
        fs::remove_file(root.join("run.sh")).unwrap();
        fs::write(root.join(".gitignore"), "ignored.log\nbuild/\nfolder\n").unwrap();
        assert_eq!(snapshot_id(root), added_with_git(root));
    }

    #[test]
    fn an_untracked_file_is_hashed_once_until_it_changes() {
        let dir = repo("sha1");
        let root = dir.path();
        let file = root.join("untracked.txt");
        let set_modified = |time| {
            fs::File::options()
                .write(true)
                .open(&file)
                .unwrap()
                .set_modified(time)
                .unwrap()
        };
        let past = SystemTime::now() - Duration::from_secs(100);
        fs::write(&file, "one\n").unwrap();
        set_modified(past);
        let first = snapshot_id(root);
        let blob = git(root, &["hash-object", "untracked.txt"]);
        let known = |toplevel: &Path| {
            let toplevel = Repo::open(toplevel).unwrap().unwrap().toplevel;
            hashed_in(&toplevel)
                .unwrap()
                .get("untracked.txt")
                .map(|file| file.id.clone())
        };
        assert_eq!(known(root).as_deref(), Some(blob.trim()));

        // Same size and modification time.
        fs::write(&file, "two\n").unwrap();
        set_modified(past);
        let second = snapshot_id(root);
        assert_ne!(first, second);
        assert_eq!(
            git(root, &["show", &format!("{second}:untracked.txt")]),
            "two\n"
        );

        fs::write(&file, "new\n").unwrap();
        snapshot_id(root);
        assert_eq!(known(root), None);
    }

    #[test]
    fn a_remembered_blob_that_git_dropped_is_written_again() {
        let dir = repo("sha1");
        let root = dir.path();
        let file = root.join("untracked.txt");
        fs::write(&file, "one\n").unwrap();
        fs::File::options()
            .write(true)
            .open(&file)
            .unwrap()
            .set_modified(SystemTime::now() - Duration::from_secs(100))
            .unwrap();
        let first = snapshot_id(root);
        git(root, &["gc", "-q", "--prune=now"]);
        assert_eq!(snapshot_id(root), first);
        assert_eq!(
            git(root, &["show", &format!("{first}:untracked.txt")]),
            "one\n"
        );
    }

    #[test]
    fn exactly_the_limit_is_kept() {
        let dir = repo("sha1");
        let root = dir.path();
        fs::write(
            root.join("edge.bin"),
            vec![b'y'; MAX_UNTRACKED_BYTES as usize],
        )
        .unwrap();
        let taken = take(root, "s1", 0).unwrap().unwrap();
        assert!(taken.skipped.is_empty());
        assert!(snapshot_files(root, "refs/mood/s1/turn-0").contains(&"edge.bin".into()));
    }

    #[test]
    fn paths_with_pathspec_characters_are_literal() {
        let dir = repo("sha1");
        let root = dir.path();
        fs::write(root.join("star*.txt"), "star\n").unwrap();
        fs::write(root.join(":(glob)odd"), "odd\n").unwrap();
        take(root, "s1", 0).unwrap();
        let files = snapshot_files(root, "refs/mood/s1/turn-0");
        assert!(files.contains(&"star*.txt".into()));
        assert!(files.contains(&":(glob)odd".into()));
    }

    #[test]
    fn works_before_the_first_commit() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        git(root, &["init", "-q"]);
        fs::write(root.join("a.txt"), "one\n").unwrap();
        take(root, "s1", 0).unwrap().unwrap();
        fs::write(root.join("a.txt"), "two\n").unwrap();
        fs::write(root.join("b.txt"), "new\n").unwrap();
        restore(root, "s1", &turn(0)).unwrap();
        assert_eq!(read(root, "a.txt").as_deref(), Some("one\n"));
        assert_eq!(read(root, "b.txt"), None);
        assert!(!root.join(".git/index").exists());
    }

    #[test]
    fn works_in_a_linked_worktree() {
        let dir = repo("sha1");
        let main = dir.path();
        let linked = tempfile::tempdir().unwrap();
        let path = linked.path().join("wt");
        git(
            main,
            &[
                "worktree",
                "add",
                "-q",
                "-b",
                "mood/x",
                path.to_str().unwrap(),
            ],
        );
        fs::write(path.join("work.txt"), "work\n").unwrap();
        take(&path, "s1", 0).unwrap().unwrap();
        fs::write(path.join("kept.txt"), "changed\n").unwrap();
        restore(&path, "s1", &turn(0)).unwrap();
        assert_eq!(read(&path, "kept.txt").as_deref(), Some("kept v1\n"));
        assert_eq!(read(&path, "work.txt").as_deref(), Some("work\n"));
        assert_eq!(read(main, "work.txt"), None);
        prune(main, "s1").unwrap();
        assert!(restore(&path, "s1", &turn(0)).is_err());
    }

    #[test]
    fn project_inside_a_larger_repo_stays_in_its_folder() {
        let dir = repo("sha1");
        let top = dir.path();
        fs::create_dir_all(top.join("app")).unwrap();
        fs::write(top.join("app/main.txt"), "main v1\n").unwrap();
        let project = top.join("app");
        take(&project, "s1", 0).unwrap().unwrap();
        fs::write(top.join("app/main.txt"), "main v2\n").unwrap();
        fs::write(top.join("app/extra.txt"), "extra\n").unwrap();
        fs::write(top.join("kept.txt"), "kept outside\n").unwrap();
        fs::write(top.join("outside.txt"), "outside\n").unwrap();
        restore(&project, "s1", &turn(0)).unwrap();
        assert_eq!(read(top, "app/main.txt").as_deref(), Some("main v1\n"));
        assert_eq!(read(top, "app/extra.txt"), None);
        assert_eq!(read(top, "kept.txt").as_deref(), Some("kept outside\n"));
        assert_eq!(read(top, "outside.txt").as_deref(), Some("outside\n"));
    }

    #[test]
    fn restoring_an_emptied_project_keeps_its_folder() {
        let dir = repo("sha1");
        let top = dir.path();
        let project = top.join("apps/web");
        fs::create_dir_all(&project).unwrap();
        take(&project, "s1", 0).unwrap().unwrap();
        fs::create_dir_all(project.join("src")).unwrap();
        fs::write(project.join("src/main.txt"), "new\n").unwrap();
        restore(&project, "s1", &turn(0)).unwrap();
        assert_eq!(read(top, "apps/web/src/main.txt"), None);
        assert!(!project.join("src").exists());
        assert!(project.is_dir());
    }

    #[test]
    fn lists_changes_since_the_start_point() {
        let dir = repo("sha1");
        let root = dir.path();
        take(root, "t1", 0).unwrap();
        fs::write(root.join("edited.txt"), "edited v2\n").unwrap();
        fs::remove_file(root.join("removed.txt")).unwrap();
        fs::write(root.join("added.txt"), "new\n").unwrap();
        fs::write(root.join("ignored.log"), "noise\n").unwrap();
        take(root, "t1", 1).unwrap();
        let changes = changes_since_start(root, "t1").unwrap().unwrap();
        assert_eq!(
            changes,
            vec![
                ChangedFile {
                    path: "added.txt".into(),
                    change: FileChange::Added
                },
                ChangedFile {
                    path: "edited.txt".into(),
                    change: FileChange::Modified
                },
                ChangedFile {
                    path: "removed.txt".into(),
                    change: FileChange::Deleted
                },
            ]
        );
    }

    #[test]
    fn changes_are_relative_to_a_project_inside_a_larger_repo() {
        let dir = repo("sha1");
        let project = dir.path().join("app");
        fs::create_dir(&project).unwrap();
        fs::write(project.join("a.txt"), "a\n").unwrap();
        take(&project, "t2", 0).unwrap();
        fs::write(project.join("a.txt"), "a2\n").unwrap();
        fs::write(dir.path().join("kept.txt"), "outside\n").unwrap();
        let changes = changes_since_start(&project, "t2").unwrap().unwrap();
        assert_eq!(
            changes,
            vec![ChangedFile {
                path: "a.txt".into(),
                change: FileChange::Modified
            }]
        );
    }

    #[test]
    fn no_start_point_or_repo_means_unknown() {
        let dir = repo("sha1");
        assert_eq!(changes_since_start(dir.path(), "never").unwrap(), None);
        let plain = tempfile::tempdir().unwrap();
        assert_eq!(changes_since_start(plain.path(), "t").unwrap(), None);
    }

    #[test]
    fn not_a_repo_returns_none() {
        let dir = tempfile::tempdir().unwrap();
        assert!(take(dir.path(), "s1", 0).unwrap().is_none());
        assert!(restore(dir.path(), "s1", &turn(0)).is_err());
        prune(dir.path(), "s1").unwrap();
    }

    #[test]
    fn prune_deletes_only_that_thread_including_legacy_refs() {
        let dir = repo("sha256");
        let root = dir.path();
        take(root, "s1", 0).unwrap();
        take(root, "s1", 1).unwrap();
        take(root, "s2", 0).unwrap();
        let head = git(root, &["rev-parse", "HEAD"]);
        git(
            root,
            &[
                "update-ref",
                "refs/mood-code/checkpoints/s1/m1",
                head.trim(),
            ],
        );
        prune(root, "s1").unwrap();
        let refs = git(
            root,
            &[
                "for-each-ref",
                "--format=%(refname)",
                "refs/mood/",
                "refs/mood-code/",
            ],
        );
        assert_eq!(refs.trim(), "refs/mood/s2/turn-0");
        assert!(restore(root, "s1", &turn(0)).is_err());
    }

    #[test]
    fn restores_a_legacy_checkpoint() {
        let dir = repo("sha1");
        let root = dir.path();
        let head = git(root, &["rev-parse", "HEAD"]);
        git(
            root,
            &[
                "update-ref",
                "refs/mood-code/checkpoints/s1/m1",
                head.trim(),
            ],
        );
        fs::write(root.join("kept.txt"), "changed\n").unwrap();
        let legacy = SnapshotRef::Checkpoint {
            turn_id: "m1".into(),
        };
        restore(root, "s1", &legacy).unwrap();
        assert_eq!(read(root, "kept.txt").as_deref(), Some("kept v1\n"));
    }

    #[test]
    fn rejects_ids_that_are_not_ref_safe() {
        for id in ["", "..", "a/b", "a..b", ".hidden", "x.lock", "a b", "a:b"] {
            assert!(ref_component(id).is_err(), "{id}");
        }
        assert!(ref_component("0b5c-uuid_v4.1").is_ok());
    }

    #[test]
    fn snapshot_ref_reads_both_wire_shapes() {
        let turn: SnapshotRef = serde_json::from_str(r#"{"type":"turn","turn":4}"#).unwrap();
        assert_eq!(snapshot_ref("t", &turn).unwrap(), "refs/mood/t/turn-4");
        let legacy: SnapshotRef =
            serde_json::from_str(r#"{"type":"checkpoint","turnId":"m1"}"#).unwrap();
        assert_eq!(
            snapshot_ref("t", &legacy).unwrap(),
            "refs/mood-code/checkpoints/t/m1"
        );
    }

    #[test]
    fn parses_raw_diff_records() {
        let raw = ":100644 000000 aa bb D\0gone.txt\0:000000 100755 aa bb A\0new file.sh\0:160000 000000 aa bb D\0sub\0";
        let changes = parse_raw_diff(raw);
        assert_eq!(changes.len(), 3);
        assert!(changes[0].removes_file() && !changes[0].writes_file());
        assert!(changes[1].writes_file() && changes[1].path == "new file.sh");
        assert!(!changes[2].removes_file() && !changes[2].writes_file());
    }
}
