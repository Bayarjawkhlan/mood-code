use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::process::Stdio;

use serde::{Deserialize, Serialize};
use tauri::State;

use super::snapshots::{Repo, SnapshotRef, end_ref, index_entry, is_file_mode, snapshot_ref};
use super::{FilePatch, PATCH_LIMIT, parse_numstat, patch_body};
use crate::error::{AppError, AppResult, blocking};
use crate::git::source_control::GitProbe;
use crate::system::guarded;

// Git compares every deleted file with every new one to find renames; past this many it lists them apart.
const RENAME_LIMIT: &str = "-l1000";

#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SnapshotPoint {
    Turn { turn: u32 },
    End { turn: u32 },
    Head,
    Now,
    // What an earlier comparison measured, so the patch of a file agrees with the list it was picked from.
    Tree { id: String },
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum DeltaKind {
    Added,
    Modified,
    Deleted,
    Renamed,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileDelta {
    path: String,
    old_path: Option<String>,
    change: DeltaKind,
    added: Option<u64>,
    removed: Option<u64>,
    #[serde(skip)]
    before: Option<Blob>,
    #[serde(skip)]
    after: Option<Blob>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Blob {
    mode: String,
    id: String,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotDiff {
    from_tree: String,
    to_tree: String,
    files: Vec<FileDelta>,
    total: usize,
    added: u64,
    removed: u64,
    too_large: usize,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TurnTotals {
    files: usize,
    added: u64,
    removed: u64,
}

#[tauri::command]
pub async fn snapshot_take_end(
    root: String,
    thread_id: String,
    turn: u32,
    probe: State<'_, GitProbe>,
) -> AppResult<Option<TurnTotals>> {
    if !probe.is_ready().await {
        return Ok(None);
    }
    blocking(move || take_end(Path::new(&root), &thread_id, turn)).await
}

#[tauri::command]
pub async fn snapshot_diff(
    root: String,
    thread_id: String,
    from: SnapshotPoint,
    to: SnapshotPoint,
    limit: usize,
    probe: State<'_, GitProbe>,
) -> AppResult<SnapshotDiff> {
    probe.require().await?;
    blocking(move || diff(Path::new(&root), &thread_id, from, to, limit)).await
}

// None when the file is the same in both.
#[tauri::command]
pub async fn snapshot_patch(
    root: String,
    thread_id: String,
    from: SnapshotPoint,
    to: SnapshotPoint,
    path: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Option<FilePatch>> {
    probe.require().await?;
    blocking(move || patch(Path::new(&root), &thread_id, from, to, &path)).await
}

struct Span {
    repo: Repo,
    from: String,
    to: String,
    too_large: usize,
}

impl Span {
    fn open(
        root: &Path,
        thread_id: &str,
        from: &SnapshotPoint,
        to: &SnapshotPoint,
    ) -> AppResult<Self> {
        let repo = Repo::open(root)?
            .ok_or_else(|| AppError::msg("This folder is not a git repository."))?;
        Self::between(repo, thread_id, from, to)
    }

    fn between(
        repo: Repo,
        thread_id: &str,
        from: &SnapshotPoint,
        to: &SnapshotPoint,
    ) -> AppResult<Self> {
        let (from, _) = tree_at(&repo, thread_id, from)?;
        let (to_tree, too_large) = tree_at(&repo, thread_id, to)?;
        let to = match to {
            SnapshotPoint::Now => repo.without_ignored_deletions(&from, &to_tree)?,
            _ => to_tree,
        };
        Ok(Self {
            repo,
            from,
            to,
            too_large,
        })
    }

    fn deltas(&self) -> AppResult<Vec<FileDelta>> {
        let output = self.repo.run(
            None,
            &[
                "diff-tree",
                "-r",
                "-z",
                "-M",
                RENAME_LIMIT,
                "--raw",
                "--numstat",
                "--no-ext-diff",
                "--no-textconv",
                &self.from,
                &self.to,
                "--",
                &self.repo.scope,
            ],
        )?;
        Ok(parse_deltas(&output))
    }

    // Paths leave relative to the thread's folder, which may be inside a larger repository.
    fn shown(&self, path: &str) -> String {
        path.strip_prefix(&self.repo.scope)
            .and_then(|rest| rest.strip_prefix('/'))
            .unwrap_or(path)
            .to_string()
    }
}

fn tree_at(repo: &Repo, thread_id: &str, point: &SnapshotPoint) -> AppResult<(String, usize)> {
    let reference = match point {
        SnapshotPoint::Turn { turn } => {
            snapshot_ref(thread_id, &SnapshotRef::Turn { turn: *turn })?
        }
        SnapshotPoint::End { turn } => end_ref(thread_id, *turn)?,
        SnapshotPoint::Head if repo.head().is_none() => {
            return Ok((repo.run(None, &["mktree"])?.trim().to_string(), 0));
        }
        SnapshotPoint::Head => "HEAD".to_string(),
        SnapshotPoint::Now => {
            let tree = repo.snapshot_tree()?;
            return Ok((tree.id, tree.skipped.len()));
        }
        SnapshotPoint::Tree { id } if id.chars().all(|c| c.is_ascii_hexdigit()) => id.clone(),
        SnapshotPoint::Tree { .. } => return Err(AppError::msg("That is not a snapshot.")),
    };
    let spec = format!("{reference}^{{tree}}");
    let tree = repo
        .run(None, &["rev-parse", "-q", "--verify", &spec])
        .map_err(|_| AppError::msg("The snapshot of this turn no longer exists."))?;
    Ok((tree.trim().to_string(), 0))
}

fn take_end(root: &Path, thread_id: &str, turn: u32) -> AppResult<Option<TurnTotals>> {
    let Some(repo) = Repo::open(root)? else {
        return Ok(None);
    };
    let span = Span::between(
        repo,
        thread_id,
        &SnapshotPoint::Turn { turn },
        &SnapshotPoint::Now,
    )?;
    let commit = span
        .repo
        .commit_tree(&span.to, &format!("mood-code turn {turn} end"))?;
    span.repo
        .run(None, &["update-ref", &end_ref(thread_id, turn)?, &commit])?;
    let deltas = span.deltas()?;
    Ok(Some(TurnTotals {
        files: deltas.len(),
        added: deltas.iter().filter_map(|delta| delta.added).sum(),
        removed: deltas.iter().filter_map(|delta| delta.removed).sum(),
    }))
}

fn diff(
    root: &Path,
    thread_id: &str,
    from: SnapshotPoint,
    to: SnapshotPoint,
    limit: usize,
) -> AppResult<SnapshotDiff> {
    let span = Span::open(root, thread_id, &from, &to)?;
    let deltas = span.deltas()?;
    Ok(SnapshotDiff {
        from_tree: span.from.clone(),
        to_tree: span.to.clone(),
        total: deltas.len(),
        added: deltas.iter().filter_map(|delta| delta.added).sum(),
        removed: deltas.iter().filter_map(|delta| delta.removed).sum(),
        too_large: span.too_large,
        files: deltas
            .into_iter()
            .take(limit)
            .map(|delta| FileDelta {
                path: span.shown(&delta.path),
                old_path: delta.old_path.as_deref().map(|path| span.shown(path)),
                ..delta
            })
            .collect(),
    })
}

fn patch(
    root: &Path,
    thread_id: &str,
    from: SnapshotPoint,
    to: SnapshotPoint,
    path: &str,
) -> AppResult<Option<FilePatch>> {
    let span = Span::open(root, thread_id, &from, &to)?;
    let Some(delta) = span
        .deltas()?
        .into_iter()
        .find(|delta| span.shown(&delta.path) == path)
    else {
        return Ok(None);
    };
    guarded::refuse_key(&span.repo.toplevel.join(&delta.path))?;
    // A pathspec also matches what is inside a folder of that name, so the file is compared on its own.
    let alone = |path: &str, blob: &Option<Blob>| {
        let entry = blob
            .as_ref()
            .map(|blob| index_entry(&blob.mode, &blob.id, path))
            .unwrap_or_default();
        span.repo.tree_with(None, &entry)
    };
    let from = alone(
        delta.old_path.as_deref().unwrap_or(&delta.path),
        &delta.before,
    )?;
    let to = alone(&delta.path, &delta.after)?;
    let mut command = span.repo.git(None);
    command
        .args([
            "diff",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "-M",
            &from,
            &to,
        ])
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let mut child = command.spawn()?;
    // Enough for the header and one byte past the limit, so a cut patch still reads as truncated.
    let budget = PATCH_LIMIT + 64 * 1024;
    let mut bytes = Vec::new();
    if let Some(stdout) = child.stdout.take() {
        stdout.take(budget as u64).read_to_end(&mut bytes)?;
    }
    if bytes.len() == budget {
        // Git may have ended already.
        let _ = child.kill();
        child.wait()?;
    } else if !child.wait()?.success() {
        return Err(AppError::msg("git diff failed"));
    }
    Ok(Some(patch_body(&String::from_utf8_lossy(&bytes))))
}

// `--raw --numstat -z`: every raw record first, then the counts. A rename has two paths in both.
fn parse_deltas(output: &str) -> Vec<FileDelta> {
    let mut deltas = Vec::new();
    let mut rest = output;
    while let Some(record) = rest.strip_prefix(':') {
        let mut fields = record.splitn(4, '\0');
        let (Some(meta), Some(first)) = (fields.next(), fields.next()) else {
            break;
        };
        let modes: Vec<&str> = meta.split(' ').collect();
        let [old_mode, new_mode, old_id, new_id, status] = modes[..] else {
            break;
        };
        let renamed = status.starts_with('R');
        let mut used = 1 + meta.len() + 1 + first.len() + 1;
        let (path, old_path) = match (renamed, fields.next()) {
            (true, Some(second)) => {
                used += second.len() + 1;
                (second, Some(first.to_string()))
            }
            _ => (first, None),
        };
        // Neither side is a file for a submodule or a nested repository.
        let (was_file, is_file) = (is_file_mode(old_mode), is_file_mode(new_mode));
        let blob = |mode: &str, id: &str| Blob {
            mode: mode.to_string(),
            id: id.to_string(),
        };
        if was_file || is_file {
            deltas.push(FileDelta {
                path: path.to_string(),
                old_path,
                change: match (was_file, is_file) {
                    (false, _) => DeltaKind::Added,
                    (_, false) => DeltaKind::Deleted,
                    _ if renamed => DeltaKind::Renamed,
                    _ => DeltaKind::Modified,
                },
                added: None,
                removed: None,
                before: was_file.then(|| blob(old_mode, old_id)),
                after: is_file.then(|| blob(new_mode, new_id)),
            });
        }
        rest = rest.get(used..).unwrap_or_default();
    }
    let mut counts: HashMap<String, (Option<u64>, Option<u64>)> = parse_numstat(rest)
        .into_iter()
        .map(|stat| (stat.path, (stat.added, stat.removed)))
        .collect();
    for delta in &mut deltas {
        if let Some((added, removed)) = counts.remove(&delta.path) {
            delta.added = added;
            delta.removed = removed;
        }
    }
    deltas
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::snapshots::take;
    use std::fs;
    use std::process::Command;

    fn git(dir: &Path, args: &[&str]) -> String {
        let output = Command::new("git")
            .args(["-c", "user.name=Test", "-c", "user.email=test@example.com"])
            .args(args)
            .current_dir(dir)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        String::from_utf8_lossy(&output.stdout).into_owned()
    }

    const POEM: &str = "one\ntwo\nthree\nfour\nfive\nsix\n";

    fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        git(root, &["init", "-q"]);
        fs::write(root.join(".gitignore"), "ignored.log\n").unwrap();
        fs::write(root.join("edited.txt"), "a\nb\nc\n").unwrap();
        fs::write(root.join("deleted.txt"), "gone\n").unwrap();
        fs::write(root.join("poem.txt"), POEM).unwrap();
        fs::write(root.join("logo.bin"), [0u8, 1, 2, 0, 3]).unwrap();
        git(root, &["add", "-A"]);
        git(root, &["commit", "-q", "-m", "init"]);
        dir
    }

    fn change_everything(root: &Path) {
        fs::write(root.join("edited.txt"), "a\nB\nc\nd\n").unwrap();
        fs::remove_file(root.join("deleted.txt")).unwrap();
        fs::rename(root.join("poem.txt"), root.join("verse.txt")).unwrap();
        fs::write(root.join("logo.bin"), [0u8, 9, 9, 0, 9]).unwrap();
        fs::write(root.join("new.txt"), "n1\nn2\n").unwrap();
        fs::write(root.join("ignored.log"), "noise\n").unwrap();
    }

    fn turn(turn: u32) -> SnapshotPoint {
        SnapshotPoint::Turn { turn }
    }

    fn end(turn: u32) -> SnapshotPoint {
        SnapshotPoint::End { turn }
    }

    fn changed(diff: &SnapshotDiff) -> Vec<(&str, DeltaKind, Option<u64>, Option<u64>)> {
        diff.files
            .iter()
            .map(|file| (file.path.as_str(), file.change, file.added, file.removed))
            .collect()
    }

    fn all_changes() -> Vec<(&'static str, DeltaKind, Option<u64>, Option<u64>)> {
        vec![
            ("deleted.txt", DeltaKind::Deleted, Some(0), Some(1)),
            ("edited.txt", DeltaKind::Modified, Some(2), Some(1)),
            ("logo.bin", DeltaKind::Modified, None, None),
            ("new.txt", DeltaKind::Added, Some(2), Some(0)),
            ("verse.txt", DeltaKind::Renamed, Some(0), Some(0)),
        ]
    }

    #[test]
    fn a_running_turn_is_compared_with_the_folder() {
        let dir = repo();
        let root = dir.path();
        take(root, "t", 0).unwrap();
        change_everything(root);
        let found = diff(root, "t", turn(0), SnapshotPoint::Now, 100).unwrap();
        assert_eq!(changed(&found), all_changes());
        assert_eq!((found.total, found.added, found.removed), (5, 4, 2));
        assert_eq!(found.files[4].old_path.as_deref(), Some("poem.txt"));
    }

    #[test]
    fn a_finished_turn_keeps_its_answer() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("before.txt"), "the user's\n").unwrap();
        take(root, "t", 0).unwrap();
        change_everything(root);
        let totals = take_end(root, "t", 0).unwrap().unwrap();
        assert_eq!(
            totals,
            TurnTotals {
                files: 5,
                added: 4,
                removed: 2
            }
        );
        fs::write(root.join("between.txt"), "typed between turns\n").unwrap();
        take(root, "t", 1).unwrap();
        fs::write(root.join("second.txt"), "second\n").unwrap();
        take_end(root, "t", 1).unwrap();
        git(root, &["add", "-A"]);
        git(root, &["commit", "-q", "-m", "work"]);

        let first = diff(root, "t", turn(0), end(0), 100).unwrap();
        assert_eq!(changed(&first), all_changes());
        assert_eq!((first.total, first.added, first.removed), (5, 4, 2));
        let second = diff(root, "t", turn(1), end(1), 100).unwrap();
        assert_eq!(
            changed(&second),
            vec![("second.txt", DeltaKind::Added, Some(1), Some(0))]
        );
        let between = diff(root, "t", turn(0), turn(1), 100).unwrap();
        assert_eq!(between.total, 6);
    }

    #[test]
    fn uncommitted_is_compared_with_head_and_touches_nothing() {
        let dir = repo();
        let root = dir.path();
        change_everything(root);
        git(root, &["add", "edited.txt"]);
        let state = || {
            (
                fs::read(root.join(".git/index")).unwrap(),
                git(root, &["rev-parse", "HEAD"]),
                git(root, &["symbolic-ref", "HEAD"]),
                git(root, &["status", "--porcelain"]),
            )
        };
        let before = state();
        let found = diff(root, "t", SnapshotPoint::Head, SnapshotPoint::Now, 100).unwrap();
        assert_eq!(changed(&found), all_changes());
        assert_eq!(state(), before);
    }

    #[test]
    fn a_repository_without_commits_shows_every_file_as_new() {
        let dir = tempfile::tempdir().unwrap();
        git(dir.path(), &["init", "-q"]);
        fs::write(dir.path().join("a.txt"), "a\n").unwrap();
        let found = diff(
            dir.path(),
            "t",
            SnapshotPoint::Head,
            SnapshotPoint::Now,
            100,
        )
        .unwrap();
        assert_eq!(
            changed(&found),
            vec![("a.txt", DeltaKind::Added, Some(1), Some(0))]
        );
    }

    #[test]
    fn a_long_list_is_cut_but_counted() {
        let dir = repo();
        let root = dir.path();
        take(root, "t", 0).unwrap();
        for index in 0..30 {
            fs::write(root.join(format!("f{index:02}.txt")), format!("{index}\n")).unwrap();
        }
        let found = diff(root, "t", turn(0), SnapshotPoint::Now, 10).unwrap();
        assert_eq!((found.files.len(), found.total, found.added), (10, 30, 30));
    }

    #[test]
    fn a_file_that_is_newly_ignored_is_not_a_deletion() {
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("cache.txt"), "cache\n").unwrap();
        take(root, "t", 0).unwrap();
        fs::write(root.join(".gitignore"), "ignored.log\ncache.txt\n").unwrap();
        take_end(root, "t", 0).unwrap();
        let found = diff(root, "t", turn(0), end(0), 100).unwrap();
        assert_eq!(
            changed(&found),
            vec![(".gitignore", DeltaKind::Modified, Some(1), Some(0))]
        );
    }

    #[test]
    fn thousands_of_newly_ignored_files_are_no_deletions() {
        let dir = repo();
        let root = dir.path();
        // Long names, or the list would not pass what a pipe and the argument limit hold.
        let folder = "a-rather-long-folder-name-for-generated-output/".repeat(3);
        fs::create_dir_all(root.join(&folder)).unwrap();
        for index in 0..10_000 {
            fs::write(
                root.join(format!("{folder}generated-file-{index:05}.txt")),
                "x\n",
            )
            .unwrap();
        }
        take(root, "t", 0).unwrap();
        fs::write(
            root.join(".gitignore"),
            "ignored.log\na-rather-long-folder-name-for-generated-output/\n",
        )
        .unwrap();
        let (done, waits) = std::sync::mpsc::channel();
        let path = root.to_path_buf();
        std::thread::spawn(move || done.send(take_end(&path, "t", 0).unwrap().unwrap()));
        let totals = waits
            .recv_timeout(std::time::Duration::from_secs(60))
            .expect("the recording never ended");
        assert_eq!((totals.files, totals.removed), (1, 0));
    }

    #[test]
    fn a_file_that_became_a_folder_shows_only_its_own_patch() {
        let dir = repo();
        let root = dir.path();
        take(root, "t", 0).unwrap();
        fs::remove_file(root.join("poem.txt")).unwrap();
        fs::create_dir(root.join("poem.txt")).unwrap();
        fs::write(root.join("poem.txt/a.txt"), "first\n").unwrap();
        fs::write(root.join("poem.txt/moved.txt"), POEM).unwrap();
        fs::remove_file(root.join("deleted.txt")).unwrap();
        fs::create_dir(root.join("deleted.txt")).unwrap();
        fs::write(root.join("deleted.txt/other.txt"), "unlike it\n").unwrap();
        take_end(root, "t", 0).unwrap();
        let of = |path: &str| {
            patch(root, "t", turn(0), end(0), path)
                .unwrap()
                .unwrap()
                .patch
        };
        assert_eq!(of("deleted.txt").as_deref(), Some("@@ -1 +0,0 @@\n-gone\n"));
        assert_eq!(
            of("deleted.txt/other.txt").as_deref(),
            Some("@@ -0,0 +1 @@\n+unlike it\n")
        );
        assert_eq!(
            of("poem.txt/a.txt").as_deref(),
            Some("@@ -0,0 +1 @@\n+first\n")
        );
        assert_eq!(of("poem.txt/moved.txt").as_deref(), Some(""));
    }

    #[test]
    fn a_patch_can_come_from_the_trees_of_the_list() {
        let dir = repo();
        let root = dir.path();
        take(root, "t", 0).unwrap();
        fs::write(root.join("edited.txt"), "a\nB\nc\n").unwrap();
        let list = diff(root, "t", turn(0), SnapshotPoint::Now, 100).unwrap();
        fs::write(root.join("edited.txt"), "later\n").unwrap();
        let tree = |id: &str| SnapshotPoint::Tree { id: id.into() };
        let shown = patch(
            root,
            "t",
            tree(&list.from_tree),
            tree(&list.to_tree),
            "edited.txt",
        );
        assert_eq!(
            shown.unwrap().unwrap().patch.as_deref(),
            Some("@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n")
        );
        for id in ["--all", "HEAD", "0123"] {
            assert!(patch(root, "t", tree(id), SnapshotPoint::Now, "edited.txt").is_err());
        }
    }

    #[test]
    fn patches_start_at_the_first_hunk() {
        let dir = repo();
        let root = dir.path();
        take(root, "t", 0).unwrap();
        change_everything(root);
        fs::write(root.join("verse.txt"), POEM.replace("six", "SIX")).unwrap();
        let of = |path: &str| patch(root, "t", turn(0), SnapshotPoint::Now, path).unwrap();

        let edited = of("edited.txt").unwrap();
        assert_eq!(
            edited.patch.as_deref(),
            Some("@@ -1,3 +1,4 @@\n a\n-b\n+B\n c\n+d\n")
        );
        let renamed = of("verse.txt").unwrap().patch.unwrap();
        assert!(renamed.contains("-six\n+SIX\n") && !renamed.contains("+one"));
        let binary = of("logo.bin").unwrap();
        assert_eq!((binary.patch, binary.binary), (None, true));
        assert_eq!(
            of("deleted.txt").unwrap().patch.as_deref(),
            Some("@@ -1 +0,0 @@\n-gone\n")
        );
        assert_eq!(of("poem.txt"), None);
        assert_eq!(of("../outside.txt"), None);
        assert_eq!(of("ignored.log"), None);
    }

    #[test]
    fn a_huge_patch_is_cut_on_a_line() {
        let dir = repo();
        let root = dir.path();
        take(root, "t", 0).unwrap();
        fs::write(root.join("big.txt"), "0123456789\n".repeat(PATCH_LIMIT / 5)).unwrap();
        let cut = patch(root, "t", turn(0), SnapshotPoint::Now, "big.txt")
            .unwrap()
            .unwrap();
        let text = cut.patch.unwrap();
        assert!(cut.truncated && text.len() <= PATCH_LIMIT && text.ends_with('\n'));
    }

    #[test]
    fn a_new_turn_forgets_the_end_a_rewound_one_left() {
        let dir = repo();
        let root = dir.path();
        take(root, "t", 0).unwrap();
        take_end(root, "t", 0).unwrap();
        take(root, "t", 0).unwrap();
        let missing = diff(root, "t", turn(0), end(0), 100).unwrap_err();
        assert!(missing.to_string().contains("no longer exists"));
    }

    #[test]
    fn paths_are_relative_to_a_project_inside_a_larger_repository() {
        let dir = repo();
        let project = dir.path().join("apps/web");
        fs::create_dir_all(&project).unwrap();
        fs::write(project.join("a.txt"), "a\n").unwrap();
        take(&project, "t", 0).unwrap();
        fs::write(project.join("a.txt"), "b\n").unwrap();
        fs::write(dir.path().join("edited.txt"), "outside\n").unwrap();
        let found = diff(&project, "t", turn(0), SnapshotPoint::Now, 100).unwrap();
        assert_eq!(
            changed(&found),
            vec![("a.txt", DeltaKind::Modified, Some(1), Some(1))]
        );
        assert!(
            patch(&project, "t", turn(0), SnapshotPoint::Now, "a.txt")
                .unwrap()
                .is_some()
        );
    }

    #[test]
    fn a_folder_without_git_has_no_end_and_no_diff() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(take_end(dir.path(), "t", 0).unwrap(), None);
        assert!(
            diff(
                dir.path(),
                "t",
                SnapshotPoint::Head,
                SnapshotPoint::Now,
                100
            )
            .is_err()
        );
    }
}
