use std::collections::{HashMap, HashSet};
use std::fs::Metadata;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::{Duration, SystemTime};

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

const MARK: &str = "mood-code-move";
const BEAT: Duration = Duration::from_millis(500);
// What Git writes between the last beat and the end of the app is still the move's.
const SLACK: Duration = Duration::from_secs(2);

fn mark_text(from: &str, to: &str) -> String {
    format!("{from}\n{to}\n")
}

pub fn write_mark(git_dir: &Path, from: &str, to: &str) -> std::io::Result<PathBuf> {
    let path = git_dir.join(MARK);
    let mut file = std::fs::File::create(&path)?;
    file.write_all(mark_text(from, to).as_bytes())?;
    file.sync_all()?;
    Ok(path)
}

// Until when the move from one commit to the other may have written files. None when it never began.
pub fn wrote_until(git_dir: &Path, from: &str, to: &str) -> Option<SystemTime> {
    let path = git_dir.join(MARK);
    let text = std::fs::read_to_string(&path).ok()?;
    if text != mark_text(from, to) {
        return None;
    }
    Some(std::fs::metadata(&path).ok()?.modified().ok()? + SLACK)
}

pub fn drop_mark(git_dir: &Path) {
    let _ = std::fs::remove_file(git_dir.join(MARK));
}

// Stands in the checkout's Git folder from before the first file is written until the move is over.
pub struct Mark {
    git_dir: PathBuf,
    beat: Option<(Sender<()>, std::thread::JoinHandle<()>)>,
}

impl Mark {
    pub fn new(git_dir: PathBuf, from: &str, to: &str) -> AppResult<Self> {
        let path = write_mark(&git_dir, from, to)?;
        let (stop, stopped) = channel();
        let beat = std::thread::spawn(move || beat(&path, &stopped));
        Ok(Self {
            git_dir,
            beat: Some((stop, beat)),
        })
    }
}

impl Drop for Mark {
    fn drop(&mut self) {
        if let Some((stop, beat)) = self.beat.take() {
            drop(stop);
            let _ = beat.join();
        }
        drop_mark(&self.git_dir);
    }
}

fn beat(path: &Path, stopped: &Receiver<()>) {
    while stopped.recv_timeout(BEAT) == Err(RecvTimeoutError::Timeout) {
        if let Ok(file) = std::fs::File::options().write(true).open(path) {
            let _ = file.set_modified(SystemTime::now());
        }
    }
}

fn mode_of(meta: &Metadata) -> &'static str {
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

struct Seen {
    holds: Holds,
    meta: Option<Metadata>,
    // The new name of a file that only changed its case: on a disk that ignores case both names are the same file.
    twin: Option<usize>,
}

#[cfg(unix)]
fn identity(_path: &str, meta: &Metadata) -> (u64, u64) {
    use std::os::unix::fs::MetadataExt;
    (meta.dev(), meta.ino())
}

#[cfg(not(unix))]
fn identity(path: &str, _meta: &Metadata) -> String {
    path.to_lowercase()
}

fn twins(changes: &[Change], metas: &[Option<Metadata>]) -> HashMap<usize, usize> {
    let of = |is_wanted: fn(&Change) -> bool| {
        changes
            .iter()
            .zip(metas)
            .enumerate()
            .filter(move |(_, (change, _))| is_wanted(change))
            .filter_map(|(index, (change, meta))| {
                let meta = meta.as_ref().filter(|meta| !meta.is_dir())?;
                Some((identity(&change.path, meta), index))
            })
    };
    let new: HashMap<_, usize> = of(|change| change.old.is_none()).collect();
    of(|change| change.new.is_none())
        .filter_map(|(file, old)| Some((old, *new.get(&file)?)))
        .collect()
}

fn is_named(dir: &Path, path: &str) -> bool {
    let full = dir.join(path);
    let Some(entries) = full
        .parent()
        .and_then(|parent| std::fs::read_dir(parent).ok())
    else {
        return false;
    };
    entries
        .filter_map(Result::ok)
        .any(|entry| Some(entry.file_name().as_os_str()) == full.file_name())
}

// The link or file that stands where a folder on the way to `path` would be. What lies behind a link is another file.
pub fn blocker(dir: &Path, path: &str) -> Option<String> {
    path.match_indices('/')
        .map(|(end, _)| &path[..end])
        .find_map(|parent| match std::fs::symlink_metadata(dir.join(parent)) {
            Ok(meta) if meta.is_dir() => None,
            Ok(_) => Some(Some(parent.to_string())),
            Err(_) => Some(None),
        })
        .flatten()
}

fn look(dir: &Path, changes: &[Change]) -> Vec<Seen> {
    let blockers: Vec<Option<String>> = changes
        .iter()
        .map(|change| blocker(dir, &change.path))
        .collect();
    let metas: Vec<Option<Metadata>> = changes
        .iter()
        .zip(&blockers)
        .map(|(change, blocker)| match blocker {
            Some(_) => None,
            None => std::fs::symlink_metadata(dir.join(&change.path)).ok(),
        })
        .collect();
    let files: Vec<&str> = changes
        .iter()
        .zip(&metas)
        .filter(|(_, meta)| meta.as_ref().is_some_and(Metadata::is_file))
        .map(|(change, _)| change.path.as_str())
        .collect();
    let ids = ids_of(dir, &files);
    let twins = twins(changes, &metas);
    let new_names: HashSet<usize> = twins.values().copied().collect();
    let mut seen: Vec<Seen> = changes
        .iter()
        .zip(metas)
        .enumerate()
        .map(|(index, (change, meta))| {
            let twin = twins.get(&index).copied();
            // A folder in the place of a file is judged by the files in it.
            let there = meta.as_ref().filter(|meta| !meta.is_dir());
            let holds = match there {
                _ if new_names.contains(&index) => Holds::Old,
                None if change.old.is_none() => Holds::Old,
                None => Holds::New,
                Some(meta) => {
                    let id = if meta.is_symlink() {
                        link_id(dir, &change.path)
                    } else {
                        ids.get(&change.path).cloned()
                    };
                    let now = id.map(|id| Version {
                        mode: mode_of(meta).to_string(),
                        id,
                    });
                    let new = twin.map_or(&change.new, |twin| &changes[twin].new);
                    let is_old = now.is_some() && now == change.old;
                    let is_new = now.is_some() && now == *new;
                    match (is_old, is_new) {
                        (true, true) if !is_named(dir, &change.path) => Holds::New,
                        (true, _) => Holds::Old,
                        (false, true) => Holds::New,
                        (false, false) => Holds::Neither,
                    }
                }
            };
            Seen { holds, meta, twin }
        })
        .collect();
    let written: HashSet<&str> = changes
        .iter()
        .zip(&seen)
        .filter(|(_, seen)| seen.holds == Holds::New)
        .map(|(change, _)| change.path.as_str())
        .collect();
    // Gone because of something the move did not put there, so putting it back would write over that.
    let kept: Vec<usize> = blockers
        .iter()
        .enumerate()
        .filter(|(index, blocker)| {
            changes[*index].old.is_some()
                && blocker
                    .as_ref()
                    .is_some_and(|blocker| !written.contains(blocker.as_str()))
        })
        .map(|(index, _)| index)
        .collect();
    for index in kept {
        seen[index].holds = Holds::Neither;
    }
    seen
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
        .zip(look(dir, changes))
        .filter(|(_, seen)| seen.holds != Holds::Old)
        .map(|(change, _)| change.path.clone())
        .collect()
}

pub struct TakenBack {
    pub restored: Vec<String>,
    // What could not be brought back, and files with other contents than either version: those are the owner's.
    pub left: Vec<String>,
}

// Only for a checkout whose index has the old versions. What was written after `until` is not the move's: it stays and
// is named, whatever is in it.
pub fn take_back(dir: &Path, changes: &[Change], until: Option<SystemTime>) -> TakenBack {
    let written: Vec<(&Change, Seen)> = changes
        .iter()
        .zip(look(dir, changes))
        .filter(|(_, seen)| seen.holds == Holds::New)
        .collect();
    let is_late = |seen: &Seen| {
        let written_at = seen.meta.as_ref().and_then(|meta| meta.modified().ok());
        written_at
            .zip(until)
            .is_some_and(|(written, until)| written > until)
    };
    // A file that is gone has no time. It goes the way of the others.
    let is_by_hand = written.iter().any(|(_, seen)| is_late(seen));
    let written: Vec<(&Change, Seen)> = written
        .into_iter()
        .filter(|(_, seen)| !is_late(seen) && !(is_by_hand && seen.meta.is_none()))
        .collect();
    for (change, seen) in &written {
        match seen.twin.map(|twin| &changes[twin]) {
            Some(new) if new.new == change.old => {
                let _ = std::fs::rename(dir.join(&new.path), dir.join(&change.path));
            }
            None if change.old.is_none() => remove(dir, &change.path),
            _ => {}
        }
    }
    let old: Vec<&str> = written
        .iter()
        .filter(|(change, seen)| {
            change.old.is_some() && seen.twin.is_none_or(|twin| changes[twin].new != change.old)
        })
        .map(|(change, _)| change.path.as_str())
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
        .map(|(change, _)| change.path.clone())
        .filter(|path| !left.contains(path))
        .collect();
    TakenBack { restored, left }
}

fn remove(dir: &Path, path: &str) {
    let full = dir.join(path);
    if blocker(dir, path).is_some() || std::fs::remove_file(&full).is_err() {
        return;
    }
    for parent in full.ancestors().skip(1) {
        // Fails for a folder with anything left in it.
        if parent == dir || std::fs::remove_dir(parent).is_err() {
            return;
        }
    }
}
