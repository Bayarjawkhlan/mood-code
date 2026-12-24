use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult};
use crate::jobs::repo;
use crate::workspace::fs::write_atomic;

const FOLDER: &str = "bot-runs";

const SWITCHES: [&str; 6] = [
    "core.fileMode",
    "core.ignoreCase",
    "core.precomposeUnicode",
    "core.protectNTFS",
    "core.sparseCheckout",
    "core.symlinks",
];
const CHOICES: [(&str, &[&str]); 2] = [
    ("core.autocrlf", &["true", "false", "input"]),
    ("core.eol", &["lf", "crlf", "native"]),
];
const FILES: [&str; 2] = ["core.attributesFile", "core.excludesFile"];
const WORDS: [&str; 2] = ["user.name", "user.email"];

// What was so before the agent began. It can write to the worktree and to the project's Git folder, so at the end of the
// run this is all that counts.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub project: PathBuf,
    pub worktree: PathBuf,
    pub git_dir: PathBuf,
    pub common_dir: PathBuf,
    pub branch: String,
    pub start: String,
    // In seconds, as Git counts.
    pub began_at: i64,
    // Every branch there was besides the run's own.
    pub branches: Vec<String>,
    // Where every branch, tag and stash pointed.
    pub tips: Vec<String>,
    pub shallow: Option<String>,
    pub excludes: Option<String>,
    pub attributes: Option<String>,
    // Ignored files of the owner that were copied into the worktree.
    pub copied: Vec<String>,
    pub settings: Vec<(String, String)>,
}

pub struct Begun<'a> {
    pub project: &'a Path,
    pub worktree: &'a Path,
    pub folder: &'a Path,
    pub branch: &'a str,
    pub start: &'a str,
    pub copied: &'a [String],
}

// The whole path in the form Git takes. Windows puts `\\?\` in front, which Git does not know.
pub fn whole(path: &Path) -> std::io::Result<PathBuf> {
    let path = path.canonicalize()?;
    if !cfg!(windows) {
        return Ok(path);
    }
    let text = path.to_string_lossy().replace('\\', "/");
    Ok(match text.strip_prefix("//?/") {
        Some(share) if share.starts_with("UNC/") => format!("//{}", &share[4..]).into(),
        Some(plain) => plain.into(),
        None => text.into(),
    })
}

fn settings(dir: &Path) -> Vec<(String, String)> {
    let get = |key: &str, more: &[&str]| {
        let mut args = vec!["config"];
        args.extend(more);
        args.extend(["--get", key]);
        repo::line(dir, &args)
            .ok()
            .filter(|value| !value.is_empty() && !value.contains('\n'))
            .map(|value| (key.to_string(), value))
    };
    let switches = SWITCHES.iter().filter_map(|key| get(key, &["--type=bool"]));
    let choices = CHOICES.iter().filter_map(|(key, allowed)| {
        get(key, &[]).filter(|(_, value)| allowed.contains(&value.as_str()))
    });
    let files = FILES.iter().filter_map(|key| {
        get(key, &["--type=path"]).filter(|(_, value)| Path::new(value).is_absolute())
    });
    let words = WORDS.iter().filter_map(|key| get(key, &[]));
    switches.chain(choices).chain(files).chain(words).collect()
}

fn text_at(path: &Path) -> AppResult<Option<String>> {
    match std::fs::read_to_string(path) {
        Ok(text) => Ok(Some(text)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

impl Record {
    fn read(begun: &Begun, now: i64) -> AppResult<Self> {
        let worktree = whole(begun.worktree)?;
        let git_dir = whole(&repo::git_dir(&worktree)?)?;
        let shared = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
        let common_dir = whole(Path::new(&repo::line(&worktree, &shared)?))?;
        let refs = repo::run(
            &worktree,
            &["for-each-ref", "--format=%(objectname) %(refname)"],
        )?;
        let refs: Vec<(&str, &str)> = refs
            .lines()
            .filter_map(|line| line.split_once(' '))
            .filter(|(_, name)| !name.starts_with("refs/mood"))
            .collect();
        let branches = refs
            .iter()
            .filter_map(|(_, name)| name.strip_prefix("refs/heads/"))
            .filter(|name| *name != begun.branch)
            .map(str::to_string)
            .collect();
        let mut tips: Vec<String> = refs.iter().map(|(id, _)| (*id).to_string()).collect();
        tips.sort();
        tips.dedup();
        let folder = whole(begun.folder)?;
        let copied = begun
            .copied
            .iter()
            .filter_map(|path| {
                let whole = folder.join(path);
                let inside = whole.strip_prefix(&worktree).ok()?;
                Some(inside.to_string_lossy().replace('\\', "/"))
            })
            .collect();
        Ok(Self {
            project: whole(begun.project)?,
            branch: begun.branch.to_string(),
            start: begun.start.to_string(),
            began_at: now,
            branches,
            tips,
            shallow: text_at(&common_dir.join("shallow"))?,
            excludes: text_at(&common_dir.join("info/exclude"))?,
            attributes: text_at(&common_dir.join("info/attributes"))?,
            copied,
            settings: settings(&worktree),
            worktree,
            git_dir,
            common_dir,
        })
    }

    pub fn setting(&self, key: &str) -> Option<&str> {
        self.settings
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.as_str())
    }
}

fn path_of(data: &Path, worktree: &Path) -> PathBuf {
    let hash = Sha256::digest(worktree.to_string_lossy().as_bytes());
    let name: String = hash[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    data.join(FOLDER).join(format!("{name}.json"))
}

fn drop_old(data: &Path) {
    let Ok(entries) = std::fs::read_dir(data.join(FOLDER)) else {
        return;
    };
    for path in entries.flatten().map(|entry| entry.path()) {
        let record = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Record>(&bytes).ok());
        if record.is_none_or(|record| !record.worktree.is_dir()) {
            let _ = std::fs::remove_file(path);
        }
    }
}

pub fn begin(data: &Path, begun: &Begun, now: i64) -> AppResult<()> {
    drop_old(data);
    let record = Record::read(begun, now)?;
    std::fs::create_dir_all(data.join(FOLDER))?;
    write_atomic(
        &path_of(data, &record.worktree),
        &serde_json::to_vec(&record)?,
    )
}

pub fn load(data: &Path, worktree: &Path) -> AppResult<Option<Record>> {
    let gone = |_| AppError::msg("The worktree of this run is gone");
    let worktree = whole(worktree).map_err(gone)?;
    match std::fs::read(path_of(data, &worktree)) {
        Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}
