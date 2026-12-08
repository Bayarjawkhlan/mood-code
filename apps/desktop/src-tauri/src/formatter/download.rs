use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

use super::builtin::Tool;
use crate::error::{AppError, AppResult, blocking};

const PROGRESS_STEP: u64 = 256 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const STALL_TIMEOUT: Duration = Duration::from_secs(30);
const MAX_REDIRECTS: usize = 5;

// GitHub release assets redirect to its asset CDN; PyPI and npm files are served directly.
const DOWNLOAD_HOSTS: &[&str] = &[
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
    "pypi.org",
    "files.pythonhosted.org",
    "registry.npmjs.org",
];

#[derive(Debug, Clone, Copy)]
pub enum Archive {
    Binary,
    TarGz(&'static str),
    Zip(&'static str),
    // An npm tarball: everything under `package/` is unpacked, and `binary` is a file inside it.
    NpmPackage,
}

#[derive(Debug)]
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

// Checksums are the ones GitHub and PyPI publish for each asset; bump version, url, size and sha256 together.
#[cfg(target_arch = "aarch64")]
const RELEASES: &[Release] = &[
    Release {
        name: "Ruff",
        version: "0.17.6",
        dir: "ruff",
        binary: "ruff",
        url: "https://github.com/astral-sh/ruff/releases/download/0.17.6/ruff-aarch64-apple-darwin.tar.gz",
        sha256: "72a886253072cd1bb6a5978a33a5a7add848ee315a8b0f1589f164a11c26328d",
        size: 9_496_139,
        archive: Archive::TarGz("ruff-aarch64-apple-darwin/ruff"),
    },
    Release {
        name: "shfmt",
        version: "3.15.0",
        dir: "shfmt",
        binary: "shfmt",
        url: "https://github.com/mvdan/sh/releases/download/v3.15.0/shfmt_v3.15.0_darwin_arm64",
        sha256: "f47c095e05b61181986ae2043ff5025b6b7232ac194a75f519ab3f8e364653a9",
        size: 3_493_026,
        archive: Archive::Binary,
    },
    Release {
        name: "google-java-format",
        version: "2.0.0",
        dir: "google-java-format",
        binary: "google-java-format",
        url: "https://github.com/google/google-java-format/releases/download/v2.0.0/google-java-format_darwin-arm64",
        sha256: "04b13ad486bcc29ef64f7168c2d3eb330e73ae458610ba5bcf44f6018b655dc4",
        size: 31_549_264,
        archive: Archive::Binary,
    },
    Release {
        name: "clang-format",
        version: "23.1.5",
        dir: "clang-format",
        binary: "clang-format",
        url: "https://files.pythonhosted.org/packages/0a/a9/3a17b3eac861ae4d67dd1bed59672028ac66007da056691553ab6cfa1be5/clang_format-23.1.5-py2.py3-none-macosx_11_0_arm64.whl",
        sha256: "3fb740335d939dd02252cd5075050fc8858466b16cf9c1efa2f52da3baa816a7",
        size: 1_552_318,
        archive: Archive::Zip("clang_format/data/bin/clang-format"),
    },
];

// google-java-format publishes no Intel Mac build.
#[cfg(not(target_arch = "aarch64"))]
const RELEASES: &[Release] = &[
    Release {
        name: "Ruff",
        version: "0.17.6",
        dir: "ruff",
        binary: "ruff",
        url: "https://github.com/astral-sh/ruff/releases/download/0.17.6/ruff-x86_64-apple-darwin.tar.gz",
        sha256: "5e554db9c2663e1b84911446cab0a9fd4aa6d9a14dc751a4869d2f92209dcb70",
        size: 10_124_482,
        archive: Archive::TarGz("ruff-x86_64-apple-darwin/ruff"),
    },
    Release {
        name: "shfmt",
        version: "3.15.0",
        dir: "shfmt",
        binary: "shfmt",
        url: "https://github.com/mvdan/sh/releases/download/v3.15.0/shfmt_v3.15.0_darwin_amd64",
        sha256: "443074cbeda9421d3733e33f2600f918f92a0e3386dfd012379a7c933f06e89d",
        size: 3_695_184,
        archive: Archive::Binary,
    },
    Release {
        name: "clang-format",
        version: "23.1.5",
        dir: "clang-format",
        binary: "clang-format",
        url: "https://files.pythonhosted.org/packages/61/b0/a1d8cd44d504469b4e11d39bb56b7201f8680cbf611d22c8aa3b29cc57fd/clang_format-23.1.5-py2.py3-none-macosx_10_9_x86_64.whl",
        sha256: "32ec7498f9f1672dff2e65624cf317a1fd64e48a4f582d6c172d440c511bff00",
        size: 1_565_137,
        archive: Archive::Zip("clang_format/data/bin/clang-format"),
    },
];

pub fn release(tool: Tool) -> Option<&'static Release> {
    RELEASES.iter().find(|release| release.name == tool.name())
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

struct Checked<'a> {
    release: &'a Release,
    hasher: Sha256,
    received: u64,
}

impl<'a> Checked<'a> {
    fn new(release: &'a Release) -> Self {
        Self {
            release,
            hasher: Sha256::new(),
            received: 0,
        }
    }

    fn push(&mut self, chunk: &[u8]) -> AppResult<()> {
        self.received += chunk.len() as u64;
        if self.received > self.release.size {
            return Err(mismatch(self.release));
        }
        self.hasher.update(chunk);
        Ok(())
    }

    fn finish(self) -> AppResult<()> {
        let digest: String = self
            .hasher
            .finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        if self.received != self.release.size || digest != self.release.sha256 {
            return Err(mismatch(self.release));
        }
        Ok(())
    }
}

fn mismatch(release: &Release) -> AppError {
    AppError::msg(format!(
        "The {} download did not match its published checksum, so it was discarded. Try again.",
        release.name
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

async fn fetch(
    release: &Release,
    archive: &Path,
    on_progress: &mut impl FnMut(DownloadProgress),
) -> AppResult<()> {
    let network = |error: reqwest::Error| {
        AppError::msg(format!("Could not download {}: {error}", release.name))
    };
    let mut response = client()
        .map_err(network)?
        .get(release.url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(network)?;
    let total = release.size;
    let mut file = tokio::fs::File::create(archive).await?;
    let mut checked = Checked::new(release);
    let mut reported = 0u64;
    on_progress(DownloadProgress {
        downloaded: 0,
        total,
    });
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        checked.push(&chunk)?;
        file.write_all(&chunk).await?;
        if checked.received - reported >= PROGRESS_STEP {
            reported = checked.received;
            on_progress(DownloadProgress {
                downloaded: reported,
                total,
            });
        }
    }
    file.sync_all().await?;
    on_progress(DownloadProgress {
        downloaded: checked.received,
        total,
    });
    checked.finish()
}

fn extract(archive: &Path, kind: Archive, staging: &Path, binary: &str) -> AppResult<()> {
    let missing = |member: &str| AppError::msg(format!("The download has no {member} in it."));
    let target = staging.join(binary);
    match kind {
        Archive::Binary => {
            std::fs::copy(archive, &target)?;
        }
        Archive::TarGz(member) => {
            let decoder = flate2::read::GzDecoder::new(std::fs::File::open(archive)?);
            let mut tar = tar::Archive::new(decoder);
            let mut entry = tar
                .entries()?
                .filter_map(Result::ok)
                .find(|entry| entry.path().is_ok_and(|path| path == Path::new(member)))
                .ok_or_else(|| missing(member))?;
            let mut out = std::fs::File::create(&target)?;
            std::io::copy(&mut entry, &mut out)?;
        }
        Archive::Zip(member) => {
            let mut zip = zip::ZipArchive::new(std::fs::File::open(archive)?)
                .map_err(|error| AppError::msg(format!("Could not open the download: {error}")))?;
            let mut entry = zip.by_name(member).map_err(|_| missing(member))?;
            let mut bytes = Vec::new();
            entry.read_to_end(&mut bytes)?;
            std::fs::write(&target, bytes)?;
        }
        Archive::NpmPackage => {
            unpack_npm(archive, staging)?;
            if !target.is_file() {
                return Err(missing(binary));
            }
            return Ok(());
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o755))?;
    }
    Ok(())
}

// Only plain files and folders under `package/`; a link or a `..` in a path could write outside the staging folder.
fn unpack_npm(archive: &Path, staging: &Path) -> AppResult<()> {
    let decoder = flate2::read::GzDecoder::new(std::fs::File::open(archive)?);
    let mut tar = tar::Archive::new(decoder);
    for entry in tar.entries()? {
        let mut entry = entry?;
        let kind = entry.header().entry_type();
        if !kind.is_file() && !kind.is_dir() {
            continue;
        }
        let path = entry.path()?.into_owned();
        let Ok(relative) = path.strip_prefix("package") else {
            continue;
        };
        if relative.as_os_str().is_empty()
            || !relative
                .components()
                .all(|part| matches!(part, std::path::Component::Normal(_)))
        {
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

// Unpacks into a staging folder and moves it into place whole, so a half-written binary is never found. The working
// version is set aside, not deleted, until the new one is in place.
fn install_archive(managed: &Path, release: &Release, archive: &Path) -> AppResult<PathBuf> {
    let dir = tool_dir(managed, release);
    let staging = dir.join(format!(".staging-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&staging)?;
    let version = dir.join(release.version);
    let aside = dir.join(format!(".previous-{}", uuid::Uuid::new_v4()));
    let result = extract(archive, release.archive, &staging, release.binary).and_then(|()| {
        let had_version = version.exists();
        if had_version {
            std::fs::rename(&version, &aside)?;
        }
        if let Err(error) = std::fs::rename(&staging, &version) {
            if had_version {
                let _ = std::fs::rename(&aside, &version);
            }
            return Err(error.into());
        }
        Ok(())
    });
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&staging);
    }
    result?;
    for entry in std::fs::read_dir(&dir)?.filter_map(Result::ok) {
        if entry.file_name() != release.version {
            let _ = std::fs::remove_dir_all(entry.path())
                .or_else(|_| std::fs::remove_file(entry.path()));
        }
    }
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
    let fetched = fetch(release, &archive, &mut on_progress).await;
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

pub async fn uninstall(managed: &Path, release: &Release) -> AppResult<()> {
    let dir = tool_dir(managed, release);
    match tokio::fs::remove_dir_all(&dir).await {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake(bytes: &[u8], archive: Archive) -> Release {
        let sha256: String = Sha256::digest(bytes)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        Release {
            name: "shfmt",
            version: "1.0.0",
            dir: "shfmt",
            binary: "shfmt",
            url: "https://example.invalid/shfmt",
            sha256: Box::leak(sha256.into_boxed_str()),
            size: bytes.len() as u64,
            archive,
        }
    }

    #[test]
    fn every_pinned_release_has_a_sha256_and_an_official_source() {
        for release in RELEASES {
            assert_eq!(release.sha256.len(), 64, "{}", release.name);
            assert!(release.sha256.chars().all(|c| c.is_ascii_hexdigit()));
            assert!(
                release
                    .url
                    .starts_with("https://github.com/astral-sh/ruff/")
                    || release.url.starts_with("https://github.com/mvdan/sh/")
                    || release
                        .url
                        .starts_with("https://github.com/google/google-java-format/")
                    || release.url.starts_with("https://files.pythonhosted.org/"),
                "{}",
                release.url
            );
        }
    }

    #[test]
    fn checksum_accepts_the_exact_bytes_only() {
        let release = fake(b"#!/bin/sh\necho hi\n", Archive::Binary);
        let mut good = Checked::new(&release);
        good.push(b"#!/bin/sh\n").unwrap();
        good.push(b"echo hi\n").unwrap();
        assert!(good.finish().is_ok());

        let mut tampered = Checked::new(&release);
        tampered.push(b"#!/bin/sh\necho no\n").unwrap();
        assert!(tampered.finish().is_err());

        let mut short = Checked::new(&release);
        short.push(b"#!/bin/sh\n").unwrap();
        assert!(short.finish().is_err());

        let mut long = Checked::new(&release);
        assert!(long.push(b"#!/bin/sh\necho hi\nextra bytes").is_err());
    }

    #[test]
    fn a_plain_binary_is_installed_executable_and_old_versions_go() {
        let temp = tempfile::tempdir().unwrap();
        let managed = temp.path().join("formatters");
        let release = fake(b"binary", Archive::Binary);
        std::fs::create_dir_all(managed.join("shfmt/0.9.0")).unwrap();
        let archive = temp.path().join("download");
        std::fs::write(&archive, b"binary").unwrap();
        let path = install_archive(&managed, &release, &archive).unwrap();
        assert_eq!(path, managed.join("shfmt/1.0.0/shfmt"));
        assert_eq!(std::fs::read(&path).unwrap(), b"binary");
        assert!(super::super::builtin::is_executable(&path));
        assert!(!managed.join("shfmt/0.9.0").exists());
    }

    #[test]
    fn tar_gz_extracts_only_the_named_member() {
        let temp = tempfile::tempdir().unwrap();
        let archive = temp.path().join("ruff.tar.gz");
        let encoder = flate2::write::GzEncoder::new(
            std::fs::File::create(&archive).unwrap(),
            flate2::Compression::default(),
        );
        let mut builder = tar::Builder::new(encoder);
        for (name, body) in [
            ("pkg/README", &b"readme"[..]),
            ("pkg/ruff", &b"ruff-bin"[..]),
        ] {
            let mut header = tar::Header::new_gnu();
            header.set_size(body.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder.append_data(&mut header, name, body).unwrap();
        }
        builder.into_inner().unwrap().finish().unwrap();
        extract(&archive, Archive::TarGz("pkg/ruff"), temp.path(), "ruff").unwrap();
        assert_eq!(
            std::fs::read(temp.path().join("ruff")).unwrap(),
            b"ruff-bin"
        );
        assert!(extract(&archive, Archive::TarGz("pkg/other"), temp.path(), "ruff").is_err());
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
        let encoder = flate2::write::GzEncoder::new(
            std::fs::File::create(&archive).unwrap(),
            flate2::Compression::default(),
        );
        let mut builder = tar::Builder::new(encoder);
        for (name, body) in [
            ("package/package.json", &b"{}"[..]),
            ("package/lib/cli.mjs", &b"cli"[..]),
            ("elsewhere/file", &b"no"[..]),
        ] {
            let mut header = tar::Header::new_gnu();
            header.set_size(body.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder.append_data(&mut header, name, body).unwrap();
        }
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
        assert!(!staging.join("elsewhere").exists());
        let other = temp.path().join("other");
        std::fs::create_dir_all(&other).unwrap();
        assert!(extract(&archive, Archive::NpmPackage, &other, "lib/missing.mjs").is_err());
    }

    #[test]
    fn a_failed_install_keeps_the_installed_version() {
        let temp = tempfile::tempdir().unwrap();
        let managed = temp.path().join("formatters");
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
        let allowed = |url: &str| is_download_host(&reqwest::Url::parse(url).unwrap());
        assert!(allowed(
            "https://github.com/mvdan/sh/releases/download/v3.15.0/shfmt"
        ));
        assert!(allowed(
            "https://release-assets.githubusercontent.com/github-production-release-asset/1/2"
        ));
        assert!(allowed("https://objects.githubusercontent.com/x"));
        assert!(allowed("https://files.pythonhosted.org/packages/x.whl"));
        assert!(!allowed("http://github.com/mvdan/sh"));
        assert!(!allowed("https://github.com.evil.example/x"));
        assert!(!allowed("https://evil.example/github.com"));
        assert!(!allowed("https://user@example.com/"));
        for release in RELEASES {
            assert!(allowed(release.url), "{}", release.url);
        }
    }

    #[tokio::test]
    async fn uninstall_removes_only_the_tools_own_folder() {
        let temp = tempfile::tempdir().unwrap();
        let managed = temp.path().join("formatters");
        let release = fake(b"x", Archive::Binary);
        std::fs::create_dir_all(managed.join("shfmt/1.0.0")).unwrap();
        std::fs::create_dir_all(managed.join("ruff/0.17.6")).unwrap();
        uninstall(&managed, &release).await.unwrap();
        assert!(!managed.join("shfmt").exists());
        assert!(managed.join("ruff/0.17.6").exists());
        uninstall(&managed, &release).await.unwrap();
    }
}
