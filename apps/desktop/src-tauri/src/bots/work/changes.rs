use std::collections::{BTreeMap, HashSet};
use std::io::ErrorKind;

use super::folder::{Entry, Folder, Kind, Opened};
use super::ignored::{RULES_MAX_BYTES, Rules};
use super::object::{Format, Mode};
use super::record::{DEPTH_MAX, Record, Was};
use super::rules::{Hold, Settled, Stop, hold};
use crate::error::AppError;
use crate::user_plugins::is_git_name;

pub const ENTRIES_MAX: usize = 500_000;
pub const FILES_MAX: usize = 1_000;
pub const FILE_MAX_BYTES: u64 = 10 * 1024 * 1024;
const ALL_MAX_BYTES: u64 = 50 * 1024 * 1024;
const LEFT_OUT_MAX: usize = 20;

pub fn join(folder: &str, name: &str) -> String {
    if folder.is_empty() {
        name.to_string()
    } else {
        format!("{folder}/{name}")
    }
}

pub fn is_under(path: &str, folder: &str) -> bool {
    path.strip_prefix(folder)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

#[derive(Clone, Debug, PartialEq)]
pub struct Put {
    pub mode: Mode,
    pub bytes: Vec<u8>,
}

// What the worktree holds now that it did not hold when the run began. Each file was read once: what is checked and
// published later are these bytes, whatever happens to the file.
#[derive(Debug, Default)]
pub struct Look {
    // None: the file is gone.
    pub changes: BTreeMap<String, Option<Put>>,
    // Folders that are Git repositories of their own.
    pub nested: Vec<String>,
    pub left_out: Vec<String>,
}

impl Look {
    pub fn leave_out(&mut self, path: &str) {
        if self.left_out.len() < LEFT_OUT_MAX {
            self.left_out.push(path.to_string());
        }
    }
}

struct Looking<'a> {
    record: &'a Record,
    format: Format,
    // Folders that held a file when the run began.
    folders: HashSet<&'a str>,
    was_ignored: Rules,
    is_ignored: Rules,
    seen: HashSet<String>,
    entries_left: usize,
    bytes_left: u64,
    look: Look,
}

#[derive(Clone, Copy, Default)]
struct Ignored {
    before: bool,
    now: bool,
}

fn not_plain<T>(path: &str) -> Settled<T> {
    hold(Hold::NotPlain { file: path.into() })
}

impl Looking<'_> {
    fn list(&mut self, folder: &Folder) -> Settled<Vec<Entry>> {
        let entries = folder
            .entries(self.entries_left)
            .map_err(|error| match error.kind() {
                ErrorKind::FileTooLarge => Stop::Hold(Hold::TooMany { limit: FILES_MAX }),
                _ => Stop::Error(error.into()),
            })?;
        self.entries_left -= entries.len();
        Ok(entries)
    }

    fn put(&mut self, path: String, put: Option<Put>) -> Settled<()> {
        let size = put.as_ref().map_or(0, |put| put.bytes.len() as u64);
        if self.look.changes.len() == FILES_MAX {
            return hold(Hold::TooMany { limit: FILES_MAX });
        }
        self.bytes_left = match self.bytes_left.checked_sub(size) {
            Some(left) => left,
            None => return hold(Hold::TooLarge { file: path }),
        };
        self.look.changes.insert(path, put);
        Ok(())
    }

    fn read(&self, path: &str, opened: Opened) -> Settled<Put> {
        let is_runnable = opened.is_runnable;
        let bytes = opened.read(FILE_MAX_BYTES)?;
        if bytes.len() as u64 > FILE_MAX_BYTES {
            return hold(Hold::TooLarge { file: path.into() });
        }
        Ok(Put {
            mode: if is_runnable {
                Mode::Runnable
            } else {
                Mode::Plain
            },
            bytes,
        })
    }

    fn known(&mut self, folder: &Folder, entry: &Entry, path: String, was: &Was) -> Settled<()> {
        let put = match entry.kind {
            Kind::Link => Put {
                mode: Mode::Link,
                bytes: folder.link(&entry.name)?.into_bytes(),
            },
            Kind::File => {
                let opened = folder.file(&entry.name)?;
                if opened.size == was.size && opened.size > FILE_MAX_BYTES {
                    let id = self.format.id_of_large(opened.file, opened.size)?;
                    if id == was.id {
                        return Ok(());
                    }
                    return hold(Hold::TooLarge { file: path });
                }
                let is_shared = opened.is_shared;
                let put = self.read(&path, opened)?;
                if is_shared && self.format.id(&put.bytes) != was.id {
                    return not_plain(&path);
                }
                put
            }
            Kind::Folder | Kind::Other => return not_plain(&path),
        };
        if put.mode == was.mode && self.format.id(&put.bytes) == was.id {
            return Ok(());
        }
        self.put(path, Some(put))
    }

    fn new_file(
        &mut self,
        folder: &Folder,
        entry: &Entry,
        path: String,
        ignored: Ignored,
    ) -> Settled<()> {
        if ignored.now || ignored.before {
            if !ignored.now {
                self.look.leave_out(&path);
            }
            return Ok(());
        }
        let put = match entry.kind {
            Kind::Link => Put {
                mode: Mode::Link,
                bytes: folder.link(&entry.name)?.into_bytes(),
            },
            Kind::File => {
                let opened = folder.file(&entry.name)?;
                if opened.is_shared {
                    return not_plain(&path);
                }
                self.read(&path, opened)?
            }
            Kind::Folder | Kind::Other => {
                self.look.leave_out(&path);
                return Ok(());
            }
        };
        self.put(path, Some(put))
    }

    fn walk(&mut self, folder: &Folder, at: &str, above: Ignored, depth: usize) -> Settled<()> {
        let entries = self.list(folder)?;
        if !at.is_empty() && entries.iter().any(|entry| is_git_name(&entry.name)) {
            if !above.now || self.folders.contains(at) {
                self.look.nested.push(at.to_string());
            }
            return Ok(());
        }
        if entries
            .iter()
            .any(|entry| entry.name == ".gitignore" && entry.kind == Kind::File)
        {
            let text = folder.file(".gitignore")?.read(RULES_MAX_BYTES as u64)?;
            self.is_ignored.add(at, &String::from_utf8_lossy(&text))?;
        }
        for entry in entries {
            let path = join(at, &entry.name);
            if is_git_name(&entry.name) || self.record.is_copied(&path) {
                continue;
            }
            let is_folder = entry.kind == Kind::Folder;
            let ignored = Ignored {
                before: above.before || self.was_ignored.ignores(&path, is_folder),
                now: above.now || self.is_ignored.ignores(&path, is_folder),
            };
            if is_folder {
                if ignored.now && !self.folders.contains(path.as_str()) {
                    continue;
                }
                if depth == 0 {
                    return Err(AppError::msg("The folders are nested too deep").into());
                }
                self.walk(&folder.folder(&entry.name)?, &path, ignored, depth - 1)?;
                continue;
            }
            let record = self.record;
            match record.files.get(&path) {
                Some(was) => {
                    self.seen.insert(path.clone());
                    self.known(folder, &entry, path, was)?;
                }
                None => self.new_file(folder, &entry, path, ignored)?,
            }
        }
        Ok(())
    }
}

pub fn look(record: &Record, format: Format) -> Settled<Look> {
    let top = Folder::open(&record.worktree)?;
    if top.identity()? != record.identity {
        return hold(Hold::NoRecord);
    }
    let mut was_ignored = Rules::new(&record.ignored)?;
    for (folder, text) in &record.rules {
        was_ignored.add(folder, text)?;
    }
    let folders = record
        .files
        .keys()
        .flat_map(|path| path.match_indices('/').map(|(at, _)| &path[..at]))
        .collect();
    let mut looking = Looking {
        record,
        format,
        folders,
        was_ignored,
        is_ignored: Rules::new(&record.ignored)?,
        seen: HashSet::new(),
        entries_left: ENTRIES_MAX,
        bytes_left: ALL_MAX_BYTES,
        look: Look::default(),
    };
    looking.walk(&top, "", Ignored::default(), DEPTH_MAX)?;
    for path in record.files.keys() {
        if !looking.seen.contains(path) {
            looking.put(path.clone(), None)?;
        }
    }
    // A worktree deleted during the walk reads as one whose files the run deleted.
    if Folder::open(&record.worktree)?.identity()? != record.identity {
        return hold(Hold::NoRecord);
    }
    Ok(looking.look)
}
