use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::changes::{ENTRIES_MAX, FILE_MAX_BYTES, is_under, join};
use super::folder::{Folder, Kind};
use super::git::users_ignore_file;
use super::object::{Format, Mode, with_unix_lines};
use crate::error::{AppError, AppResult};
use crate::user_plugins::is_git_name;
use crate::workspace::fs::write_atomic;

const FOLDER: &str = "bot-runs";
const NOTE_MAX_BYTES: u64 = 64 * 1024;
pub const RULES_MAX_BYTES: u64 = 1024 * 1024;
pub const DEPTH_MAX: usize = 64;

// A file as the checkout wrote it, by the name Git would give its content.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Was {
    pub mode: Mode,
    pub size: u64,
    pub id: String,
    // The same without Windows line ends, when it has any: Git may have put them in.
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub unix: Option<String>,
}

// What was so before the agent began. It can write to the worktree and to the project's Git folder, so at the end of the
// run this is what the files are compared with.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub project: PathBuf,
    pub worktree: PathBuf,
    pub identity: String,
    pub git_dir: PathBuf,
    pub common_dir: PathBuf,
    pub branch: String,
    pub start: String,
    // Ignored files of the owner that were copied into the worktree.
    pub copied: Vec<String>,
    pub files: BTreeMap<String, Was>,
    // The text of each `.gitignore`, by its folder.
    pub rules: BTreeMap<String, String>,
    // The project's own list of ignored files, then the user's.
    pub ignored: Vec<String>,
}

pub struct Begun<'a> {
    pub project: &'a Path,
    pub worktree: &'a Path,
    pub folder: &'a Path,
    pub branch: &'a str,
    pub start: &'a str,
    pub copied: &'a [String],
}

fn slashes(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

fn text_in(folder: &Folder, name: &str) -> Option<String> {
    let bytes = folder.file(name).ok()?.read(NOTE_MAX_BYTES).ok()?;
    String::from_utf8(bytes).ok()
}

fn text_at(path: &Path) -> Option<String> {
    text_in(
        &Folder::open(path.parent()?).ok()?,
        path.file_name()?.to_str()?,
    )
}

impl Record {
    fn read(begun: &Begun) -> AppResult<Self> {
        let lost = || AppError::msg("The Git folder of the worktree could not be found");
        let worktree = begun.worktree.canonicalize()?;
        let top = Folder::open(&worktree)?;
        let link = text_in(&top, ".git").ok_or_else(lost)?;
        let link = link.strip_prefix("gitdir: ").ok_or_else(lost)?;
        let git_dir = worktree.join(link.trim_end()).canonicalize()?;
        let common = text_at(&git_dir.join("commondir")).ok_or_else(lost)?;
        let common_dir = git_dir.join(common.trim_end()).canonicalize()?;
        let folder = begun.folder.canonicalize()?;
        let copied = begun
            .copied
            .iter()
            .filter_map(|path| Some(slashes(folder.join(path).strip_prefix(&worktree).ok()?)))
            .collect();
        let users = users_ignore_file().and_then(|path| std::fs::read_to_string(path).ok());
        let ignored = [text_at(&common_dir.join("info/exclude")), users];
        let mut record = Self {
            project: begun.project.canonicalize()?,
            identity: top.identity()?,
            branch: begun.branch.to_string(),
            start: begun.start.to_string(),
            copied,
            files: BTreeMap::new(),
            rules: BTreeMap::new(),
            ignored: ignored.into_iter().flatten().collect(),
            worktree,
            git_dir,
            common_dir,
        };
        let format = record.format()?;
        let mut left = ENTRIES_MAX;
        record.note(&top, "", format, DEPTH_MAX, &mut left)?;
        Ok(record)
    }

    pub fn format(&self) -> AppResult<Format> {
        Format::of(&self.start).ok_or_else(|| AppError::msg("The start of the run is not a commit"))
    }

    pub fn is_copied(&self, path: &str) -> bool {
        self.copied.iter().any(|copied| is_under(path, copied))
    }

    fn note(
        &mut self,
        folder: &Folder,
        at: &str,
        format: Format,
        depth: usize,
        left: &mut usize,
    ) -> AppResult<()> {
        let entries = folder.entries(*left)?;
        *left -= entries.len();
        for entry in entries {
            let path = join(at, &entry.name);
            if is_git_name(&entry.name) || self.is_copied(&path) {
                continue;
            }
            let was = match entry.kind {
                Kind::Folder if depth > 0 => {
                    self.note(&folder.folder(&entry.name)?, &path, format, depth - 1, left)?;
                    continue;
                }
                Kind::Folder => return Err(AppError::msg("Its folders are nested too deep")),
                Kind::Other => continue,
                Kind::Link => {
                    let target = folder.link(&entry.name)?;
                    Was {
                        mode: Mode::Link,
                        size: target.len() as u64,
                        id: format.id(target.as_bytes()),
                        unix: None,
                    }
                }
                Kind::File => {
                    let file = folder.file(&entry.name)?;
                    let (size, is_runnable) = (file.size, file.is_runnable);
                    let (id, unix) = if size > FILE_MAX_BYTES {
                        (format.id_of_large(file.file, size)?, None)
                    } else {
                        let bytes = file.read(FILE_MAX_BYTES)?;
                        if entry.name == ".gitignore" {
                            let text = String::from_utf8_lossy(&bytes).into_owned();
                            self.rules.insert(at.to_string(), text);
                        }
                        let unix = with_unix_lines(&bytes).map(|bytes| format.id(&bytes));
                        (format.id(&bytes), unix)
                    };
                    Was {
                        mode: if is_runnable {
                            Mode::Runnable
                        } else {
                            Mode::Plain
                        },
                        size,
                        id,
                        unix,
                    }
                }
            };
            self.files.insert(path, was);
        }
        Ok(())
    }

    // The branch checked out in the worktree when it is not the run's own. The note can be forged, so this only ever
    // holds work back.
    pub fn other_branch(&self) -> Option<String> {
        let head = text_at(&self.git_dir.join("HEAD")).unwrap_or_default();
        let head = head.trim_end();
        let name = head.strip_prefix("ref: refs/heads/").unwrap_or(head);
        // Git's newer kind of store for branches writes ".invalid" here.
        (name != self.branch && name != ".invalid").then(|| name.to_string())
    }

    pub fn has_commits(&self) -> bool {
        text_at(&self.common_dir.join("refs/heads").join(&self.branch))
            .is_some_and(|tip| tip.trim_end() != self.start)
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
    #[derive(Deserialize)]
    struct Place {
        worktree: PathBuf,
    }
    let Ok(entries) = std::fs::read_dir(data.join(FOLDER)) else {
        return;
    };
    for path in entries.flatten().map(|entry| entry.path()) {
        let place = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Place>(&bytes).ok());
        if place.is_none_or(|place| !place.worktree.is_dir()) {
            let _ = std::fs::remove_file(path);
        }
    }
}

pub fn begin(data: &Path, begun: &Begun) -> AppResult<()> {
    drop_old(data);
    let record = Record::read(begun)?;
    std::fs::create_dir_all(data.join(FOLDER))?;
    write_atomic(
        &path_of(data, &record.worktree),
        &serde_json::to_vec(&record)?,
    )
}

pub fn load(data: &Path, worktree: &Path) -> AppResult<Option<Record>> {
    let worktree = worktree
        .canonicalize()
        .map_err(|_| AppError::msg("The worktree of this run is gone"))?;
    match std::fs::read(path_of(data, &worktree)) {
        Ok(bytes) => Ok(Some(serde_json::from_slice(&bytes)?)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}
