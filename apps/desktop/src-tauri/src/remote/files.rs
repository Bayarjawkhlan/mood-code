use std::fs::{File, OpenOptions};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use mood_protocol::commands::{MAX_FILE_READ_BYTES, MAX_FILE_WRITE_BYTES};
use mood_protocol::previews::{DatabaseQuery, MAX_FILE_PIECE_BYTES};
use mood_protocol::projects::FolderView;
use mood_protocol::views::{FileEntry, FileKind};
use mood_protocol::{
    CommandResult, ErrorCode, FileExpected, FileMove, FileTransferMode, ProtocolError,
};

use crate::error::AppError;
use crate::system::guarded;
use crate::workspace::fs::{self as local, Transfer};
use crate::workspace::preview_database;
#[cfg(unix)]
use crate::workspace::text::Place;
use crate::workspace::text::{self, Encoding, Expected, Format, LineEnding, WriteOutcome};

// Keeps a listing of a huge folder (node_modules) well under the frame limit.
const MAX_ENTRIES: usize = 5_000;
// Git and most editors call a file binary when its start holds a NUL byte.
const BINARY_SNIFF_BYTES: usize = 8 * 1024;
// JSON writes a control character as six bytes, so 1 MiB of them would not fit in a 4 MiB frame.
const MAX_TEXT_JSON_BYTES: usize = 2 * 1024 * 1024;

type FileResult = Result<CommandResult, ProtocolError>;

fn forbidden() -> ProtocolError {
    ProtocolError::new(
        ErrorCode::ForbiddenPath,
        "That path is outside the project.",
    )
}

fn not_found() -> ProtocolError {
    ProtocolError::new(ErrorCode::NotFound, "That file or folder does not exist.")
}

fn not_a_file() -> ProtocolError {
    ProtocolError::new(ErrorCode::BadRequest, "That path is not a file.")
}

fn io_error(error: &std::io::Error) -> ProtocolError {
    match error.kind() {
        std::io::ErrorKind::NotFound => not_found(),
        _ => ProtocolError::new(
            ErrorCode::Internal,
            "The computer could not read that path.",
        ),
    }
}

// Lexical first, so a path that names something outside the root fails the same way whether it exists or not.
fn relative(path: &str) -> Result<PathBuf, ProtocolError> {
    let mut clean = PathBuf::new();
    for component in Path::new(path).components() {
        match component {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir => {
                if !clean.pop() {
                    return Err(forbidden());
                }
            }
            Component::RootDir | Component::Prefix(_) => return Err(forbidden()),
        }
    }
    Ok(clean)
}

// Canonicalizing follows every symlink, so a link inside the project that points outside it is refused too.
struct Resolved {
    root: PathBuf,
    target: PathBuf,
    shown: String,
}

fn resolve(root: &Path, path: &str) -> Result<Resolved, ProtocolError> {
    let root = root.canonicalize().map_err(|error| io_error(&error))?;
    let clean = relative(path)?;
    let target = root
        .join(&clean)
        .canonicalize()
        .map_err(|error| io_error(&error))?;
    if !target.starts_with(&root) {
        return Err(forbidden());
    }
    let shown = clean.to_string_lossy().replace('\\', "/");
    Ok(Resolved {
        root,
        target,
        shown,
    })
}

// The path was checked before the open, so a symlink or FIFO swapped in since is caught here: no final symlink, no
// blocking open, a regular file only, and where the OS can say, a handle that still sits inside the root.
fn open_inside(root: &Path, target: &Path) -> Result<File, ProtocolError> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(target).map_err(|error| {
        #[cfg(unix)]
        if error.raw_os_error() == Some(libc::ELOOP) {
            return forbidden();
        }
        io_error(&error)
    })?;
    if !file.metadata().map_err(|error| io_error(&error))?.is_file() {
        return Err(not_a_file());
    }
    if opened_path(&file).is_some_and(|real| !real.starts_with(root))
        || guarded::refuse_open_key(target, &file).is_err()
    {
        return Err(forbidden());
    }
    Ok(file)
}

#[cfg(target_os = "macos")]
fn opened_path(file: &File) -> Option<PathBuf> {
    use std::os::fd::AsRawFd;
    use std::os::unix::ffi::OsStrExt;
    let mut buffer = vec![0u8; libc::PATH_MAX as usize];
    // SAFETY: F_GETPATH writes a NUL-terminated path of at most PATH_MAX bytes into the buffer.
    let result = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, buffer.as_mut_ptr()) };
    if result == -1 {
        return None;
    }
    let end = buffer.iter().position(|byte| *byte == 0)?;
    Some(PathBuf::from(std::ffi::OsStr::from_bytes(&buffer[..end])))
}

#[cfg(target_os = "linux")]
fn opened_path(file: &File) -> Option<PathBuf> {
    use std::os::fd::AsRawFd;
    std::fs::read_link(format!("/proc/self/fd/{}", file.as_raw_fd())).ok()
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn opened_path(_file: &File) -> Option<PathBuf> {
    None
}

fn entry(entry: &std::fs::DirEntry) -> Option<FileEntry> {
    let metadata = entry.path().symlink_metadata().ok()?;
    let kind = if metadata.is_symlink() {
        FileKind::Symlink
    } else if metadata.is_dir() {
        FileKind::Directory
    } else if metadata.is_file() {
        FileKind::File
    } else {
        return None;
    };
    Some(FileEntry {
        name: entry.file_name().to_string_lossy().into_owned(),
        kind,
        size: (kind == FileKind::File).then_some(metadata.len()),
    })
}

pub fn list(root: &Path, path: &str) -> FileResult {
    let Resolved { target, shown, .. } = resolve(root, path)?;
    if !target.is_dir() {
        return Err(ProtocolError::new(
            ErrorCode::BadRequest,
            "That path is not a folder.",
        ));
    }
    let mut entries: Vec<FileEntry> = std::fs::read_dir(&target)
        .map_err(|error| io_error(&error))?
        .filter_map(|item| item.ok().as_ref().and_then(entry))
        .collect();
    entries.sort_by(|a, b| {
        (a.kind != FileKind::Directory)
            .cmp(&(b.kind != FileKind::Directory))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    entries.truncate(MAX_ENTRIES);
    Ok(CommandResult::FileList {
        path: shown,
        entries,
    })
}

// Drops a character the cap cut in half, so a truncated read is still valid text.
fn utf8_prefix(bytes: &[u8]) -> Option<&str> {
    match std::str::from_utf8(bytes) {
        Ok(text) => Some(text),
        Err(error) if error.error_len().is_none() && bytes.len() - error.valid_up_to() < 4 => {
            std::str::from_utf8(&bytes[..error.valid_up_to()]).ok()
        }
        Err(_) => None,
    }
}

// The longest start of the text whose JSON string stays within the budget.
fn fit_json(text: &str, budget: usize) -> &str {
    let mut used = 0;
    for (index, char) in text.char_indices() {
        used += match char {
            '"' | '\\' => 2,
            '\u{0}'..='\u{1f}' => 6,
            _ => char.len_utf8(),
        };
        if used > budget {
            return &text[..index];
        }
    }
    text
}

pub fn read(root: &Path, path: &str, max_bytes: Option<u32>) -> FileResult {
    let Resolved {
        root,
        target,
        shown,
    } = resolve(root, path)?;
    let limit = max_bytes
        .unwrap_or(MAX_FILE_READ_BYTES)
        .min(MAX_FILE_READ_BYTES) as usize;
    let file = open_inside(&root, &target)?;
    let size = file.metadata().map_err(|error| io_error(&error))?.len();
    let mut bytes = Vec::with_capacity(limit.min(usize::try_from(size).unwrap_or(limit)));
    file.take(limit as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| io_error(&error))?;
    let mut truncated = (bytes.len() as u64) < size;
    let sniff = &bytes[..bytes.len().min(BINARY_SNIFF_BYTES)];
    let text = if sniff.contains(&0) {
        None
    } else {
        // Half a character at the end of a whole file is in the file itself, and a save would drop it.
        let text = if truncated {
            utf8_prefix(&bytes)
        } else {
            std::str::from_utf8(&bytes).ok()
        };
        text.map(|text| {
            let fitted = fit_json(text, MAX_TEXT_JSON_BYTES);
            truncated |= fitted.len() < text.len();
            fitted.to_owned()
        })
    };
    Ok(CommandResult::FileRead {
        path: shown,
        binary: text.is_none(),
        version: (text.is_some() && !truncated).then(|| text::version_of(&bytes)),
        text,
        size,
        truncated,
    })
}

pub fn piece(root: &Path, path: &str, offset: u64, max_bytes: Option<u32>) -> FileResult {
    let Resolved {
        root,
        target,
        shown,
    } = resolve(root, path)?;
    let mut file = open_inside(&root, &target)?;
    let metadata = file.metadata().map_err(|error| io_error(&error))?;
    let limit = max_bytes
        .unwrap_or(MAX_FILE_PIECE_BYTES)
        .min(MAX_FILE_PIECE_BYTES);
    let mut bytes = Vec::new();
    file.seek(SeekFrom::Start(offset))
        .and_then(|_| file.take(limit.into()).read_to_end(&mut bytes))
        .map_err(|error| io_error(&error))?;
    let modified_ms = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |since| since.as_millis() as u64);
    Ok(CommandResult::FilePiece {
        path: shown,
        offset,
        size: metadata.len(),
        modified_ms,
        data: STANDARD.encode(&bytes),
    })
}

// SQLite opens the file by its path, so the same checks as for a read come first.
fn database(root: &Path, path: &str) -> Result<PathBuf, ProtocolError> {
    let Resolved { root, target, .. } = resolve(root, path)?;
    open_inside(&root, &target)?;
    Ok(target)
}

fn database_error(error: &AppError) -> ProtocolError {
    ProtocolError::new(ErrorCode::BadRequest, error.to_string())
}

pub fn database_tables(root: &Path, path: &str) -> FileResult {
    preview_database::tables(&database(root, path)?)
        .map(|tables| CommandResult::DatabaseTables { tables })
        .map_err(|error| database_error(&error))
}

pub fn database_rows(root: &Path, path: &str, query: &DatabaseQuery) -> FileResult {
    preview_database::rows(&database(root, path)?, query)
        .map(|page| CommandResult::DatabaseRows { page })
        .map_err(|error| database_error(&error))
}

// The folder must exist inside the root and the file, when it exists, must be a regular file: the rename that makes
// the write atomic would otherwise replace a symlink and write through nothing, or clobber a folder.
pub fn write(
    root: &Path,
    path: &str,
    text: &str,
    expected: Option<FileExpected>,
    keep_line_endings: bool,
) -> FileResult {
    if text.len() > MAX_FILE_WRITE_BYTES {
        return Err(ProtocolError::new(
            ErrorCode::BadRequest,
            "That file is too large to save from another computer.",
        ));
    }
    let root = root.canonicalize().map_err(|error| io_error(&error))?;
    let clean = relative(path)?;
    let name = clean.file_name().ok_or_else(not_a_file)?.to_owned();
    let folder = root
        .join(clean.parent().unwrap_or(Path::new("")))
        .canonicalize()
        .map_err(|error| io_error(&error))?;
    if !folder.starts_with(&root) {
        return Err(forbidden());
    }
    let expected = match expected {
        None => Expected::Any,
        Some(FileExpected::Missing) => Expected::Missing,
        Some(FileExpected::Version { version }) => Expected::Version { version },
    };
    let mut size = 0;
    let outcome = write_inside(&root, &folder, &name, &expected, |on_disk| {
        let bytes = if keep_line_endings {
            with_disk_format(text, on_disk)
        } else {
            text.as_bytes().to_vec()
        };
        size = bytes.len() as u64;
        bytes
    })?;
    let (version, changed) = match outcome {
        WriteOutcome::Written { version } => (Some(version), None),
        WriteOutcome::Changed => (None, Some(true)),
    };
    Ok(CommandResult::FileWrite {
        path: clean.to_string_lossy().replace('\\', "/"),
        size,
        version,
        changed,
    })
}

fn with_disk_format(text: &str, on_disk: Option<&[u8]>) -> Vec<u8> {
    let encoding = on_disk
        .and_then(|bytes| text::decode(bytes).ok())
        .map_or(Encoding::Utf8, |(_, format)| format.encoding);
    let format = Format {
        encoding,
        line_ending: LineEnding::Mixed,
    };
    text::encode(text, format, on_disk)
}

fn not_saved() -> ProtocolError {
    ProtocolError::new(
        ErrorCode::Internal,
        "The computer could not save that file.",
    )
}

fn write_error(error: &std::io::Error) -> ProtocolError {
    match error.kind() {
        std::io::ErrorKind::PermissionDenied => ProtocolError::new(
            ErrorCode::BadRequest,
            "That file is read-only on the other computer.",
        ),
        _ => not_saved(),
    }
}

// Every step after the folder opens goes through its descriptor, so swapping a folder above it for a symlink between
// the check and the rename cannot move the write out of the root.
#[cfg(unix)]
struct FolderPlace {
    dir: File,
    name: std::ffi::CString,
    temp: std::ffi::CString,
}

#[cfg(unix)]
impl FolderPlace {
    fn open_name(&self, name: &std::ffi::CStr, flags: libc::c_int) -> std::io::Result<File> {
        use std::os::fd::{AsRawFd, FromRawFd};
        let flags = flags | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC;
        // SAFETY: the descriptor is open and the name is NUL-terminated; the mode is read when O_CREAT is set.
        let fd = unsafe {
            libc::openat(
                self.dir.as_raw_fd(),
                name.as_ptr(),
                flags,
                0o666 as libc::c_uint,
            )
        };
        if fd < 0 {
            return Err(std::io::Error::last_os_error());
        }
        // SAFETY: openat returned a new descriptor that nothing else owns.
        Ok(unsafe { File::from_raw_fd(fd) })
    }
}

#[cfg(unix)]
impl Place for FolderPlace {
    fn open(&self) -> std::io::Result<File> {
        self.open_name(&self.name, libc::O_RDWR)
    }

    fn create_temp(&self) -> std::io::Result<File> {
        self.open_name(&self.temp, libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL)
    }

    fn rename_temp(&self) -> std::io::Result<()> {
        use std::os::fd::AsRawFd;
        let dir = self.dir.as_raw_fd();
        // SAFETY: both names are NUL-terminated and relative to the same open descriptor.
        let renamed = unsafe { libc::renameat(dir, self.temp.as_ptr(), dir, self.name.as_ptr()) };
        if renamed == 0 {
            Ok(())
        } else {
            Err(std::io::Error::last_os_error())
        }
    }

    fn remove_temp(&self) {
        use std::os::fd::AsRawFd;
        // SAFETY: the name is NUL-terminated and relative to the open descriptor.
        unsafe { libc::unlinkat(self.dir.as_raw_fd(), self.temp.as_ptr(), 0) };
    }
}

#[cfg(unix)]
fn write_inside(
    root: &Path,
    folder: &Path,
    name: &std::ffi::OsStr,
    expected: &Expected,
    bytes: impl FnOnce(Option<&[u8]>) -> Vec<u8>,
) -> Result<WriteOutcome, ProtocolError> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    use std::os::unix::fs::OpenOptionsExt;

    let dir = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(folder)
        .map_err(|error| {
            if error.raw_os_error() == Some(libc::ELOOP) {
                return forbidden();
            }
            io_error(&error)
        })?;
    if opened_path(&dir).is_some_and(|real| !real.starts_with(root)) {
        return Err(forbidden());
    }
    let temp = local::temp_beside(&folder.join(name)).map_err(|_| forbidden())?;
    let place = FolderPlace {
        dir,
        name: CString::new(name.as_bytes()).map_err(|_| forbidden())?,
        temp: CString::new(temp.file_name().unwrap_or(name).as_bytes()).map_err(|_| forbidden())?,
    };
    match place.open() {
        Ok(file) if !file.metadata().is_ok_and(|found| found.is_file()) => {
            return Err(not_a_file());
        }
        Err(error) if error.raw_os_error() == Some(libc::ELOOP) => return Err(forbidden()),
        Err(error) if error.raw_os_error() == Some(libc::EISDIR) => return Err(not_a_file()),
        _ => {}
    }
    text::write_with(&place, expected, bytes).map_err(|error| write_error(&error))
}

#[cfg(not(unix))]
fn write_inside(
    _root: &Path,
    folder: &Path,
    name: &std::ffi::OsStr,
    expected: &Expected,
    bytes: impl FnOnce(Option<&[u8]>) -> Vec<u8>,
) -> Result<WriteOutcome, ProtocolError> {
    let target = folder.join(name);
    match target.symlink_metadata() {
        Ok(metadata) if metadata.is_symlink() => return Err(forbidden()),
        Ok(metadata) if !metadata.is_file() => return Err(not_a_file()),
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(io_error(&error)),
    }
    let place = text::LocalPlace::new(target).map_err(|_| forbidden())?;
    text::write_with(&place, expected, bytes).map_err(|error| write_error(&error))
}

// The fs helpers word their errors for the person at the keyboard; they go back to the other computer as they are.
fn refused(error: &AppError) -> ProtocolError {
    ProtocolError::new(ErrorCode::BadRequest, error.to_string())
}

fn shown(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

// The item itself is never followed, so a symlink is renamed or trashed as a link; only its folder must be inside.
fn item_inside(root: &Path, path: &str) -> Result<(PathBuf, PathBuf), ProtocolError> {
    let clean = relative(path)?;
    let name = clean.file_name().ok_or_else(forbidden)?.to_owned();
    let folder = root
        .join(clean.parent().unwrap_or(Path::new("")))
        .canonicalize()
        .map_err(|error| io_error(&error))?;
    if !folder.starts_with(root) {
        return Err(forbidden());
    }
    Ok((folder.join(name), clean))
}

fn existing_inside(root: &Path, path: &str) -> Result<(PathBuf, PathBuf), ProtocolError> {
    let (item, clean) = item_inside(root, path)?;
    item.symlink_metadata().map_err(|error| io_error(&error))?;
    Ok((item, clean))
}

fn canonical_root(root: &Path) -> Result<PathBuf, ProtocolError> {
    root.canonicalize().map_err(|error| io_error(&error))
}

pub fn create(root: &Path, path: &str, directory: bool) -> FileResult {
    let root = canonical_root(root)?;
    let (target, clean) = item_inside(&root, path)?;
    let created = if directory {
        local::create_dir_at(&target)
    } else {
        local::create_file_at(&target)
    };
    created.map_err(|error| refused(&error))?;
    Ok(CommandResult::FileCreate {
        path: shown(&clean),
    })
}

pub fn rename(root: &Path, path: &str, name: &str) -> FileResult {
    let root = canonical_root(root)?;
    let (item, clean) = existing_inside(&root, path)?;
    local::rename_item(&item, name).map_err(|error| refused(&error))?;
    Ok(CommandResult::FileRename {
        path: shown(&clean.with_file_name(name)),
    })
}

pub fn trash(root: &Path, paths: &[String]) -> FileResult {
    let root = canonical_root(root)?;
    let items = paths
        .iter()
        .map(|path| existing_inside(&root, path).map(|(item, _)| item))
        .collect::<Result<Vec<_>, _>>()?;
    if items.is_empty() {
        return Ok(CommandResult::FileTrash);
    }
    if items.iter().any(|item| guarded::refuse_move(item).is_err()) {
        return Err(forbidden());
    }
    local::trash_context().delete_all(&items).map_err(|error| {
        ProtocolError::new(
            ErrorCode::Internal,
            format!("Could not move to the Trash: {error}"),
        )
    })?;
    Ok(CommandResult::FileTrash)
}

pub fn transfer(root: &Path, paths: &[String], folder: &str, mode: FileTransferMode) -> FileResult {
    let root = canonical_root(root)?;
    let target = resolve(&root, folder)?.target;
    let sources = paths
        .iter()
        .map(|path| {
            existing_inside(&root, path).map(|(item, _)| item.to_string_lossy().into_owned())
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mode = match mode {
        FileTransferMode::Copy => Transfer::Copy,
        FileTransferMode::Move => Transfer::Move,
    };
    let done = local::transfer(
        &sources,
        &target.to_string_lossy(),
        std::slice::from_ref(&root),
        mode,
    )
    .map_err(|error| refused(&error))?;
    let inside = |path: &str| {
        Path::new(path)
            .strip_prefix(&root)
            .map(shown)
            .map_err(|_| forbidden())
    };
    let moves = done
        .iter()
        .map(|moved| {
            Ok(FileMove {
                from: inside(&moved.from)?,
                to: inside(&moved.to)?,
            })
        })
        .collect::<Result<Vec<_>, ProtocolError>>()?;
    Ok(CommandResult::FileTransfer { moves })
}

// Real folders only: a symlinked folder could lead out of home, and dot folders are app data, not projects.
fn folder_names(home: &Path, path: &str) -> Result<(PathBuf, Vec<String>), ProtocolError> {
    let (_, target) = home_folder(home, path)?;
    let mut names: Vec<String> = std::fs::read_dir(&target)
        .map_err(|error| io_error(&error))?
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .filter(|name| !name.starts_with('.'))
        .collect();
    names.sort_by_key(|name| name.to_lowercase());
    Ok((target, names))
}

pub fn folders(home: &Path, path: &str) -> FileResult {
    let (_, mut folders) = folder_names(home, path)?;
    folders.truncate(MAX_ENTRIES);
    Ok(CommandResult::DesktopFolderList {
        home: shown(home),
        path: shown(&relative(path)?),
        folders,
    })
}

// `project_id` stays empty: only the web view knows the projects.
pub fn project_choices(home: &Path, path: &str) -> FileResult {
    let (target, names) = folder_names(home, path)?;
    let truncated = names.len() > MAX_ENTRIES;
    let folders = names
        .into_iter()
        .take(MAX_ENTRIES)
        .map(|name| FolderView {
            git: target.join(&name).join(".git").exists(),
            name,
            project_id: None,
        })
        .collect();
    let home = home.canonicalize().map_err(|error| io_error(&error))?;
    Ok(CommandResult::ListFolders {
        home: shown(&home),
        path: shown(&relative(path)?),
        folders,
        truncated,
    })
}

// Home itself would hand a project's file commands every dot folder in it (.ssh, .config).
pub fn project_folder(home: &Path, path: &str) -> Result<PathBuf, ProtocolError> {
    let (home, target) = home_folder(home, path)?;
    if target == home {
        return Err(ProtocolError::new(
            ErrorCode::BadRequest,
            "Choose a folder inside the home folder, not the home folder itself.",
        ));
    }
    Ok(target)
}

fn has_dot_folder(path: &Path) -> bool {
    path.components().any(|component| {
        matches!(component, Component::Normal(part) if part.to_string_lossy().starts_with('.'))
    })
}

fn outside_home() -> ProtocolError {
    ProtocolError::new(
        ErrorCode::ForbiddenPath,
        "Only folders inside the home folder can be opened, and no hidden ones.",
    )
}

fn home_folder(home: &Path, path: &str) -> Result<(PathBuf, PathBuf), ProtocolError> {
    if has_dot_folder(Path::new(path)) {
        return Err(outside_home());
    }
    let Resolved { root, target, .. } = resolve(home, path).map_err(|error| match error.code {
        ErrorCode::ForbiddenPath => outside_home(),
        _ => error,
    })?;
    // A link with a plain name can still lead into a dot folder.
    if target.strip_prefix(&root).is_ok_and(has_dot_folder) {
        return Err(outside_home());
    }
    if !target.is_dir() {
        return Err(ProtocolError::new(
            ErrorCode::BadRequest,
            "That path is not a folder.",
        ));
    }
    Ok((root, target))
}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::fs::symlink;

    use super::*;

    fn write(root: &Path, path: &str, text: &str) -> FileResult {
        super::write(root, path, text, None, false)
    }

    fn project() -> (tempfile::TempDir, tempfile::TempDir) {
        let root = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("src/nested")).unwrap();
        std::fs::write(root.path().join("src/main.rs"), "fn main() {}\n").unwrap();
        std::fs::write(root.path().join("README.md"), "héllo\n").unwrap();
        std::fs::write(root.path().join("blob.bin"), [0u8, 1, 2, 3]).unwrap();
        std::fs::write(outside.path().join("secret.txt"), "secret").unwrap();
        symlink(
            outside.path().join("secret.txt"),
            root.path().join("leak.txt"),
        )
        .unwrap();
        symlink(outside.path(), root.path().join("leak-dir")).unwrap();
        symlink(
            root.path().join("src/main.rs"),
            root.path().join("inside.rs"),
        )
        .unwrap();
        (root, outside)
    }

    fn code<T: std::fmt::Debug>(result: Result<T, ProtocolError>) -> ErrorCode {
        result.unwrap_err().code
    }

    #[test]
    fn a_file_that_ends_in_half_a_character_is_not_text() {
        let (root, _outside) = project();
        std::fs::write(root.path().join("half.txt"), b"caf\xc3").unwrap();
        let read_half = |max_bytes| match read(root.path(), "half.txt", max_bytes).unwrap() {
            CommandResult::FileRead {
                text,
                binary,
                version,
                ..
            } => (text, binary, version),
            other => panic!("{other:?}"),
        };
        assert_eq!(read_half(None), (None, true, None));
        assert_eq!(read_half(Some(3)), (Some("caf".into()), false, None));
    }

    #[test]
    fn paths_that_climb_out_or_start_at_the_root_are_refused() {
        let (root, _outside) = project();
        for path in [
            "..",
            "../x",
            "src/../../x",
            "/etc/hosts",
            "src/nested/../../../etc",
        ] {
            assert_eq!(
                code(read(root.path(), path, None)),
                ErrorCode::ForbiddenPath,
                "{path}"
            );
            assert_eq!(
                code(list(root.path(), path)),
                ErrorCode::ForbiddenPath,
                "{path}"
            );
        }
        assert!(list(root.path(), "src/nested/..").is_ok());
    }

    #[test]
    fn symlinks_that_point_outside_are_refused_and_inside_ones_work() {
        let (root, _outside) = project();
        assert_eq!(
            code(read(root.path(), "leak.txt", None)),
            ErrorCode::ForbiddenPath
        );
        assert_eq!(
            code(list(root.path(), "leak-dir")),
            ErrorCode::ForbiddenPath
        );
        assert_eq!(
            code(read(root.path(), "leak-dir/secret.txt", None)),
            ErrorCode::ForbiddenPath
        );
        let CommandResult::FileRead { text, path, .. } =
            read(root.path(), "inside.rs", None).unwrap()
        else {
            panic!("not a read");
        };
        assert_eq!(text.as_deref(), Some("fn main() {}\n"));
        assert_eq!(path, "inside.rs");
    }

    #[test]
    fn listing_puts_folders_first_and_marks_symlinks() {
        let (root, _outside) = project();
        let CommandResult::FileList { path, entries } = list(root.path(), "").unwrap() else {
            panic!("not a list");
        };
        assert_eq!(path, "");
        let names: Vec<_> = entries
            .iter()
            .map(|entry| (entry.name.as_str(), entry.kind))
            .collect();
        assert_eq!(names[0], ("src", FileKind::Directory));
        assert!(names.contains(&("leak.txt", FileKind::Symlink)));
        let readme = entries
            .iter()
            .find(|entry| entry.name == "README.md")
            .unwrap();
        assert_eq!(readme.size, Some("héllo\n".len() as u64));
        assert_eq!(code(list(root.path(), "missing")), ErrorCode::NotFound);
        assert_eq!(code(list(root.path(), "README.md")), ErrorCode::BadRequest);
    }

    #[test]
    fn reads_detect_binary_and_cap_without_splitting_a_character() {
        let (root, _outside) = project();
        let CommandResult::FileRead { binary, text, .. } =
            read(root.path(), "blob.bin", None).unwrap()
        else {
            panic!("not a read");
        };
        assert!(binary);
        assert!(text.is_none());

        let CommandResult::FileRead {
            text,
            truncated,
            size,
            ..
        } = read(root.path(), "README.md", Some(2)).unwrap()
        else {
            panic!("not a read");
        };
        assert_eq!(text.as_deref(), Some("h"));
        assert!(truncated);
        assert_eq!(size, 7);
        assert_eq!(code(read(root.path(), "src", None)), ErrorCode::BadRequest);
    }

    #[test]
    fn the_cap_never_exceeds_one_mebibyte() {
        let (root, _outside) = project();
        let big = "a".repeat(MAX_FILE_READ_BYTES as usize + 10);
        std::fs::write(root.path().join("big.txt"), &big).unwrap();
        let CommandResult::FileRead {
            text, truncated, ..
        } = read(root.path(), "big.txt", Some(u32::MAX)).unwrap()
        else {
            panic!("not a read");
        };
        assert_eq!(text.unwrap().len(), MAX_FILE_READ_BYTES as usize);
        assert!(truncated);
    }

    #[test]
    fn a_fifo_is_refused_without_blocking_and_left_out_of_listings() {
        let (root, _outside) = project();
        let fifo = root.path().join("pipe");
        let made = std::process::Command::new("mkfifo")
            .arg(&fifo)
            .status()
            .unwrap();
        assert!(made.success());
        assert_eq!(code(read(root.path(), "pipe", None)), ErrorCode::BadRequest);
        let CommandResult::FileList { entries, .. } = list(root.path(), "").unwrap() else {
            panic!("not a list");
        };
        assert!(entries.iter().all(|entry| entry.name != "pipe"));
    }

    #[test]
    fn the_open_refuses_a_symlink_swapped_in_after_the_check() {
        let (root, _outside) = project();
        let canonical = root.path().canonicalize().unwrap();
        assert_eq!(
            open_inside(&canonical, &canonical.join("leak.txt"))
                .unwrap_err()
                .code,
            ErrorCode::ForbiddenPath
        );
        assert!(open_inside(&canonical, &canonical.join("src/main.rs")).is_ok());
        let elsewhere = tempfile::tempdir().unwrap();
        std::fs::write(elsewhere.path().join("other.txt"), "x").unwrap();
        let other = elsewhere.path().canonicalize().unwrap().join("other.txt");
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        assert_eq!(
            open_inside(&canonical, &other).unwrap_err().code,
            ErrorCode::ForbiddenPath
        );
    }

    #[test]
    fn text_full_of_control_characters_is_cut_to_fit_a_frame() {
        let (root, _outside) = project();
        let noisy = "\u{1}".repeat(MAX_FILE_READ_BYTES as usize - 1);
        std::fs::write(root.path().join("noisy.txt"), format!("a{noisy}")).unwrap();
        let CommandResult::FileRead {
            text, truncated, ..
        } = read(root.path(), "noisy.txt", None).unwrap()
        else {
            panic!("not a read");
        };
        let text = text.unwrap();
        assert!(truncated);
        assert!(serde_json::to_string(&text).unwrap().len() <= MAX_TEXT_JSON_BYTES + 2);
        assert_eq!(fit_json("a\"b", 3), "a\"");
        assert_eq!(fit_json("héllo", 100), "héllo");
    }

    #[test]
    fn writes_stay_inside_the_project_and_never_follow_symlinks() {
        let (root, outside) = project();
        let CommandResult::FileWrite { path, size, .. } =
            write(root.path(), "src/main.rs", "fn main() { run() }\n").unwrap()
        else {
            panic!("not a write");
        };
        assert_eq!((path.as_str(), size), ("src/main.rs", 20));
        assert_eq!(
            std::fs::read_to_string(root.path().join("src/main.rs")).unwrap(),
            "fn main() { run() }\n"
        );
        assert!(write(root.path(), "src/new.rs", "x").is_ok());
        assert!(root.path().join("src/new.rs").is_file());
        use std::os::unix::fs::PermissionsExt;
        let script = root.path().join("src/run.sh");
        std::fs::write(&script, "old").unwrap();
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o750)).unwrap();
        write(root.path(), "src/run.sh", "new").unwrap();
        assert_eq!(std::fs::read_to_string(&script).unwrap(), "new");
        assert_eq!(
            script.metadata().unwrap().permissions().mode() & 0o777,
            0o750
        );
        let leftovers = std::fs::read_dir(root.path().join("src"))
            .unwrap()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".mood-tmp"))
            .count();
        assert_eq!(leftovers, 0);
        for path in [
            "../x.txt",
            "/tmp/x.txt",
            "leak-dir/secret.txt",
            "src/../../x",
        ] {
            assert_eq!(
                code(write(root.path(), path, "x")),
                ErrorCode::ForbiddenPath,
                "{path}"
            );
        }
        assert_eq!(
            code(write(root.path(), "leak.txt", "x")),
            ErrorCode::ForbiddenPath
        );
        assert_eq!(
            std::fs::read_to_string(outside.path().join("secret.txt")).unwrap(),
            "secret"
        );
        assert_eq!(code(write(root.path(), "src", "x")), ErrorCode::BadRequest);
        assert_eq!(code(write(root.path(), "", "x")), ErrorCode::BadRequest);
        assert_eq!(
            code(write(root.path(), "missing/x.rs", "x")),
            ErrorCode::NotFound
        );
        let huge = "x".repeat(MAX_FILE_WRITE_BYTES + 1);
        assert_eq!(
            code(write(root.path(), "big.txt", &huge)),
            ErrorCode::BadRequest
        );
    }

    #[test]
    fn a_write_checks_the_version_and_keeps_line_endings() {
        let (root, _outside) = project();
        let path = root.path().join("mixed.txt");
        std::fs::write(&path, "a\r\nb\nc\r\n").unwrap();
        let CommandResult::FileRead {
            version: Some(version),
            ..
        } = read(root.path(), "mixed.txt", None).unwrap()
        else {
            panic!("no version");
        };
        let write = |text: &str, expected: FileExpected| {
            let CommandResult::FileWrite {
                version, changed, ..
            } = super::write(root.path(), "mixed.txt", text, Some(expected), true).unwrap()
            else {
                panic!("not a write");
            };
            assert_eq!(version.is_none(), changed == Some(true));
            version
        };
        let first = FileExpected::Version { version };
        assert!(write("a\nB\nc\n", first.clone()).is_some());
        assert_eq!(std::fs::read(&path).unwrap(), b"a\r\nB\nc\r\n");
        assert!(write("mine\n", first.clone()).is_none());
        assert!(write("mine\n", FileExpected::Missing).is_none());
        assert_eq!(std::fs::read(&path).unwrap(), b"a\r\nB\nc\r\n");
        std::fs::remove_file(&path).unwrap();
        assert!(write("mine\n", first).is_none());
        assert!(write("mine\n", FileExpected::Missing).is_some());
        assert_eq!(std::fs::read(&path).unwrap(), b"mine\n");
    }

    #[test]
    fn creates_and_renames_stay_inside_the_project() {
        let (root, outside) = project();
        let CommandResult::FileCreate { path } = create(root.path(), "src/lib", true).unwrap()
        else {
            panic!("not a create");
        };
        assert_eq!(path, "src/lib");
        assert!(root.path().join("src/lib").is_dir());
        assert!(create(root.path(), "src/lib/mod.rs", false).is_ok());
        assert!(root.path().join("src/lib/mod.rs").is_file());
        assert_eq!(
            code(create(root.path(), "src/lib/mod.rs", false)),
            ErrorCode::BadRequest
        );
        for path in ["../x", "/tmp/x", "leak-dir/x", ""] {
            assert_eq!(
                code(create(root.path(), path, false)),
                ErrorCode::ForbiddenPath,
                "{path}"
            );
        }
        assert!(!outside.path().join("x").exists());

        let CommandResult::FileRename { path } =
            rename(root.path(), "src/lib/mod.rs", "lib.rs").unwrap()
        else {
            panic!("not a rename");
        };
        assert_eq!(path, "src/lib/lib.rs");
        assert_eq!(
            code(rename(root.path(), "src/lib/lib.rs", "../out.rs")),
            ErrorCode::BadRequest
        );
        assert_eq!(code(rename(root.path(), "", "x")), ErrorCode::ForbiddenPath);
        assert_eq!(
            code(rename(root.path(), "gone.rs", "x")),
            ErrorCode::NotFound
        );
        assert!(rename(root.path(), "leak.txt", "renamed-link.txt").is_ok());
        assert!(
            root.path()
                .join("renamed-link.txt")
                .symlink_metadata()
                .unwrap()
                .is_symlink()
        );
        assert_eq!(
            std::fs::read_to_string(outside.path().join("secret.txt")).unwrap(),
            "secret"
        );
    }

    #[test]
    fn copies_and_moves_name_clashes_and_refuse_outside_paths() {
        let (root, outside) = project();
        let CommandResult::FileTransfer { moves } = transfer(
            root.path(),
            &["README.md".into()],
            "",
            FileTransferMode::Copy,
        )
        .unwrap() else {
            panic!("not a transfer");
        };
        assert_eq!(
            moves,
            vec![FileMove {
                from: "README.md".into(),
                to: "README copy.md".into()
            }]
        );
        let CommandResult::FileTransfer { moves } = transfer(
            root.path(),
            &["README copy.md".into()],
            "src/nested",
            FileTransferMode::Move,
        )
        .unwrap() else {
            panic!("not a transfer");
        };
        assert_eq!(moves[0].to, "src/nested/README copy.md");
        assert!(!root.path().join("README copy.md").exists());
        assert_eq!(
            code(transfer(
                root.path(),
                &["README.md".into()],
                "leak-dir",
                FileTransferMode::Copy
            )),
            ErrorCode::ForbiddenPath
        );
        assert_eq!(
            code(transfer(
                root.path(),
                &["../secret.txt".into()],
                "",
                FileTransferMode::Move
            )),
            ErrorCode::ForbiddenPath
        );
        assert_eq!(
            code(transfer(
                root.path(),
                &["src".into()],
                "src/nested",
                FileTransferMode::Move
            )),
            ErrorCode::BadRequest
        );
        assert!(outside.path().join("secret.txt").exists());
    }

    #[test]
    fn trash_refuses_the_root_and_paths_outside() {
        let (root, _outside) = project();
        for path in ["", "..", "../x", "/etc/hosts", "leak-dir/secret.txt"] {
            assert_eq!(
                code(trash(root.path(), &[path.into()])),
                ErrorCode::ForbiddenPath,
                "{path}"
            );
        }
        assert_eq!(
            code(trash(root.path(), &["missing.txt".into()])),
            ErrorCode::NotFound
        );
        assert!(matches!(
            trash(root.path(), &[]),
            Ok(CommandResult::FileTrash)
        ));
    }

    #[test]
    fn project_choices_name_git_folders_and_leave_out_links_and_dot_folders() {
        let (home, outside) = project();
        std::fs::create_dir_all(home.path().join("app/.git")).unwrap();
        std::fs::create_dir(home.path().join(".config")).unwrap();
        symlink(home.path().join("app"), home.path().join("linked")).unwrap();
        let CommandResult::ListFolders {
            home: root,
            folders,
            truncated,
            ..
        } = project_choices(home.path(), "").unwrap()
        else {
            panic!("not a folder list");
        };
        let shown: Vec<_> = folders
            .iter()
            .map(|folder| (folder.name.as_str(), folder.git))
            .collect();
        assert_eq!(shown, vec![("app", true), ("src", false)]);
        assert!(!truncated);
        assert_eq!(root, home.path().canonicalize().unwrap().to_string_lossy());
        for path in [
            "leak-dir",
            "../",
            outside.path().to_str().unwrap(),
            "app/.git",
        ] {
            assert_eq!(
                code(project_choices(home.path(), path)),
                ErrorCode::ForbiddenPath,
                "{path}"
            );
        }
    }

    #[test]
    fn folder_listings_stay_in_home_and_skip_links_files_and_dot_folders() {
        let (home, _outside) = project();
        std::fs::create_dir(home.path().join(".config")).unwrap();
        std::fs::create_dir(home.path().join("Apps")).unwrap();
        let CommandResult::DesktopFolderList {
            path,
            folders: names,
            ..
        } = folders(home.path(), "").unwrap()
        else {
            panic!("not a folder list");
        };
        assert_eq!(path, "");
        assert_eq!(names, vec!["Apps".to_string(), "src".to_string()]);
        let CommandResult::DesktopFolderList {
            path,
            folders: names,
            ..
        } = folders(home.path(), "src/./").unwrap()
        else {
            panic!("not a folder list");
        };
        assert_eq!((path.as_str(), names), ("src", vec!["nested".to_string()]));
        std::fs::create_dir(home.path().join(".config/app")).unwrap();
        symlink(home.path().join(".config"), home.path().join("plain")).unwrap();
        for path in [
            "plain",
            "plain/app",
            "..",
            "/etc",
            "leak-dir",
            ".config",
            ".config/app",
            "src/../.config",
        ] {
            assert_eq!(
                code(folders(home.path(), path)),
                ErrorCode::ForbiddenPath,
                "{path}"
            );
        }
        assert_eq!(
            code(folders(home.path(), "README.md")),
            ErrorCode::BadRequest
        );
        assert!(
            project_folder(home.path(), "src/nested")
                .unwrap()
                .ends_with("src/nested")
        );
        for path in ["", ".", "src/.."] {
            assert_eq!(
                code(project_folder(home.path(), path)),
                ErrorCode::BadRequest,
                "{path:?}"
            );
        }
        assert_eq!(
            code(project_folder(home.path(), ".config/app")),
            ErrorCode::ForbiddenPath
        );
    }

    #[test]
    fn a_piece_says_which_version_it_is_from() {
        let (root, _outside) = project();
        std::fs::write(root.path().join("a.bin"), [0u8, 1, 2, 3, 4]).unwrap();
        let read = |offset, max| {
            let CommandResult::FilePiece {
                size,
                modified_ms,
                data,
                ..
            } = piece(root.path(), "a.bin", offset, Some(max)).unwrap()
            else {
                panic!("not a piece");
            };
            assert_eq!(size, 5);
            assert!(modified_ms > 0);
            STANDARD.decode(data).unwrap()
        };
        assert_eq!(read(0, 0), Vec::<u8>::new());
        assert_eq!(read(1, 2), [1, 2]);
        assert_eq!(read(4, 100), [4]);
        assert_eq!(read(9, 100), Vec::<u8>::new());

        let big = vec![9u8; MAX_FILE_PIECE_BYTES as usize + 1];
        std::fs::write(root.path().join("a.bin"), &big).unwrap();
        let CommandResult::FilePiece { data, .. } =
            piece(root.path(), "a.bin", 0, Some(u32::MAX)).unwrap()
        else {
            panic!("not a piece");
        };
        let bytes = STANDARD.decode(data).unwrap();
        assert_eq!(bytes.len(), MAX_FILE_PIECE_BYTES as usize);
    }

    #[test]
    fn pieces_and_databases_stay_inside_the_project() {
        let (root, _outside) = project();
        for path in ["../x.db", "/etc/passwd", "leak.txt", "leak-dir/secret.txt"] {
            let refused = ErrorCode::ForbiddenPath;
            assert_eq!(code(piece(root.path(), path, 0, None)), refused, "{path}");
            assert_eq!(code(database_tables(root.path(), path)), refused, "{path}");
            let query = DatabaseQuery::default();
            let rows = database_rows(root.path(), path, &query);
            assert_eq!(code(rows), refused, "{path}");
        }
    }
}
