use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use reqwest::{StatusCode, Url};
use serde::Serialize;
use tokio::io::AsyncReadExt;
use tokio::process::Command;

use crate::appearance::themes::{cause, is_public_host, url_client};
use crate::error::{AppError, AppResult};
use crate::git::{gh, gh_status};
use crate::system::process;

use super::link::SkillLink;
use super::scan::{MAX_SKILL_BYTES, name_and_description};

const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_DOWNLOAD_BYTES: usize = 50 * 1024 * 1024;
const MAX_UNPACKED_BYTES: u64 = 200 * 1024 * 1024;
const MAX_ENTRIES: usize = 10_000;
const MAX_DEPTH: usize = 8;
const MAX_REVIEW_FILES: usize = 500;
const SKIPPED_DIRS: [&str; 2] = [".git", "node_modules"];
const GITHUB_HOSTS: [&str; 4] = [
    "api.github.com",
    "codeload.github.com",
    "github.com",
    "objects.githubusercontent.com",
];

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CandidateFile {
    path: String,
    size: u64,
    is_flagged: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub key: String,
    pub name: String,
    pub description: String,
    pub install_name: String,
    pub skill_md: String,
    pub files: Vec<CandidateFile>,
    pub file_count: usize,
}

struct Budget {
    entries: usize,
    bytes: u64,
}

impl Budget {
    fn new() -> Self {
        Self {
            entries: 0,
            bytes: 0,
        }
    }

    fn take(&mut self, size: u64) -> AppResult<()> {
        self.entries += 1;
        self.bytes = self.bytes.saturating_add(size);
        if self.entries > MAX_ENTRIES || self.bytes > MAX_UNPACKED_BYTES {
            return Err(AppError::msg(
                "The download is larger than Mood Code unpacks for a skill.",
            ));
        }
        Ok(())
    }
}

fn outside_error() -> AppError {
    AppError::msg("The archive has a file that points outside its folder, so nothing was unpacked.")
}

// Zip slip: only plain names below the target are written; `..`, roots and drive prefixes refuse the archive.
fn safe_relative(path: &Path, strip: usize) -> AppResult<Option<PathBuf>> {
    let mut parts = Vec::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => parts.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(outside_error());
            }
        }
    }
    if parts.len() <= strip {
        return Ok(None);
    }
    Ok(Some(parts[strip..].iter().collect()))
}

fn write_file(target: &Path, reader: &mut impl Read, size: u64, executable: bool) -> AppResult<()> {
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut file = std::fs::File::create(target)?;
    let copied = std::io::copy(&mut reader.take(size), &mut file)?;
    if copied != size {
        return Err(AppError::msg("The archive ended early."));
    }
    file.flush()?;
    set_mode(target, executable)?;
    Ok(())
}

#[cfg(unix)]
fn set_mode(path: &Path, executable: bool) -> AppResult<()> {
    use std::os::unix::fs::PermissionsExt;
    let mode = if executable { 0o755 } else { 0o644 };
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))?;
    Ok(())
}

#[cfg(not(unix))]
fn set_mode(_path: &Path, _executable: bool) -> AppResult<()> {
    Ok(())
}

// GitHub tarballs wrap everything in one `owner-repo-sha/` folder, which `strip` removes. Links of any kind are
// dropped: a skill only needs plain files, and a link could point anywhere once installed.
pub fn unpack_tar_gz(bytes: &[u8], into: &Path, strip: usize) -> AppResult<()> {
    let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(bytes));
    let mut budget = Budget::new();
    let entries = archive
        .entries()
        .map_err(|_| AppError::msg("The download is not a readable archive."))?;
    for entry in entries {
        let mut entry =
            entry.map_err(|_| AppError::msg("The download is not a readable archive."))?;
        let kind = entry.header().entry_type();
        let size = if kind.is_file() { entry.size() } else { 0 };
        budget.take(size)?;
        let path = entry.path()?.into_owned();
        let Some(relative) = safe_relative(&path, strip)? else {
            continue;
        };
        if kind.is_dir() {
            std::fs::create_dir_all(into.join(relative))?;
            continue;
        }
        if !kind.is_file() {
            continue;
        }
        let executable = entry.header().mode().is_ok_and(|mode| mode & 0o111 != 0);
        write_file(&into.join(relative), &mut entry, size, executable)?;
    }
    Ok(())
}

pub fn unpack_zip(bytes: &[u8], into: &Path) -> AppResult<()> {
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes))
        .map_err(|_| AppError::msg("The download is not a readable .zip file."))?;
    let mut budget = Budget::new();
    for index in 0..archive.len() {
        let mut file = archive
            .by_index(index)
            .map_err(|_| AppError::msg("The .zip file is damaged."))?;
        let is_file = !file.is_dir() && !file.is_symlink();
        let size = if is_file { file.size() } else { 0 };
        budget.take(size)?;
        if file.is_symlink() {
            continue;
        }
        let relative = file.enclosed_name().ok_or_else(outside_error)?;
        let Some(relative) = safe_relative(&relative, 0)? else {
            continue;
        };
        if file.is_dir() {
            std::fs::create_dir_all(into.join(relative))?;
            continue;
        }
        let executable = file.unix_mode().is_some_and(|mode| mode & 0o111 != 0);
        write_file(&into.join(relative), &mut file, size, executable)?;
    }
    Ok(())
}

pub fn is_safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && !name.starts_with('.')
        && name
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '-' | '_' | '.'))
}

#[cfg(unix)]
fn is_executable(meta: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::PermissionsExt;
    meta.permissions().mode() & 0o111 != 0
}

#[cfg(not(unix))]
fn is_executable(_meta: &std::fs::Metadata) -> bool {
    false
}

fn walk_files(root: &Path, dir: &Path, depth: usize, files: &mut Vec<CandidateFile>) {
    let Ok(listing) = std::fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = listing.filter_map(Result::ok).collect();
    entries.sort_by_key(std::fs::DirEntry::file_name);
    for entry in entries {
        let Ok(meta) = std::fs::symlink_metadata(entry.path()) else {
            continue;
        };
        let path = entry.path();
        if meta.is_dir() {
            if depth < MAX_DEPTH {
                walk_files(root, &path, depth + 1, files);
            }
            continue;
        }
        if !meta.is_file() {
            continue;
        }
        let relative = path.strip_prefix(root).unwrap_or(&path);
        let in_scripts = relative
            .components()
            .next()
            .is_some_and(|first| first.as_os_str() == "scripts");
        files.push(CandidateFile {
            path: relative.to_string_lossy().replace('\\', "/"),
            size: meta.len(),
            is_flagged: in_scripts || is_executable(&meta),
        });
    }
}

fn candidate(root: &Path, dir: &Path) -> Option<Candidate> {
    let skill_md = dir.join("SKILL.md");
    let meta = std::fs::symlink_metadata(&skill_md).ok()?;
    if !meta.is_file() || meta.len() > MAX_SKILL_BYTES {
        return None;
    }
    let text = std::fs::read_to_string(&skill_md).ok()?;
    let (name, description) = name_and_description(&text)?;
    let folder_name = dir
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let install_name = [name.as_str(), folder_name.as_str()]
        .into_iter()
        .find(|candidate| is_safe_name(candidate))?
        .to_owned();
    let mut files = Vec::new();
    walk_files(dir, dir, 0, &mut files);
    let file_count = files.len();
    files.truncate(MAX_REVIEW_FILES);
    let relative = dir.strip_prefix(root).unwrap_or(dir);
    let key = if relative.as_os_str().is_empty() {
        ".".to_owned()
    } else {
        relative.to_string_lossy().replace('\\', "/")
    };
    Some(Candidate {
        key,
        name,
        description,
        install_name,
        skill_md: text,
        files,
        file_count,
    })
}

fn find_in(root: &Path, dir: &Path, depth: usize, found: &mut Vec<Candidate>) {
    if let Some(skill) = candidate(root, dir) {
        found.push(skill);
        return;
    }
    if depth >= MAX_DEPTH {
        return;
    }
    let Ok(listing) = std::fs::read_dir(dir) else {
        return;
    };
    let mut dirs: Vec<PathBuf> = listing
        .filter_map(Result::ok)
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|entry| {
            !SKIPPED_DIRS
                .iter()
                .any(|skipped| entry.file_name() == *skipped)
        })
        .map(|entry| entry.path())
        .collect();
    dirs.sort();
    for child in dirs {
        find_in(root, &child, depth + 1, found);
    }
}

// Every folder holding a SKILL.md with a name and a description; a skill's own subfolders are its files.
pub fn find_candidates(root: &Path) -> Vec<Candidate> {
    let mut found = Vec::new();
    find_in(root, root, 0, &mut found);
    found
}

pub fn narrow(
    candidates: Vec<Candidate>,
    skill: Option<&str>,
    label: &str,
) -> AppResult<Vec<Candidate>> {
    if candidates.is_empty() {
        return Err(AppError::msg(
            "No skill found at this link: no folder has a SKILL.md with a name and a description.",
        ));
    }
    let Some(skill) = skill else {
        return Ok(candidates);
    };
    let matching: Vec<Candidate> = candidates
        .into_iter()
        .filter(|candidate| {
            candidate.name == skill
                || candidate.install_name == skill
                || candidate.key.rsplit('/').next() == Some(skill)
        })
        .collect();
    if matching.is_empty() {
        return Err(AppError::msg(format!("No skill named {skill} in {label}.")));
    }
    Ok(matching)
}

fn github_client() -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(DOWNLOAD_TIMEOUT)
        .https_only(true)
        .user_agent("Mood Code")
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            let allowed = attempt
                .url()
                .host_str()
                .is_some_and(|host| GITHUB_HOSTS.contains(&host));
            if attempt.previous().len() > 5 || !allowed {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .build()
        .map_err(|error| AppError::msg(format!("Could not reach GitHub: {}", cause(&error))))
}

async fn read_capped(mut response: reqwest::Response, cap: usize) -> AppResult<Vec<u8>> {
    let too_large = || AppError::msg("The download is larger than Mood Code accepts for a skill.");
    if response
        .content_length()
        .is_some_and(|length| length > cap as u64)
    {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| AppError::msg(format!("The download stopped: {}", cause(&error))))?
    {
        if bytes.len() + chunk.len() > cap {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn tarball_path(owner: &str, repo: &str, git_ref: Option<&str>) -> String {
    match git_ref {
        Some(git_ref) => format!("repos/{owner}/{repo}/tarball/{git_ref}"),
        None => format!("repos/{owner}/{repo}/tarball"),
    }
}

async fn anonymous_tarball(owner: &str, repo: &str, git_ref: Option<&str>) -> AppResult<Vec<u8>> {
    let url = format!(
        "https://api.github.com/{}",
        tarball_path(owner, repo, git_ref)
    );
    let response = github_client()?
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|error| AppError::msg(format!("Could not reach GitHub: {}", cause(&error))))?;
    let status = response.status();
    let out_of_requests = response
        .headers()
        .get("x-ratelimit-remaining")
        .is_some_and(|value| value == "0");
    if status == StatusCode::NOT_FOUND {
        return Err(AppError::msg(format!(
            "{owner}/{repo} was not found. If it is private, sign in with `gh auth login` and try again."
        )));
    }
    if out_of_requests || status == StatusCode::TOO_MANY_REQUESTS {
        return Err(AppError::msg(
            "GitHub’s limit for downloads without signing in is reached. Sign in with `gh auth login`, or try again in an hour.",
        ));
    }
    if !status.is_success() {
        return Err(AppError::msg(format!(
            "GitHub answered {status} for {owner}/{repo}."
        )));
    }
    read_capped(response, MAX_DOWNLOAD_BYTES).await
}

struct CappedOutput {
    success: bool,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
}

fn too_large() -> AppError {
    AppError::msg("The download is larger than Mood Code accepts for a skill.")
}

// Stdout is read as it arrives and the process is killed at `cap`, so a huge download never sits in memory whole.
async fn output_capped(
    mut command: Command,
    cap: usize,
    limit: Duration,
) -> AppResult<CappedOutput> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    process::in_own_group(&mut command);
    let program = command.as_std().get_program().to_string_lossy().to_string();
    let mut child = command
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not run {program}: {error}")))?;
    let pid = child.id();
    let (Some(mut stdout), Some(mut stderr)) = (child.stdout.take(), child.stderr.take()) else {
        return Err(AppError::msg(format!("Could not read {program}'s output.")));
    };
    let errors = tokio::spawn(async move {
        let mut bytes = Vec::new();
        let _ = stderr.read_to_end(&mut bytes).await;
        bytes
    });
    let run = async {
        let mut bytes = Vec::new();
        let mut chunk = vec![0u8; 64 * 1024];
        loop {
            let read = stdout.read(&mut chunk).await?;
            if read == 0 {
                break;
            }
            if bytes.len() + read > cap {
                return Err(too_large());
            }
            bytes.extend_from_slice(&chunk[..read]);
        }
        let status = child.wait().await?;
        Ok((status, bytes))
    };
    let result = match tokio::time::timeout(limit, run).await {
        Ok(result) => result,
        Err(_) => Err(AppError::msg(format!(
            "{program} did not finish within {} seconds",
            limit.as_secs()
        ))),
    };
    let (status, stdout) = match result {
        Ok(done) => done,
        Err(error) => {
            process::kill_group(pid);
            errors.abort();
            return Err(error);
        }
    };
    Ok(CappedOutput {
        success: status.success(),
        stdout,
        stderr: errors.await.unwrap_or_default(),
    })
}

async fn gh_tarball(owner: &str, repo: &str, git_ref: Option<&str>) -> AppResult<Vec<u8>> {
    let mut command = gh();
    command.arg("api").arg(tarball_path(owner, repo, git_ref));
    let result = output_capped(command, MAX_DOWNLOAD_BYTES, DOWNLOAD_TIMEOUT).await?;
    if result.success {
        return Ok(result.stdout);
    }
    let stderr = String::from_utf8_lossy(&result.stderr);
    if stderr.contains("404") || stderr.contains("Not Found") {
        return Err(AppError::msg(format!(
            "{owner}/{repo} was not found, or your GitHub account can’t see it."
        )));
    }
    Err(AppError::msg(format!(
        "gh could not download {owner}/{repo}: {}",
        stderr.trim()
    )))
}

async fn public_get(url: &Url, cap: usize) -> AppResult<Vec<u8>> {
    if !is_public_host(url) {
        return Err(AppError::msg(
            "Mood Code only downloads skills from public https links, not from this computer or a private network.",
        ));
    }
    let response = url_client(DOWNLOAD_TIMEOUT)?
        .get(url.clone())
        .send()
        .await
        .map_err(|error| {
            AppError::msg(format!("Could not download the skill: {}", cause(&error)))
        })?;
    let status = response.status();
    if status.is_redirection() {
        return Err(AppError::msg(
            "The link redirects elsewhere. Paste the final https:// link instead.",
        ));
    }
    if status == StatusCode::NOT_FOUND {
        return Err(AppError::msg("Nothing was found at this link."));
    }
    if !status.is_success() {
        return Err(AppError::msg(format!("The link answered {status}.")));
    }
    read_capped(response, cap).await
}

// Everything lands in `into`, a temporary folder; nothing fetched is ever run.
pub async fn fetch(link: &SkillLink, into: &Path) -> AppResult<PathBuf> {
    match link {
        SkillLink::Repo {
            owner,
            repo,
            git_ref,
            path,
            ..
        } => {
            let signed_in = gh_status().await.authenticated;
            let bytes = if signed_in {
                gh_tarball(owner, repo, git_ref.as_deref()).await?
            } else {
                anonymous_tarball(owner, repo, git_ref.as_deref()).await?
            };
            let target = into.to_path_buf();
            crate::error::blocking(move || unpack_tar_gz(&bytes, &target, 1)).await?;
            match path {
                Some(path) => {
                    let narrowed = into.join(path);
                    if !narrowed.is_dir() {
                        return Err(AppError::msg(format!(
                            "No folder {path} in {owner}/{repo}."
                        )));
                    }
                    Ok(narrowed)
                }
                None => Ok(into.to_path_buf()),
            }
        }
        SkillLink::File { url } => {
            let bytes =
                public_get(url, usize::try_from(MAX_SKILL_BYTES).unwrap_or(usize::MAX)).await?;
            let text = String::from_utf8(bytes)
                .map_err(|_| AppError::msg("The SKILL.md at this link is not text."))?;
            let (name, _) = name_and_description(&text).ok_or_else(|| {
                AppError::msg(
                    "The SKILL.md at this link has no name and description in its front matter.",
                )
            })?;
            if !is_safe_name(&name) {
                return Err(AppError::msg(format!(
                    "“{name}” can’t be used as a folder name."
                )));
            }
            let dir = into.join(&name);
            std::fs::create_dir_all(&dir)?;
            std::fs::write(dir.join("SKILL.md"), text)?;
            Ok(into.to_path_buf())
        }
        SkillLink::Zip { url } => {
            let bytes = public_get(url, MAX_DOWNLOAD_BYTES).await?;
            let target = into.to_path_buf();
            crate::error::blocking(move || unpack_zip(&bytes, &target)).await?;
            Ok(into.to_path_buf())
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    fn temp(name: &str) -> tempfile::TempDir {
        tempfile::Builder::new()
            .prefix(&format!("mood-code-skills-fetch-{name}-"))
            .tempdir()
            .unwrap()
    }

    fn tarball(entries: &[(&str, &[u8], u32)], link: Option<(&str, &str)>) -> Vec<u8> {
        let mut builder = tar::Builder::new(flate2::write::GzEncoder::new(
            Vec::new(),
            flate2::Compression::fast(),
        ));
        for (path, data, mode) in entries {
            let mut header = tar::Header::new_gnu();
            header.set_size(data.len() as u64);
            header.set_mode(*mode);
            header.set_entry_type(tar::EntryType::Regular);
            builder.append_data(&mut header, path, *data).unwrap();
        }
        if let Some((path, target)) = link {
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(tar::EntryType::Symlink);
            header.set_size(0);
            builder.append_link(&mut header, path, target).unwrap();
        }
        builder.into_inner().unwrap().finish().unwrap()
    }

    fn raw_tar_with_path(path: &str) -> Vec<u8> {
        let mut header = tar::Header::new_gnu();
        header.set_size(1);
        header.set_mode(0o644);
        header.set_entry_type(tar::EntryType::Regular);
        let name = header.as_old_mut();
        name.name[..path.len()].copy_from_slice(path.as_bytes());
        header.set_cksum();
        let mut bytes = header.as_bytes().to_vec();
        bytes.extend_from_slice(b"x");
        bytes.resize(1024, 0);
        bytes.extend_from_slice(&[0; 1024]);
        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        encoder.write_all(&bytes).unwrap();
        encoder.finish().unwrap()
    }

    const SKILL: &[u8] = b"---\nname: pdf\ndescription: Read PDFs\n---\n# PDF\n";

    #[test]
    fn tarball_strips_the_top_folder_drops_links_and_flags_scripts() {
        let dir = temp("tar");
        let bytes = tarball(
            &[
                ("o-r-abc/skills/pdf/SKILL.md", SKILL, 0o644),
                ("o-r-abc/skills/pdf/scripts/fill.py", b"print(1)", 0o644),
                ("o-r-abc/skills/pdf/run.sh", b"echo", 0o755),
                ("o-r-abc/README.md", b"readme", 0o644),
            ],
            Some(("o-r-abc/skills/pdf/secrets", "/etc/passwd")),
        );
        unpack_tar_gz(&bytes, dir.path(), 1).unwrap();
        assert!(dir.path().join("README.md").is_file());
        assert!(std::fs::symlink_metadata(dir.path().join("skills/pdf/secrets")).is_err());
        let found = find_candidates(dir.path());
        assert_eq!(found.len(), 1);
        let pdf = &found[0];
        assert_eq!(pdf.key, "skills/pdf");
        assert_eq!(pdf.install_name, "pdf");
        assert_eq!(
            pdf.files,
            vec![
                CandidateFile {
                    path: "SKILL.md".into(),
                    size: SKILL.len() as u64,
                    is_flagged: false
                },
                CandidateFile {
                    path: "run.sh".into(),
                    size: 4,
                    is_flagged: true
                },
                CandidateFile {
                    path: "scripts/fill.py".into(),
                    size: 8,
                    is_flagged: true
                },
            ]
        );
    }

    #[test]
    fn tarball_with_a_path_outside_its_folder_is_refused() {
        let dir = temp("slip");
        let bytes = raw_tar_with_path("top/../../escape.txt");
        assert!(unpack_tar_gz(&bytes, dir.path(), 1).is_err());
        assert!(!dir.path().parent().unwrap().join("escape.txt").exists());
    }

    #[test]
    fn zip_unpacks_plain_files_and_refuses_escapes() {
        let dir = temp("zip");
        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default();
        writer.start_file("pdf/SKILL.md", options).unwrap();
        writer.write_all(SKILL).unwrap();
        let bytes = writer.finish().unwrap().into_inner();
        unpack_zip(&bytes, dir.path()).unwrap();
        assert_eq!(find_candidates(dir.path())[0].key, "pdf");

        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        writer.start_file("../escape.txt", options).unwrap();
        writer.write_all(b"x").unwrap();
        let bytes = writer.finish().unwrap().into_inner();
        let other = temp("zip-slip");
        assert!(unpack_zip(&bytes, other.path()).is_err());
    }

    #[test]
    fn candidates_skip_bad_front_matter_and_nested_skill_files() {
        let dir = temp("find");
        let write = |relative: &str, text: &str| {
            let path = dir.path().join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        write(
            ".claude/skills/a/SKILL.md",
            "---\nname: a\ndescription: A\n---\n",
        );
        write(
            ".claude/skills/a/examples/SKILL.md",
            "---\nname: inner\ndescription: I\n---\n",
        );
        write("b/SKILL.md", "---\nname: b\n---\n");
        write(
            "node_modules/c/SKILL.md",
            "---\nname: c\ndescription: C\n---\n",
        );
        write("d/SKILL.md", "---\nname: ../../evil\ndescription: D\n---\n");
        let found = find_candidates(dir.path());
        let keys: Vec<(&str, &str)> = found
            .iter()
            .map(|candidate| (candidate.key.as_str(), candidate.install_name.as_str()))
            .collect();
        assert_eq!(keys, vec![(".claude/skills/a", "a"), ("d", "d")]);
    }

    #[test]
    fn narrow_picks_the_named_skill() {
        let dir = temp("narrow");
        for name in ["one", "two"] {
            let path = dir.path().join(name);
            std::fs::create_dir_all(&path).unwrap();
            std::fs::write(
                path.join("SKILL.md"),
                format!("---\nname: {name}\ndescription: x\n---\n"),
            )
            .unwrap();
        }
        let found = find_candidates(dir.path());
        assert_eq!(narrow(found.clone(), Some("two"), "o/r").unwrap().len(), 1);
        assert!(narrow(found, Some("three"), "o/r").is_err());
        assert!(narrow(Vec::new(), None, "o/r").is_err());
    }

    #[test]
    fn safe_names() {
        assert!(is_safe_name("web-design_2.0"));
        for name in ["", ".hidden", "../x", "a/b", "a b"] {
            assert!(!is_safe_name(name), "{name}");
        }
    }

    #[test]
    fn folders_and_dropped_entries_count_toward_the_entry_limit() {
        let mut builder = tar::Builder::new(flate2::write::GzEncoder::new(
            Vec::new(),
            flate2::Compression::fast(),
        ));
        for index in 0..=MAX_ENTRIES {
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(tar::EntryType::Directory);
            header.set_size(0);
            header.set_mode(0o755);
            builder
                .append_data(&mut header, format!("top/d{index}/"), std::io::empty())
                .unwrap();
        }
        let bytes = builder.into_inner().unwrap().finish().unwrap();
        let dir = temp("folders");
        assert!(unpack_tar_gz(&bytes, dir.path(), 1).is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn command_output_stops_at_the_cap() {
        let mut big = Command::new("sh");
        big.args(["-c", "yes | head -c 100000"]);
        assert!(
            output_capped(big, 1000, Duration::from_secs(10))
                .await
                .is_err()
        );
        let mut small = Command::new("sh");
        small.args(["-c", "printf abc; printf oops >&2; exit 3"]);
        let result = output_capped(small, 1000, Duration::from_secs(10))
            .await
            .unwrap();
        assert!(!result.success);
        assert_eq!(result.stdout, b"abc");
        assert_eq!(result.stderr, b"oops");
    }
}
