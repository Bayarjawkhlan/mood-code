use std::fmt::Write as _;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use similar::{Algorithm, DiffOp};
use tauri::State;
use tokio::process::Command;

use super::{GIT_TIMEOUT, failure, git, has_head, output, run_with};
use crate::error::{AppError, AppResult};
use crate::git::source_control::GitProbe;
use crate::workspace::fs::MAX_FILE_BYTES;
use crate::workspace::text::{Encoding, Format, TextFile, Unreadable, decode, encode};

const CONTEXT_LINES: usize = 3;
pub(super) const LINK: &str = "120000";
const SUBMODULE: &str = "160000";

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum NoLines {
    NotRepo,
    Link,
    Submodule,
    // The file goes through a program on its way into Git (Git LFS, git-crypt), so its lines are not the ones Git has.
    Filter,
    Binary,
    Encoding,
    TooLarge,
    Conflict,
    // The index moved on since the caller looked.
    Changed,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct Blob {
    id: String,
    // None when the caller said it has this one.
    text: Option<String>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct KnownFile {
    // The top folder of the repository; the names are relative to it.
    root: String,
    name: String,
    // Differs from `name` after a staged rename.
    head_name: String,
    commit: Option<String>,
    head: Option<Blob>,
    index: Option<Blob>,
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum FileBase {
    Known {
        #[serde(flatten)]
        file: KnownFile,
    },
    None {
        reason: NoLines,
    },
}

#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum StageOutcome {
    Staged,
    Refused { reason: NoLines },
}

// A read that never waits for a person or the network, however the repository is set up. Without the lazy fetch a
// partial clone answers with an error for a version it does not have, instead of asking its server.
pub(crate) fn quiet_git(dir: &str) -> Command {
    let mut command = git(dir);
    command
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_ASKPASS", "false")
        .args([
            "--no-pager",
            "-c",
            "core.quotePath=false",
            "-c",
            "log.showSignature=false",
            // Even listing files starts the program a repository names here.
            "-c",
            "core.fsmonitor=false",
        ]);
    command
}

pub(crate) async fn quiet_run(dir: &str, args: &[&str]) -> AppResult<Vec<u8>> {
    let mut command = quiet_git(dir);
    command.args(args);
    let result = output(command, None, GIT_TIMEOUT).await?;
    if !result.status.success() {
        return Err(failure(&result, &format!("git {} failed", args[0])));
    }
    Ok(result.stdout)
}

pub(super) struct Entry {
    pub(super) mode: String,
    pub(super) id: String,
    pub(super) stage: String,
    pub(super) name: String,
}

struct Tree {
    mode: String,
    id: String,
    size: u64,
}

struct Located {
    dir: String,
    // Relative to `dir`, which is the nearest folder that is still there.
    name: String,
}

fn locate(path: &Path) -> Option<Located> {
    let dir = path.ancestors().skip(1).find(|folder| folder.is_dir())?;
    let name = path.strip_prefix(dir).ok()?.to_str()?.to_owned();
    Some(Located {
        dir: dir.to_str()?.to_owned(),
        name,
    })
}

pub(super) fn parse_entries(text: &str) -> Vec<Entry> {
    text.split('\0')
        .filter_map(|line| {
            let (info, name) = line.split_once('\t')?;
            let mut fields = info.split(' ');
            Some(Entry {
                mode: fields.next()?.to_owned(),
                id: fields.next()?.to_owned(),
                stage: fields.next()?.to_owned(),
                name: name.to_owned(),
            })
        })
        .collect()
}

fn parse_tree(text: &str) -> Option<Tree> {
    let (info, _) = text.split('\0').next()?.split_once('\t')?;
    let mut fields = info.split_whitespace();
    let mode = fields.next()?.to_owned();
    let _kind = fields.next()?;
    Some(Tree {
        mode,
        id: fields.next()?.to_owned(),
        size: fields.next()?.parse().unwrap_or(0),
    })
}

async fn text_of(dir: &str, args: &[&str]) -> AppResult<String> {
    Ok(String::from_utf8_lossy(&quiet_run(dir, args).await?).into_owned())
}

struct Repository {
    root: String,
    prefix: String,
}

async fn repository(dir: &str) -> Option<Repository> {
    let text = text_of(
        dir,
        &[
            "rev-parse",
            "--is-inside-work-tree",
            "--show-toplevel",
            "--show-prefix",
        ],
    )
    .await
    .ok()?;
    let mut lines = text.split('\n');
    if lines.next() != Some("true") {
        return None;
    }
    Some(Repository {
        root: lines.next()?.to_owned(),
        prefix: lines.next().unwrap_or_default().to_owned(),
    })
}

// Each of these makes the lines Git keeps differ from the ones on disk.
const REWRITING: [&str; 3] = ["filter", "working-tree-encoding", "ident"];

async fn is_rewritten(dir: &str, name: &str) -> AppResult<bool> {
    let args = [&["check-attr", "-z"][..], &REWRITING, &["--", name]].concat();
    let text = text_of(dir, &args).await?;
    let fields: Vec<&str> = text.split('\0').collect();
    Ok(fields
        .as_chunks::<3>()
        .0
        .iter()
        .any(|[_, _, value]| !matches!(*value, "unspecified" | "unset")))
}

async fn tree_entry(dir: &str, args: &[&str]) -> AppResult<Option<Tree>> {
    match text_of(dir, &[&["ls-tree", "-l", "-z"], args].concat()).await {
        Ok(text) => Ok(parse_tree(&text)),
        Err(error) if has_head(dir).await => Err(error),
        Err(_) => Ok(None),
    }
}

// The name the last commit has for a file that was renamed with `git mv`.
async fn renamed_from(dir: &str, name: &str) -> AppResult<Option<String>> {
    let text = text_of(
        dir,
        &[
            "diff",
            "--cached",
            "--name-status",
            "-z",
            "-M",
            "--diff-filter=R",
            "--no-ext-diff",
            "HEAD",
        ],
    )
    .await?;
    let fields: Vec<&str> = text.split('\0').collect();
    Ok(fields
        .as_chunks::<3>()
        .0
        .iter()
        .find(|[_, _, to]| *to == name)
        .map(|[_, from, _]| (*from).to_owned()))
}

pub(crate) async fn blob_bytes(dir: &str, id: &str) -> AppResult<Vec<u8>> {
    quiet_run(dir, &["cat-file", "blob", id]).await
}

fn refusal(error: &Unreadable) -> NoLines {
    match error {
        Unreadable::UnknownEncoding => NoLines::Encoding,
        Unreadable::TooLarge { .. } => NoLines::TooLarge,
        _ => NoLines::Binary,
    }
}

struct Looked {
    repository: Repository,
    // As Git spells it, which for an accented letter may differ from the disk.
    name: String,
    index: Option<Entry>,
}

async fn look(at: &Located, path: &Path) -> AppResult<Result<Looked, NoLines>> {
    if let Ok(meta) = path.symlink_metadata() {
        if meta.is_symlink() {
            return Ok(Err(NoLines::Link));
        }
        if meta.is_dir() {
            return Ok(Err(NoLines::Submodule));
        }
    }
    let Some(repository) = repository(&at.dir).await else {
        return Ok(Err(NoLines::NotRepo));
    };
    let entries_of = ["ls-files", "-s", "-z", "--full-name", "--", &at.name];
    let (listed, filtered) = tokio::join!(
        text_of(&at.dir, &entries_of),
        is_rewritten(&at.dir, &at.name)
    );
    let mut entries = parse_entries(&listed?);
    if entries.iter().any(|entry| entry.stage != "0") {
        return Ok(Err(NoLines::Conflict));
    }
    // More than one is a folder with this name.
    let index = if entries.len() == 1 {
        entries.pop()
    } else {
        None
    };
    match index.as_ref().map(|entry| entry.mode.as_str()) {
        Some(LINK) => return Ok(Err(NoLines::Link)),
        Some(SUBMODULE) => return Ok(Err(NoLines::Submodule)),
        _ => {}
    }
    if filtered? {
        return Ok(Err(NoLines::Filter));
    }
    let name = match &index {
        Some(entry) => entry.name.clone(),
        None => {
            let others = text_of(
                &at.dir,
                &["ls-files", "-o", "-z", "--full-name", "--", &at.name],
            )
            .await?;
            match others.split('\0').next() {
                Some(name) if !name.is_empty() => name.to_owned(),
                _ => format!("{}{}", repository.prefix, at.name),
            }
        }
    };
    Ok(Ok(Looked {
        repository,
        name,
        index,
    }))
}

async fn file_base(path: &str, known: &[String]) -> AppResult<FileBase> {
    let path = Path::new(path);
    let none = |reason| Ok(FileBase::None { reason });
    let Some(at) = locate(path) else {
        return none(NoLines::NotRepo);
    };
    let Looked {
        repository,
        name,
        index,
    } = match look(&at, path).await? {
        Ok(looked) => looked,
        Err(reason) => return none(reason),
    };
    let commit = text_of(&at.dir, &["rev-parse", "--verify", "--quiet", "HEAD"])
        .await
        .ok()
        .map(|text| text.trim().to_owned());
    let mut head_name = name.clone();
    let mut head = tree_entry(&repository.root, &["HEAD", "--", &name]).await?;
    if head.is_none()
        && index.is_some()
        && commit.is_some()
        && let Some(before) = renamed_from(&at.dir, &name).await?
    {
        head = tree_entry(&repository.root, &["HEAD", "--", &before]).await?;
        head_name = before;
    }
    match head.as_ref().map(|tree| tree.mode.as_str()) {
        Some(LINK) => return none(NoLines::Link),
        Some(SUBMODULE) => return none(NoLines::Submodule),
        _ => {}
    }
    if head.as_ref().is_some_and(|tree| tree.size > MAX_FILE_BYTES) {
        return none(NoLines::TooLarge);
    }
    let read = async |id: String| -> AppResult<Result<Blob, NoLines>> {
        if known.contains(&id) {
            return Ok(Ok(Blob { id, text: None }));
        }
        let bytes = blob_bytes(&at.dir, &id).await?;
        Ok(TextFile::from_bytes(&bytes)
            .map(|file| Blob {
                id,
                text: Some(file.text),
            })
            .map_err(|error| refusal(&error)))
    };
    let mut blobs = [None, None];
    for (slot, id) in blobs.iter_mut().zip([
        head.map(|tree| tree.id),
        index.as_ref().map(|entry| entry.id.clone()),
    ]) {
        if let Some(id) = id {
            match read(id).await? {
                Ok(blob) => *slot = Some(blob),
                Err(reason) => return none(reason),
            }
        }
    }
    let [head, index] = blobs;
    Ok(FileBase::Known {
        file: KnownFile {
            root: repository.root,
            name,
            head_name,
            commit,
            head,
            index,
        },
    })
}

#[tauri::command]
pub async fn git_file_base(
    path: String,
    known: Vec<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<FileBase> {
    if probe.require().await.is_err() {
        return Ok(FileBase::None {
            reason: NoLines::NotRepo,
        });
    }
    file_base(&path, &known).await
}

// Git reads a name in quotes with C escapes, so any name fits on one line whatever is in it.
fn quoted(side: &str, name: &str) -> String {
    let mut text = String::from("\"");
    for byte in format!("{side}/{name}").bytes() {
        match byte {
            b'"' | b'\\' => {
                text.push('\\');
                text.push(char::from(byte));
            }
            0x20..=0x7E => text.push(char::from(byte)),
            _ => {
                let _ = write!(text, "\\{byte:03o}");
            }
        }
    }
    text.push('"');
    text
}

fn lines_of(text: &str) -> Vec<&str> {
    text.split_inclusive('\n').collect()
}

fn push_line(patch: &mut String, sign: char, line: &str) {
    patch.push(sign);
    patch.push_str(line);
    if !line.ends_with('\n') {
        patch.push_str("\n\\ No newline at end of file\n");
    }
}

fn span(start: usize, len: usize) -> String {
    // An empty side names the line before it.
    let first = if len == 0 { start } else { start + 1 };
    format!("{first},{len}")
}

fn patch_for(name: &str, before: Option<&str>, after: &str, mode: &str) -> String {
    let (old_name, new_name) = (quoted("a", name), quoted("b", name));
    let mut patch = format!("diff --git {old_name} {new_name}\n");
    if before.is_none() {
        let _ = writeln!(patch, "new file mode {mode}");
    }
    let old = lines_of(before.unwrap_or_default());
    let new = lines_of(after);
    let ops = similar::capture_diff_slices(Algorithm::Myers, &old, &new);
    let groups = similar::group_diff_ops(ops, CONTEXT_LINES);
    if groups.is_empty() {
        return patch;
    }
    let from = if before.is_none() {
        "/dev/null"
    } else {
        &old_name
    };
    let _ = writeln!(patch, "--- {from}\n+++ {new_name}");
    for group in groups {
        let (Some(first), Some(last)) = (group.first(), group.last()) else {
            continue;
        };
        let (old_from, new_from) = (first.old_range().start, first.new_range().start);
        let old_len = last.old_range().end - old_from;
        let new_len = last.new_range().end - new_from;
        let _ = writeln!(
            patch,
            "@@ -{} +{} @@",
            span(old_from, old_len),
            span(new_from, new_len)
        );
        for op in group {
            if let DiffOp::Equal { .. } = op {
                for line in &old[op.old_range()] {
                    push_line(&mut patch, ' ', line);
                }
                continue;
            }
            for line in &old[op.old_range()] {
                push_line(&mut patch, '-', line);
            }
            for line in &new[op.new_range()] {
                push_line(&mut patch, '+', line);
            }
        }
    }
    patch
}

#[cfg(unix)]
fn mode_on_disk(path: &Path) -> &'static str {
    use std::os::unix::fs::PermissionsExt;
    let is_executable =
        std::fs::metadata(path).is_ok_and(|meta| meta.permissions().mode() & 0o111 != 0);
    if is_executable { "100755" } else { "100644" }
}

#[cfg(not(unix))]
fn mode_on_disk(_path: &Path) -> &'static str {
    "100644"
}

// What `git add` would store for a file with these bytes. No filter program runs: `look` refuses files that have one.
async fn as_added(at: &Located, text: &str) -> AppResult<String> {
    let id = run_with(
        &at.dir,
        &[
            "hash-object",
            "-w",
            "--stdin",
            &format!("--path={}", at.name),
        ],
        Some(text),
        GIT_TIMEOUT,
    )
    .await?;
    let bytes = blob_bytes(&at.dir, id.trim()).await?;
    String::from_utf8(bytes).map_err(|_| AppError::msg("This file is not UTF-8 text"))
}

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StagedText {
    path: String,
    // The blob the index had when the text was made for it.
    index: Option<String>,
    // The whole text the index gets, with `\n` line breaks.
    text: String,
    // Of the file on screen; only a file Git does not know yet takes its line endings from it.
    format: Format,
}

async fn stage_text(wanted: &StagedText) -> AppResult<StageOutcome> {
    let refused = |reason| Ok(StageOutcome::Refused { reason });
    let path = PathBuf::from(&wanted.path);
    let Some(at) = locate(&path) else {
        return refused(NoLines::NotRepo);
    };
    let Looked { name, index, .. } = match look(&at, &path).await? {
        Ok(looked) => looked,
        Err(reason) => return refused(reason),
    };
    let index = index.map(|entry| entry.id);
    if index != wanted.index {
        return refused(NoLines::Changed);
    }
    let before = match &index {
        Some(id) => Some(blob_bytes(&at.dir, id).await?),
        None => None,
    };
    let (encoding, has_endings) = match &before {
        Some(bytes) => match decode(bytes) {
            Ok((text, format)) => (format, text.contains('\n')),
            Err(error) => return refused(refusal(&error)),
        },
        None => (wanted.format, false),
    };
    if !matches!(encoding.encoding, Encoding::Utf8 | Encoding::Utf8Bom) {
        return refused(NoLines::Encoding);
    }
    if wanted.text.contains('\0') {
        return refused(NoLines::Binary);
    }
    let encoded = |format| {
        String::from_utf8(encode(&wanted.text, format, before.as_deref()))
            .map_err(|_| AppError::msg("This file is not UTF-8 text"))
    };
    let after = if has_endings {
        encoded(encoding)?
    } else {
        let format = Format {
            encoding: encoding.encoding,
            line_ending: wanted.format.line_ending,
        };
        as_added(&at, &encoded(format)?).await?
    };
    let before = before
        .map(String::from_utf8)
        .transpose()
        .map_err(|_| AppError::msg("This file is not UTF-8 text"))?;
    if before.as_deref() == Some(&after) {
        return Ok(StageOutcome::Staged);
    }
    let patch = patch_for(&name, before.as_deref(), &after, mode_on_disk(&path));
    run_with(
        &at.dir,
        &[
            "-c",
            "apply.whitespace=nowarn",
            "-c",
            "apply.ignoreWhitespace=no",
            "apply",
            "--cached",
            "-",
        ],
        Some(&patch),
        GIT_TIMEOUT,
    )
    .await?;
    Ok(StageOutcome::Staged)
}

#[tauri::command]
pub async fn git_stage_text(
    wanted: StagedText,
    probe: State<'_, GitProbe>,
) -> AppResult<StageOutcome> {
    probe.require().await?;
    stage_text(&wanted).await
}

#[cfg(test)]
pub(crate) mod tests {
    use std::fs;

    use super::*;
    use crate::workspace::text::LineEnding;

    pub struct Repo(pub tempfile::TempDir);

    impl Repo {
        pub fn new(format: &str) -> Self {
            let repo = Self(tempfile::tempdir().unwrap());
            repo.git(&[
                "init",
                "-q",
                "-b",
                "main",
                &format!("--object-format={format}"),
            ]);
            repo.git(&["config", "user.name", "Ada"]);
            repo.git(&["config", "user.email", "ada@example.com"]);
            repo.git(&["config", "commit.gpgsign", "false"]);
            repo.git(&["config", "core.autocrlf", "false"]);
            repo
        }

        pub fn path(&self, name: &str) -> String {
            self.0.path().join(name).to_string_lossy().into_owned()
        }

        pub fn root(&self) -> String {
            self.0.path().to_string_lossy().into_owned()
        }

        pub fn git_raw(&self, args: &[&str]) -> std::process::Output {
            std::process::Command::new("git")
                .args(args)
                .current_dir(self.0.path())
                .env_remove("GIT_DIR")
                .env("GIT_EDITOR", "true")
                .output()
                .unwrap()
        }

        pub fn git(&self, args: &[&str]) -> String {
            let done = self.git_raw(args);
            assert!(
                done.status.success(),
                "git {args:?}: {}",
                String::from_utf8_lossy(&done.stderr)
            );
            String::from_utf8_lossy(&done.stdout).into_owned()
        }

        pub fn write(&self, name: &str, bytes: impl AsRef<[u8]>) {
            let path = self.0.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, bytes).unwrap();
        }

        pub fn commit(&self, name: &str, bytes: impl AsRef<[u8]>) {
            self.write(name, bytes);
            self.git(&["add", "-A"]);
            self.git(&["commit", "-q", "-m", &format!("add {name}")]);
        }

        fn staged(&self, name: &str) -> Vec<u8> {
            let done = self.git_raw(&["cat-file", "blob", &format!(":{name}")]);
            assert!(
                done.status.success(),
                "{}",
                String::from_utf8_lossy(&done.stderr)
            );
            done.stdout
        }
    }

    const LF: Format = Format {
        encoding: Encoding::Utf8,
        line_ending: LineEnding::Lf,
    };
    const CRLF: Format = Format {
        encoding: Encoding::Utf8,
        line_ending: LineEnding::Crlf,
    };

    async fn base(repo: &Repo, name: &str) -> FileBase {
        file_base(&repo.path(name), &[]).await.unwrap()
    }

    async fn known(repo: &Repo, name: &str) -> KnownFile {
        match base(repo, name).await {
            FileBase::Known { file } => file,
            other @ FileBase::None { .. } => panic!("{name}: {other:?}"),
        }
    }

    async fn stage(repo: &Repo, name: &str, text: &str, format: Format) -> StageOutcome {
        let index = known(repo, name).await.index.map(|blob| blob.id);
        let wanted = StagedText {
            path: repo.path(name),
            index,
            text: text.into(),
            format,
        };
        stage_text(&wanted).await.unwrap()
    }

    const BEFORE: &str = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n";

    #[tokio::test]
    async fn stages_some_lines_and_keeps_the_rest_of_the_index() {
        for format in ["sha1", "sha256"] {
            let repo = Repo::new(format);
            repo.commit("a.txt", BEFORE);
            repo.commit("other.txt", "one\n");
            repo.write("other.txt", "two\n");
            repo.write("a.txt", "A\nb\nc\nd\ne\nf\ng\nh\ni\nJ\n");
            let text = BEFORE.replace('j', "J");
            assert_eq!(
                stage(&repo, "a.txt", &text, LF).await,
                StageOutcome::Staged,
                "{format}"
            );
            assert_eq!(repo.staged("a.txt"), text.as_bytes());
            assert_eq!(repo.staged("other.txt"), b"one\n");
            assert_eq!(
                fs::read(repo.path("a.txt")).unwrap(),
                b"A\nb\nc\nd\ne\nf\ng\nh\ni\nJ\n"
            );
        }
    }

    #[tokio::test]
    async fn stages_byte_for_byte_whatever_the_file_is_like() {
        let cases: Vec<(&str, &[u8], &str, &[u8])> = vec![
            (
                "crlf.txt",
                b"a\r\nb\r\nc\r\n",
                "a\nB\nc\n",
                b"a\r\nB\r\nc\r\n",
            ),
            (
                "mixed.txt",
                b"a\r\nb\nc\r\nd\n",
                "a\nb\nC\nd\n",
                b"a\r\nb\nC\r\nd\n",
            ),
            ("no end.txt", b"a\nb", "a\nB", b"a\nB"),
            ("gains end.txt", b"a\nb", "a\nb\n", b"a\nb\n"),
            ("loses end.txt", b"a\nb\n", "a\nb", b"a\nb"),
            ("crlf no end.txt", b"a\r\nb", "a\nb\nc", b"a\r\nb\r\nc"),
            (
                "bom.txt",
                b"\xEF\xBB\xBFa\nb\n",
                "A\nb\n",
                b"\xEF\xBB\xBFA\nb\n",
            ),
            ("empties.txt", b"a\n", "", b""),
            ("starts empty.txt", b"", "a\nb\n", b"a\nb\n"),
            ("with space.txt ", b"a\n", "b\n", b"b\n"),
            (
                "gr\u{f6}\u{df}e \u{1F600} \u{65E5}\u{672C}.txt",
                b"a\n",
                "b\n",
                b"b\n",
            ),
            ("qu\"ote\\ta\tb.txt", b"a\n", "b\n", b"b\n"),
            ("-dash.txt", b"a\n", "b\n", b"b\n"),
            ("sub dir/*.txt", b"a\n", "b\n", b"b\n"),
            (
                "odd.txt",
                b"-- a\n++ b\n@@ -1 +1 @@\n",
                "-- a\n++ c\n@@ -1 +1 @@\n",
                b"-- a\n++ c\n@@ -1 +1 @@\n",
            ),
            ("space.txt", b"a  \n\tb\n", "a  \n \tb \n", b"a  \n \tb \n"),
            ("form.txt", b"a\x0Cb\nc\n", "a\x0Cb\nd\n", b"a\x0Cb\nd\n"),
        ];
        for format in ["sha1", "sha256"] {
            let repo = Repo::new(format);
            repo.git(&["config", "apply.whitespace", "fix"]);
            repo.git(&["config", "apply.ignoreWhitespace", "change"]);
            repo.git(&["config", "core.precomposeunicode", "true"]);
            for (name, bytes, ..) in &cases {
                repo.write(name, bytes);
            }
            repo.git(&["add", "-A"]);
            repo.git(&["commit", "-q", "-m", "all"]);
            for (name, _, text, staged) in &cases {
                assert_eq!(
                    stage(&repo, name, text, LF).await,
                    StageOutcome::Staged,
                    "{name}"
                );
                assert_eq!(
                    String::from_utf8_lossy(&repo.staged(name)),
                    String::from_utf8_lossy(staged),
                    "{name}"
                );
            }
        }
    }

    #[tokio::test]
    async fn stages_some_lines_of_a_new_file_as_git_add_would_store_them() {
        let repo = Repo::new("sha256");
        repo.write("new.txt", "a\r\nb\r\n");
        assert_eq!(known(&repo, "new.txt").await.commit, None);
        stage(&repo, "new.txt", "a\n", CRLF).await;
        assert_eq!(repo.staged("new.txt"), b"a\r\n");

        repo.write(".gitattributes", "*.txt text\n");
        repo.write("converted.txt", "a\r\nb\r\n");
        stage(&repo, "converted.txt", "a\n", CRLF).await;
        assert_eq!(repo.staged("converted.txt"), b"a\n");

        repo.write("empty.txt", "");
        stage(&repo, "empty.txt", "", LF).await;
        assert_eq!(repo.staged("empty.txt"), b"");

        repo.write("promised.txt", "a\nb\n");
        repo.git(&["add", "-N", "promised.txt"]);
        stage(&repo, "promised.txt", "b\n", LF).await;
        assert_eq!(repo.staged("promised.txt"), b"b\n");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            repo.write("run.sh", "a\n");
            fs::set_permissions(repo.path("run.sh"), fs::Permissions::from_mode(0o755)).unwrap();
            stage(&repo, "run.sh", "a\n", LF).await;
            assert!(
                repo.git(&["ls-files", "-s", "run.sh"])
                    .starts_with("100755 ")
            );
        }
    }

    #[tokio::test]
    async fn keeps_windows_endings_in_the_index_out_of_a_converting_repository() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\nb\n");
        repo.git(&["config", "core.autocrlf", "true"]);
        repo.write("a.txt", "a\r\nB\r\n");
        stage(&repo, "a.txt", "a\nB\n", CRLF).await;
        assert_eq!(repo.staged("a.txt"), b"a\nB\n");
        assert_eq!(repo.git(&["status", "--porcelain"]), "M  a.txt\n");
    }

    #[tokio::test]
    async fn finds_a_deleted_file_and_a_renamed_one() {
        let repo = Repo::new("sha256");
        repo.commit("deep/er/a.txt", BEFORE);
        fs::remove_dir_all(repo.path("deep")).unwrap();
        let file = known(&repo, "deep/er/a.txt").await;
        assert_eq!(file.head.unwrap().text.as_deref(), Some(BEFORE));
        stage(&repo, "deep/er/a.txt", "b\n", LF).await;
        assert_eq!(repo.staged("deep/er/a.txt"), b"b\n");

        repo.git(&["reset", "-q", "--hard"]);
        repo.git(&["mv", "deep/er/a.txt", "deep/b.txt"]);
        let file = known(&repo, "deep/b.txt").await;
        assert_eq!(
            (file.name.as_str(), file.head_name.as_str()),
            ("deep/b.txt", "deep/er/a.txt")
        );
        assert_eq!(file.head.unwrap().text.as_deref(), Some(BEFORE));
        stage(&repo, "deep/b.txt", &BEFORE.replace('j', "J"), LF).await;
        assert!(repo.git(&["status", "--porcelain"]).starts_with("R"));
    }

    #[tokio::test]
    async fn says_no_where_lines_cannot_be_staged() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\n");
        repo.write("blob.bin", b"\0\0\x01\x02");
        repo.write("latin.txt", b"caf\xE9\n");
        repo.git(&["add", "-A"]);
        let none = |reason| FileBase::None { reason };
        assert_eq!(base(&repo, "blob.bin").await, none(NoLines::Binary));
        assert_eq!(base(&repo, "latin.txt").await, none(NoLines::Encoding));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("a.txt", repo.path("link.txt")).unwrap();
            assert_eq!(base(&repo, "link.txt").await, none(NoLines::Link));
            repo.git(&["add", "link.txt"]);
            fs::remove_file(repo.path("link.txt")).unwrap();
            assert_eq!(base(&repo, "link.txt").await, none(NoLines::Link));
        }
        let inner = Repo::new("sha1");
        inner.commit("in.txt", "in\n");
        repo.git(&[
            "-c",
            "protocol.file.allow=always",
            "submodule",
            "add",
            "-q",
            &inner.root(),
            "sub",
        ]);
        assert_eq!(base(&repo, "sub").await, none(NoLines::Submodule));
        assert_eq!(known(&repo, "sub/in.txt").await.name, "in.txt");

        let plain = tempfile::tempdir().unwrap();
        fs::write(plain.path().join("a.txt"), "a").unwrap();
        let outside = plain.path().join("a.txt").to_string_lossy().into_owned();
        assert_eq!(
            file_base(&outside, &[]).await.unwrap(),
            none(NoLines::NotRepo)
        );
        assert_eq!(base(&repo, ".git/config").await, none(NoLines::NotRepo));
    }

    #[tokio::test]
    async fn runs_no_program_the_repository_names() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\nb\n");
        let mark = repo.path("ran");
        let program = format!("touch '{mark}'; cat");
        for key in [
            "filter.evil.clean",
            "filter.evil.smudge",
            "diff.evil.textconv",
            "diff.evil.command",
            "diff.external",
        ] {
            repo.git(&["config", key, &program]);
        }
        repo.write(".gitattributes", "*.txt diff=evil\n");
        stage(&repo, "a.txt", "a\nB\n", LF).await;
        assert_eq!(repo.staged("a.txt"), b"a\nB\n");
        repo.write(".gitattributes", "*.txt filter=evil diff=evil\n");
        assert_eq!(
            base(&repo, "a.txt").await,
            FileBase::None {
                reason: NoLines::Filter
            }
        );
        assert!(!Path::new(&mark).exists());
    }

    #[tokio::test]
    async fn does_not_start_the_file_system_monitor() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\nb\n");
        let mark = repo.path("ran");
        repo.git(&["config", "core.fsmonitor", &format!("touch '{mark}'; cat")]);
        known(&repo, "a.txt").await;
        known(&repo, "new.txt").await;
        quiet_run(&repo.root(), &["ls-files", "-u"]).await.unwrap();
        assert!(!Path::new(&mark).exists());
        repo.git(&["status"]);
        assert!(Path::new(&mark).exists());
    }

    #[tokio::test]
    async fn refuses_text_git_rewrites_on_the_way() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\n");
        for attribute in ["ident", "working-tree-encoding=UTF-16LE"] {
            repo.write(".gitattributes", format!("*.txt {attribute}\n"));
            let reason = NoLines::Filter;
            assert_eq!(base(&repo, "a.txt").await, FileBase::None { reason });
        }
        repo.write(".gitattributes", "*.txt -ident -filter text\n");
        known(&repo, "a.txt").await;
    }

    #[tokio::test]
    async fn refuses_a_conflicted_file_and_stages_others_in_a_merge() {
        let repo = Repo::new("sha256");
        repo.commit("a.txt", "a\n");
        repo.commit("b.txt", "b\n");
        repo.git(&["checkout", "-q", "-b", "side"]);
        repo.commit("a.txt", "side\n");
        repo.git(&["checkout", "-q", "main"]);
        repo.commit("a.txt", "main\n");
        assert!(!repo.git_raw(&["merge", "side"]).status.success());
        assert_eq!(
            base(&repo, "a.txt").await,
            FileBase::None {
                reason: NoLines::Conflict
            }
        );
        stage(&repo, "b.txt", "B\n", LF).await;
        assert_eq!(repo.staged("b.txt"), b"B\n");
    }

    #[tokio::test]
    async fn refuses_when_the_index_moved_on() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\n");
        let wanted = StagedText {
            path: repo.path("a.txt"),
            index: known(&repo, "a.txt").await.index.map(|blob| blob.id),
            text: "b\n".into(),
            format: LF,
        };
        repo.write("a.txt", "c\n");
        repo.git(&["add", "a.txt"]);
        assert_eq!(
            stage_text(&wanted).await.unwrap(),
            StageOutcome::Refused {
                reason: NoLines::Changed
            }
        );
        assert_eq!(repo.staged("a.txt"), b"c\n");
    }

    #[tokio::test]
    async fn leaves_out_the_text_the_caller_has() {
        let repo = Repo::new("sha1");
        repo.commit("a.txt", "a\n");
        let id = known(&repo, "a.txt").await.head.unwrap().id;
        let FileBase::Known { file } = file_base(&repo.path("a.txt"), std::slice::from_ref(&id))
            .await
            .unwrap()
        else {
            panic!()
        };
        assert_eq!(file.head, Some(Blob { id, text: None }));
    }
}
