use std::fs::File;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use mood_protocol::commands::MAX_FILE_READ_BYTES;
use mood_protocol::views::{FileEntry, FileKind};
use mood_protocol::{CommandResult, ErrorCode, ProtocolError};

// Keeps a listing of a huge folder (node_modules) well under the frame limit.
const MAX_ENTRIES: usize = 5_000;
// Git and most editors call a file binary when its start holds a NUL byte.
const BINARY_SNIFF_BYTES: usize = 8 * 1024;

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
fn resolve(root: &Path, path: &str) -> Result<(PathBuf, String), ProtocolError> {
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
    Ok((target, shown))
}

fn entry(entry: &std::fs::DirEntry) -> Option<FileEntry> {
    let metadata = entry.path().symlink_metadata().ok()?;
    let kind = if metadata.is_symlink() {
        FileKind::Symlink
    } else if metadata.is_dir() {
        FileKind::Directory
    } else {
        FileKind::File
    };
    Some(FileEntry {
        name: entry.file_name().to_string_lossy().into_owned(),
        kind,
        size: (kind == FileKind::File).then_some(metadata.len()),
    })
}

pub fn list(root: &Path, path: &str) -> FileResult {
    let (target, shown) = resolve(root, path)?;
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

pub fn read(root: &Path, path: &str, max_bytes: Option<u32>) -> FileResult {
    let (target, shown) = resolve(root, path)?;
    if !target.is_file() {
        return Err(ProtocolError::new(
            ErrorCode::BadRequest,
            "That path is not a file.",
        ));
    }
    let limit = max_bytes
        .unwrap_or(MAX_FILE_READ_BYTES)
        .min(MAX_FILE_READ_BYTES) as usize;
    let file = File::open(&target).map_err(|error| io_error(&error))?;
    let size = file.metadata().map_err(|error| io_error(&error))?.len();
    let mut bytes = Vec::with_capacity(limit.min(usize::try_from(size).unwrap_or(limit)));
    file.take(limit as u64)
        .read_to_end(&mut bytes)
        .map_err(|error| io_error(&error))?;
    let truncated = (bytes.len() as u64) < size;
    let sniff = &bytes[..bytes.len().min(BINARY_SNIFF_BYTES)];
    let text = if sniff.contains(&0) {
        None
    } else {
        utf8_prefix(&bytes).map(str::to_owned)
    };
    Ok(CommandResult::FileRead {
        path: shown,
        binary: text.is_none(),
        text,
        size,
        truncated,
    })
}

#[cfg(test)]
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
}
