use std::fs::File;
use std::io::{Error, ErrorKind, Read, Result};
use std::path::Path;

// Reading in a folder that somebody else writes to at the same time. No step follows a link: on Unix each folder is
// held open and its entries are opened from there, so nothing swapped in later leads anywhere else.

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    File,
    Link,
    Folder,
    Other,
}

pub struct Entry {
    pub name: String,
    pub kind: Kind,
}

pub struct Opened {
    pub file: File,
    pub size: u64,
    pub is_runnable: bool,
    // The same file has another name somewhere, maybe outside the folder.
    pub is_shared: bool,
}

impl Opened {
    // One byte more than `limit` when there is more, because a file can grow while it is read.
    pub fn read(self, limit: u64) -> Result<Vec<u8>> {
        let mut bytes = Vec::new();
        self.file
            .take(limit.saturating_add(1))
            .read_to_end(&mut bytes)?;
        Ok(bytes)
    }
}

fn refused(message: &str) -> Error {
    Error::new(ErrorKind::PermissionDenied, message)
}

fn not_text() -> Error {
    Error::new(
        ErrorKind::InvalidData,
        "a file’s name or link is not valid text",
    )
}

#[cfg(unix)]
mod system {
    use std::os::fd::{AsFd, OwnedFd};

    use rustix::fs::{AtFlags, Dir, FileType, Mode, OFlags};

    use super::*;

    pub struct Folder {
        fd: OwnedFd,
    }

    fn open_folder(at: impl AsFd, name: &Path) -> Result<Folder> {
        let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        let fd = rustix::fs::openat(at, name, flags, Mode::empty())?;
        Ok(Folder { fd })
    }

    impl Folder {
        pub fn open(path: &Path) -> Result<Self> {
            open_folder(rustix::fs::CWD, path)
        }

        // Another folder put in its place has another one.
        pub fn identity(&self) -> Result<String> {
            let stat = rustix::fs::fstat(&self.fd)?;
            Ok(format!("{}:{}", stat.st_dev, stat.st_ino))
        }

        pub fn entries(&self, max: usize) -> Result<Vec<Entry>> {
            let mut found = Vec::new();
            for entry in Dir::read_from(&self.fd)? {
                let entry = entry?;
                let name = entry.file_name();
                if [&b"."[..], b".."].contains(&name.to_bytes()) {
                    continue;
                }
                if found.len() == max {
                    return Err(ErrorKind::FileTooLarge.into());
                }
                let stat = match rustix::fs::statat(&self.fd, name, AtFlags::SYMLINK_NOFOLLOW) {
                    Ok(stat) => stat,
                    Err(rustix::io::Errno::NOENT) => continue,
                    Err(error) => return Err(error.into()),
                };
                found.push(Entry {
                    name: name.to_str().map_err(|_| not_text())?.to_string(),
                    kind: match FileType::from_raw_mode(stat.st_mode) {
                        FileType::RegularFile => Kind::File,
                        FileType::Symlink => Kind::Link,
                        FileType::Directory => Kind::Folder,
                        _ => Kind::Other,
                    },
                });
            }
            Ok(found)
        }

        pub fn folder(&self, name: &str) -> Result<Self> {
            open_folder(&self.fd, Path::new(name))
        }

        pub fn file(&self, name: &str) -> Result<Opened> {
            // Opening a pipe would wait for its other end without NONBLOCK.
            let flags = OFlags::RDONLY
                | OFlags::NOFOLLOW
                | OFlags::NONBLOCK
                | OFlags::NOCTTY
                | OFlags::CLOEXEC;
            let fd = rustix::fs::openat(&self.fd, name, flags, Mode::empty())?;
            let stat = rustix::fs::fstat(&fd)?;
            if FileType::from_raw_mode(stat.st_mode) != FileType::RegularFile {
                return Err(refused("this is not a regular file"));
            }
            Ok(Opened {
                file: File::from(fd),
                size: u64::try_from(stat.st_size).unwrap_or(0),
                is_runnable: stat.st_mode & 0o100 != 0,
                is_shared: stat.st_nlink > 1,
            })
        }

        pub fn link(&self, name: &str) -> Result<String> {
            let target = rustix::fs::readlinkat(&self.fd, name, Vec::new())?;
            target.into_string().map_err(|_| not_text())
        }
    }
}

#[cfg(windows)]
mod system {
    use std::fs::File;
    use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
    use std::os::windows::io::AsRawHandle;
    use std::path::PathBuf;

    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::{
        BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
    };

    use super::*;

    const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    // Without it Windows opens no folder.
    const FILE_FLAG_BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

    fn facts(file: &File) -> Result<BY_HANDLE_FILE_INFORMATION> {
        let mut found = BY_HANDLE_FILE_INFORMATION::default();
        // SAFETY: the handle is open for as long as `file` is, and `found` is written before it is read.
        unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut found) }?;
        Ok(found)
    }

    pub struct Folder {
        path: PathBuf,
    }

    impl Folder {
        pub fn open(path: &Path) -> Result<Self> {
            let folder = Self {
                path: path.canonicalize()?,
            };
            folder.check()?;
            Ok(folder)
        }

        // A junction or link anywhere on the way makes the real path another one.
        fn check(&self) -> Result<()> {
            let found = self.path.symlink_metadata()?;
            let is_link = found.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0;
            if is_link || !found.is_dir() || self.path.canonicalize()? != self.path {
                return Err(refused("this folder is a link"));
            }
            Ok(())
        }

        pub fn identity(&self) -> Result<String> {
            let folder = std::fs::OpenOptions::new()
                .read(true)
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
                .open(&self.path)?;
            let found = facts(&folder)?;
            Ok(format!(
                "{}:{}:{}",
                found.dwVolumeSerialNumber, found.nFileIndexHigh, found.nFileIndexLow
            ))
        }

        pub fn entries(&self, max: usize) -> Result<Vec<Entry>> {
            let mut found = Vec::new();
            for entry in std::fs::read_dir(&self.path)? {
                if found.len() == max {
                    return Err(ErrorKind::FileTooLarge.into());
                }
                let entry = entry?;
                let kind = entry.file_type()?;
                found.push(Entry {
                    name: entry.file_name().into_string().map_err(|_| not_text())?,
                    kind: if kind.is_symlink() {
                        Kind::Link
                    } else if kind.is_dir() {
                        Kind::Folder
                    } else if kind.is_file() {
                        Kind::File
                    } else {
                        Kind::Other
                    },
                });
            }
            self.check()?;
            Ok(found)
        }

        pub fn folder(&self, name: &str) -> Result<Self> {
            self.check()?;
            let folder = Self {
                path: self.path.join(name),
            };
            folder.check()?;
            Ok(folder)
        }

        pub fn file(&self, name: &str) -> Result<Opened> {
            let file = std::fs::OpenOptions::new()
                .read(true)
                .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
                .open(self.path.join(name))?;
            self.check()?;
            let found = file.metadata()?;
            let is_link = found.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0;
            if is_link || !found.is_file() {
                return Err(refused("this is not a regular file"));
            }
            Ok(Opened {
                size: found.len(),
                is_shared: facts(&file)?.nNumberOfLinks > 1,
                file,
                is_runnable: false,
            })
        }

        pub fn link(&self, name: &str) -> Result<String> {
            self.check()?;
            let target = std::fs::read_link(self.path.join(name))?;
            let target = target.to_str().ok_or_else(not_text)?;
            Ok(target.replace('\\', "/"))
        }
    }
}

pub use system::Folder;

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn no_step_follows_a_link_or_waits_for_a_pipe() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir(root.join("inside")).unwrap();
        std::fs::create_dir(root.join("outside")).unwrap();
        std::fs::write(root.join("outside/key"), "k").unwrap();
        std::os::unix::fs::symlink("../outside", root.join("inside/up")).unwrap();
        std::os::unix::fs::symlink("../outside/key", root.join("inside/key")).unwrap();
        std::fs::hard_link(root.join("outside/key"), root.join("inside/hard")).unwrap();
        let pipe = std::ffi::CString::new(root.join("inside/pipe").to_str().unwrap()).unwrap();
        // SAFETY: `pipe` is a valid path that ends in a zero byte.
        assert_eq!(unsafe { libc::mkfifo(pipe.as_ptr(), 0o600) }, 0);
        std::os::unix::fs::symlink("inside", root.join("link")).unwrap();

        assert!(Folder::open(&root.join("link")).is_err());
        let folder = Folder::open(&root.join("inside")).unwrap();
        assert!(folder.folder("up").is_err());
        for name in ["key", "pipe", "up"] {
            assert!(folder.file(name).is_err(), "{name}");
        }
        assert_eq!(folder.link("key").unwrap(), "../outside/key");
        assert!(folder.file("hard").unwrap().is_shared);
        assert!(folder.entries(3).is_err());
        let mut kinds: Vec<_> = folder
            .entries(9)
            .unwrap()
            .into_iter()
            .map(|entry| (entry.name, entry.kind))
            .collect();
        kinds.sort_by(|a, b| a.0.cmp(&b.0));
        let kinds: Vec<_> = kinds.iter().map(|(a, b)| (a.as_str(), *b)).collect();
        assert_eq!(
            kinds,
            [
                ("hard", Kind::File),
                ("key", Kind::Link),
                ("pipe", Kind::Other),
                ("up", Kind::Link)
            ]
        );

        // A folder that is held open stays the same one when its name leads elsewhere.
        std::fs::rename(root.join("inside"), root.join("moved")).unwrap();
        std::os::unix::fs::symlink("outside", root.join("inside")).unwrap();
        assert!(folder.file("hard").is_ok());
        assert_ne!(
            folder.identity().unwrap(),
            Folder::open(&root.join("outside"))
                .unwrap()
                .identity()
                .unwrap()
        );
    }
}
