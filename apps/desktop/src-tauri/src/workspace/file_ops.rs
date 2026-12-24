use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::workspace::edits::{
    LeftFile, MAX_EDIT_BYTES, Refusal, check_place, is_in_git, is_writable,
};
use crate::workspace::fs::{MovedPath, is_same_file, normalize};
use crate::workspace::text::{
    Encoding, Expected, Format, LineEnding, LocalPlace, Unreadable, WriteOutcome,
    decode_characters, encode, version_of, write_with,
};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum FileOp {
    Create { path: String, text: String },
    Move { from: String, to: String },
    Delete { path: String, version: String },
}

// What takes a step back. `dirs` are the folders the step had to make, the outermost first.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum DoneOp {
    Create {
        path: String,
        version: String,
        dirs: Vec<PathBuf>,
    },
    Move {
        from: String,
        to: String,
        dirs: Vec<PathBuf>,
    },
    Delete {
        path: String,
        version: String,
        encoding: Encoding,
        // With the line breaks it had, so it comes back byte for byte.
        text: String,
        mode: Option<u32>,
    },
}

const RAW: LineEnding = LineEnding::Lf;

fn exists(path: &Path) -> bool {
    path.symlink_metadata().is_ok()
}

// `root` must be canonical. The place may not be there yet, so the nearest folder that is decides.
pub fn check_new_place(root: &Path, path: &Path) -> Result<(), Refusal> {
    if !path.is_absolute() || normalize(path) != path {
        return Err(Refusal::Outside);
    }
    let there = path
        .ancestors()
        .skip(1)
        .find(|folder| exists(folder))
        .ok_or(Refusal::Outside)?;
    let real = there.canonicalize().map_err(|_| Refusal::Missing)?;
    if !real.is_dir() {
        return Err(Refusal::Invalid);
    }
    let inside = real.strip_prefix(root).map_err(|_| Refusal::Outside)?;
    let rest = path.strip_prefix(there).map_err(|_| Refusal::Outside)?;
    if is_in_git(inside) || is_in_git(rest) {
        return Err(Refusal::Git);
    }
    if !is_writable(&real) {
        return Err(Refusal::ReadOnly);
    }
    Ok(())
}

fn check_free(root: &Path, path: &Path) -> Result<(), Refusal> {
    check_new_place(root, path)?;
    if exists(path) {
        return Err(Refusal::Exists);
    }
    Ok(())
}

fn check_move(root: &Path, from: &Path, to: &Path) -> Result<(), Refusal> {
    check_new_place(root, from)?;
    check_new_place(root, to)?;
    if !exists(from) {
        return Err(Refusal::Missing);
    }
    let is_root = from
        .canonicalize()
        .is_ok_and(|real| root.starts_with(&real));
    if is_root || to.starts_with(from) {
        return Err(Refusal::Invalid);
    }
    // A change of case only finds the item itself under the new name on macOS.
    if exists(to) && !is_same_file(from, to) {
        return Err(Refusal::Exists);
    }
    Ok(())
}

fn read_deleted(root: &Path, path: &Path, version: &str) -> Result<(Encoding, String), Refusal> {
    let real = check_place(root, path)?;
    let meta = path.symlink_metadata().map_err(Unreadable::from)?;
    // A link would come back as a file of its own.
    if !meta.is_file() {
        return Err(Refusal::Invalid);
    }
    if meta.len() > MAX_EDIT_BYTES {
        return Err(Refusal::TooLarge);
    }
    let bytes = crate::system::guarded::read(real).map_err(Unreadable::from)?;
    if version_of(&bytes) != version {
        return Err(Refusal::Changed);
    }
    let (text, encoding) = decode_characters(&bytes)?;
    Ok((encoding, text))
}

fn missing_dirs(path: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = path
        .ancestors()
        .skip(1)
        .take_while(|folder| !exists(folder))
        .map(Path::to_path_buf)
        .collect();
    dirs.reverse();
    dirs
}

#[cfg(unix)]
fn mode_of(path: &Path) -> Option<u32> {
    use std::os::unix::fs::PermissionsExt;
    Some(path.metadata().ok()?.permissions().mode())
}

#[cfg(not(unix))]
fn mode_of(_path: &Path) -> Option<u32> {
    None
}

#[cfg(unix)]
fn set_mode(path: &Path, mode: Option<u32>) {
    use std::os::unix::fs::PermissionsExt;
    if let Some(mode) = mode {
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode));
    }
}

#[cfg(not(unix))]
fn set_mode(_path: &Path, _mode: Option<u32>) {}

fn check(root: &Path, op: &FileOp, texts: &HashMap<String, String>) -> Result<DoneOp, Refusal> {
    match op {
        FileOp::Create { path, text } => {
            let place = Path::new(path);
            check_free(root, place)?;
            Ok(DoneOp::Create {
                path: path.clone(),
                version: version_of(text.as_bytes()),
                dirs: missing_dirs(place),
            })
        }
        FileOp::Move { from, to } => {
            check_move(root, Path::new(from), Path::new(to))?;
            Ok(DoneOp::Move {
                from: from.clone(),
                to: to.clone(),
                dirs: missing_dirs(Path::new(to)),
            })
        }
        FileOp::Delete { path, version } => {
            if texts.contains_key(path) {
                return Err(Refusal::Unsaved);
            }
            let place = Path::new(path);
            check_new_place(root, place)?;
            let (encoding, text) = read_deleted(root, place, version)?;
            Ok(DoneOp::Delete {
                path: path.clone(),
                version: version.clone(),
                encoding,
                text,
                mode: mode_of(place),
            })
        }
    }
}

pub fn place_of(op: &FileOp) -> &str {
    match op {
        FileOp::Create { path, .. } | FileOp::Delete { path, .. } => path,
        FileOp::Move { from, .. } => from,
    }
}

// Where an item is or would be, without the links on the way to it.
pub fn real_place(path: &Path) -> Option<PathBuf> {
    let there = path.ancestors().skip(1).find(|folder| exists(folder))?;
    let rest = path.strip_prefix(there).ok()?;
    Some(there.canonicalize().ok()?.join(rest))
}

// One name for one place, for comparing only: this disk may not tell cases apart.
pub fn spot(path: &Path) -> PathBuf {
    let place = real_place(path).unwrap_or_else(|| path.to_path_buf());
    PathBuf::from(place.to_string_lossy().to_lowercase())
}

pub fn places_of(op: &FileOp) -> Vec<&Path> {
    match op {
        FileOp::Create { path, .. } | FileOp::Delete { path, .. } => vec![Path::new(path)],
        FileOp::Move { from, to } => vec![Path::new(from), Path::new(to)],
    }
}

// Each step is checked against the disk of before the change. That only holds while none is about a place another one
// makes, moves or deletes.
fn depending(ops: &[FileOp]) -> Vec<LeftFile> {
    let places: Vec<Vec<PathBuf>> = ops
        .iter()
        .map(|op| places_of(op).into_iter().map(spot).collect())
        .collect();
    let mut owners: HashMap<&Path, usize> = HashMap::new();
    let mut depends = vec![false; ops.len()];
    for (at, own) in places.iter().enumerate() {
        for place in own {
            depends[at] |= *owners.entry(place).or_insert(at) != at;
        }
    }
    for (at, own) in places.iter().enumerate() {
        depends[at] |= own
            .iter()
            .flat_map(|place| place.ancestors())
            .any(|folder| owners.get(folder).is_some_and(|other| *other != at));
    }
    let refused = ops.iter().zip(depends).filter(|(_, depends)| *depends);
    refused
        .map(|(op, _)| LeftFile {
            path: place_of(op).to_owned(),
            reason: Refusal::Invalid,
        })
        .collect()
}

// Nothing is changed here, so a step that cannot be done stops the whole change before it starts.
pub fn plan_ops(
    root: &Path,
    ops: &[FileOp],
    texts: &HashMap<String, String>,
) -> Result<Vec<DoneOp>, Vec<LeftFile>> {
    let mut left = depending(ops);
    if !left.is_empty() {
        return Err(left);
    }
    let mut planned = Vec::new();
    for op in ops {
        match check(root, op, texts) {
            Ok(done) => planned.push(done),
            Err(reason) => left.push(LeftFile {
                path: place_of(op).to_owned(),
                reason,
            }),
        }
    }
    if left.is_empty() {
        Ok(planned)
    } else {
        Err(left)
    }
}

fn failed(error: &std::io::Error) -> Refusal {
    Refusal::Failed {
        message: error.to_string(),
    }
}

fn write_new(path: &Path, bytes: Vec<u8>) -> Result<(), Refusal> {
    let place = LocalPlace::new(path.to_path_buf()).map_err(|error| failed(&error))?;
    match write_with(&place, &Expected::Missing, |_| bytes) {
        Ok(WriteOutcome::Written { .. }) => Ok(()),
        Ok(WriteOutcome::Changed) => Err(Refusal::Exists),
        Err(error) => Err(failed(&error)),
    }
}

fn move_to(from: &Path, to: &Path) -> Result<(), Refusal> {
    crate::system::guarded::refuse_move(from).map_err(|error| failed(&error))?;
    if let Some(folder) = to.parent() {
        std::fs::create_dir_all(folder).map_err(|error| failed(&error))?;
    }
    std::fs::rename(from, to).map_err(|error| failed(&error))
}

pub fn run_op(root: &Path, op: &FileOp) -> Result<(), Refusal> {
    match op {
        FileOp::Create { path, text } => {
            check_free(root, Path::new(path))?;
            write_new(Path::new(path), text.as_bytes().to_vec())
        }
        FileOp::Move { from, to } => {
            let (from, to) = (Path::new(from), Path::new(to));
            check_move(root, from, to)?;
            move_to(from, to)
        }
        FileOp::Delete { path, version } => {
            let path = Path::new(path);
            read_deleted(root, path, version)?;
            std::fs::remove_file(path).map_err(|error| failed(&error))
        }
    }
}

fn remove_dirs(dirs: &[PathBuf]) {
    for dir in dirs.iter().rev() {
        // One that holds something by now stays.
        let _ = std::fs::remove_dir(dir);
    }
}

pub fn undo_op(root: &Path, op: &DoneOp) -> Result<(), Refusal> {
    match op {
        DoneOp::Create {
            path,
            version,
            dirs,
        } => {
            let path = Path::new(path);
            if exists(path) {
                let real = check_place(root, path)?;
                let bytes = crate::system::guarded::read(real).map_err(Unreadable::from)?;
                if version_of(&bytes) != *version {
                    return Err(Refusal::Changed);
                }
                std::fs::remove_file(path).map_err(|error| failed(&error))?;
            }
            remove_dirs(dirs);
        }
        DoneOp::Move { from, to, dirs } => {
            let (from, to) = (Path::new(from), Path::new(to));
            // Stopped before its turn, or moved back by hand.
            if !exists(to) && exists(from) {
                return Ok(());
            }
            check_move(root, to, from)?;
            move_to(to, from)?;
            remove_dirs(dirs);
        }
        DoneOp::Delete {
            path,
            version,
            encoding,
            text,
            mode,
        } => {
            let path = Path::new(path);
            if exists(path) {
                let is_back = crate::system::guarded::read(path)
                    .is_ok_and(|now| version_of(&now) == *version);
                return if is_back {
                    Ok(())
                } else {
                    Err(Refusal::Exists)
                };
            }
            check_new_place(root, path)?;
            let format = Format {
                encoding: *encoding,
                line_ending: RAW,
            };
            write_new(path, encode(text, format, None))?;
            set_mode(path, *mode);
        }
    }
    Ok(())
}

impl DoneOp {
    pub fn path(&self) -> &str {
        match self {
            Self::Create { path, .. } | Self::Delete { path, .. } => path,
            Self::Move { from, .. } => from,
        }
    }

    pub fn moved_back(&self) -> Option<MovedPath> {
        match self {
            Self::Move { from, to, .. } => Some(MovedPath {
                from: to.clone(),
                to: from.clone(),
            }),
            _ => None,
        }
    }
}

pub fn path_after(path: &str, MovedPath { from, to }: &MovedPath) -> Option<String> {
    let rest = path.strip_prefix(from.as_str())?;
    (rest.is_empty() || rest.starts_with('/')).then(|| format!("{to}{rest}"))
}
