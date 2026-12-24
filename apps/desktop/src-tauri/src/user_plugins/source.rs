use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

use sha2::{Digest, Sha256};
use tokio::process::Command;

use super::manifest::hex;
use super::paths;
use super::run::{self, Output};
use crate::error::{AppError, AppResult, blocking};

pub const MAX_FILES: usize = 2_000;
pub const MAX_BYTES: u64 = 50 * 1024 * 1024;

const MAX_REFS_BYTES: usize = 16 * 1024 * 1024;
const MAX_CLONE_BYTES: u64 = 200 * 1024 * 1024;
const LIST_TIMEOUT: Duration = Duration::from_secs(30);
const FETCH_TIMEOUT: Duration = Duration::from_secs(120);
const SIZE_CHECK: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Link {
    pub url: String,
    pub reference: Option<String>,
}

const UNREADABLE: &str =
    "Use owner/repo or an https:// link to a Git repository, with #tag or #commit if you want one.";

fn is_reference(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 200
        && !value.starts_with(['-', '/', '.'])
        && !value.ends_with(['/', '.'])
        && !value.contains("..")
        && !value.contains("//")
        && value
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '-' | '_' | '.' | '/' | '+'))
}

fn is_name(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && !value.starts_with(['-', '.'])
        && value
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '-' | '_' | '.'))
}

// Only https reaches Git: `ext::`, `file://`, ssh and anything that starts with a dash end here.
pub fn parse_link(input: &str) -> AppResult<Link> {
    let input = input.trim();
    if input.is_empty() {
        return Err(AppError::msg("Paste a link first."));
    }
    let (repo, reference) = match input.split_once('#') {
        Some((repo, reference)) => (repo, Some(reference)),
        None => (input, None),
    };
    if reference.is_some_and(|reference| !is_reference(reference)) {
        return Err(AppError::msg("The part after # must be a tag or a commit."));
    }
    let reference = reference.map(str::to_owned);
    if let [owner, name] = repo.split('/').collect::<Vec<_>>().as_slice()
        && is_name(owner)
        && is_name(name)
    {
        let name = name.strip_suffix(".git").unwrap_or(name);
        return Ok(Link {
            url: format!("https://github.com/{owner}/{name}.git"),
            reference,
        });
    }
    let url = reqwest::Url::parse(repo).map_err(|_| AppError::msg(UNREADABLE))?;
    if url.scheme() != "https" || url.host_str().is_none_or(str::is_empty) {
        return Err(AppError::msg(UNREADABLE));
    }
    if !url.username().is_empty() || url.password().is_some() || url.query().is_some() {
        return Err(AppError::msg(
            "The link holds a user name, password or token. Use the plain link, or clone the repository and add the folder.",
        ));
    }
    if url.path().trim_matches('/').is_empty() {
        return Err(AppError::msg(UNREADABLE));
    }
    Ok(Link {
        url: url.to_string(),
        reference,
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Resolved {
    // A full ref to fetch, or None for a bare commit.
    pub full_ref: Option<String>,
    pub label: String,
    pub commit: String,
}

fn is_commit(value: &str) -> bool {
    matches!(value.len(), 40 | 64)
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

struct Refs(BTreeMap<String, String>);

fn parse_refs(text: &str) -> (Refs, Option<String>) {
    let mut refs = BTreeMap::new();
    let mut head = None;
    for line in text.lines() {
        let Some((value, name)) = line.split_once('\t') else {
            continue;
        };
        if let Some(target) = value.strip_prefix("ref: ") {
            if name == "HEAD" {
                head = Some(target.to_owned());
            }
        } else if is_commit(value) {
            refs.insert(name.to_owned(), value.to_owned());
        }
    }
    (Refs(refs), head)
}

impl Refs {
    // An annotated tag names its own object; the line ending in `^{}` names the commit.
    fn commit(&self, name: &str) -> Option<&String> {
        self.0
            .get(&format!("{name}^{{}}"))
            .or_else(|| self.0.get(name))
    }

    fn newest_version(&self) -> Option<(String, String)> {
        self.0
            .keys()
            .filter(|name| !name.ends_with("^{}"))
            .filter_map(|name| {
                let tag = name.strip_prefix("refs/tags/")?;
                let version = semver::Version::parse(tag.strip_prefix('v').unwrap_or(tag)).ok()?;
                is_reference(tag).then(|| ((version.pre.is_empty(), version), name.clone()))
            })
            .max()
            .map(|((_, version), name)| (name, version.to_string()))
    }
}

fn choose(text: &str, reference: Option<&str>) -> AppResult<Resolved> {
    let (refs, head) = parse_refs(text);
    let found = |full_ref: String, label: String| {
        let commit = refs.commit(&full_ref)?.clone();
        Some(Resolved {
            full_ref: Some(full_ref),
            label,
            commit,
        })
    };
    let Some(reference) = reference else {
        let newest = refs.newest_version().and_then(|(name, _)| {
            let label = name.trim_start_matches("refs/tags/").to_owned();
            found(name, label)
        });
        let default = || {
            let name = head
                .clone()
                .filter(|name| name.strip_prefix("refs/heads/").is_some_and(is_reference))?;
            let label = name.trim_start_matches("refs/heads/").to_owned();
            found(name, label)
        };
        return newest
            .or_else(default)
            .ok_or_else(|| AppError::msg("The repository is empty."));
    };
    if let Some(tag) = found(format!("refs/tags/{reference}"), reference.to_owned()) {
        return Ok(tag);
    }
    let commit = reference.to_ascii_lowercase();
    if is_commit(&commit) {
        return Ok(Resolved {
            full_ref: None,
            label: commit[..10].to_owned(),
            commit,
        });
    }
    let is_short = commit.len() >= 7 && commit.bytes().all(|byte| byte.is_ascii_hexdigit());
    Err(AppError::msg(if is_short {
        format!("There is no tag {reference}. For a commit, use its full id.")
    } else {
        format!("The repository has no tag {reference}.")
    }))
}

// None of the user's Git settings apply: a rewrite rule, hook, credential helper or LFS filter there would run or
// answer for a repository nobody has approved yet.
fn git(dir: &Path) -> Command {
    let mut command = Command::new("git");
    for (name, _) in std::env::vars_os() {
        if name.to_string_lossy().starts_with("GIT_") {
            command.env_remove(name);
        }
    }
    let null = if cfg!(windows) { "NUL" } else { "/dev/null" };
    command
        .current_dir(dir)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", null)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ASKPASS", "")
        .env("SSH_ASKPASS", "")
        .env("GCM_INTERACTIVE", "never")
        .env("GIT_LFS_SKIP_SMUDGE", "1")
        .env(
            "GIT_ALLOW_PROTOCOL",
            if cfg!(test) { "https:file" } else { "https" },
        )
        .env("LC_ALL", "C");
    for setting in [
        format!("core.hooksPath={null}"),
        "core.fsmonitor=false".into(),
        "credential.helper=".into(),
        "submodule.recurse=false".into(),
        "fetch.recurseSubmodules=false".into(),
        "gc.auto=0".into(),
        "maintenance.auto=false".into(),
    ] {
        command.arg("-c").arg(setting);
    }
    command
}

fn git_error(output: &Output, what: &str) -> AppError {
    let stderr = String::from_utf8_lossy(&output.stderr);
    if [
        "could not read Username",
        "Authentication failed",
        "not found",
    ]
    .iter()
    .any(|sign| stderr.contains(sign))
    {
        return AppError::msg(
            "The repository was not found, or it is private. For a private one, clone it and add the folder.",
        );
    }
    let reason = stderr
        .lines()
        .rev()
        .find_map(|line| {
            line.strip_prefix("fatal: ")
                .or_else(|| line.strip_prefix("error: "))
        })
        .unwrap_or("Git did not say why.");
    AppError::msg(format!("{what}: {reason}"))
}

async fn run_git(command: Command, stdin: Vec<u8>, limit: usize, what: &str) -> AppResult<Vec<u8>> {
    let output = run::capped(command, stdin, FETCH_TIMEOUT, limit).await?;
    if output.code != Some(0) {
        return Err(git_error(&output, what));
    }
    Ok(output.stdout)
}

pub async fn resolve(link: &Link) -> AppResult<Resolved> {
    let dir = tempfile::tempdir()?;
    let mut command = git(dir.path());
    command
        .args(["ls-remote", "--symref", "--"])
        .arg(&link.url)
        .args(["HEAD", "refs/heads/*", "refs/tags/*"]);
    let output = run::capped(command, Vec::new(), LIST_TIMEOUT, MAX_REFS_BYTES).await?;
    if output.code != Some(0) {
        return Err(git_error(&output, "Could not read the repository"));
    }
    choose(
        &String::from_utf8_lossy(&output.stdout),
        link.reference.as_deref(),
    )
}

#[derive(Debug, PartialEq)]
struct Entry {
    path: String,
    object: String,
    is_executable: bool,
}

// Links and submodules are left out: only plain files are ever written.
fn parse_tree(listing: &[u8]) -> AppResult<Vec<Entry>> {
    let mut entries = Vec::new();
    let mut total = 0u64;
    for line in listing
        .split(|byte| *byte == 0)
        .filter(|line| !line.is_empty())
    {
        let unreadable = || AppError::msg("The repository has a file with an unreadable name.");
        let line = std::str::from_utf8(line).map_err(|_| unreadable())?;
        let (info, path) = line.split_once('\t').ok_or_else(unreadable)?;
        let info: Vec<&str> = info.split_whitespace().collect();
        let [mode, _, object, size] = info.as_slice() else {
            return Err(unreadable());
        };
        if !matches!(*mode, "100644" | "100755") {
            continue;
        }
        if paths::clean_relative(path).as_deref() != Ok(path) || paths::is_in_git(Path::new(path)) {
            return Err(AppError::msg(format!(
                "The repository has a file Mood Code cannot store: {}",
                path.escape_debug()
            )));
        }
        total += size.parse::<u64>().map_err(|_| unreadable())?;
        entries.push(Entry {
            path: path.to_owned(),
            object: (*object).to_owned(),
            is_executable: *mode == "100755",
        });
        check_limits(entries.len(), total)?;
    }
    Ok(entries)
}

fn check_limits(files: usize, bytes: u64) -> AppResult<()> {
    if files > MAX_FILES {
        return Err(AppError::msg(format!(
            "The plugin has more than {MAX_FILES} files."
        )));
    }
    if bytes > MAX_BYTES {
        return Err(AppError::msg(format!(
            "The plugin is larger than {} MB.",
            MAX_BYTES / 1024 / 1024
        )));
    }
    Ok(())
}

fn blobs<'a>(mut output: &'a [u8], entries: &[Entry]) -> AppResult<Vec<&'a [u8]>> {
    let broken = || AppError::msg("Git returned an unreadable file.");
    let mut found = Vec::with_capacity(entries.len());
    for entry in entries {
        let end = memchr::memchr(b'\n', output).ok_or_else(broken)?;
        let header = std::str::from_utf8(&output[..end]).map_err(|_| broken())?;
        let size = header
            .strip_prefix(&format!("{} blob ", entry.object))
            .and_then(|size| size.parse::<usize>().ok())
            .ok_or_else(broken)?;
        let rest = &output[end + 1..];
        if rest.len() < size + 1 {
            return Err(broken());
        }
        found.push(&rest[..size]);
        output = &rest[size + 1..];
    }
    Ok(found)
}

fn write_files(target: &Path, entries: &[Entry], output: &[u8]) -> AppResult<()> {
    for (entry, bytes) in entries.iter().zip(blobs(output, entries)?) {
        let path = target.join(&entry.path);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        // `create_new`: two names that differ only in case are one file on this disk.
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(if entry.is_executable { 0o755 } else { 0o644 });
        }
        let mut file = options
            .open(&path)
            .map_err(|error| AppError::msg(format!("Could not write {}: {error}", entry.path)))?;
        std::io::Write::write_all(&mut file, bytes)?;
    }
    Ok(())
}

fn folder_size(dir: &Path) -> u64 {
    ignore::WalkBuilder::new(dir)
        .standard_filters(false)
        .build()
        .filter_map(Result::ok)
        .filter_map(|entry| entry.metadata().ok())
        .filter(std::fs::Metadata::is_file)
        .map(|metadata| metadata.len())
        .sum()
}

async fn stop_when_too_large(dir: PathBuf) -> AppError {
    loop {
        tokio::time::sleep(SIZE_CHECK).await;
        let dir = dir.clone();
        if blocking(move || Ok(folder_size(&dir)))
            .await
            .is_ok_and(|size| size > MAX_CLONE_BYTES)
        {
            return AppError::msg("The repository is too large for a plugin.");
        }
    }
}

fn remove_soon(dir: &Path) {
    // A git that was killed a moment ago can still be finishing a write, which makes the folder reappear.
    for _ in 0..40 {
        if std::fs::remove_dir_all(dir).is_ok_and(|()| !dir.exists()) || !dir.exists() {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> AppResult<Self> {
        let dir = tempfile::Builder::new().prefix("mood-plugin-").tempdir()?;
        Ok(Self(dir.keep()))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let dir = std::mem::take(&mut self.0);
        std::thread::spawn(move || remove_soon(&dir));
    }
}

#[derive(Debug)]
pub struct Files {
    entries: Vec<Entry>,
    objects: Vec<u8>,
}

impl Files {
    pub fn write(&self, target: &Path) -> AppResult<()> {
        write_files(target, &self.entries, &self.objects)
    }
}

pub async fn fetch(link: &Link, resolved: &Resolved) -> AppResult<Files> {
    fetch_into(Scratch::new()?, link, resolved).await
}

// The files come out of Git's object store, never through a checkout, so no filter, attribute, hook or link of the
// repository has a say in what is written.
async fn fetch_into(store: Scratch, link: &Link, resolved: &Resolved) -> AppResult<Files> {
    let dir = store.0.join("repo.git");
    let format = if resolved.commit.len() == 64 {
        "sha256"
    } else {
        "sha1"
    };
    let mut init = git(&store.0);
    init.args(["init", "--quiet", "--bare", "--template="])
        .arg(format!("--object-format={format}"))
        .arg(&dir);
    run_git(
        init,
        Vec::new(),
        64 * 1024,
        "Could not prepare the download",
    )
    .await?;

    let mut fetch = git(&dir);
    fetch
        .args(["fetch", "--quiet", "--depth=1", "--no-tags"])
        .args(["--no-recurse-submodules", "--"])
        .arg(&link.url)
        .arg(resolved.full_ref.as_deref().unwrap_or(&resolved.commit));
    tokio::select! {
        fetched = run_git(fetch, Vec::new(), 1024 * 1024, "Could not download the plugin") => { fetched?; }
        error = stop_when_too_large(dir.clone()) => return Err(error),
    }

    let mut parse = git(&dir);
    parse.args(["rev-parse", "--verify", "--quiet", "FETCH_HEAD^{commit}"]);
    let commit = run_git(parse, Vec::new(), 1024, "Could not read the plugin").await?;
    if String::from_utf8_lossy(&commit).trim() != resolved.commit {
        return Err(AppError::msg(
            "The repository changed while it was downloaded. Try again.",
        ));
    }

    let mut list = git(&dir);
    list.args(["ls-tree", "-r", "-l", "-z", "--full-tree"])
        .arg(&resolved.commit);
    let listing = run_git(
        list,
        Vec::new(),
        MAX_REFS_BYTES,
        "Could not read the plugin",
    )
    .await?;
    let entries = parse_tree(&listing)?;

    let mut read = git(&dir);
    read.args(["cat-file", "--batch"]);
    let wanted: String = entries
        .iter()
        .map(|entry| format!("{}\n", entry.object))
        .collect();
    let limit = MAX_BYTES as usize + entries.len() * 100 + 1024;
    let objects = run_git(
        read,
        wanted.into_bytes(),
        limit,
        "Could not read the plugin",
    )
    .await?;
    Ok(Files { entries, objects })
}

pub type FileHashes = BTreeMap<String, [u8; 32]>;

// The hash of a copy covers each file's name, whether it can run, and its bytes.
pub fn hash_folder(root: &Path) -> AppResult<(String, FileHashes)> {
    let mut files = FileHashes::new();
    let mut lines = BTreeMap::new();
    let mut total = 0u64;
    let walk = ignore::WalkBuilder::new(root)
        .standard_filters(false)
        .follow_links(false)
        .build();
    for entry in walk {
        let entry = entry.map_err(|error| AppError::msg(error.to_string()))?;
        let kind = entry.file_type();
        if kind.is_some_and(|kind| kind.is_dir()) {
            continue;
        }
        let relative = entry
            .path()
            .strip_prefix(root)
            .ok()
            .and_then(Path::to_str)
            .ok_or_else(|| AppError::msg("The plugin has a file with an unreadable name."))?
            .replace('\\', "/");
        if !kind.is_some_and(|kind| kind.is_file()) {
            return Err(AppError::msg(format!("{relative} is not a plain file.")));
        }
        let bytes = crate::system::guarded::read(entry.path())?;
        total += bytes.len() as u64;
        check_limits(files.len() + 1, total)?;
        let hash: [u8; 32] = Sha256::digest(&bytes).into();
        let mode = if crate::formatter::builtin::is_executable(entry.path()) {
            "x"
        } else {
            "-"
        };
        lines.insert(relative.clone(), format!("{mode} {}", hex(&hash)));
        files.insert(relative, hash);
    }
    let mut digest = Sha256::new();
    for (path, line) in &lines {
        digest.update((path.len() as u64).to_le_bytes());
        digest.update(path.as_bytes());
        digest.update(line.as_bytes());
    }
    Ok((hex(&digest.finalize()), files))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link(url: &str, reference: Option<&str>) -> Link {
        Link {
            url: url.into(),
            reference: reference.map(str::to_owned),
        }
    }

    #[test]
    fn links_are_owner_repo_or_https() {
        for (input, url, reference) in [
            ("ada/todos", "https://github.com/ada/todos.git", None),
            (" ada/todos.git ", "https://github.com/ada/todos.git", None),
            (
                "ada/todos#v1.2.0",
                "https://github.com/ada/todos.git",
                Some("v1.2.0"),
            ),
            (
                "https://gitlab.com/a/b/c.git#release/1",
                "https://gitlab.com/a/b/c.git",
                Some("release/1"),
            ),
            (
                "https://github.com/ada/todos",
                "https://github.com/ada/todos",
                None,
            ),
        ] {
            assert_eq!(parse_link(input).unwrap(), link(url, reference), "{input}");
        }
    }

    #[test]
    fn links_that_could_reach_git_as_something_else_are_refused() {
        for input in [
            "",
            "todos",
            "ext::sh -c touch% /tmp/x",
            "file:///etc",
            "ssh://git@github.com/a/b",
            "git@github.com:a/b.git",
            "http://github.com/a/b",
            "git://github.com/a/b",
            "--upload-pack=touch /tmp/x",
            "-a/b",
            "a/-b",
            "../b",
            "a/..",
            "/etc/passwd",
            "https://",
            "https://github.com",
            "a/b#--upload-pack=x",
            "a/b#",
            "a/b#a b",
            "a/b#x..y",
            "a/b#x:y",
            "a/b#x^{}",
        ] {
            assert!(parse_link(input).is_err(), "{input}");
        }
        for input in [
            "https://ada:secret@github.com/a/b",
            "https://ghp_token@github.com/a/b",
            "https://example.com/a/b?private_token=x",
        ] {
            let error = parse_link(input).unwrap_err().to_string();
            assert!(error.contains("password or token"), "{input}: {error}");
        }
    }

    fn oid(char: char) -> String {
        std::iter::repeat_n(char, 40).collect()
    }

    fn listing() -> String {
        let (a, b, c, d, e) = (oid('a'), oid('b'), oid('c'), oid('d'), oid('e'));
        format!(
            "ref: refs/heads/main\tHEAD\n{a}\tHEAD\n{a}\trefs/heads/main\n{b}\trefs/tags/v1.9.0\n\
             {c}\trefs/tags/v1.10.0\n{d}\trefs/tags/v1.10.0^{{}}\n{e}\trefs/tags/v2.0.0-beta.1\n{e}\trefs/tags/nightly\n"
        )
    }

    #[test]
    fn the_newest_stable_version_tag_is_chosen_and_its_commit_pinned() {
        let resolved = choose(&listing(), None).unwrap();
        assert_eq!(resolved.label, "v1.10.0");
        assert_eq!(resolved.commit, oid('d'));
        assert_eq!(resolved.full_ref.as_deref(), Some("refs/tags/v1.10.0"));

        let named = choose(&listing(), Some("nightly")).unwrap();
        assert_eq!((named.label.as_str(), named.commit), ("nightly", oid('e')));

        let pinned = choose(&listing(), Some(&oid('f'))).unwrap();
        assert_eq!((pinned.full_ref, pinned.commit), (None, oid('f')));
        assert!(choose(&listing(), Some("main")).is_err());
        assert!(choose(&listing(), Some("abcdef1")).is_err());
    }

    #[test]
    fn without_version_tags_the_default_branch_is_used() {
        let a = oid('a');
        let text = format!("ref: refs/heads/main\tHEAD\n{a}\tHEAD\n{a}\trefs/heads/main\n");
        assert_eq!(choose(&text, None).unwrap().label, "main");
        assert!(choose("", None).is_err());
        let only_beta = format!("{a}\trefs/tags/v1.0.0-beta\n{text}");
        assert_eq!(choose(&only_beta, None).unwrap().label, "v1.0.0-beta");
    }

    #[test]
    fn a_tree_keeps_plain_files_and_refuses_odd_names() {
        let tree = |lines: &[&str]| parse_tree(lines.join("\0").as_bytes());
        let found = tree(&[
            "100644 blob aa 3\ta.txt",
            "100755 blob bb 4\tbin/run",
            "120000 blob cc 9\tlink",
            "160000 commit dd -\tsub",
        ])
        .unwrap();
        assert_eq!(found.len(), 2);
        assert!(found[1].is_executable && !found[0].is_executable);
        for bad in [
            "../x",
            ".git/hooks/post-checkout",
            "a/.GIT/config",
            "a\\b",
            "c:x",
        ] {
            assert!(
                tree(&[&format!("100644 blob aa 1\t{bad}")]).is_err(),
                "{bad}"
            );
        }
        assert!(tree(&[&format!("100644 blob aa {}\tbig", MAX_BYTES + 1)]).is_err());
        let many: Vec<String> = (0..=MAX_FILES)
            .map(|index| format!("100644 blob aa 1\tf{index}"))
            .collect();
        assert!(parse_tree(many.join("\0").as_bytes()).is_err());
    }

    #[test]
    fn the_folder_hash_sees_names_contents_and_modes() {
        let temp = tempfile::tempdir().unwrap();
        let write = |name: &str, text: &str| std::fs::write(temp.path().join(name), text).unwrap();
        write("a", "one");
        write("b", "two");
        let hash = || hash_folder(temp.path()).unwrap().0;
        let first = hash();
        assert_eq!(hash(), first);
        write("b", "too");
        assert_ne!(hash(), first);
        write("b", "two");
        assert_eq!(hash(), first);
        std::fs::rename(temp.path().join("b"), temp.path().join("c")).unwrap();
        assert_ne!(hash(), first);
        std::fs::rename(temp.path().join("c"), temp.path().join("b")).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |mode| {
                std::fs::set_permissions(
                    temp.path().join("a"),
                    std::fs::Permissions::from_mode(mode),
                )
                .unwrap();
            };
            mode(0o755);
            assert_ne!(hash(), first);
            mode(0o644);
            std::os::unix::fs::symlink("/etc/passwd", temp.path().join("link")).unwrap();
            assert!(hash_folder(temp.path()).is_err());
        }
    }

    #[cfg(unix)]
    mod repositories {
        use super::*;

        struct Repo(tempfile::TempDir);

        impl Repo {
            fn new(format: &str) -> Self {
                let repo = Self(tempfile::tempdir().unwrap());
                repo.git(&[
                    "init",
                    "-q",
                    "-b",
                    "main",
                    &format!("--object-format={format}"),
                ]);
                repo.write("mood-plugin.json", "{}");
                repo.write("bin/run", "#!/bin/sh");
                repo.commit("first");
                repo
            }

            fn git(&self, args: &[&str]) {
                let status = std::process::Command::new("git")
                    .args(["-c", "user.name=T", "-c", "user.email=t@example.com"])
                    .args(["-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false"])
                    .args(args)
                    .current_dir(self.0.path())
                    .status()
                    .unwrap();
                assert!(status.success(), "git {args:?}");
            }

            fn write(&self, path: &str, text: &str) {
                let path = self.0.path().join(path);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, text).unwrap();
            }

            fn commit(&self, message: &str) {
                self.git(&["add", "-A"]);
                self.git(&["commit", "-q", "-m", message]);
            }

            fn link(&self, reference: Option<&str>) -> Link {
                link(&format!("file://{}", self.0.path().display()), reference)
            }
        }

        async fn download(link: &Link) -> (Resolved, tempfile::TempDir) {
            let resolved = resolve(link).await.unwrap();
            let target = tempfile::tempdir().unwrap();
            fetch(link, &resolved)
                .await
                .unwrap()
                .write(target.path())
                .unwrap();
            (resolved, target)
        }

        #[tokio::test]
        async fn a_repository_is_copied_without_running_anything_of_it() {
            let repo = Repo::new("sha1");
            let marker = repo.0.path().join("ran");
            repo.write(
                ".gitattributes",
                "*.txt filter=evil\nhidden.txt export-ignore\n",
            );
            repo.write("hidden.txt", "$Id$ text");
            std::os::unix::fs::symlink("/etc/passwd", repo.0.path().join("link")).unwrap();
            repo.commit("tricks");
            repo.git(&["tag", "-a", "v1.0.0", "-m", "one"]);
            let hook = repo.0.path().join(".git/hooks/post-checkout");
            std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
            std::fs::write(&hook, format!("#!/bin/sh\ntouch {}", marker.display())).unwrap();
            repo.write("later.txt", "after the tag");
            repo.commit("later");

            let (resolved, target) = download(&repo.link(None)).await;
            assert_eq!(resolved.label, "v1.0.0");
            let read = |path: &str| std::fs::read_to_string(target.path().join(path));
            assert_eq!(read("hidden.txt").unwrap(), "$Id$ text");
            assert!(read("bin/run").is_ok());
            assert!(target.path().join("link").symlink_metadata().is_err());
            assert!(read("later.txt").is_err());
            assert!(!target.path().join(".git").exists());
            assert!(!marker.exists());
        }

        #[tokio::test]
        async fn sha256_repositories_and_bare_commits_work() {
            let repo = Repo::new("sha256");
            let head = resolve(&repo.link(None)).await.unwrap();
            assert_eq!((head.label.as_str(), head.commit.len()), ("main", 64));
            let (pinned, target) = download(&repo.link(Some(&head.commit))).await;
            assert_eq!(pinned.commit, head.commit);
            assert!(target.path().join("mood-plugin.json").is_file());
        }

        #[tokio::test]
        async fn a_ref_that_moved_after_it_was_read_is_refused() {
            let repo = Repo::new("sha1");
            let link = repo.link(None);
            let resolved = resolve(&link).await.unwrap();
            repo.write("new.txt", "new");
            repo.commit("moved");
            let error = fetch(&link, &resolved).await.unwrap_err();
            assert!(error.to_string().contains("changed while"), "{error}");
        }

        #[tokio::test]
        async fn a_download_that_is_dropped_stops_git_and_leaves_no_folder() {
            let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = server.local_addr().unwrap().port();
            let link = link(&format!("https://127.0.0.1:{port}/a/b"), None);
            let resolved = Resolved {
                full_ref: None,
                commit: "a".repeat(40),
                label: "main".into(),
            };
            let store = Scratch::new().unwrap();
            let dir = store.0.clone();
            let mut socket = tokio::select! {
                result = fetch_into(store, &link, &resolved) => panic!("{result:?}"),
                accepted = server.accept() => accepted.unwrap().0,
            };
            tokio::time::timeout(Duration::from_secs(5), async {
                let mut rest = Vec::new();
                let _ = tokio::io::AsyncReadExt::read_to_end(&mut socket, &mut rest).await;
                while dir.exists() {
                    tokio::time::sleep(Duration::from_millis(20)).await;
                }
            })
            .await
            .expect("git and its folder are gone");
        }

        #[tokio::test]
        async fn other_protocols_are_off_even_if_a_link_got_through() {
            let marker = tempfile::tempdir().unwrap();
            let file = marker.path().join("ran");
            let link = link(&format!("ext::sh -c touch% {}", file.display()), None);
            assert!(resolve(&link).await.is_err());
            assert!(!file.exists());
        }
    }
}
