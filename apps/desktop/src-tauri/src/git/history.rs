use std::collections::HashMap;
use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{State, Window};
use tokio::process::Command;
use tokio::sync::oneshot;

use super::lines::{blob_bytes, quiet_git, quiet_run};
use super::{failure, output};
use crate::error::{AppError, AppResult};
use crate::git::source_control::GitProbe;
use crate::workspace::fs::MAX_FILE_BYTES;

const READ_TIMEOUT: Duration = Duration::from_secs(120);
const PAGE: usize = 50;
// The one byte no commit message can hold.
const COMMIT_FORMAT: &str = "--format=%x00%H%x00%P%x00%an%x00%ae%x00%at%x00%s%x00";

struct Reading {
    id: u64,
    // Dropping it ends the read.
    _stop: oneshot::Sender<()>,
}

#[derive(Default)]
struct Lanes {
    count: u64,
    running: HashMap<String, Reading>,
}

// Reads that can take long. One lane holds one read; the next one there, or a cancel, ends it.
#[derive(Default)]
pub struct GitReads(Mutex<Lanes>);

impl GitReads {
    fn lanes(&self) -> AppResult<std::sync::MutexGuard<'_, Lanes>> {
        self.0
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))
    }

    fn cancel(&self, lane: &str) -> AppResult<()> {
        self.lanes()?.running.remove(lane);
        Ok(())
    }

    // None when it was ended.
    async fn run<T>(
        &self,
        lane: String,
        work: impl Future<Output = AppResult<T>>,
    ) -> AppResult<Option<T>> {
        let (stop, stopped) = oneshot::channel();
        let id = {
            let mut lanes = self.lanes()?;
            lanes.count += 1;
            let id = lanes.count;
            lanes
                .running
                .insert(lane.clone(), Reading { id, _stop: stop });
            id
        };
        let result = tokio::select! {
            result = work => result.map(Some),
            _ = stopped => return Ok(None),
        };
        let mut lanes = self.lanes()?;
        if lanes
            .running
            .get(&lane)
            .is_some_and(|reading| reading.id == id)
        {
            lanes.running.remove(&lane);
        }
        result
    }
}

fn lane_of(window: &Window, lane: &str) -> String {
    format!("{} {lane}", window.label())
}

#[derive(Serialize, Debug, PartialEq, Eq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BlamedCommit {
    id: String,
    author: String,
    mail: String,
    time: i64,
    summary: String,
    // The file's name in that commit.
    name: String,
    // The commit the line was changed from, and the file's name there; none for a line that came with the file.
    parent: Option<String>,
    parent_name: Option<String>,
}

// Lines count from 1.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BlamedLines {
    line: u32,
    count: u32,
    commit: usize,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Blame {
    commits: Vec<BlamedCommit>,
    lines: Vec<BlamedLines>,
}

const fn null_device() -> &'static str {
    if cfg!(windows) { "NUL" } else { "/dev/null" }
}

pub(super) fn is_object_id(text: &str) -> bool {
    matches!(text.len(), 40 | 64) && text.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn check_id(id: &str) -> AppResult<()> {
    if is_object_id(id) {
        return Ok(());
    }
    Err(AppError::msg(format!("{id} is not a commit")))
}

fn unquoted(name: &str) -> String {
    let Some(inner) = name
        .strip_prefix('"')
        .and_then(|rest| rest.strip_suffix('"'))
    else {
        return name.to_owned();
    };
    let mut bytes = Vec::with_capacity(inner.len());
    let mut rest = inner.bytes().peekable();
    while let Some(byte) = rest.next() {
        if byte != b'\\' {
            bytes.push(byte);
            continue;
        }
        match rest.next() {
            Some(digit @ b'0'..=b'3') => {
                let mut value = digit - b'0';
                for _ in 0..2 {
                    if let Some(next @ b'0'..=b'7') = rest.peek().copied() {
                        rest.next();
                        value = value * 8 + (next - b'0');
                    }
                }
                bytes.push(value);
            }
            Some(letter) => bytes.push(match letter {
                b'a' => 7,
                b'b' => 8,
                b't' => b'\t',
                b'n' => b'\n',
                b'v' => 11,
                b'f' => 12,
                b'r' => b'\r',
                other => other,
            }),
            None => {}
        }
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn parse_blame(text: &str) -> Blame {
    let mut commits: Vec<BlamedCommit> = Vec::new();
    let mut places: HashMap<String, usize> = HashMap::new();
    let mut lines: Vec<BlamedLines> = Vec::new();
    let mut current = 0;
    // The text of a file may hold any character but `\n`, so only that one ends a line here.
    for row in text.split('\n') {
        if row.starts_with('\t') {
            continue;
        }
        let (key, value) = row.split_once(' ').unwrap_or((row, ""));
        if is_object_id(key) {
            let Some(line) = value.split(' ').nth(1).and_then(|text| text.parse().ok()) else {
                continue;
            };
            current = *places.entry(key.to_owned()).or_insert_with(|| {
                commits.push(BlamedCommit {
                    id: key.to_owned(),
                    author: String::new(),
                    mail: String::new(),
                    time: 0,
                    summary: String::new(),
                    name: String::new(),
                    parent: None,
                    parent_name: None,
                });
                commits.len() - 1
            });
            match lines.last_mut() {
                Some(last) if last.commit == current && last.line + last.count == line => {
                    last.count += 1;
                }
                _ => lines.push(BlamedLines {
                    line,
                    count: 1,
                    commit: current,
                }),
            }
            continue;
        }
        let Some(commit) = commits.get_mut(current) else {
            continue;
        };
        match key {
            "author" => commit.author = value.to_owned(),
            "author-mail" => {
                commit.mail = value
                    .trim_start_matches('<')
                    .trim_end_matches('>')
                    .to_owned();
            }
            "author-time" => commit.time = value.parse().unwrap_or(0),
            "summary" => commit.summary = value.to_owned(),
            "filename" => commit.name = unquoted(value),
            "previous" => {
                if let Some((id, name)) = value.split_once(' ') {
                    commit.parent = Some(id.to_owned());
                    commit.parent_name = Some(unquoted(name));
                }
            }
            _ => {}
        }
    }
    Blame { commits, lines }
}

async fn long_run(root: &str, args: &[&str]) -> AppResult<String> {
    long_output(quiet_git(root), args).await
}

async fn long_output(mut command: Command, args: &[&str]) -> AppResult<String> {
    command.args(args);
    let result = output(command, None, READ_TIMEOUT).await?;
    if !result.status.success() {
        return Err(failure(&result, &format!("git {} failed", args[0])));
    }
    Ok(String::from_utf8_lossy(&result.stdout).into_owned())
}

async fn blame(
    root: &str,
    commit: &str,
    name: &str,
    range: Option<(u32, u32)>,
) -> AppResult<Blame> {
    check_id(commit)?;
    let range = range.map(|(from, to)| format!("-L{from},{to}"));
    // Blame reads a program's text of a file (textconv) unless told not to.
    let mut args = vec!["blame", "--porcelain", "--no-textconv"];
    args.extend(range.as_deref());
    args.extend([commit, "--", name]);
    let text = match long_run(root, &args).await {
        Ok(text) => text,
        // Set for every repository, `blame.ignoreRevsFile` names a file most of them do not have.
        Err(error) if error.to_string().contains("object name list") => {
            let mut command = quiet_git(root);
            command.env("GIT_CONFIG_GLOBAL", null_device());
            long_output(command, &args).await?
        }
        Err(error) => return Err(error),
    };
    Ok(parse_blame(&text))
}

// `name` is relative to the top folder `root`, as `git_file_base` answers it.
#[tauri::command]
#[allow(
    clippy::too_many_arguments,
    reason = "a Tauri command's arguments are its wire format"
)]
pub async fn git_blame(
    window: Window,
    reads: State<'_, GitReads>,
    lane: String,
    root: String,
    commit: String,
    name: String,
    range: Option<(u32, u32)>,
    probe: State<'_, GitProbe>,
) -> AppResult<Option<Blame>> {
    probe.require().await?;
    reads
        .run(lane_of(&window, &lane), blame(&root, &commit, &name, range))
        .await
}

#[tauri::command]
pub async fn git_read_cancel(
    window: Window,
    reads: State<'_, GitReads>,
    lane: String,
) -> AppResult<()> {
    reads.cancel(&lane_of(&window, &lane))
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    id: String,
    parent: Option<String>,
    author: String,
    mail: String,
    time: i64,
    summary: String,
    // None where the commit does not have the file: before it came, or once it was deleted.
    name: Option<String>,
    parent_name: Option<String>,
    // Where the changed lines start in this commit, for the history of some lines.
    line: Option<u32>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct History {
    entries: Vec<HistoryEntry>,
    has_more: bool,
}

type Tokens<'a> = std::iter::Peekable<std::str::Split<'a, char>>;

fn next_commit(tokens: &mut Tokens) -> Option<HistoryEntry> {
    let id = tokens.find(|token| is_object_id(token))?.to_owned();
    let parents = tokens.next()?;
    Some(HistoryEntry {
        id,
        parent: parents
            .split(' ')
            .next()
            .filter(|id| !id.is_empty())
            .map(str::to_owned),
        author: tokens.next()?.to_owned(),
        mail: tokens.next()?.to_owned(),
        time: tokens.next()?.parse().unwrap_or(0),
        summary: tokens.next()?.to_owned(),
        name: None,
        parent_name: None,
        line: None,
    })
}

// A merge names no file, so it gets the name the commit after it knows.
fn parse_history(text: &str, name: &str) -> Vec<HistoryEntry> {
    let mut tokens = text.split('\0').peekable();
    let mut last = Some(name.to_owned());
    let mut entries = Vec::new();
    while let Some(mut entry) = next_commit(&mut tokens) {
        while tokens.next_if(|token| token.is_empty()).is_some() {}
        // Git puts a line break between a commit and what it did to the file.
        let status = tokens
            .next_if(|token| token.starts_with('\n'))
            .and_then(|token| token.trim_start_matches('\n').chars().next());
        let mut name = || tokens.next().map(str::to_owned);
        (entry.name, entry.parent_name) = match status {
            Some('A') => (name(), None),
            Some('D') => (None, name()),
            Some('R' | 'C') => {
                let before = name();
                (name(), before)
            }
            Some(_) => {
                let same = name();
                (same.clone(), same)
            }
            None => (last.clone(), last.clone()),
        };
        last = entry.parent_name.clone().or_else(|| entry.name.clone());
        entries.push(entry);
    }
    entries
}

fn named_side(row: &str, sign: &str, side: &str) -> Option<Option<String>> {
    let name = row.strip_prefix(sign)?;
    // Git ends a name with a space in it with a tab.
    let name = unquoted(name.trim_end_matches('\t'));
    Some(if name == "/dev/null" {
        None
    } else {
        Some(name.strip_prefix(side).unwrap_or(&name).to_owned())
    })
}

fn parse_line_history(text: &str, name: &str) -> Vec<HistoryEntry> {
    let mut tokens = text.split('\0').peekable();
    let mut entries = Vec::new();
    while let Some(mut entry) = next_commit(&mut tokens) {
        (entry.name, entry.parent_name) = (Some(name.to_owned()), Some(name.to_owned()));
        for row in tokens.next().unwrap_or_default().split('\n') {
            if let Some(side) = named_side(row, "--- ", "a/") {
                entry.parent_name = side;
            } else if let Some(side) = named_side(row, "+++ ", "b/") {
                entry.name = side;
            } else if row.starts_with("@@ ") {
                entry.line = row
                    .split_once('+')
                    .and_then(|(_, rest)| rest.split([',', ' ']).next()?.parse().ok());
                break;
            }
        }
        entries.push(entry);
    }
    entries
}

async fn history(
    root: &str,
    commit: &str,
    name: &str,
    range: Option<(u32, u32)>,
    skip: usize,
) -> AppResult<History> {
    check_id(commit)?;
    let (count, skip) = (format!("-n{}", PAGE + 1), format!("--skip={skip}"));
    // A setting such as `log.follow` or `diff.noprefix` must not change what is read here.
    let mut args = vec![
        "-c",
        "diff.noprefix=false",
        "-c",
        "diff.mnemonicPrefix=false",
        "log",
        COMMIT_FORMAT,
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        &count,
        &skip,
    ];
    let lines = range.map(|(from, to)| format!("-L{from},{to}:{name}"));
    let mut entries = if let Some(lines) = &lines {
        args.extend([lines.as_str(), commit]);
        parse_line_history(&long_run(root, &args).await?, name)
    } else {
        args.extend(["--follow", "-M", "--name-status", "-z", commit, "--", name]);
        parse_history(&long_run(root, &args).await?, name)
    };
    let has_more = entries.len() > PAGE;
    entries.truncate(PAGE);
    Ok(History { entries, has_more })
}

#[tauri::command]
#[allow(
    clippy::too_many_arguments,
    reason = "a Tauri command's arguments are its wire format"
)]
pub async fn git_history(
    window: Window,
    reads: State<'_, GitReads>,
    lane: String,
    root: String,
    commit: String,
    name: String,
    range: Option<(u32, u32)>,
    skip: usize,
    probe: State<'_, GitProbe>,
) -> AppResult<Option<History>> {
    probe.require().await?;
    reads
        .run(
            lane_of(&window, &lane),
            history(&root, &commit, &name, range, skip),
        )
        .await
}

// The whole message, for the card of a commit.
#[tauri::command]
pub async fn git_commit_message(
    root: String,
    commit: String,
    probe: State<'_, GitProbe>,
) -> AppResult<String> {
    probe.require().await?;
    check_id(&commit)?;
    let bytes = quiet_run(&root, &["show", "-s", "--format=%B", &commit]).await?;
    Ok(String::from_utf8_lossy(&bytes).trim().to_owned())
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FileThen {
    commit: String,
    // None when that commit does not have the file.
    text: Option<String>,
}

async fn file_then(root: &str, rev: &str, name: &str) -> AppResult<FileThen> {
    let unknown = || AppError::msg(format!("Git knows no branch, tag or commit “{rev}”"));
    let wanted = format!("{rev}^{{commit}}");
    let commit = quiet_run(
        root,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            "--end-of-options",
            &wanted,
        ],
    )
    .await
    .map_err(|_| unknown())?;
    let commit = String::from_utf8_lossy(&commit).trim().to_owned();
    check_id(&commit).map_err(|_| unknown())?;
    let tree = quiet_run(root, &["ls-tree", "-l", "-z", &commit, "--", name]).await?;
    let tree = String::from_utf8_lossy(&tree);
    let mut fields = tree
        .split('\t')
        .next()
        .unwrap_or_default()
        .split_whitespace();
    let (_mode, kind, id, size) = (fields.next(), fields.next(), fields.next(), fields.next());
    let Some(id) = id.filter(|_| kind == Some("blob")) else {
        return Ok(FileThen { commit, text: None });
    };
    if size
        .and_then(|size| size.parse::<u64>().ok())
        .is_some_and(|size| size > MAX_FILE_BYTES)
    {
        return Err(AppError::msg("Too large to diff"));
    }
    let file = super::text_version(&blob_bytes(root, id).await?)?;
    Ok(FileThen {
        commit,
        text: Some(file.text),
    })
}

// `rev` may come from a person: a branch, a tag, a hash or `HEAD~3`.
#[tauri::command]
pub async fn git_file_then(
    root: String,
    rev: String,
    name: String,
    probe: State<'_, GitProbe>,
) -> AppResult<FileThen> {
    probe.require().await?;
    file_then(&root, &rev, &name).await
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;
    use crate::git::lines::tests::Repo;

    fn head(repo: &Repo) -> String {
        repo.git(&["rev-parse", "HEAD"]).trim().to_owned()
    }

    #[tokio::test]
    async fn blames_each_line_on_its_commit() {
        for format in ["sha1", "sha256"] {
            let repo = Repo::new(format);
            repo.commit(
                "gr\u{f6}\u{df}e a.txt",
                "one\ntwo\nthree\nfour\nfive\nsix\nseven\n",
            );
            let first = head(&repo);
            repo.git(&["mv", "gr\u{f6}\u{df}e a.txt", "b.txt"]);
            repo.commit(
                "b.txt",
                "one\n2\nthree\nauthor nobody\r\nfour\nfive\nsix\nseven\n",
            );
            let second = head(&repo);
            let found = blame(&repo.root(), &second, "b.txt", None).await.unwrap();
            let of = |line: u32| {
                let run = found
                    .lines
                    .iter()
                    .find(|run| (run.line..run.line + run.count).contains(&line))
                    .unwrap();
                &found.commits[run.commit]
            };
            assert_eq!((of(1).id.as_str(), of(2).id.as_str()), (&*first, &*second));
            assert_eq!((of(3).id.as_str(), of(4).id.as_str()), (&*first, &*second));
            assert_eq!(of(1).name, "gr\u{f6}\u{df}e a.txt");
            assert_eq!(
                (of(1).author.as_str(), of(1).parent.is_none()),
                ("Ada", true)
            );
            assert_eq!(of(1).mail, "ada@example.com");
            assert_eq!(of(2).summary, "add b.txt");
            assert_eq!(of(2).parent.as_deref(), Some(first.as_str()));
            assert_eq!(of(2).parent_name.as_deref(), Some("gr\u{f6}\u{df}e a.txt"));

            let part = blame(&repo.root(), &second, "b.txt", Some((2, 3)))
                .await
                .unwrap();
            assert_eq!(part.lines.iter().map(|run| run.count).sum::<u32>(), 2);
            assert_eq!(part.lines[0].line, 2);
        }
    }

    #[tokio::test]
    async fn reads_without_running_what_the_repository_names() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "one\n");
        repo.commit("a.txt", "two\n");
        let mark = repo.path("ran");
        let program = format!("touch '{mark}'; cat");
        for key in [
            "diff.evil.textconv",
            "diff.evil.command",
            "diff.external",
            "gpg.program",
            "core.pager",
            "pager.log",
            "pager.blame",
        ] {
            repo.git(&["config", key, &program]);
        }
        repo.git(&["config", "log.showSignature", "true"]);
        repo.write(".gitattributes", "*.txt diff=evil\n");
        let (root, commit) = (repo.root(), head(&repo));
        assert_eq!(
            blame(&root, &commit, "a.txt", None)
                .await
                .unwrap()
                .commits
                .len(),
            1
        );
        for range in [None, Some((1, 1))] {
            let found = history(&root, &commit, "a.txt", range, 0).await.unwrap();
            assert_eq!(found.entries.len(), 2);
        }
        file_then(&root, "HEAD~1", "a.txt").await.unwrap();
        assert!(!Path::new(&mark).exists());
    }

    #[tokio::test]
    async fn lists_the_commits_of_a_file_through_renames() {
        let repo = Repo::new("sha256");
        repo.commit("old name.txt", "one\ntwo\nthree\nfour\n");
        repo.git(&["mv", "old name.txt", "neu\u{e4}.txt"]);
        repo.git(&["commit", "-q", "-m", "rename"]);
        repo.commit("neu\u{e4}.txt", "one\ntwo\n3\nfour\n");
        repo.commit("other.txt", "x\n");
        repo.git(&["config", "diff.noprefix", "true"]);
        let (root, commit) = (repo.root(), head(&repo));
        let found = history(&root, &commit, "neu\u{e4}.txt", None, 0)
            .await
            .unwrap();
        let names: Vec<_> = found
            .entries
            .iter()
            .map(|entry| {
                (
                    entry.summary.as_str(),
                    entry.name.as_deref(),
                    entry.parent_name.as_deref(),
                )
            })
            .collect();
        assert_eq!(
            names,
            [
                (
                    "add neu\u{e4}.txt",
                    Some("neu\u{e4}.txt"),
                    Some("neu\u{e4}.txt")
                ),
                ("rename", Some("neu\u{e4}.txt"), Some("old name.txt")),
                ("add old name.txt", Some("old name.txt"), None),
            ]
        );
        assert!(!found.has_more);

        let lines = history(&root, &commit, "neu\u{e4}.txt", Some((3, 3)), 0)
            .await
            .unwrap();
        let first = &lines.entries[0];
        assert_eq!(
            (first.summary.as_str(), first.name.as_deref(), first.line),
            ("add neu\u{e4}.txt", Some("neu\u{e4}.txt"), Some(3))
        );
        let last = lines.entries.last().unwrap();
        assert_eq!(
            (last.name.as_deref(), last.parent_name.as_deref()),
            (Some("old name.txt"), None)
        );
        assert_eq!(
            file_then(&root, "HEAD", "old name.txt").await.unwrap().text,
            None
        );
    }

    #[tokio::test]
    async fn pages_a_long_history() {
        let repo = Repo::new("sha1");
        for at in 0..PAGE + 3 {
            repo.commit("a.txt", format!("{at}\n"));
        }
        let (root, commit) = (repo.root(), head(&repo));
        let first = history(&root, &commit, "a.txt", None, 0).await.unwrap();
        assert_eq!((first.entries.len(), first.has_more), (PAGE, true));
        let rest = history(&root, &commit, "a.txt", None, PAGE).await.unwrap();
        assert_eq!((rest.entries.len(), rest.has_more), (3, false));
    }

    #[tokio::test]
    async fn takes_no_option_for_a_revision() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "one\n");
        let root = repo.root();
        for rev in ["--output=x", "-h", "nope", ""] {
            assert!(file_then(&root, rev, "a.txt").await.is_err(), "{rev}");
        }
        assert!(blame(&root, "--contents=x", "a.txt", None).await.is_err());
        assert_eq!(
            file_then(&root, "main", "a.txt")
                .await
                .unwrap()
                .text
                .as_deref(),
            Some("one\n")
        );
    }

    #[tokio::test]
    async fn the_next_read_in_a_lane_ends_the_one_before() {
        let reads = GitReads::default();
        let slow = reads.run("a".into(), async {
            tokio::time::sleep(Duration::from_secs(30)).await;
            Ok(1)
        });
        let next = async {
            tokio::task::yield_now().await;
            reads.run("a".into(), async { Ok(2) }).await
        };
        let (slow, next) = tokio::join!(slow, next);
        assert_eq!((slow.unwrap(), next.unwrap()), (None, Some(2)));
        assert!(reads.lanes().unwrap().running.is_empty());

        let slow = reads.run("a".into(), async {
            tokio::time::sleep(Duration::from_secs(30)).await;
            Ok(1)
        });
        let cancel = async {
            tokio::task::yield_now().await;
            reads.cancel("a")
        };
        let (slow, _) = tokio::join!(slow, cancel);
        assert_eq!(slow.unwrap(), None);
    }

    #[tokio::test]
    async fn reads_a_subject_with_control_characters_in_it() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\nb\n");
        repo.write("a.txt", "a\nB\n");
        let subject = "x\u{1f}\u{e9}\u{1e}\u{e9}\u{1f}\u{1f}y";
        repo.git(&["commit", "-q", "-a", "-m", subject]);
        let commit = head(&repo);
        for range in [None, Some((2, 2))] {
            let found = history(&repo.root(), &commit, "a.txt", range, 0)
                .await
                .unwrap();
            assert_eq!(found.entries.len(), 2);
            assert_eq!(found.entries[0].summary, subject);
            assert_eq!(found.entries[0].name.as_deref(), Some("a.txt"));
            assert_eq!(found.entries[0].parent.as_ref(), Some(&found.entries[1].id));
        }
        let blamed = blame(&repo.root(), &commit, "a.txt", None).await.unwrap();
        assert!(blamed.commits.iter().any(|one| one.summary == subject));
    }
}
