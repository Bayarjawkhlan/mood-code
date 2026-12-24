use std::fs::File;
use std::io::{Error, ErrorKind, Read, Result};
use std::path::{Path, PathBuf};

use super::text::fold_name;

pub struct Opened {
    pub file: File,
    // Where the file really is, read from the open file itself.
    pub path: PathBuf,
    pub size: u64,
}

fn refused(message: impl Into<String>) -> Error {
    Error::new(ErrorKind::PermissionDenied, message.into())
}

// Every path of a plugin or a tool is written with `/`, inside its folder, with no way up.
pub fn clean_relative(value: &str) -> std::result::Result<String, &'static str> {
    let value = value.strip_prefix("./").unwrap_or(value);
    if value.is_empty() {
        return Err("Name a file inside the folder.");
    }
    if value.starts_with('/') || value.contains(':') {
        return Err("Use a path inside the folder, not an absolute one.");
    }
    if value.contains('\\') {
        return Err("Use / between folders, not \\.");
    }
    if value.chars().any(char::is_control) {
        return Err("The path holds a character that cannot be seen.");
    }
    if value.split('/').any(|part| part == "..") {
        return Err("The path cannot use “..”.");
    }
    if value
        .split('/')
        .any(|part| part.is_empty() || part == "." || part.ends_with(['.', ' ']))
    {
        return Err("The path has an empty or unusual part.");
    }
    Ok(value.to_owned())
}

#[cfg(unix)]
fn real_path(fd: impl std::os::fd::AsFd) -> Result<PathBuf> {
    use std::os::unix::ffi::OsStringExt;
    #[cfg(target_vendor = "apple")]
    {
        let path = rustix::fs::getpath(fd)?;
        Ok(PathBuf::from(std::ffi::OsString::from_vec(
            path.into_bytes(),
        )))
    }
    #[cfg(not(target_vendor = "apple"))]
    {
        use std::os::fd::AsRawFd;
        let link = format!("/proc/self/fd/{}", fd.as_fd().as_raw_fd());
        let path = std::fs::read_link(link)?;
        Ok(PathBuf::from(std::ffi::OsString::from_vec(
            path.into_os_string().into_vec(),
        )))
    }
}

fn inside(root: &Path, path: &Path) -> Result<()> {
    if path != root && path.starts_with(root) {
        return Ok(());
    }
    Err(refused("this leads outside the folder"))
}

// The check reads the path back from the open file, so a link swapped in after the check has nothing to swap.
#[cfg(unix)]
pub fn open_inside(root: &Path, relative: &str) -> Result<Opened> {
    use std::os::unix::fs::OpenOptionsExt;
    let root = root.canonicalize()?;
    let file = std::fs::OpenOptions::new()
        .read(true)
        // Opening a pipe would wait for its other end.
        .custom_flags(libc::O_NONBLOCK)
        .open(root.join(relative))?;
    let metadata = file.metadata()?;
    if !metadata.is_file() {
        return Err(refused("this is not a regular file"));
    }
    let path = real_path(&file)?;
    inside(&root, &path)?;
    crate::system::guarded::refuse_open_key(&path, &file)?;
    Ok(Opened {
        size: metadata.len(),
        file,
        path,
    })
}

#[cfg(not(unix))]
pub fn open_inside(root: &Path, relative: &str) -> Result<Opened> {
    let root = root.canonicalize()?;
    let path = root.join(relative).canonicalize()?;
    inside(&root, &path)?;
    let file = crate::system::guarded::open(&path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() {
        return Err(refused("this is not a regular file"));
    }
    Ok(Opened {
        size: metadata.len(),
        file,
        path,
    })
}

// Reads one byte past the limit instead of trusting the size, which can grow while it is read.
pub fn read_opened(opened: Opened, limit: u64) -> Result<Vec<u8>> {
    let mut bytes = Vec::new();
    opened
        .file
        .take(limit.saturating_add(1))
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err(refused(format!(
            "this is larger than {} KB",
            limit.div_ceil(1024)
        )));
    }
    Ok(bytes)
}

pub fn read_inside(root: &Path, relative: &str, limit: u64) -> Result<(PathBuf, Vec<u8>)> {
    let opened = open_inside(root, relative)?;
    let path = opened.path.clone();
    Ok((path, read_opened(opened, limit)?))
}

pub struct Folder {
    pub path: PathBuf,
    #[cfg(unix)]
    fd: std::os::fd::OwnedFd,
}

#[cfg(unix)]
fn open_folder(at: impl std::os::fd::AsFd, name: &Path) -> Result<std::os::fd::OwnedFd> {
    use rustix::fs::{Mode, OFlags};
    Ok(rustix::fs::openat(
        at,
        name,
        OFlags::RDONLY | OFlags::DIRECTORY | OFlags::CLOEXEC,
        Mode::empty(),
    )?)
}

// Holds the folder open and checks each step from the open folder, so later writes land where the check looked.
// `allow` sees every real folder on the way, before anything is created in it.
#[cfg(unix)]
pub fn folder_inside(
    root: &Path,
    relative: &str,
    create: bool,
    allow: &dyn Fn(&Path) -> Result<()>,
) -> Result<Folder> {
    let root = root.canonicalize()?;
    let mut fd = open_folder(rustix::fs::CWD, &root)?;
    let mut path = root.clone();
    for part in relative.split('/').filter(|part| !part.is_empty()) {
        fd = match open_folder(&fd, Path::new(part)) {
            Err(error) if create && error.kind() == ErrorKind::NotFound => {
                if is_git_name(part) {
                    return Err(refused("Git’s own files cannot be changed"));
                }
                rustix::fs::mkdirat(&fd, part, rustix::fs::Mode::from_raw_mode(0o755))?;
                open_folder(&fd, Path::new(part))?
            }
            opened => opened?,
        };
        path = real_path(&fd)?;
        inside(&root, &path)?;
        allow(&path)?;
    }
    Ok(Folder { path, fd })
}

#[cfg(not(unix))]
pub fn folder_inside(
    root: &Path,
    relative: &str,
    create: bool,
    allow: &dyn Fn(&Path) -> Result<()>,
) -> Result<Folder> {
    let root = root.canonicalize()?;
    let mut path = root.clone();
    for part in relative.split('/').filter(|part| !part.is_empty()) {
        let next = path.join(part);
        if create && !next.exists() {
            std::fs::create_dir(&next)?;
        }
        path = next.canonicalize()?;
        inside(&root, &path)?;
        allow(&path)?;
    }
    Ok(Folder { path })
}

impl Folder {
    #[cfg(unix)]
    pub fn write(&self, name: &str, bytes: &[u8]) -> Result<()> {
        use rustix::fs::{AtFlags, FileType, Mode, OFlags};
        use std::io::Write;
        let mode = match rustix::fs::statat(&self.fd, name, AtFlags::SYMLINK_NOFOLLOW) {
            Ok(stat) if FileType::from_raw_mode(stat.st_mode) == FileType::RegularFile => {
                Mode::from_raw_mode(stat.st_mode & 0o777)
            }
            Ok(_) => return Err(refused("this is a link or a folder, not a file")),
            Err(rustix::io::Errno::NOENT) => Mode::from_raw_mode(0o644),
            Err(error) => return Err(error.into()),
        };
        let temp = format!(".{}.mood-tmp", uuid::Uuid::new_v4());
        let fd = rustix::fs::openat(
            &self.fd,
            &temp,
            OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            mode,
        )?;
        let written = (|| {
            rustix::fs::fchmod(&fd, mode)?;
            let mut file = File::from(fd);
            file.write_all(bytes)?;
            file.sync_all()?;
            rustix::fs::renameat(&self.fd, &temp, &self.fd, name)?;
            Ok(())
        })();
        if written.is_err() {
            let _ = rustix::fs::unlinkat(&self.fd, &temp, AtFlags::empty());
        }
        written
    }

    #[cfg(not(unix))]
    pub fn write(&self, name: &str, bytes: &[u8]) -> Result<()> {
        let path = self.path.join(name);
        if path
            .symlink_metadata()
            .is_ok_and(|metadata| !metadata.is_file())
        {
            return Err(refused("this is a link or a folder, not a file"));
        }
        std::fs::write(path, bytes)
    }

    // The name as the disk has it: `.ENV` opens `.env` where the disk ignores case.
    pub fn real_name(&self, name: &str) -> Option<String> {
        #[cfg(unix)]
        let path = {
            use rustix::fs::{Mode, OFlags};
            let flags = OFlags::RDONLY | OFlags::NOFOLLOW | OFlags::NONBLOCK | OFlags::CLOEXEC;
            let fd = rustix::fs::openat(&self.fd, name, flags, Mode::empty()).ok()?;
            real_path(&fd).ok()?
        };
        #[cfg(not(unix))]
        let path = self.path.join(name).canonicalize().ok()?;
        Some(path.file_name()?.to_string_lossy().into_owned())
    }
}

pub fn is_git_name(name: &str) -> bool {
    fold_name(name) == ".git"
}

pub fn is_in_git(relative: &Path) -> bool {
    relative
        .components()
        .any(|part| part.as_os_str().to_str().is_none_or(is_git_name))
}

// Files that hold keys or passwords, by name. A diff leaves out the same ones.
const SECRET_START: &str = ".env";
const SECRET_NAMES: [&str; 8] = [
    ".netrc",
    "_netrc",
    ".pgpass",
    ".git-credentials",
    "id_rsa",
    "id_dsa",
    "id_ecdsa",
    "id_ed25519",
];
const SECRET_ENDINGS: [&str; 9] = [
    ".pem",
    ".key",
    ".p8",
    ".p12",
    ".pfx",
    ".ppk",
    ".jks",
    ".keystore",
    ".kdbx",
];

pub fn is_secret_name(name: &str) -> bool {
    let name = fold_name(name);
    name.starts_with(SECRET_START)
        || SECRET_NAMES.contains(&name.as_str())
        || SECRET_ENDINGS.iter().any(|ending| name.ends_with(ending))
}

pub fn secret_globs() -> Vec<String> {
    std::iter::once(format!("{SECRET_START}*"))
        .chain(SECRET_NAMES.map(str::to_owned))
        .chain(SECRET_ENDINGS.map(|ending| format!("*{ending}")))
        .collect()
}

// Mood Code's own folders. The worktrees and scratch folders in them are the user's work, so those stay open.
#[derive(Default, Clone, Debug)]
pub struct Private {
    folders: Vec<PathBuf>,
    work: Vec<PathBuf>,
}

impl Private {
    pub fn new(data: &Path, home: Option<&Path>) -> Self {
        Self {
            work: vec![data.join("worktrees"), data.join("scratch")],
            folders: std::iter::once(data)
                .chain(home)
                .map(Path::to_path_buf)
                .collect(),
        }
    }

    // Read for each call: a folder can be made, or turned into a link, while the app runs.
    pub fn real(&self) -> Self {
        let real = |path: &PathBuf| {
            path.ancestors()
                .find_map(|folder| {
                    let rest = path.strip_prefix(folder).ok()?;
                    Some(folder.canonicalize().ok()?.join(rest))
                })
                .unwrap_or_else(|| path.clone())
        };
        Self {
            folders: self.folders.iter().map(real).collect(),
            work: self.work.iter().map(real).collect(),
        }
    }

    pub fn folders_in(&self, root: &Path) -> impl Iterator<Item = &PathBuf> {
        self.folders
            .iter()
            .filter(move |folder| folder.starts_with(root))
    }

    pub fn holds(&self, real: &Path) -> bool {
        let is_in = |folder: &PathBuf| real.starts_with(folder);
        self.folders.iter().any(is_in)
            && !self
                .work
                .iter()
                .any(|folder| is_in(folder) && real != folder)
    }
}

pub fn holds_private_key(bytes: &[u8]) -> bool {
    let head = &bytes[..bytes.len().min(4096)];
    memchr::memmem::find(head, b"-----BEGIN ").is_some()
        && memchr::memmem::find(head, b"PRIVATE KEY").is_some()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relative_paths_have_no_way_out() {
        for good in ["a.html", "./a.html", "a/b c/d.json", ".config/x", "a..b"] {
            assert!(clean_relative(good).is_ok(), "{good}");
        }
        for bad in [
            "",
            ".",
            "..",
            "./",
            "/etc/passwd",
            "../a",
            "a/../b",
            "a/..",
            "a//b",
            "a/./b",
            "a/",
            "C:/x",
            "c:x",
            "a\\b",
            "a\0b",
            "a\nb",
            "a/b.",
            "a /b",
        ] {
            assert!(clean_relative(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn secret_names_are_known_in_any_case() {
        for name in [
            ".env",
            ".ENV",
            ".env.local",
            ".envrc",
            "server.pem",
            "Server.KEY",
            "id_rsa",
            "ID_ED25519",
            ".netrc",
            "\u{212a}ey.\u{212a}EY",
        ] {
            assert!(is_secret_name(name), "{name}");
        }
        for open in ["env.ts", "id_rsa.pub", "keys.ts", "environment.md", "pem"] {
            assert!(!is_secret_name(open), "{open}");
        }
        assert!(holds_private_key(b"-----BEGIN OPENSSH PRIVATE KEY-----\nx"));
        assert!(!holds_private_key(b"-----BEGIN PUBLIC KEY-----\nx"));
    }

    #[cfg(unix)]
    mod links {
        use super::*;
        use std::os::unix::fs::symlink;

        fn folders() -> (tempfile::TempDir, PathBuf, PathBuf) {
            let temp = tempfile::tempdir().unwrap();
            let base = temp.path().canonicalize().unwrap();
            let (root, outside) = (base.join("root"), base.join("root-outside"));
            std::fs::create_dir_all(root.join("sub")).unwrap();
            std::fs::create_dir_all(&outside).unwrap();
            std::fs::write(root.join("sub/in.txt"), "in").unwrap();
            std::fs::write(outside.join("out.txt"), "out").unwrap();
            (temp, root, outside)
        }

        #[test]
        fn a_link_may_stay_inside_but_not_leave() {
            let (_temp, root, outside) = folders();
            symlink("sub/in.txt", root.join("ok.txt")).unwrap();
            symlink(outside.join("out.txt"), root.join("bad.txt")).unwrap();
            symlink(&outside, root.join("dir")).unwrap();
            let (path, bytes) = read_inside(&root, "ok.txt", 10).unwrap();
            assert_eq!((path, bytes), (root.join("sub/in.txt"), b"in".to_vec()));
            assert!(open_inside(&root, "bad.txt").is_err());
            assert!(open_inside(&root, "dir/out.txt").is_err());
            assert!(open_inside(&root, "../root-outside/out.txt").is_err());
            assert!(folder_inside(&root, "dir", false, &|_| Ok(())).is_err());
            assert!(folder_inside(&root, "dir/new", true, &|_| Ok(())).is_err());
            assert!(!outside.join("new").exists());
        }

        #[test]
        fn a_file_opened_before_a_link_is_swapped_in_is_still_the_checked_one() {
            let (_temp, root, outside) = folders();
            let opened = open_inside(&root, "sub/in.txt").unwrap();
            std::fs::remove_file(root.join("sub/in.txt")).unwrap();
            symlink(outside.join("out.txt"), root.join("sub/in.txt")).unwrap();
            assert_eq!(read_opened(opened, 10).unwrap(), b"in");

            let folder = folder_inside(&root, "sub", false, &|_| Ok(())).unwrap();
            std::fs::rename(root.join("sub"), root.join("moved")).unwrap();
            symlink(&outside, root.join("sub")).unwrap();
            folder.write("new.txt", b"new").unwrap();
            assert!(root.join("moved/new.txt").is_file());
            assert!(!outside.join("new.txt").exists());
        }

        #[test]
        fn writes_keep_the_mode_and_refuse_links() {
            use std::os::unix::fs::PermissionsExt;
            let (_temp, root, outside) = folders();
            let folder = folder_inside(&root, "sub/deeper/still", true, &|_| Ok(())).unwrap();
            assert_eq!(folder.path, root.join("sub/deeper/still"));
            folder.write("run.sh", b"one").unwrap();
            let file = root.join("sub/deeper/still/run.sh");
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
            folder.write("run.sh", b"two").unwrap();
            assert_eq!(std::fs::read(&file).unwrap(), b"two");
            assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o755);
            symlink(outside.join("out.txt"), folder.path.join("link")).unwrap();
            assert!(folder.write("link", b"x").is_err());
            assert_eq!(std::fs::read(outside.join("out.txt")).unwrap(), b"out");
            assert_eq!(std::fs::read_dir(&folder.path).unwrap().count(), 2);
        }

        #[test]
        fn pipes_folders_and_growing_files_are_refused() {
            let (_temp, root, _) = folders();
            let status = std::process::Command::new("mkfifo")
                .arg(root.join("pipe"))
                .status()
                .unwrap();
            assert!(status.success());
            assert!(open_inside(&root, "pipe").is_err());
            assert!(open_inside(&root, "sub").is_err());
            assert!(read_inside(&root, "sub/in.txt", 1).is_err());
        }
    }
}
