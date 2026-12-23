use std::collections::{HashMap, HashSet};
use std::path::Path;

use super::repo::{self, run};
use crate::error::AppResult;

// Moving a checkout from one commit to another writes many files and then one branch. This tells apart what such a move
// left behind when it was cut off, and takes exactly that back.

#[derive(PartialEq, Eq, Clone)]
pub struct Version {
    mode: String,
    id: String,
}

pub struct Change {
    pub path: String,
    pub status: char,
    old: Option<Version>,
    new: Option<Version>,
}

const SUBMODULE: &str = "160000";
const LINK: &str = "120000";

impl Change {
    pub fn is_submodule(&self) -> bool {
        [&self.old, &self.new]
            .into_iter()
            .flatten()
            .any(|version| version.mode == SUBMODULE)
    }
}

pub fn changes_between(root: &Path, from: &str, to: &str) -> AppResult<Vec<Change>> {
    let raw = run(
        root,
        &[
            "diff-tree",
            "-r",
            "-z",
            "--raw",
            "--no-abbrev",
            "--no-renames",
            "--no-commit-id",
            from,
            to,
        ],
    )?;
    let mut fields = raw.split('\0');
    let mut found = Vec::new();
    while let (Some(head), Some(path)) = (fields.next(), fields.next()) {
        let parts: Vec<&str> = head.trim_start_matches(':').split(' ').collect();
        let [old_mode, new_mode, old_id, new_id, status] = parts[..] else {
            continue;
        };
        let version = |mode: &str, id: &str| {
            (mode != "000000").then(|| Version {
                mode: mode.to_string(),
                id: id.to_string(),
            })
        };
        found.push(Change {
            path: path.to_string(),
            status: status.chars().next().unwrap_or('M'),
            old: version(old_mode, old_id),
            new: version(new_mode, new_id),
        });
    }
    Ok(found)
}

// Whether the index has the version of `commit` for each of these files, whatever else is staged.
pub fn is_staged_as(dir: &Path, commit: &str, changes: &[Change]) -> AppResult<bool> {
    let apart: HashSet<String> = repo::paths(
        dir,
        &["diff-index", "--cached", "--name-only", "-z", commit, "--"],
    )?
    .into_iter()
    .collect();
    Ok(!changes.iter().any(|change| apart.contains(&change.path)))
}

fn ids_of(dir: &Path, paths: &[&str]) -> HashMap<String, String> {
    let one = |path: &&str| {
        let id = repo::line(dir, &["hash-object", "--", path]).ok()?;
        Some(((*path).to_string(), id))
    };
    let (odd, plain): (Vec<&str>, Vec<&str>) = paths
        .iter()
        .partition(|path| path.contains('\n') || path.starts_with('"'));
    let list: String = plain.iter().map(|path| format!("{path}\n")).collect();
    let mut found: HashMap<String, String> = odd.iter().filter_map(one).collect();
    match repo::run_with(dir, &["hash-object", "--stdin-paths"], list.as_bytes()) {
        Ok(ids) => found.extend(
            plain
                .iter()
                .map(|path| (*path).to_string())
                .zip(ids.lines().map(str::to_string)),
        ),
        // One file that a filter cannot read ends the whole list.
        Err(_) => found.extend(plain.iter().filter_map(one)),
    }
    found
}

fn mode_of(meta: &std::fs::Metadata) -> &'static str {
    #[cfg(unix)]
    let is_program = std::os::unix::fs::PermissionsExt::mode(&meta.permissions()) & 0o100 != 0;
    #[cfg(not(unix))]
    let is_program = false;
    match (meta.is_symlink(), is_program) {
        (true, _) => LINK,
        (false, true) => "100755",
        (false, false) => "100644",
    }
}

#[derive(PartialEq, Eq, Clone, Copy)]
enum Holds {
    Old,
    // The new version, or nothing where Git had already removed the old one.
    New,
    Neither,
}

fn holds(dir: &Path, changes: &[Change]) -> Vec<Holds> {
    let metas: Vec<_> = changes
        .iter()
        .map(|change| std::fs::symlink_metadata(dir.join(&change.path)).ok())
        .collect();
    let files: Vec<&str> = changes
        .iter()
        .zip(&metas)
        .filter(|(_, meta)| meta.as_ref().is_some_and(std::fs::Metadata::is_file))
        .map(|(change, _)| change.path.as_str())
        .collect();
    let ids = ids_of(dir, &files);
    changes
        .iter()
        .zip(metas)
        .map(|(change, meta)| {
            // A folder in the place of a file is judged by the files in it.
            let Some(meta) = meta.filter(|meta| !meta.is_dir()) else {
                return if change.old.is_none() {
                    Holds::Old
                } else {
                    Holds::New
                };
            };
            let id = if meta.is_symlink() {
                link_id(dir, &change.path)
            } else {
                ids.get(&change.path).cloned()
            };
            let now = id.map(|id| Version {
                mode: mode_of(&meta).to_string(),
                id,
            });
            match now {
                Some(now) if change.old.as_ref() == Some(&now) => Holds::Old,
                Some(now) if change.new.as_ref() == Some(&now) => Holds::New,
                _ => Holds::Neither,
            }
        })
        .collect()
}

fn link_id(dir: &Path, path: &str) -> Option<String> {
    let link = std::fs::read_link(dir.join(path)).ok()?;
    let id = repo::run_with(
        dir,
        &["hash-object", "--stdin"],
        link.as_os_str().as_encoded_bytes(),
    );
    Some(id.ok()?.trim_end().to_string())
}

// The files that are not what they were at the old commit.
pub fn apart(dir: &Path, changes: &[Change]) -> Vec<String> {
    changes
        .iter()
        .zip(holds(dir, changes))
        .filter(|(_, holds)| *holds != Holds::Old)
        .map(|(change, _)| change.path.clone())
        .collect()
}

pub struct TakenBack {
    pub restored: Vec<String>,
    // What could not be brought back, and files with other contents than either version: those are the owner's.
    pub left: Vec<String>,
}

// Only for a checkout whose index has the old versions.
pub fn take_back(dir: &Path, changes: &[Change]) -> TakenBack {
    let written: Vec<&Change> = changes
        .iter()
        .zip(holds(dir, changes))
        .filter(|(_, holds)| *holds == Holds::New)
        .map(|(change, _)| change)
        .collect();
    for change in written.iter().filter(|change| change.old.is_none()) {
        remove(dir, &change.path);
    }
    let old: Vec<&str> = written
        .iter()
        .filter(|change| change.old.is_some())
        .map(|change| change.path.as_str())
        .collect();
    let restore = |paths: &[&str]| {
        let list: String = paths.iter().map(|path| format!("{path}\0")).collect();
        repo::run_with(
            dir,
            &["checkout-index", "-f", "-u", "-z", "--stdin"],
            list.as_bytes(),
        )
    };
    if !old.is_empty() && restore(&old).is_err() {
        // One file that cannot be written ends the whole list.
        for path in old {
            let _ = restore(&[path]);
        }
    }
    let left = apart(dir, changes);
    let restored = written
        .into_iter()
        .map(|change| change.path.clone())
        .filter(|path| !left.contains(path))
        .collect();
    TakenBack { restored, left }
}

fn remove(dir: &Path, path: &str) {
    let full = dir.join(path);
    let is_inside = full
        .parent()
        .and_then(|parent| parent.canonicalize().ok())
        .zip(dir.canonicalize().ok())
        .is_some_and(|(parent, dir)| parent.starts_with(dir));
    if !is_inside || std::fs::remove_file(&full).is_err() {
        return;
    }
    for parent in full.ancestors().skip(1) {
        // Fails for a folder with anything left in it.
        if parent == dir || std::fs::remove_dir(parent).is_err() {
            return;
        }
    }
}
