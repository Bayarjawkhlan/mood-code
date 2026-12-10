use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use base64::Engine;
use serde::Serialize;
use sha2::{Digest, Sha256, Sha512};
use tokio::io::AsyncWriteExt;

use crate::error::{AppError, AppResult, blocking};

const PROGRESS_STEP: u64 = 256 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const STALL_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_REDIRECTS: usize = 5;

// GitHub release assets redirect to its asset CDN; PyPI, npm, Eclipse, JetBrains and HashiCorp files come from their
// own hosts.
const DOWNLOAD_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "pypi.org",
    "files.pythonhosted.org",
    "registry.npmjs.org",
    "download.eclipse.org",
    "download.jetbrains.com",
    "download-cdn.jetbrains.com",
    "releases.hashicorp.com",
];

#[derive(Debug, Clone, Copy)]
pub enum Archive {
    Binary,
    // A single gzip-compressed file, as rust-analyzer ships.
    Gz,
    TarGz(&'static str),
    TarXz(&'static str),
    Zip(&'static str),
    // Everything under the prefix is unpacked with its modes; `binary` is a file inside it.
    TarGzTree(&'static str),
    ZipTree(&'static str),
    // An npm tarball: everything under `package/` is unpacked, and `binary` is a file inside it.
    NpmPackage,
}

#[derive(Debug, Clone, Copy)]
pub struct Release {
    pub name: &'static str,
    pub version: &'static str,
    pub dir: &'static str,
    pub binary: &'static str,
    pub url: &'static str,
    pub sha256: &'static str,
    pub size: u64,
    pub archive: Archive,
}

pub fn tool_dir(managed: &Path, release: &Release) -> PathBuf {
    managed.join(release.dir)
}

pub fn binary_path(managed: &Path, release: &Release) -> PathBuf {
    tool_dir(managed, release)
        .join(release.version)
        .join(release.binary)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub downloaded: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Expected<'a> {
    Sha256 { hex: &'a str, size: u64 },
    // npm's `integrity` field: `sha512-` and the base64 digest.
    Integrity { sri: &'a str, size: u64 },
}

impl Expected<'_> {
    fn size(self) -> u64 {
        match self {
            Self::Sha256 { size, .. } | Self::Integrity { size, .. } => size,
        }
    }
}

enum Hasher {
    Sha256(Sha256),
    Sha512(Sha512),
}

pub struct Checked<'a> {
    name: &'a str,
    expected: Expected<'a>,
    hasher: Hasher,
    received: u64,
}

impl<'a> Checked<'a> {
    pub fn new(name: &'a str, expected: Expected<'a>) -> Self {
        let hasher = match expected {
            Expected::Sha256 { .. } => Hasher::Sha256(Sha256::new()),
            Expected::Integrity { .. } => Hasher::Sha512(Sha512::new()),
        };
        Self {
            name,
            expected,
            hasher,
            received: 0,
        }
    }

    pub fn push(&mut self, chunk: &[u8]) -> AppResult<()> {
        self.received += chunk.len() as u64;
        if self.received > self.expected.size() {
            return Err(mismatch(self.name));
        }
        match &mut self.hasher {
            Hasher::Sha256(hasher) => hasher.update(chunk),
            Hasher::Sha512(hasher) => hasher.update(chunk),
        }
        Ok(())
    }

    pub fn finish(self) -> AppResult<()> {
        let matches = match (self.hasher, self.expected) {
            (Hasher::Sha256(hasher), Expected::Sha256 { hex, .. }) => {
                let digest: String = hasher
                    .finalize()
                    .iter()
                    .map(|byte| format!("{byte:02x}"))
                    .collect();
                digest == hex
            }
            (Hasher::Sha512(hasher), Expected::Integrity { sri, .. }) => {
                let digest = base64::engine::general_purpose::STANDARD.encode(hasher.finalize());
                sri.strip_prefix("sha512-") == Some(digest.as_str())
            }
            _ => false,
        };
        if self.received != self.expected.size() || !matches {
            return Err(mismatch(self.name));
        }
        Ok(())
    }
}

fn mismatch(name: &str) -> AppError {
    AppError::msg(format!(
        "The {name} download did not match its published checksum, so it was discarded. Try again."
    ))
}

fn is_download_host(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url
            .host_str()
            .is_some_and(|host| DOWNLOAD_HOSTS.contains(&host))
}

fn redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= MAX_REDIRECTS {
            attempt.error("too many redirects")
        } else if is_download_host(attempt.url()) {
            attempt.follow()
        } else {
            let message = format!(
                "redirected to {}, which is not an official source",
                attempt.url()
            );
            attempt.error(message)
        }
    })
}

fn client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(STALL_TIMEOUT)
        .redirect(redirect_policy())
        .https_only(true)
        .build()
}

// `offset` and `total` let several files report as one download.
pub async fn fetch_checked(
    name: &str,
    url: &str,
    expected: Expected<'_>,
    file: &Path,
    offset: u64,
    total: u64,
    on_progress: &mut (impl FnMut(DownloadProgress) + ?Sized),
) -> AppResult<()> {
    let network =
        |error: reqwest::Error| AppError::msg(format!("Could not download {name}: {error}"));
    let mut response = client()
        .map_err(network)?
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(network)?;
    let mut out = tokio::fs::File::create(file).await?;
    let mut checked = Checked::new(name, expected);
    let mut reported = 0u64;
    on_progress(DownloadProgress {
        downloaded: offset,
        total,
    });
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        checked.push(&chunk)?;
        out.write_all(&chunk).await?;
        if checked.received - reported >= PROGRESS_STEP {
            reported = checked.received;
            on_progress(DownloadProgress {
                downloaded: offset + reported,
                total,
            });
        }
    }
    out.sync_all().await?;
    on_progress(DownloadProgress {
        downloaded: offset + checked.received,
        total,
    });
    checked.finish()
}

fn set_mode(path: &Path, mode: u32) -> AppResult<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))?;
    }
    #[cfg(not(unix))]
    let _ = (path, mode);
    Ok(())
}

// Only plain, relative parts: a `..` or an absolute path in an archive could write outside the staging folder.
fn safe_relative(path: &Path) -> bool {
    !path.as_os_str().is_empty()
        && path
            .components()
            .all(|part| matches!(part, Component::Normal(_)))
}

// A link may point only to a sibling path that stays inside the tree it was unpacked into.
fn safe_link(link: &Path, target: &Path) -> bool {
    if target.is_absolute() {
        return false;
    }
    let mut depth = link.components().count() as i64 - 1;
    for part in target.components() {
        match part {
            Component::ParentDir => depth -= 1,
            Component::Normal(_) => depth += 1,
            Component::CurDir => {}
            _ => return false,
        }
        if depth < 0 {
            return false;
        }
    }
    true
}

fn write_link(target: &Path, link_to: &Path) -> AppResult<()> {
    #[cfg(unix)]
    std::os::unix::fs::symlink(link_to, target)?;
    #[cfg(not(unix))]
    let _ = (target, link_to);
    Ok(())
}

// Each folder on the way is resolved, so links unpacked earlier (`a -> .`, then `a/b -> ..`) cannot carry a later
// entry outside the staging folder. `root` must already be canonical.
fn dir_inside(root: &Path, relative: &Path) -> AppResult<Option<PathBuf>> {
    let mut dir = root.to_path_buf();
    for part in relative.components() {
        dir.push(part);
        if std::fs::symlink_metadata(&dir).is_err() {
            std::fs::create_dir(&dir)?;
        }
        match std::fs::canonicalize(&dir) {
            Ok(real) if real.starts_with(root) && real.is_dir() => dir = real,
            _ => return Ok(None),
        }
    }
    Ok(Some(dir))
}

// A link already at the target would send the write wherever it points, so it is replaced instead.
fn file_inside(root: &Path, relative: &Path) -> AppResult<Option<PathBuf>> {
    let (Some(parent), Some(name)) = (relative.parent(), relative.file_name()) else {
        return Ok(None);
    };
    let Some(dir) = dir_inside(root, parent)? else {
        return Ok(None);
    };
    let target = dir.join(name);
    match std::fs::symlink_metadata(&target) {
        Ok(meta) if meta.is_dir() => return Ok(None),
        Ok(_) => std::fs::remove_file(&target)?,
        Err(_) => {}
    }
    Ok(Some(target))
}

fn drop_escaping_links(root: &Path, dir: &Path) -> AppResult<()> {
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        let kind = entry.file_type()?;
        if kind.is_symlink() {
            if !std::fs::canonicalize(&path).is_ok_and(|real| real.starts_with(root)) {
                std::fs::remove_file(&path)?;
            }
        } else if kind.is_dir() {
            drop_escaping_links(root, &path)?;
        }
    }
    Ok(())
}

fn unpack_tar_tree(archive: &Path, prefix: &str, staging: &Path) -> AppResult<()> {
    let root = std::fs::canonicalize(staging)?;
    let decoder = flate2::read::GzDecoder::new(std::fs::File::open(archive)?);
    let mut tar = tar::Archive::new(decoder);
    for entry in tar.entries()? {
        let mut entry = entry?;
        let kind = entry.header().entry_type();
        let path = entry.path()?.into_owned();
        let Ok(relative) = path.strip_prefix(prefix) else {
            continue;
        };
        if !safe_relative(relative) {
            continue;
        }
        if kind.is_dir() {
            dir_inside(&root, relative)?;
            continue;
        }
        if !kind.is_symlink() && !kind.is_file() {
            continue;
        }
        let Some(target) = file_inside(&root, relative)? else {
            continue;
        };
        if kind.is_symlink() {
            if let Some(link_to) = entry.link_name()?.map(|link| link.into_owned())
                && safe_link(relative, &link_to)
            {
                write_link(&target, &link_to)?;
            }
            continue;
        }
        let mode = entry.header().mode().unwrap_or(0o644);
        let mut out = std::fs::File::create(&target)?;
        std::io::copy(&mut entry, &mut out)?;
        set_mode(&target, if mode & 0o111 != 0 { 0o755 } else { 0o644 })?;
    }
    drop_escaping_links(&root, &root)
}

const S_IFMT: u32 = 0o170000;
const S_IFLNK: u32 = 0o120000;

fn unpack_zip_tree(archive: &Path, prefix: &str, staging: &Path) -> AppResult<()> {
    let root = std::fs::canonicalize(staging)?;
    let mut zip = zip::ZipArchive::new(std::fs::File::open(archive)?)
        .map_err(|error| AppError::msg(format!("Could not open the download: {error}")))?;
    for index in 0..zip.len() {
        let mut entry = zip
            .by_index(index)
            .map_err(|error| AppError::msg(format!("Could not read the download: {error}")))?;
        let name = entry
            .name()
            .map_err(|error| AppError::msg(format!("Could not read the download: {error}")))?
            .into_owned();
        let Some(relative) = name.strip_prefix(prefix).map(Path::new) else {
            continue;
        };
        if !safe_relative(relative) {
            continue;
        }
        if entry.is_dir() {
            dir_inside(&root, relative)?;
            continue;
        }
        let Some(target) = file_inside(&root, relative)? else {
            continue;
        };
        let mode = entry.unix_mode().unwrap_or(0o644);
        if mode & S_IFMT == S_IFLNK {
            let mut link_to = String::new();
            entry.read_to_string(&mut link_to)?;
            let link_to = PathBuf::from(link_to);
            if safe_link(relative, &link_to) {
                write_link(&target, &link_to)?;
            }
            continue;
        }
        let mut out = std::fs::File::create(&target)?;
        std::io::copy(&mut entry, &mut out)?;
        set_mode(&target, if mode & 0o111 != 0 { 0o755 } else { 0o644 })?;
    }
    drop_escaping_links(&root, &root)
}

fn tar_member(decoder: impl Read, member: &str, target: &Path) -> std::io::Result<()> {
    let mut tar = tar::Archive::new(decoder);
    let mut entry = tar
        .entries()?
        .filter_map(Result::ok)
        .find(|entry| entry.path().is_ok_and(|path| path == Path::new(member)))
        .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::NotFound))?;
    let mut out = std::fs::File::create(target)?;
    std::io::copy(&mut entry, &mut out)?;
    Ok(())
}

pub fn extract(archive: &Path, kind: Archive, staging: &Path, binary: &str) -> AppResult<()> {
    let missing = |member: &str| AppError::msg(format!("The download has no {member} in it."));
    let target = staging.join(binary);
    match kind {
        Archive::Binary => {
            std::fs::copy(archive, &target)?;
        }
        Archive::Gz => {
            let mut decoder = flate2::read::GzDecoder::new(std::fs::File::open(archive)?);
            let mut out = std::fs::File::create(&target)?;
            std::io::copy(&mut decoder, &mut out)?;
        }
        Archive::TarGz(member) => {
            let decoder = flate2::read::GzDecoder::new(std::fs::File::open(archive)?);
            tar_member(decoder, member, &target).map_err(|_| missing(member))?;
        }
        Archive::TarXz(member) => {
            let decoder = lzma_rust2::XzReader::new(std::fs::File::open(archive)?, true);
            tar_member(decoder, member, &target).map_err(|_| missing(member))?;
        }
        Archive::Zip(member) => {
            let mut zip = zip::ZipArchive::new(std::fs::File::open(archive)?)
                .map_err(|error| AppError::msg(format!("Could not open the download: {error}")))?;
            let mut entry = zip.by_name(member).map_err(|_| missing(member))?;
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes)?;
            std::fs::write(&target, bytes)?;
        }
        Archive::TarGzTree(_) | Archive::ZipTree(_) | Archive::NpmPackage => {
            match kind {
                Archive::TarGzTree(prefix) => unpack_tar_tree(archive, prefix, staging)?,
                Archive::ZipTree(prefix) => unpack_zip_tree(archive, prefix, staging)?,
                _ => unpack_npm(archive, staging)?,
            }
            if !target.is_file() {
                return Err(missing(binary));
            }
            if !matches!(kind, Archive::NpmPackage) {
                set_mode(&target, 0o755)?;
            }
            return Ok(());
        }
    }
    set_mode(&target, 0o755)
}

// Only plain files and folders under `package/`; a link or a `..` in a path could write outside the staging folder.
pub fn unpack_npm(archive: &Path, staging: &Path) -> AppResult<()> {
    let decoder = flate2::read::GzDecoder::new(std::fs::File::open(archive)?);
    let mut tar = tar::Archive::new(decoder);
    for entry in tar.entries()? {
        let mut entry = entry?;
        let kind = entry.header().entry_type();
        if !kind.is_file() && !kind.is_dir() {
            continue;
        }
        let path = entry.path()?.into_owned();
        // Most packages use `package/`, a few publish under their own name; the first folder is the package.
        let mut parts = path.components();
        parts.next();
        let relative = parts.as_path();
        if !safe_relative(relative) {
            continue;
        }
        let target = staging.join(relative);
        if kind.is_dir() {
            std::fs::create_dir_all(&target)?;
            continue;
        }
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut out = std::fs::File::create(&target)?;
        std::io::copy(&mut entry, &mut out)?;
    }
    Ok(())
}

// Moves a finished staging folder into `<dir>/<version>` whole, so a half-written tool is never found. The working
// version is set aside, not deleted, until the new one is in place; other versions go afterwards.
pub fn move_into_place(dir: &Path, version: &str, staging: &Path) -> AppResult<()> {
    let target = dir.join(version);
    let aside = dir.join(format!(".previous-{}", uuid::Uuid::new_v4()));
    let had_version = target.exists();
    if had_version {
        std::fs::rename(&target, &aside)?;
    }
    if let Err(error) = std::fs::rename(staging, &target) {
        if had_version {
            let _ = std::fs::rename(&aside, &target);
        }
        return Err(error.into());
    }
    for entry in std::fs::read_dir(dir)?.filter_map(Result::ok) {
        if entry.file_name() != version {
            let _ = std::fs::remove_dir_all(entry.path())
                .or_else(|_| std::fs::remove_file(entry.path()));
        }
    }
    Ok(())
}

pub fn staging_dir(dir: &Path) -> AppResult<PathBuf> {
    let staging = dir.join(format!(".staging-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&staging)?;
    Ok(staging)
}

fn install_archive(managed: &Path, release: &Release, archive: &Path) -> AppResult<PathBuf> {
    let dir = tool_dir(managed, release);
    let staging = staging_dir(&dir)?;
    let result = extract(archive, release.archive, &staging, release.binary)
        .and_then(|()| move_into_place(&dir, release.version, &staging));
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    result?;
    Ok(binary_path(managed, release))
}

pub async fn install(
    managed: &Path,
    release: &'static Release,
    mut on_progress: impl FnMut(DownloadProgress),
) -> AppResult<PathBuf> {
    let dir = tool_dir(managed, release);
    tokio::fs::create_dir_all(&dir).await?;
    let archive = dir.join(format!(".download-{}.part", uuid::Uuid::new_v4()));
    let expected = Expected::Sha256 {
        hex: release.sha256,
        size: release.size,
    };
    let fetched = fetch_checked(
        release.name,
        release.url,
        expected,
        &archive,
        0,
        release.size,
        &mut on_progress,
    )
    .await;
    let installed = match fetched {
        Ok(()) => {
            let (managed, archive) = (managed.to_path_buf(), archive.clone());
            blocking(move || install_archive(&managed, release, &archive)).await
        }
        Err(error) => Err(error),
    };
    let _ = tokio::fs::remove_file(&archive).await;
    installed
}

pub async fn remove_dir(dir: &Path) -> AppResult<()> {
    match tokio::fs::remove_dir_all(dir).await {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

pub fn is_official(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|url| is_download_host(&url))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sha256_hex(bytes: &[u8]) -> String {
        Sha256::digest(bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect()
    }

    fn fake(bytes: &[u8], archive: Archive) -> Release {
        Release {
            name: "shfmt",
            version: "1.0.0",
            dir: "shfmt",
            binary: "shfmt",
            url: "https://example.invalid/shfmt",
            sha256: Box::leak(sha256_hex(bytes).into_boxed_str()),
            size: bytes.len() as u64,
            archive,
        }
    }

    fn tar_gz(
        path: &Path,
        files: &[(&str, &[u8], u32)],
    ) -> tar::Builder<flate2::write::GzEncoder<std::fs::File>> {
        let encoder = flate2::write::GzEncoder::new(
            std::fs::File::create(path).unwrap(),
            flate2::Compression::default(),
        );
        let mut builder = tar::Builder::new(encoder);
        for (name, body, mode) in files {
            let mut header = tar::Header::new_gnu();
            header.set_size(body.len() as u64);
            header.set_mode(*mode);
            header.set_cksum();
            builder.append_data(&mut header, name, *body).unwrap();
        }
        builder
    }

    #[test]
    fn sha256_checks_accept_the_exact_bytes_only() {
        let hex = sha256_hex(b"#!/bin/sh\necho hi\n");
        let expected = Expected::Sha256 {
            hex: &hex,
            size: 18,
        };
        let mut good = Checked::new("x", expected);
        good.push(b"#!/bin/sh\n").unwrap();
        good.push(b"echo hi\n").unwrap();
        assert!(good.finish().is_ok());

        let mut tampered = Checked::new("x", expected);
        tampered.push(b"#!/bin/sh\necho no\n").unwrap();
        assert!(tampered.finish().is_err());

        let mut short = Checked::new("x", expected);
        short.push(b"#!/bin/sh\n").unwrap();
        assert!(short.finish().is_err());

        let mut long = Checked::new("x", expected);
        assert!(long.push(b"#!/bin/sh\necho hi\nextra bytes").is_err());
    }

    #[test]
    fn npm_integrity_is_a_base64_sha512() {
        let sri = format!(
            "sha512-{}",
            base64::engine::general_purpose::STANDARD.encode(Sha512::digest(b"tarball"))
        );
        let expected = Expected::Integrity { sri: &sri, size: 7 };
        let mut good = Checked::new("x", expected);
        good.push(b"tarball").unwrap();
        assert!(good.finish().is_ok());
        let mut bad = Checked::new("x", expected);
        bad.push(b"tarbalL").unwrap();
        assert!(bad.finish().is_err());
    }

    #[test]
    fn a_plain_binary_is_installed_executable_and_old_versions_go() {
        let temp = tempfile::tempdir().unwrap();
        let managed = temp.path().join("plugins/shell");
        let release = fake(b"binary", Archive::Binary);
        std::fs::create_dir_all(managed.join("shfmt/0.9.0")).unwrap();
        let archive = temp.path().join("download");
        std::fs::write(&archive, b"binary").unwrap();
        let path = install_archive(&managed, &release, &archive).unwrap();
        assert_eq!(path, managed.join("shfmt/1.0.0/shfmt"));
        assert_eq!(std::fs::read(&path).unwrap(), b"binary");
        assert!(crate::formatter::builtin::is_executable(&path));
        assert!(!managed.join("shfmt/0.9.0").exists());
    }

    #[test]
    fn a_gzip_file_is_decompressed() {
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path().join("ra.gz");
        let mut encoder = flate2::write::GzEncoder::new(
            std::fs::File::create(&archive).unwrap(),
            flate2::Compression::default(),
        );
        std::io::Write::write_all(&mut encoder, b"rust-analyzer").unwrap();
        encoder.finish().unwrap();
        extract(&archive, Archive::Gz, temp.path(), "rust-analyzer").unwrap();
        assert_eq!(
            std::fs::read(temp.path().join("rust-analyzer")).unwrap(),
            b"rust-analyzer"
        );
    }

    #[test]
    fn tar_gz_extracts_only_the_named_member() {
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path().join("ruff.tar.gz");
        let builder = tar_gz(
            &archive,
            &[
                ("pkg/README", b"readme", 0o644),
                ("pkg/ruff", b"ruff-bin", 0o644),
            ],
        );
        builder.into_inner().unwrap().finish().unwrap();
        extract(&archive, Archive::TarGz("pkg/ruff"), temp.path(), "ruff").unwrap();
        assert_eq!(
            std::fs::read(temp.path().join("ruff")).unwrap(),
            b"ruff-bin"
        );
        assert!(extract(&archive, Archive::TarGz("pkg/other"), temp.path(), "ruff").is_err());
    }

    #[test]
    fn tar_xz_extracts_only_the_named_member() {
        let temp = tempfile::tempdir().unwrap();
        let mut tar = tar::Builder::new(Vec::new());
        for (path, bytes) in [("README.md", &b"readme"[..]), ("zls", &b"zls-bin"[..])] {
            let mut header = tar::Header::new_gnu();
            header.set_size(bytes.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            tar.append_data(&mut header, path, bytes).unwrap();
        }
        let archive = temp.path().join("zls.tar.xz");
        let mut writer = lzma_rust2::XzWriter::new(
            std::fs::File::create(&archive).unwrap(),
            lzma_rust2::XzOptions::with_preset(1),
        )
        .unwrap();
        std::io::Write::write_all(&mut writer, &tar.into_inner().unwrap()).unwrap();
        writer.finish().unwrap();
        extract(&archive, Archive::TarXz("zls"), temp.path(), "zls").unwrap();
        assert_eq!(std::fs::read(temp.path().join("zls")).unwrap(), b"zls-bin");
        assert!(extract(&archive, Archive::TarXz("other"), temp.path(), "zls").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_tar_tree_keeps_modes_and_safe_links_only() {
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path().join("jdtls.tar.gz");
        let mut builder = tar_gz(
            &archive,
            &[
                ("bin/jdtls", b"#!/bin/sh", 0o755),
                ("plugins/launcher.jar", b"jar", 0o644),
            ],
        );
        for (name, target) in [
            ("bin/up", "../plugins/launcher.jar"),
            ("bin/out", "/etc/passwd"),
        ] {
            let mut link = tar::Header::new_gnu();
            link.set_entry_type(tar::EntryType::Symlink);
            link.set_size(0);
            builder.append_link(&mut link, name, target).unwrap();
        }
        builder.into_inner().unwrap().finish().unwrap();
        let staging = temp.path().join("staging");
        std::fs::create_dir_all(&staging).unwrap();
        extract(&archive, Archive::TarGzTree(""), &staging, "bin/jdtls").unwrap();
        assert!(crate::formatter::builtin::is_executable(
            &staging.join("bin/jdtls")
        ));
        assert!(!crate::formatter::builtin::is_executable(
            &staging.join("plugins/launcher.jar")
        ));
        assert_eq!(std::fs::read(staging.join("bin/up")).unwrap(), b"jar");
        assert!(std::fs::symlink_metadata(staging.join("bin/out")).is_err());
        assert!(!temp.path().join("escape").exists());
    }

    #[cfg(unix)]
    #[test]
    fn chained_links_cannot_carry_a_write_out_of_the_tree() {
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path().join("chain.tar.gz");
        let mut builder = tar_gz(&archive, &[]);
        for (name, target) in [("a", "."), ("a/b", "..")] {
            let mut link = tar::Header::new_gnu();
            link.set_entry_type(tar::EntryType::Symlink);
            link.set_size(0);
            builder.append_link(&mut link, name, target).unwrap();
        }
        for (name, body) in [("b/x", &b"escaped"[..]), ("bin/tool", &b"tool"[..])] {
            let mut header = tar::Header::new_gnu();
            header.set_size(body.len() as u64);
            header.set_mode(0o755);
            header.set_cksum();
            builder.append_data(&mut header, name, body).unwrap();
        }
        builder.into_inner().unwrap().finish().unwrap();
        let staging = temp.path().join("staging");
        std::fs::create_dir_all(&staging).unwrap();
        extract(&archive, Archive::TarGzTree(""), &staging, "bin/tool").unwrap();
        assert!(!temp.path().join("x").exists());
        assert!(std::fs::symlink_metadata(staging.join("b")).is_err());
        assert!(staging.join("bin/tool").is_file());
    }

    #[cfg(unix)]
    #[test]
    fn a_zip_tree_unpacks_under_its_prefix_with_modes() {
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path().join("clangd.whl");
        let mut writer = zip::ZipWriter::new(std::fs::File::create(&archive).unwrap());
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, body, mode) in [
            ("clangd/__init__.py", &b"py"[..], 0o644),
            ("clangd/data/bin/clangd", &b"clangd-bin"[..], 0o755),
            (
                "clangd/data/lib/clang/22/include/stddef.h",
                &b"h"[..],
                0o644,
            ),
        ] {
            writer
                .start_file(name, options.unix_permissions(mode))
                .unwrap();
            std::io::Write::write_all(&mut writer, body).unwrap();
        }
        writer.finish().unwrap();
        let staging = temp.path().join("staging");
        std::fs::create_dir_all(&staging).unwrap();
        extract(
            &archive,
            Archive::ZipTree("clangd/data/"),
            &staging,
            "bin/clangd",
        )
        .unwrap();
        assert!(crate::formatter::builtin::is_executable(
            &staging.join("bin/clangd")
        ));
        assert!(staging.join("lib/clang/22/include/stddef.h").is_file());
        assert!(!staging.join("__init__.py").exists());
    }

    #[test]
    fn zip_extracts_only_the_named_member() {
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path().join("tool.whl");
        let mut writer = zip::ZipWriter::new(std::fs::File::create(&archive).unwrap());
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (name, body) in [
            ("clang_format/__init__.py", &b"py"[..]),
            ("clang_format/data/bin/clang-format", &b"clang-bin"[..]),
        ] {
            writer.start_file(name, options).unwrap();
            std::io::Write::write_all(&mut writer, body).unwrap();
        }
        writer.finish().unwrap();
        extract(
            &archive,
            Archive::Zip("clang_format/data/bin/clang-format"),
            temp.path(),
            "clang-format",
        )
        .unwrap();
        assert_eq!(
            std::fs::read(temp.path().join("clang-format")).unwrap(),
            b"clang-bin"
        );
    }

    #[test]
    fn an_npm_package_unpacks_its_files_and_nothing_else() {
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path().join("pkg.tgz");
        let mut builder = tar_gz(
            &archive,
            &[
                ("package/package.json", b"{}", 0o644),
                ("package/lib/cli.mjs", b"cli", 0o644),
            ],
        );
        let mut link = tar::Header::new_gnu();
        link.set_entry_type(tar::EntryType::Symlink);
        link.set_size(0);
        builder
            .append_link(&mut link, "package/lib/escape", "/etc/passwd")
            .unwrap();
        builder.into_inner().unwrap().finish().unwrap();
        let staging = temp.path().join("staging");
        std::fs::create_dir_all(&staging).unwrap();
        extract(&archive, Archive::NpmPackage, &staging, "lib/cli.mjs").unwrap();
        assert_eq!(std::fs::read(staging.join("lib/cli.mjs")).unwrap(), b"cli");
        assert!(staging.join("package.json").is_file());
        assert!(!staging.join("lib/escape").exists());
        assert!(!temp.path().join("escape").exists());
        let other = temp.path().join("other");
        std::fs::create_dir_all(&other).unwrap();
        assert!(extract(&archive, Archive::NpmPackage, &other, "lib/missing.mjs").is_err());
    }

    #[test]
    fn a_failed_install_keeps_the_installed_version() {
        let temp = tempfile::tempdir().unwrap();
        let managed = temp.path().join("plugins/shell");
        let release = fake(b"new", Archive::Binary);
        std::fs::create_dir_all(managed.join("shfmt/1.0.0")).unwrap();
        std::fs::write(managed.join("shfmt/1.0.0/shfmt"), b"old").unwrap();
        let archive = temp.path().join("download");
        std::fs::write(&archive, b"new").unwrap();
        let path = install_archive(&managed, &release, &archive).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"new");
        assert_eq!(std::fs::read_dir(managed.join("shfmt")).unwrap().count(), 1);

        let bad = fake(b"x", Archive::TarGz("pkg/shfmt"));
        assert!(install_archive(&managed, &bad, &archive).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"new");
        assert_eq!(std::fs::read_dir(managed.join("shfmt")).unwrap().count(), 1);
    }

    #[test]
    fn downloads_follow_only_https_redirects_to_official_hosts() {
        assert!(is_official(
            "https://github.com/mvdan/sh/releases/download/v3.15.0/shfmt"
        ));
        assert!(is_official(
            "https://release-assets.githubusercontent.com/github-production-release-asset/1/2"
        ));
        assert!(is_official("https://download-cdn.jetbrains.com/x.vsix"));
        assert!(is_official("https://files.pythonhosted.org/packages/x.whl"));
        assert!(!is_official("http://github.com/mvdan/sh"));
        assert!(!is_official("https://github.com.evil.example/x"));
        assert!(!is_official("https://evil.example/github.com"));
    }

    #[test]
    fn links_may_not_leave_their_tree() {
        assert!(safe_link(Path::new("a/b/link"), Path::new("../c")));
        assert!(safe_link(Path::new("a/link"), Path::new("b/c")));
        assert!(!safe_link(Path::new("link"), Path::new("../x")));
        assert!(!safe_link(Path::new("a/link"), Path::new("/etc/passwd")));
        assert!(!safe_link(Path::new("a/link"), Path::new("../../x")));
    }

    #[tokio::test]
    async fn removing_a_tool_folder_is_quiet_when_it_is_gone() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("shfmt");
        std::fs::create_dir_all(dir.join("1.0.0")).unwrap();
        remove_dir(&dir).await.unwrap();
        assert!(!dir.exists());
        remove_dir(&dir).await.unwrap();
    }
}
