use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, BufReader};
use std::path::Path;

use serde::Serialize;
use tauri::State;

use super::history::is_object_id;
use super::lines::{parse_entries, quiet_run};
use crate::error::{AppResult, blocking};
use crate::git::source_control::GitProbe;

// Where Git looks for a NUL to tell that a file is no text.
const BINARY_PROBE: usize = 8000;
pub(super) const MARKER_SIZE: usize = 7;
const SIZE_ATTRIBUTE: &str = "conflict-marker-size";
// So that the names of many files fit on one command line.
const ASKED_AT_ONCE: usize = 500;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ConflictKind {
    BothChanged,
    DeletedByUs,
    DeletedByThem,
    Other,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Left {
    count: Option<usize>,
    pub(super) has_markers: bool,
    is_binary: bool,
    is_on_disk: bool,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFile {
    path: String,
    kind: ConflictKind,
    marker_size: usize,
    #[serde(flatten)]
    left: Left,
}

// The names of the two sides. In a rebase Git calls the branch that is built on `ours`, and the own commits `theirs`.
#[derive(Serialize, Debug, Default, PartialEq, Eq)]
pub struct Sides {
    pub(super) ours: Option<String>,
    pub(super) theirs: Option<String>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct Conflicts {
    sides: Sides,
    files: Vec<ConflictFile>,
}

// The same rule as `scanConflicts` in the editor, on bytes, so it works in any encoding Git can merge.
pub(super) fn scan(mut text: impl BufRead, marker_size: usize) -> std::io::Result<Left> {
    let [first, middle, last] = b"<=>".map(|sign| vec![sign; marker_size]);
    let is_marker = |line: &[u8], marker: &[u8]| {
        line.strip_prefix(marker)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with(b" "))
    };
    let (mut count, mut has_markers, mut has_start, mut has_middle) = (0, false, false, false);
    let is_binary = text
        .fill_buf()?
        .iter()
        .take(BINARY_PROBE)
        .any(|byte| *byte == 0);
    let mut row = Vec::new();
    while !is_binary && text.read_until(b'\n', &mut row)? > 0 {
        let line = row.strip_suffix(b"\n").unwrap_or(&row);
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        if is_marker(line, &first) {
            (has_markers, has_start, has_middle) = (true, true, false);
        } else if has_start && !has_middle && line == middle {
            has_middle = true;
        } else if is_marker(line, &last) {
            has_markers = true;
            count += usize::from(has_middle);
            (has_start, has_middle) = (has_start && !has_middle, false);
        }
        row.clear();
    }
    Ok(Left {
        count: (!is_binary).then_some(count),
        has_markers,
        is_binary,
        is_on_disk: true,
    })
}

fn left_in(path: &Path, marker_size: usize) -> Left {
    let Ok(meta) = path.symlink_metadata() else {
        return Left::default();
    };
    let on_disk = Left {
        is_on_disk: true,
        ..Left::default()
    };
    if !meta.is_file() {
        return Left {
            is_binary: true,
            ..on_disk
        };
    }
    crate::system::guarded::open(path)
        .and_then(|file| scan(BufReader::with_capacity(BINARY_PROBE, file), marker_size))
        .unwrap_or(on_disk)
}

fn kind_of(stages: [bool; 3]) -> ConflictKind {
    match stages {
        [_, true, true] => ConflictKind::BothChanged,
        [true, true, false] => ConflictKind::DeletedByThem,
        [true, false, true] => ConflictKind::DeletedByUs,
        _ => ConflictKind::Other,
    }
}

async fn line_of(root: &str, args: &[&str]) -> Option<String> {
    let bytes = quiet_run(root, args).await.ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let line = text.lines().next()?.trim();
    (!line.is_empty()).then(|| line.to_owned())
}

async fn name_of(root: &str, commit: &str) -> Option<String> {
    let commit = commit.trim();
    if !is_object_id(commit) {
        return None;
    }
    let args = [
        "for-each-ref",
        "--points-at",
        commit,
        "--format=%(refname:short)",
        "refs/heads",
        "refs/remotes",
    ];
    match line_of(root, &args).await {
        Some(name) => Some(name),
        None => Some(commit.chars().take(7).collect()),
    }
}

pub(super) async fn sides(root: &str) -> Sides {
    let Some(dir) = line_of(root, &["rev-parse", "--absolute-git-dir"]).await else {
        return Sides::default();
    };
    let read = |name: &str| crate::system::guarded::read_to_string(Path::new(&dir).join(name)).ok();
    for rebase in ["rebase-merge", "rebase-apply"] {
        let Some(onto) = read(&format!("{rebase}/onto")) else {
            continue;
        };
        let own = read(&format!("{rebase}/head-name"));
        return Sides {
            ours: name_of(root, &onto).await,
            theirs: own.and_then(|name| Some(name.trim().strip_prefix("refs/heads/")?.to_owned())),
        };
    }
    let other = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"]
        .into_iter()
        .find_map(read);
    let theirs = match other.as_deref().and_then(|text| text.lines().next()) {
        Some(commit) => name_of(root, commit).await,
        None => None,
    };
    let ours = match line_of(root, &["symbolic-ref", "--short", "-q", "HEAD"]).await {
        Some(branch) => Some(branch),
        None => line_of(root, &["rev-parse", "--short", "HEAD"]).await,
    };
    Sides { ours, theirs }
}

// Git writes markers of another size where `.gitattributes` asks for it, and seven signs for a size it cannot read.
pub(super) async fn marker_sizes(root: &str, paths: &[&str]) -> AppResult<HashMap<String, usize>> {
    let mut sizes = HashMap::new();
    for some in paths.chunks(ASKED_AT_ONCE) {
        let args = [&["check-attr", "-z", SIZE_ATTRIBUTE, "--"], some].concat();
        let bytes = quiet_run(root, &args).await?;
        let text = String::from_utf8_lossy(&bytes);
        let fields: Vec<&str> = text.split('\0').collect();
        for [path, _, value] in fields.as_chunks::<3>().0 {
            if let Some(size) = value.parse().ok().filter(|size| *size > 0) {
                sizes.insert((*path).to_owned(), size);
            }
        }
    }
    Ok(sizes)
}

async fn conflicts(root: &str) -> AppResult<Conflicts> {
    let listed = quiet_run(root, &["ls-files", "-u", "-z"]).await?;
    let mut files: BTreeMap<String, [bool; 3]> = BTreeMap::new();
    for entry in parse_entries(&String::from_utf8_lossy(&listed)) {
        let stages = files.entry(entry.name).or_default();
        match entry.stage.as_str() {
            "1" => stages[0] = true,
            "2" => stages[1] = true,
            "3" => stages[2] = true,
            _ => {}
        }
    }
    let sides = if files.is_empty() {
        Sides::default()
    } else {
        sides(root).await
    };
    let paths: Vec<&str> = files.keys().map(String::as_str).collect();
    let sizes = marker_sizes(root, &paths).await?;
    let root = root.to_owned();
    let files = blocking(move || {
        Ok(files
            .into_iter()
            .map(|(path, stages)| {
                let marker_size = sizes.get(&path).copied().unwrap_or(MARKER_SIZE);
                ConflictFile {
                    left: left_in(&Path::new(&root).join(&path), marker_size),
                    kind: kind_of(stages),
                    marker_size,
                    path,
                }
            })
            .collect())
    })
    .await?;
    Ok(Conflicts { sides, files })
}

#[tauri::command]
pub async fn git_conflicts(root: String, probe: State<'_, GitProbe>) -> AppResult<Conflicts> {
    probe.require().await?;
    conflicts(&root).await
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::git::lines::tests::Repo;

    fn left(text: &[u8]) -> (Option<usize>, bool) {
        let left = scan(text, MARKER_SIZE).unwrap();
        (left.count, left.has_markers)
    }

    #[test]
    fn counts_whole_conflicts_and_sees_what_is_left_of_one() {
        let whole = b"<<<<<<< HEAD\r\na\r\n||||||| base\r\nb\r\n=======\r\nc\r\n>>>>>>> side\r\n";
        assert_eq!(left(&whole.repeat(2)), (Some(2), true));
        assert_eq!(left(b"Title\n=======\ntext\n"), (Some(0), false));
        assert_eq!(left(b"<<<<<<< HEAD\na\n=======\nb\n"), (Some(0), true));
        assert_eq!(left(b"<<<<<<< HEAD\na\nb\n>>>>>>> side\n"), (Some(0), true));
        assert_eq!(left(b"a\n>>>>>>> side"), (Some(0), true));
        assert_eq!(
            left(b"<<<<<<<<< x\n=======\n>>>>>>>>> y\n"),
            (Some(0), false)
        );
        assert_eq!(
            left(b"\xE4\n<<<<<<< HEAD\n\xFC\n=======\n>>>>>>> side\n"),
            (Some(1), true)
        );
        assert_eq!(left(b"\0<<<<<<< HEAD\n"), (None, false));
    }

    #[test]
    fn looks_through_a_file_too_large_for_the_editor() {
        let mut text = vec![b'a'; 100];
        text.push(b'\n');
        let mut text = text.repeat(60_000);
        text.extend(b"<<<<<<< HEAD\n=======\n>>>>>>> side\n");
        assert_eq!(left(&text), (Some(1), true));
    }

    fn clash() -> Repo {
        let repo = Repo::new("sha256");
        repo.commit("both \u{e4}.txt", "a\n");
        repo.commit("sub/gone.txt", "a\n");
        repo.git(&["checkout", "-q", "-b", "side"]);
        repo.commit("both \u{e4}.txt", b"side \xE4\n");
        repo.git(&["rm", "-q", "sub/gone.txt"]);
        repo.git(&["commit", "-q", "-m", "remove"]);
        repo.git(&["checkout", "-q", "main"]);
        repo.commit("both \u{e4}.txt", "main\n");
        repo.commit("sub/gone.txt", "main\n");
        repo
    }

    #[tokio::test]
    async fn lists_each_kind_of_conflict_with_the_names_of_both_sides() {
        let repo = clash();
        assert_eq!(conflicts(&repo.root()).await.unwrap().files, []);
        assert!(!repo.git_raw(&["merge", "side"]).status.success());
        let found = conflicts(&repo.root()).await.unwrap();
        assert_eq!(found.sides.ours.as_deref(), Some("main"));
        assert_eq!(found.sides.theirs.as_deref(), Some("side"));
        let seen: Vec<_> = found
            .files
            .iter()
            .map(|file| (file.path.as_str(), file.kind, file.left.count))
            .collect();
        assert_eq!(
            seen,
            [
                ("both \u{e4}.txt", ConflictKind::BothChanged, Some(1)),
                ("sub/gone.txt", ConflictKind::DeletedByThem, Some(0)),
            ]
        );
        let below = conflicts(&repo.path("sub")).await.unwrap();
        assert_eq!(below.files[0].path, "gone.txt");
    }

    #[tokio::test]
    async fn finds_markers_of_the_size_the_repository_asks_for() {
        let repo = Repo::new("sha1");
        repo.commit(
            ".gitattributes",
            "*.txt conflict-marker-size=32\n*.md conflict-marker-size=x\n",
        );
        repo.commit("a.txt", "a\n");
        repo.commit("a.md", "a\n");
        repo.git(&["checkout", "-q", "-b", "side"]);
        repo.commit("a.txt", "side\n");
        repo.commit("a.md", "side\n");
        repo.git(&["checkout", "-q", "main"]);
        repo.commit("a.txt", "main\n");
        repo.commit("a.md", "main\n");
        assert!(!repo.git_raw(&["merge", "side"]).status.success());
        let seen: Vec<_> = conflicts(&repo.root())
            .await
            .unwrap()
            .files
            .into_iter()
            .map(|file| (file.marker_size, file.left.count, file.left.has_markers))
            .collect();
        assert_eq!(seen, [(7, Some(1), true), (32, Some(1), true)]);
    }

    #[tokio::test]
    async fn names_the_sides_of_a_rebase_as_they_are() {
        let repo = clash();
        repo.git(&["checkout", "-q", "side"]);
        assert!(!repo.git_raw(&["rebase", "main"]).status.success());
        let Conflicts { sides, .. } = conflicts(&repo.root()).await.unwrap();
        assert_eq!(sides.ours.as_deref(), Some("main"));
        assert_eq!(sides.theirs.as_deref(), Some("side"));
    }

    #[tokio::test]
    async fn a_file_renamed_twice_can_be_kept_or_deleted() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "one\ntwo\nthree\n");
        repo.git(&["checkout", "-q", "-b", "side"]);
        repo.git(&["mv", "a.txt", "theirs.txt"]);
        repo.git(&["commit", "-q", "-m", "side"]);
        repo.git(&["checkout", "-q", "main"]);
        repo.git(&["mv", "a.txt", "ours.txt"]);
        repo.git(&["commit", "-q", "-m", "main"]);
        assert!(!repo.git_raw(&["merge", "side"]).status.success());
        let files = conflicts(&repo.root()).await.unwrap().files;
        let seen: Vec<_> = files
            .iter()
            .map(|file| (file.path.as_str(), file.kind, file.left.is_on_disk))
            .collect();
        assert_eq!(
            seen,
            [
                ("a.txt", ConflictKind::Other, false),
                ("ours.txt", ConflictKind::Other, true),
                ("theirs.txt", ConflictKind::Other, true),
            ]
        );
        fs::remove_file(repo.path("ours.txt")).unwrap();
        for path in ["a.txt", "ours.txt", "theirs.txt"] {
            super::super::run_on_paths(&repo.root(), &["add", "-A"], &[path.to_owned()])
                .await
                .unwrap();
        }
        assert_eq!(conflicts(&repo.root()).await.unwrap().files, []);
        assert_eq!(repo.git(&["ls-files"]).trim(), "theirs.txt");
    }
}
