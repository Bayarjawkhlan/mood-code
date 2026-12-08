use std::fs::{File, OpenOptions};
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use mood_protocol::commands::{MAX_FILE_READ_BYTES, MAX_FILE_WRITE_BYTES};
use mood_protocol::views::{FileEntry, FileKind};
use mood_protocol::{CommandResult, ErrorCode, ProtocolError};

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
    if opened_path(&file).is_some_and(|real| !real.starts_with(root)) {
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
        utf8_prefix(&bytes).map(|text| {
            let fitted = fit_json(text, MAX_TEXT_JSON_BYTES);
            truncated |= fitted.len() < text.len();
            fitted.to_owned()
        })
    };
    Ok(CommandResult::FileRead {
        path: shown,
        binary: text.is_none(),
        text,
        size,
        truncated,
    })
}

// The folder must exist inside the root and the file, when it exists, must be a regular file: the rename that makes
// the write atomic would otherwise replace a symlink and write through nothing, or clobber a folder.
pub fn write(root: &Path, path: &str, text: &str) -> FileResult {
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
    let target = folder.join(&name);
    match target.symlink_metadata() {
        Ok(metadata) if metadata.is_symlink() => return Err(forbidden()),
        Ok(metadata) if !metadata.is_file() => return Err(not_a_file()),
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(io_error(&error)),
    }
    crate::workspace::fs::write_atomic(&target, text.as_bytes()).map_err(|_| {
        ProtocolError::new(
            ErrorCode::Internal,
            "The computer could not save that file.",
        )
    })?;
    Ok(CommandResult::FileWrite {
        path: clean.to_string_lossy().replace('\\', "/"),
        size: text.len() as u64,
    })
}

#[cfg(all(test, unix))]
mod tests {
    use std::os::unix::fs::symlink;

    use super::*;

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

    fn code(result: FileResult) -> ErrorCode {
        result.unwrap_err().code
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
        let CommandResult::FileWrite { path, size } =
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
}
