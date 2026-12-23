use std::collections::BTreeMap;
use std::path::Path;

use serde::Serialize;
use tauri::State;

use super::lines::quiet_run;
use crate::error::{AppResult, blocking};
use crate::git::source_control::GitProbe;
use crate::workspace::fs::MAX_FILE_BYTES;
use crate::workspace::text::read_text;

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ConflictKind {
    // Both sides have the file, so its text holds the conflicts.
    BothChanged,
    DeletedByUs,
    DeletedByThem,
    Other,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFile {
    // Relative to the project folder.
    path: String,
    kind: ConflictKind,
    // Conflicts left in the text; None when there is no text to read.
    count: Option<usize>,
}

// The same rule as `parseConflicts` in the editor: every marker in order, each at the start of a line.
fn conflicts_in(text: &str) -> usize {
    let is_marker = |line: &str, sign: &str| {
        line.strip_prefix(sign)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with(' '))
    };
    let (mut count, mut has_start, mut has_middle) = (0, false, false);
    for line in text.lines() {
        if is_marker(line, "<<<<<<<") {
            (has_start, has_middle) = (true, false);
        } else if has_start && !has_middle && line == "=======" {
            has_middle = true;
        } else if has_middle && is_marker(line, ">>>>>>>") {
            count += 1;
            (has_start, has_middle) = (false, false);
        }
    }
    count
}

fn kind_of(stages: &[bool; 3]) -> ConflictKind {
    match stages {
        [_, true, true] => ConflictKind::BothChanged,
        [true, true, false] => ConflictKind::DeletedByThem,
        [true, false, true] => ConflictKind::DeletedByUs,
        _ => ConflictKind::Other,
    }
}

async fn conflicts(root: &str) -> AppResult<Vec<ConflictFile>> {
    let listed = quiet_run(root, &["ls-files", "-u", "-z"]).await?;
    let listed = String::from_utf8_lossy(&listed).into_owned();
    let mut files: BTreeMap<String, [bool; 3]> = BTreeMap::new();
    for line in listed.split('\0') {
        let Some((info, path)) = line.split_once('\t') else {
            continue;
        };
        let stage = info.rsplit(' ').next().and_then(|text| text.parse().ok());
        if let Some(stage @ 1..=3) = stage {
            let stage: usize = stage;
            files.entry(path.to_owned()).or_default()[stage - 1] = true;
        }
    }
    let root = root.to_owned();
    blocking(move || {
        Ok(files
            .into_iter()
            .map(|(path, stages)| ConflictFile {
                count: read_text(&Path::new(&root).join(&path), MAX_FILE_BYTES)
                    .ok()
                    .map(|file| conflicts_in(&file.text)),
                kind: kind_of(&stages),
                path,
            })
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn git_conflicts(
    root: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Vec<ConflictFile>> {
    probe.require().await?;
    conflicts(&root).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::lines::tests::Repo;

    #[test]
    fn counts_whole_conflicts_only() {
        let whole = "<<<<<<< HEAD\na\n||||||| base\nb\n=======\nc\n>>>>>>> side\n";
        assert_eq!(conflicts_in(&whole.repeat(2)), 2);
        assert_eq!(conflicts_in("Title\n=======\ntext\n>>>>>>> quoted\n"), 0);
        assert_eq!(conflicts_in("<<<<<<< HEAD\na\n=======\nb\n"), 0);
        assert_eq!(conflicts_in("<<<<<<<<< x\n=======\n>>>>>>> y\n"), 0);
    }

    #[tokio::test]
    async fn lists_each_kind_of_conflict() {
        let repo = Repo::new("sha256");
        repo.commit("both \u{e4}.txt", "a\n");
        repo.commit("sub/gone.txt", "a\n");
        repo.git(&["checkout", "-q", "-b", "side"]);
        repo.commit("both \u{e4}.txt", "side\n");
        repo.git(&["rm", "-q", "sub/gone.txt"]);
        repo.git(&["commit", "-q", "-m", "remove"]);
        repo.git(&["checkout", "-q", "main"]);
        repo.commit("both \u{e4}.txt", "main\n");
        repo.commit("sub/gone.txt", "main\n");
        assert_eq!(conflicts(&repo.root()).await.unwrap(), []);
        assert!(!repo.git_raw(&["merge", "side"]).status.success());
        let found = conflicts(&repo.root()).await.unwrap();
        assert_eq!(
            found,
            [
                ConflictFile {
                    path: "both \u{e4}.txt".into(),
                    kind: ConflictKind::BothChanged,
                    count: Some(1)
                },
                ConflictFile {
                    path: "sub/gone.txt".into(),
                    kind: ConflictKind::DeletedByThem,
                    count: Some(0)
                }
            ]
        );
        let below = conflicts(&repo.path("sub")).await.unwrap();
        assert_eq!(below[0].path, "gone.txt");
    }
}
