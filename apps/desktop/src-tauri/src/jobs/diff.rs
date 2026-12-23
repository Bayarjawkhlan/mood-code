use std::path::Path;

use serde::Serialize;
use tauri::State;

use super::changes::Compared;
use super::repo;
use crate::error::{AppError, AppResult, blocking};
use crate::git::source_control::GitProbe;
use crate::git::text_version;
use crate::workspace::fs::MAX_FILE_BYTES;

const MAX_FILES: usize = 1000;

#[derive(Serialize, Debug, PartialEq, Eq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
enum Status {
    Added,
    Removed,
    Modified,
    Renamed,
}

// The shape of a file in a pull request, so both are shown by the same parts of the app.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DiffEntry {
    path: String,
    previous_path: Option<String>,
    status: Status,
    additions: u32,
    deletions: u32,
}

fn entries(root: &Path, from: &str, to: &str) -> AppResult<Vec<DiffEntry>> {
    let compared = Compared::between(root, from, to)?;
    let raw = |args: &[&str]| -> AppResult<Vec<String>> {
        let bytes = compared.diff(args, &[])?;
        Ok(String::from_utf8_lossy(&bytes)
            .split('\0')
            .map(str::to_string)
            .collect())
    };
    let mut found = Vec::new();
    let mut names = raw(&["--name-status", "-z"])?.into_iter();
    while let Some(code) = names.next().filter(|code| !code.is_empty()) {
        let Some(first) = names.next() else { break };
        let (status, path, previous_path) = match code.as_bytes()[0] {
            b'A' => (Status::Added, first, None),
            b'D' => (Status::Removed, first, None),
            b'R' | b'C' => match names.next() {
                Some(path) => (Status::Renamed, path, Some(first)),
                None => break,
            },
            _ => (Status::Modified, first, None),
        };
        found.push(DiffEntry {
            path,
            previous_path,
            status,
            additions: 0,
            deletions: 0,
        });
    }
    // In the same order: `added TAB removed TAB path`, or an empty path followed by the old and the new one.
    let mut counts = raw(&["--numstat", "-z"])?.into_iter();
    for entry in &mut found {
        let Some(line) = counts.next() else { break };
        let mut fields = line.splitn(3, '\t');
        let mut number = || fields.next().and_then(|field| field.trim().parse().ok());
        entry.additions = number().unwrap_or(0);
        entry.deletions = number().unwrap_or(0);
        if fields.next().is_some_and(str::is_empty) {
            counts.nth(1);
        }
    }
    found.truncate(MAX_FILES);
    Ok(found)
}

fn text_at(root: &Path, commit: &str, path: &str) -> AppResult<Option<String>> {
    repo::check_commit(commit)?;
    let object = format!("{commit}:{path}");
    let kind = repo::output(root, &["cat-file", "-t", &object])?;
    if !kind.status.success() || String::from_utf8_lossy(&kind.stdout).trim() != "blob" {
        return Ok(None);
    }
    let size = repo::line(root, &["cat-file", "-s", &object])?;
    if size
        .parse::<u64>()
        .map_or(true, |size| size > MAX_FILE_BYTES)
    {
        return Err(AppError::msg("Too large to diff"));
    }
    let version = text_version(&repo::output(root, &["cat-file", "blob", &object])?.stdout)?;
    Ok(Some(version.text))
}

#[tauri::command]
pub async fn job_diff_files(
    root: String,
    from: String,
    to: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Vec<DiffEntry>> {
    probe.require().await?;
    blocking(move || entries(Path::new(&root), &from, &to)).await
}

#[tauri::command]
pub async fn job_file_at(
    root: String,
    commit: String,
    path: String,
    probe: State<'_, GitProbe>,
) -> AppResult<Option<String>> {
    probe.require().await?;
    blocking(move || text_at(Path::new(&root), &commit, &path)).await
}

#[cfg(test)]
mod tests {
    use super::super::repo::testing::*;
    use super::*;

    #[test]
    fn a_change_lists_its_files_with_their_counts_and_old_names() {
        let old = "one\ntwo\nthree\nfour\nfive\nsix\n";
        let repo = Repo::new(&[
            ("keep.txt", "1\n"),
            ("old name.txt", old),
            ("gone.txt", "x\n"),
        ]);
        let root = &repo.root();
        let from = repo.tip("main");
        std::fs::remove_file(root.join("gone.txt")).unwrap();
        std::fs::remove_file(root.join("old name.txt")).unwrap();
        write(
            root,
            &[
                ("keep.txt", "1\n2\n"),
                ("new name.txt", &format!("{old}seven\n")),
                ("ä.txt", "a\nb\n"),
            ],
        );
        commit_all(root, "change");
        let to = repo_line(root, &["rev-parse", "HEAD"]);
        let found = entries(root, &from, &to).unwrap();
        let short: Vec<_> = found
            .iter()
            .map(|entry| {
                (
                    entry.path.as_str(),
                    entry.previous_path.as_deref(),
                    entry.status,
                    entry.additions,
                    entry.deletions,
                )
            })
            .collect();
        assert_eq!(
            short,
            [
                ("gone.txt", None, Status::Removed, 0, 1),
                ("keep.txt", None, Status::Modified, 1, 0),
                ("new name.txt", Some("old name.txt"), Status::Renamed, 1, 0),
                ("ä.txt", None, Status::Added, 2, 0),
            ]
        );
        assert_eq!(text_at(root, &from, "keep.txt").unwrap().unwrap(), "1\n");
        assert_eq!(text_at(root, &to, "gone.txt").unwrap(), None);
        assert!(text_at(root, "--output=x", "keep.txt").is_err());
    }
}
