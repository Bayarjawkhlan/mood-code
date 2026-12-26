use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::State;

use super::conflicts::{MARKER_SIZE, Sides, marker_sizes, scan, sides};
use super::lines::{parse_entries, quiet_run};
use super::source_control::GitProbe;
use super::{failure, git, output, succeeds};
use crate::error::{AppError, AppResult};
use crate::jobs::work::{Operation, operation_in};
use crate::system::guarded;

// A rebase goes through all its commits in one go, each with the hooks of the repository.
const FINISH_TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MergeKind {
    Merge,
    Rebase,
    CherryPick,
    Revert,
}

impl MergeKind {
    fn command(self) -> &'static str {
        match self {
            Self::Merge => "merge",
            Self::Rebase => "rebase",
            Self::CherryPick => "cherry-pick",
            Self::Revert => "revert",
        }
    }
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Unfinished {
    kind: MergeKind,
    sides: Sides,
    // Files of the whole repository, also those outside the folder that is open.
    open: usize,
    open_here: usize,
    solved: usize,
}

fn kind_in(git_dir: &Path) -> Option<MergeKind> {
    // `git am` keeps its state where a rebase does, and `git rebase` cannot finish it.
    if git_dir.join("rebase-apply/applying").exists() {
        return None;
    }
    match operation_in(git_dir)? {
        Operation::Merge => Some(MergeKind::Merge),
        Operation::Rebase => Some(MergeKind::Rebase),
        Operation::CherryPick => Some(MergeKind::CherryPick),
        Operation::Revert => Some(MergeKind::Revert),
        Operation::Bisect => None,
        // Between two commits of a series only the list of what is left says which one it is.
        Operation::Other => {
            let todo = guarded::read_to_string(git_dir.join("sequencer/todo")).ok()?;
            match todo.split_whitespace().next()? {
                "pick" | "p" => Some(MergeKind::CherryPick),
                "revert" => Some(MergeKind::Revert),
                _ => None,
            }
        }
    }
}

struct Place {
    git_dir: PathBuf,
    top: String,
}

async fn place_of(root: &str) -> Option<Place> {
    let args = ["rev-parse", "--absolute-git-dir", "--show-toplevel"];
    let bytes = quiet_run(root, &args).await.ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let mut lines = text.lines();
    Some(Place {
        git_dir: PathBuf::from(lines.next()?),
        top: lines.next()?.to_owned(),
    })
}

async fn files(dir: &str, which: &str) -> AppResult<BTreeSet<String>> {
    let listed = quiet_run(dir, &["ls-files", which, "-z"]).await?;
    Ok(parse_entries(&String::from_utf8_lossy(&listed))
        .into_iter()
        .map(|entry| entry.name)
        .collect())
}

async fn unfinished(root: &str) -> AppResult<Option<Unfinished>> {
    let Some(Place { git_dir, top }) = place_of(root).await else {
        return Ok(None);
    };
    let Some(kind) = kind_in(&git_dir) else {
        return Ok(None);
    };
    Ok(Some(Unfinished {
        kind,
        sides: sides(root).await,
        open: files(&top, "--unmerged").await?.len(),
        open_here: files(root, "--unmerged").await?.len(),
        solved: files(&top, "--resolve-undo").await?.len(),
    }))
}

// The window can be behind: the merge it shows may be over, and another one under way.
async fn still(root: &str, kind: MergeKind) -> AppResult<Unfinished> {
    unfinished(root)
        .await?
        .filter(|found| found.kind == kind)
        .ok_or_else(|| {
            AppError::msg("This is no longer under way. Something else finished or cancelled it.")
        })
}

async fn end(root: &str, kind: MergeKind, how: &str) -> AppResult<std::process::Output> {
    let mut command = git(root);
    command
        .args([kind.command(), how])
        // Git opens an editor for the message otherwise, and waits for it forever.
        .env("GIT_EDITOR", "true");
    output(command, None, FINISH_TIMEOUT).await
}

// `git add` in a terminal calls a file solved even with its conflict lines still in it.
async fn staged_with_markers(top: &str) -> AppResult<Option<String>> {
    let names = files(top, "--resolve-undo").await?;
    let paths: Vec<&str> = names.iter().map(String::as_str).collect();
    let sizes = marker_sizes(top, &paths).await?;
    for name in &names {
        // A file that was solved by deleting it has nothing staged.
        let staged = format!(":0:{name}");
        let Ok(bytes) = quiet_run(top, &["cat-file", "blob", &staged]).await else {
            continue;
        };
        let size = sizes.get(name).copied().unwrap_or(MARKER_SIZE);
        if scan(&bytes[..], size)?.has_markers {
            return Ok(Some(name.clone()));
        }
    }
    Ok(None)
}

fn asks_for_message(git_dir: &Path) -> bool {
    let read = |name: &str| {
        guarded::read_to_string(git_dir.join("rebase-merge").join(name)).unwrap_or_default()
    };
    let is_reword = |line: &str| matches!(line.split_whitespace().next(), Some("reword" | "r"));
    read("done").lines().last().is_some_and(is_reword)
        || read("git-rebase-todo").lines().any(is_reword)
}

// Git refuses to continue with a commit that would change nothing, and says to skip it.
async fn is_empty_pick(place: &Place, kind: MergeKind) -> bool {
    let head = match kind {
        MergeKind::CherryPick => "CHERRY_PICK_HEAD",
        MergeKind::Revert => "REVERT_HEAD",
        MergeKind::Merge | MergeKind::Rebase => return false,
    };
    place.git_dir.join(head).exists()
        && succeeds(&place.top, &["diff", "--cached", "--quiet"]).await
}

async fn go_on(root: &str, kind: MergeKind) -> AppResult<Option<Unfinished>> {
    if still(root, kind).await?.open > 0 {
        return Err(AppError::msg("Some conflicts are not solved yet"));
    }
    let Some(place) = place_of(root).await else {
        return Ok(None);
    };
    if let Some(name) = staged_with_markers(&place.top).await? {
        return Err(AppError::msg(format!(
            "{name} still has conflict lines, such as <<<<<<< or >>>>>>>. Take them out first."
        )));
    }
    // There is no editor here, and without one Git would keep the old message.
    if kind == MergeKind::Rebase && asks_for_message(&place.git_dir) {
        return Err(AppError::msg(
            "This rebase asks for a new commit message. Continue it in a terminal.",
        ));
    }
    let how = if is_empty_pick(&place, kind).await {
        "--skip"
    } else {
        "--continue"
    };
    let done = end(root, kind, how).await?;
    let after = unfinished(root).await?;
    // Git also fails when it went on and the next commit has conflicts of its own.
    let has_moved_on = after.as_ref().is_some_and(|after| after.open > 0);
    if done.status.success() || has_moved_on {
        Ok(after)
    } else {
        Err(failure(&done, "Git could not continue"))
    }
}

// False when commits made since it began are still on the branch: Git leaves those alone, and only warns.
async fn cancel(root: &str, kind: MergeKind) -> AppResult<bool> {
    still(root, kind).await?;
    let start = match (kind, place_of(root).await) {
        (MergeKind::CherryPick | MergeKind::Revert, Some(place)) => {
            guarded::read_to_string(place.git_dir.join("sequencer/head")).ok()
        }
        _ => None,
    };
    let done = end(root, kind, "--abort").await?;
    if !done.status.success() {
        return Err(failure(&done, "Git could not cancel this"));
    }
    let Some(start) = start else { return Ok(true) };
    let head = quiet_run(root, &["rev-parse", "HEAD"]).await?;
    Ok(String::from_utf8_lossy(&head).trim() == start.trim())
}

#[tauri::command]
pub async fn git_unfinished(
    root: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Option<Unfinished>> {
    probe.require().await?;
    unfinished(&root).await
}

#[tauri::command]
pub async fn git_unfinished_continue(
    root: String,
    kind: MergeKind,
    probe: State<'_, GitProbe>,
) -> AppResult<Option<Unfinished>> {
    probe.require().await?;
    go_on(&root, kind).await
}

#[tauri::command]
pub async fn git_unfinished_cancel(
    root: String,
    kind: MergeKind,
    probe: State<'_, GitProbe>,
) -> AppResult<bool> {
    probe.require().await?;
    cancel(&root, kind).await
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::git::lines::tests::Repo;

    // `main` and `side` change the same two files, `side` in two commits.
    fn two_branches() -> Repo {
        let repo = Repo::new("sha1");
        repo.write("sub/b.txt", "base\n");
        repo.commit("a.txt", "base\n");
        repo.git(&["checkout", "-q", "-b", "side"]);
        repo.commit("a.txt", "side\n");
        repo.commit("sub/b.txt", "side\n");
        repo.git(&["checkout", "-q", "main"]);
        repo.write("sub/b.txt", "main\n");
        repo.commit("a.txt", "main\n");
        repo
    }

    fn solve(repo: &Repo, name: &str) {
        repo.write(name, "both\n");
        repo.git(&["add", name]);
    }

    fn text(repo: &Repo, name: &str) -> String {
        fs::read_to_string(repo.path(name)).unwrap()
    }

    #[tokio::test]
    async fn follows_a_merge_until_it_is_finished() {
        let repo = two_branches();
        let root = repo.root();
        assert_eq!(unfinished(&root).await.unwrap(), None);

        repo.git_raw(&["merge", "side"]);
        solve(&repo, "a.txt");
        // The other conflict is outside the folder that is asked about.
        fs::create_dir(repo.path("open")).unwrap();
        let found = unfinished(&repo.path("open")).await.unwrap().unwrap();
        assert_eq!(found.kind, MergeKind::Merge);
        assert_eq!((found.open, found.open_here, found.solved), (1, 0, 1));
        assert_eq!(found.sides.ours.as_deref(), Some("main"));
        assert_eq!(found.sides.theirs.as_deref(), Some("side"));
        assert!(go_on(&root, MergeKind::Merge).await.is_err());

        solve(&repo, "sub/b.txt");
        let found = unfinished(&root).await.unwrap().unwrap();
        assert_eq!((found.open, found.solved), (0, 2));
        assert_eq!(go_on(&root, MergeKind::Merge).await.unwrap(), None);
        assert_eq!(
            repo.git(&["rev-list", "--merges", "--count", "HEAD"]),
            "1\n"
        );
        let message = repo.git(&["log", "-1", "--format=%B"]);
        assert_eq!(message.trim(), "Merge branch 'side'");
    }

    #[tokio::test]
    async fn finishes_a_merge_that_keeps_every_file_as_it_was() {
        let repo = two_branches();
        repo.git_raw(&["merge", "side"]);
        repo.git(&["checkout", "--ours", "."]);
        repo.git(&["add", "-A"]);
        assert_eq!(go_on(&repo.root(), MergeKind::Merge).await.unwrap(), None);
        assert_eq!(
            repo.git(&["rev-list", "--merges", "--count", "HEAD"]),
            "1\n"
        );
    }

    #[tokio::test]
    async fn stops_again_at_the_next_commit_of_a_rebase() {
        let repo = two_branches();
        let root = repo.root();
        repo.git(&["checkout", "-q", "side"]);
        repo.git_raw(&["rebase", "main"]);
        solve(&repo, "a.txt");
        let next = go_on(&root, MergeKind::Rebase).await.unwrap().unwrap();
        assert_eq!((next.kind, next.open), (MergeKind::Rebase, 1));
        solve(&repo, "sub/b.txt");
        assert_eq!(go_on(&root, MergeKind::Rebase).await.unwrap(), None);
        assert_eq!(repo.git(&["branch", "--show-current"]), "side\n");
    }

    #[tokio::test]
    async fn goes_back_to_before_each_kind() {
        for (kind, start) in [
            (MergeKind::Merge, &["merge", "side"][..]),
            (MergeKind::Rebase, &["rebase", "side"]),
            (MergeKind::CherryPick, &["cherry-pick", "side~1", "side"]),
            (MergeKind::Revert, &["revert", "--no-edit", "HEAD~1"]),
        ] {
            let repo = two_branches();
            if kind == MergeKind::Revert {
                repo.commit("a.txt", "newer\n");
            }
            let before = (repo.git(&["rev-parse", "HEAD"]), text(&repo, "a.txt"));
            repo.git_raw(start);
            let root = repo.root();
            assert_eq!(unfinished(&root).await.unwrap().unwrap().kind, kind);
            solve(&repo, "a.txt");
            assert!(cancel(&root, kind).await.unwrap());
            assert_eq!(unfinished(&root).await.unwrap(), None, "{kind:?}");
            let after = (repo.git(&["rev-parse", "HEAD"]), text(&repo, "a.txt"));
            assert_eq!(after, before, "{kind:?}");
        }
    }

    #[tokio::test]
    async fn never_commits_conflict_lines_that_were_staged() {
        let repo = two_branches();
        let root = repo.root();
        let before = repo.git(&["rev-parse", "HEAD"]);
        repo.git_raw(&["merge", "side"]);
        solve(&repo, "a.txt");
        repo.git(&["add", "-A"]);
        let error = go_on(&root, MergeKind::Merge).await.unwrap_err();
        assert!(error.to_string().starts_with("sub/b.txt still has"));
        assert_eq!(repo.git(&["rev-parse", "HEAD"]), before);

        // A file that is solved by deleting it has no text to look through.
        repo.git(&["rm", "-q", "-f", "sub/b.txt"]);
        assert_eq!(go_on(&root, MergeKind::Merge).await.unwrap(), None);
    }

    #[tokio::test]
    async fn skips_a_commit_that_changes_nothing_any_more() {
        let repo = two_branches();
        let root = repo.root();
        repo.git_raw(&["cherry-pick", "side~1", "side"]);
        repo.git(&["checkout", "--ours", "a.txt"]);
        repo.git(&["add", "a.txt"]);
        let next = go_on(&root, MergeKind::CherryPick).await.unwrap().unwrap();
        assert_eq!((next.kind, next.open), (MergeKind::CherryPick, 1));
        repo.git(&["checkout", "--ours", "sub/b.txt"]);
        repo.git(&["add", "-A"]);
        assert_eq!(go_on(&root, MergeKind::CherryPick).await.unwrap(), None);
        assert_eq!(text(&repo, "a.txt"), "main\n");
    }

    #[tokio::test]
    async fn says_when_commits_made_by_hand_stay() {
        let repo = two_branches();
        repo.git_raw(&["cherry-pick", "side~1", "side"]);
        solve(&repo, "a.txt");
        repo.git(&["commit", "-q", "-m", "by hand"]);
        assert!(!cancel(&repo.root(), MergeKind::CherryPick).await.unwrap());
        assert_eq!(repo.git(&["log", "-1", "--format=%s"]), "by hand\n");
    }

    #[tokio::test]
    async fn leaves_new_commit_messages_to_a_terminal() {
        let repo = two_branches();
        repo.git(&["checkout", "-q", "side"]);
        let editor = "sequence.editor=sed -i.bak 's/^pick/reword/'";
        repo.git_raw(&["-c", editor, "rebase", "-i", "main"]);
        solve(&repo, "a.txt");
        let error = go_on(&repo.root(), MergeKind::Rebase).await.unwrap_err();
        assert!(error.to_string().contains("commit message"));
    }

    #[tokio::test]
    async fn never_ends_another_kind_than_the_one_on_screen() {
        let repo = two_branches();
        repo.git_raw(&["merge", "side"]);
        assert!(cancel(&repo.root(), MergeKind::Rebase).await.is_err());
        assert!(unfinished(&repo.root()).await.unwrap().is_some());
    }

    #[tokio::test]
    async fn knows_a_series_between_two_of_its_commits() {
        let repo = two_branches();
        repo.git_raw(&["cherry-pick", "side~1", "side"]);
        solve(&repo, "a.txt");
        repo.git(&["commit", "-q", "-m", "by hand"]);
        let found = unfinished(&repo.root()).await.unwrap().unwrap();
        assert_eq!((found.kind, found.open), (MergeKind::CherryPick, 0));
    }

    #[tokio::test]
    async fn leaves_a_mailed_patch_alone() {
        let repo = two_branches();
        let patch = repo.git(&["format-patch", "-1", "side~1", "--stdout"]);
        repo.write("a.patch", patch);
        repo.git_raw(&["am", "a.patch"]);
        assert!(repo.0.path().join(".git/rebase-apply").exists());
        assert_eq!(unfinished(&repo.root()).await.unwrap(), None);
    }
}
