use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, State};

use super::check::clean_root;
use super::clean::Clean;
use super::repo::{self, line, run};
use super::work::head_of;
use crate::error::{AppError, AppResult, blocking};
use crate::git::snapshots::whole_tree;
use crate::git::source_control::GitProbe;
use crate::git::{FileStat, parse_numstat};
use crate::workspace::projects::scratch_root;

const MAX_FILES: usize = 400;
const MAX_INPUTS: usize = 20;
const MAX_DETAIL_CHARS: usize = 300;
const DIFF_MAX_BYTES: usize = 2 * 1024 * 1024;
const MAX_ATTACHED_BYTES: u64 = 20 * 1024 * 1024;
pub const DIFF_FILE: &str = "changes.diff";
const LOCKFILES: [&str; 8] = [
    "pnpm-lock.yaml",
    "package-lock.json",
    "yarn.lock",
    "bun.lock",
    "Cargo.lock",
    "go.sum",
    "uv.lock",
    "poetry.lock",
];

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum InputWhy {
    // A script the check runs, or can run, says something else now.
    Script,
    // A file that decides what the check looks at, such as a test runner's config.
    Config,
    // A file the check command or one of the scripts names.
    Named,
    TestDeleted,
    TestSkipped,
}

// Something the check depends on that this job changed, so its result says less than it seems to.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CheckInput {
    path: String,
    why: InputWhy,
    detail: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct JobChanges {
    // The same for the same files, committed or not.
    tree: String,
    // Null while something is not committed.
    commit: Option<String>,
    // A commit with these files: the one above, or one no branch knows. Null when nobody asked for it.
    snapshot: Option<String>,
    added: u64,
    removed: u64,
    file_count: usize,
    files: Vec<FileStat>,
    inputs: Vec<CheckInput>,
    // New files too large to be looked at.
    skipped: Vec<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DiffFile {
    path: String,
    is_cut: bool,
}

// Reads the two states through a repository of its own that only borrows the objects: attributes and config next to the
// job's worktree, where its agent can write, must not hide a change.
pub struct Compared {
    reader: tempfile::TempDir,
    base: String,
    tree: String,
    // Set when `tree` is a commit's and nothing in the folder differs from it.
    commit: Option<String>,
    // The project's folder inside the repository, with its slash; empty for the top.
    prefix: String,
    skipped: Vec<String>,
}

impl Compared {
    // `is_committed` false also takes in what is not committed yet.
    fn new(folder: &Path, base: &str, is_committed: bool) -> AppResult<Self> {
        repo::check_commit(base)?;
        let (commit, head_tree) = head_of(folder)?;
        let (tree, commit, skipped) = if is_committed {
            (head_tree, Some(commit), Vec::new())
        } else {
            let whole = whole_tree(folder)?;
            let commit = (whole.id == head_tree).then_some(commit);
            (whole.id, commit, whole.skipped)
        };
        let mut compared = Self::between(folder, base, &tree)?;
        compared.prefix = line(folder, &["rev-parse", "--show-prefix"])?;
        compared.commit = commit;
        compared.skipped = skipped;
        Ok(compared)
    }

    // From one commit to another, named from the top of the repository.
    pub fn between(folder: &Path, base: &str, tree: &str) -> AppResult<Self> {
        repo::check_commit(base)?;
        repo::check_commit(tree)?;
        let common = line(
            folder,
            &["rev-parse", "--path-format=absolute", "--git-common-dir"],
        )?;
        let format = line(folder, &["rev-parse", "--show-object-format"])?;
        let reader = tempfile::tempdir()?;
        run(
            reader.path(),
            &[
                "init",
                "--quiet",
                "--bare",
                "--template=",
                &format!("--object-format={format}"),
            ],
        )?;
        std::fs::create_dir_all(reader.path().join("objects/info"))?;
        std::fs::write(
            reader.path().join("objects/info/alternates"),
            format!("{}\n", Path::new(&common).join("objects").display()),
        )?;
        Ok(Self {
            reader,
            base: base.to_string(),
            tree: tree.to_string(),
            commit: None,
            prefix: String::new(),
            skipped: Vec::new(),
        })
    }

    pub fn diff(&self, args: &[&str], paths: &[&str]) -> AppResult<Vec<u8>> {
        let mut all = vec!["diff", "--no-color", "--no-ext-diff", "--no-textconv", "-M"];
        all.extend(args);
        all.extend([self.base.as_str(), self.tree.as_str(), "--"]);
        all.extend(paths);
        let result = Command::new("git")
            .args(&all)
            .current_dir(self.reader.path())
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .stdin(Stdio::null())
            .output()
            .map_err(|error| AppError::msg(format!("Could not run git: {error}")))?;
        if !result.status.success() {
            return Err(crate::git::failure(&result, "git diff failed"));
        }
        Ok(result.stdout)
    }

    // Empty when the file is not there or is no text.
    fn read(&self, rev: &str, path: &str) -> String {
        run(self.reader.path(), &["show", &format!("{rev}:{path}")]).unwrap_or_default()
    }

    // As the project's folder sees it; a file outside that folder keeps its path from the top.
    fn shown(&self, path: &str) -> String {
        path.strip_prefix(&self.prefix).unwrap_or(path).to_string()
    }
}

pub fn name_of(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

pub static CONFIG_NAME: LazyLock<Regex> = LazyLock::new(|| {
    #[allow(clippy::expect_used)]
    Regex::new(
        r"(?x)^(?:
        (?:GNU)?[Mm]akefile | \.?[Jj]ustfile | build\.rs | conftest\.py | pytest\.ini | tox\.ini | setup\.cfg
        | noxfile\.py | \.npmrc | \.nvmrc | \.mocharc.* | turbo\.jsonc? | nx\.json | lefthook\.ya?ml | biome\.jsonc?
        | (?:vitest|vite|jest|playwright|karma|cypress|ava|babel|webpack|eslint|prettier|oxlint)\.(?:config|workspace|setup).*
        | tsconfig.*\.json | \.eslintrc.* | \.eslintignore | \.prettierrc.* | \.prettierignore | \.oxlintrc.*
        | \.?(?:rustfmt|clippy|nextest)\.toml | rust-toolchain(?:\.toml)? | \.golangci\.ya?ml | \.rspec | phpunit\.xml.*
        | pnpm-workspace\.yaml | deno\.jsonc?
        )$",
    )
    .expect("a fixed pattern")
});

static CI_PATH: LazyLock<Regex> = LazyLock::new(|| {
    #[allow(clippy::expect_used)]
    Regex::new(
        r"(?ix)(?:^|/)(?:\.github/(?:workflows|actions)|\.circleci|\.buildkite|\.gitlab|\.woodpecker|\.husky|\.githooks)/
        | (?:^|/)(?:\.gitlab-ci|\.travis|appveyor|azure-pipelines|bitbucket-pipelines|\.drone|cloudbuild|codemagic)\.ya?ml$
        | (?:^|/)Jenkinsfile",
    )
    .expect("a fixed pattern")
});

pub fn is_ci(path: &str) -> bool {
    CI_PATH.is_match(path)
}

static TEST_PATH: LazyLock<Regex> = LazyLock::new(|| {
    #[allow(clippy::expect_used)]
    Regex::new(
        r"(?x)(?:^|/)(?:tests?|__tests__|specs?|e2e)/ | \.(?:test|spec|cy|e2e)\.[a-z]+$ | _(?:test|spec)\.[a-z]+$
        | (?:^|/)test_[^/]+\.py$ | Tests?\.(?:java|kt|swift|cs)$",
    )
    .expect("a fixed pattern")
});

static SKIP: LazyLock<Regex> = LazyLock::new(|| {
    #[allow(clippy::expect_used)]
    Regex::new(
        r"(?x)\b(?:it|test|describe|suite|context)\.(?:skip|only|todo|fixme)\b | \bx(?:it|describe|test)\s*\(
        | \#\[ignore | pytest\.mark\.(?:skip|xfail) | unittest\.skip | \bt\.Skip | @(?:Disabled|Ignore)\b",
    )
    .expect("a fixed pattern")
});

fn cut(text: &str) -> String {
    crate::agents::truncate(text, MAX_DETAIL_CHARS)
}

fn words(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| c.is_whitespace() || "\"'`;&|()=,<>".contains(c))
        .map(|word| word.trim_start_matches("./"))
        .filter(|word| !word.is_empty())
}

fn scripts_of(package: &Value) -> serde_json::Map<String, Value> {
    package["scripts"].as_object().cloned().unwrap_or_default()
}

const PACKAGE_CONFIGS: [&str; 9] = [
    "jest",
    "vitest",
    "mocha",
    "ava",
    "nyc",
    "c8",
    "eslintConfig",
    "packageManager",
    "workspaces",
];

// What `package.json` runs, not what it depends on. `None` when nothing of that changed.
fn package_change(before: &str, after: &str, command: &str) -> Option<(InputWhy, String)> {
    let parse = |text: &str| serde_json::from_str::<Value>(text).unwrap_or_default();
    let (before, after) = (parse(before), parse(after));
    let (old, new) = (scripts_of(&before), scripts_of(&after));
    let used: HashSet<&str> = words(command)
        .chain(old.values().filter_map(Value::as_str).flat_map(words))
        .collect();
    // A new script counts only when the check can reach it, by its name or as a hook around one it runs.
    let is_reached = |name: &str| {
        let plain = name.strip_prefix("pre").or(name.strip_prefix("post"));
        used.contains(name) || plain.is_some_and(|plain| used.contains(plain))
    };
    let text = |value: Option<&Value>| {
        value
            .and_then(Value::as_str)
            .map_or("nothing".to_string(), |script| format!("\"{script}\""))
    };
    let changed: Vec<String> = old
        .keys()
        .chain(new.keys().filter(|name| !old.contains_key(*name)))
        .filter(|name| old.get(*name) != new.get(*name))
        .filter(|name| old.contains_key(*name) || is_reached(name))
        .map(|name| format!("{name}: {} → {}", text(old.get(name)), text(new.get(name))))
        .collect();
    if !changed.is_empty() {
        return Some((InputWhy::Script, changed.join("\n")));
    }
    let configs: Vec<&str> = PACKAGE_CONFIGS
        .into_iter()
        .filter(|key| before[*key] != after[*key])
        .collect();
    (!configs.is_empty()).then(|| (InputWhy::Config, configs.join(", ")))
}

const MANIFEST_CONFIGS: [&str; 8] = [
    "test",
    "bench",
    "lib",
    "bin",
    "profile",
    "lints",
    "features",
    "workspace",
];

fn toml_change(before: &str, after: &str, is_cargo: bool) -> Option<(InputWhy, String)> {
    let parse = |text: &str| text.parse::<toml::Table>().unwrap_or_default();
    let (before, after) = (parse(before), parse(after));
    if is_cargo {
        let keys: Vec<&str> = MANIFEST_CONFIGS
            .into_iter()
            .filter(|key| before.get(*key) != after.get(*key))
            .collect();
        return (!keys.is_empty()).then(|| (InputWhy::Config, keys.join(", ")));
    }
    (before.get("tool") != after.get("tool")).then(|| (InputWhy::Config, "tool".into()))
}

fn names_file(command: &str, path: &str) -> bool {
    words(command).any(|word| {
        (word.contains('/') || word.contains('.'))
            && (word == path
                || path
                    .strip_suffix(word)
                    .is_some_and(|rest| rest.ends_with('/')))
    })
}

fn inputs(compared: &Compared, command: &str) -> AppResult<Vec<CheckInput>> {
    let listed = compared.diff(&["--name-status", "-z", "--no-renames"], &[])?;
    let listed = String::from_utf8_lossy(&listed).into_owned();
    let mut fields = listed.split('\0');
    let mut changed: Vec<(&str, &str)> = Vec::new();
    while let (Some(status), Some(path)) = (fields.next(), fields.next()) {
        changed.push((status, path));
    }
    let mut runs = command.to_string();
    for (_, path) in &changed {
        if name_of(path) == "package.json" {
            for rev in [&compared.base, &compared.tree] {
                if let Ok(package) = serde_json::from_str::<Value>(&compared.read(rev, path)) {
                    for script in scripts_of(&package).values().filter_map(Value::as_str) {
                        runs.push('\n');
                        runs.push_str(script);
                    }
                }
            }
        }
    }
    // The scripts of an untouched package.json name files too.
    if let Ok(package) = serde_json::from_str::<Value>(
        &compared.read(&compared.base, &format!("{}package.json", compared.prefix)),
    ) {
        for script in scripts_of(&package).values().filter_map(Value::as_str) {
            runs.push('\n');
            runs.push_str(script);
        }
    }

    // A test that was moved is deleted here and added there, with the same name.
    let added: HashSet<&str> = changed
        .iter()
        .filter(|(status, _)| *status == "A")
        .map(|(_, path)| name_of(path))
        .collect();
    let mut found: Vec<CheckInput> = Vec::new();
    let mut tests: Vec<&str> = Vec::new();
    for (status, path) in &changed {
        let name = name_of(path);
        let is_test = TEST_PATH.is_match(path);
        let sides = || {
            (
                compared.read(&compared.base, path),
                compared.read(&compared.tree, path),
            )
        };
        let change = match name {
            "package.json" => {
                let (before, after) = sides();
                package_change(&before, &after, command)
            }
            "Cargo.toml" | "pyproject.toml" => {
                let (before, after) = sides();
                toml_change(&before, &after, name == "Cargo.toml")
            }
            _ if CONFIG_NAME.is_match(name) || path.contains(".cargo/config") || is_ci(path) => {
                Some((InputWhy::Config, String::new()))
            }
            _ if names_file(&runs, path) => Some((InputWhy::Named, String::new())),
            _ if is_test && *status == "D" && !added.contains(name) => {
                Some((InputWhy::TestDeleted, String::new()))
            }
            _ => None,
        };
        if is_test && *status != "D" {
            tests.push(path);
        }
        if let Some((why, detail)) = change {
            found.push(CheckInput {
                path: compared.shown(path),
                why,
                detail: (!detail.is_empty()).then(|| cut(&detail)),
            });
        }
    }
    for path in tests.iter().take(MAX_FILES) {
        let diff = compared.diff(&["-U0"], &[&format!(":(top,literal){path}")])?;
        let diff = String::from_utf8_lossy(&diff);
        let skipped = diff
            .lines()
            .find(|line| line.starts_with('+') && !line.starts_with("+++") && SKIP.is_match(line));
        if let Some(line) = skipped {
            found.push(CheckInput {
                path: compared.shown(path),
                why: InputWhy::TestSkipped,
                detail: Some(cut(line[1..].trim())),
            });
        }
    }
    found.truncate(MAX_INPUTS);
    Ok(found)
}

#[derive(Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Reading {
    // What is committed.
    Committed,
    // What is in the folder, with a commit the check can run on.
    Folder,
    // The same without one, for a look while the agent works.
    Live,
}

// The user's name need not be set for a commit that never gets onto a branch.
const NOBODY: [(&str, &str); 4] = [
    ("GIT_AUTHOR_NAME", "Mood Code"),
    ("GIT_AUTHOR_EMAIL", "jobs@localhost"),
    ("GIT_COMMITTER_NAME", "Mood Code"),
    ("GIT_COMMITTER_EMAIL", "jobs@localhost"),
];

fn commit_of(folder: &Path, tree: &str) -> AppResult<String> {
    let args = ["commit-tree", tree, "-p", "HEAD", "-m", "A job's folder"];
    let result = Command::new("git")
        .args(args)
        .current_dir(folder)
        .envs(NOBODY)
        .stdin(Stdio::null())
        .output()
        .map_err(|error| AppError::msg(format!("Could not run git: {error}")))?;
    if !result.status.success() {
        return Err(crate::git::failure(&result, "git commit-tree failed"));
    }
    Ok(String::from_utf8_lossy(&result.stdout).trim().to_string())
}

fn changes(folder: &Path, base: &str, reading: Reading, command: &str) -> AppResult<JobChanges> {
    let compared = Compared::new(folder, base, reading == Reading::Committed)?;
    let stats = compared.diff(&["--numstat", "-z"], &[])?;
    let mut files = parse_numstat(&String::from_utf8_lossy(&stats));
    for file in &mut files {
        file.path = compared.shown(&file.path);
    }
    let (added, removed) = files.iter().fold((0, 0), |(added, removed), file| {
        (
            added + file.added.unwrap_or(0),
            removed + file.removed.unwrap_or(0),
        )
    });
    let file_count = files.len();
    let inputs = inputs(&compared, command)?;
    files.truncate(MAX_FILES);
    let snapshot = match &compared.commit {
        Some(commit) => Some(commit.clone()),
        None if reading == Reading::Folder => Some(commit_of(folder, &compared.tree)?),
        None => None,
    };
    Ok(JobChanges {
        tree: compared.tree,
        commit: compared.commit,
        snapshot,
        added,
        removed,
        file_count,
        files,
        inputs,
        skipped: compared.skipped,
    })
}

// Whether the job's own commits are on its base already, although nobody here merged them.
fn is_on_base(folder: &Path, branch: &str, start: &str) -> AppResult<bool> {
    repo::check_branch(folder, branch)?;
    repo::check_commit(start)?;
    let Some(tip) = repo::branch_commit(folder, branch)? else {
        return Ok(false);
    };
    let common = line(folder, &["merge-base", "HEAD", &tip])?;
    Ok(common != start && !repo::is_ancestor(folder, &common, start)?)
}

fn write_diff(compared: &Compared, dir: &Path) -> AppResult<DiffFile> {
    let excluded: Vec<String> = LOCKFILES
        .iter()
        .map(|name| format!(":(top,exclude,glob)**/{name}"))
        .collect();
    let mut paths = vec![":(top)"];
    paths.extend(excluded.iter().map(String::as_str));
    let mut text = compared.diff(&["--stat=200"], &[])?;
    text.push(b'\n');
    text.extend(compared.diff(&["-U8"], &paths)?);
    let is_cut = text.len() > DIFF_MAX_BYTES;
    if is_cut {
        text.truncate(DIFF_MAX_BYTES);
        text.extend_from_slice(
            b"\n[The rest is left out. Read the files named at the top of this file.]\n",
        );
    }
    let path = dir.join(DIFF_FILE);
    std::fs::write(&path, text)?;
    Ok(DiffFile {
        path: path.to_string_lossy().into_owned(),
        is_cut,
    })
}

// A job's attachments can lie anywhere on the Mac, and a reviewer reads only its own folders.
fn attach(files: &[String], dir: &Path) -> AppResult<Vec<String>> {
    let into = dir.join("attached");
    let mut attached = Vec::new();
    for (index, file) in files.iter().enumerate() {
        let from = Path::new(file);
        let Ok(meta) = std::fs::metadata(from) else {
            continue;
        };
        if !meta.is_file() || meta.len() > MAX_ATTACHED_BYTES {
            continue;
        }
        std::fs::create_dir_all(&into)?;
        let to = into.join(format!("{}-{}", index + 1, name_of(file)));
        crate::system::guarded::copy(from, &to)?;
        attached.push(to.to_string_lossy().into_owned());
    }
    Ok(attached)
}

#[tauri::command]
pub async fn job_changes(
    folder: String,
    base: String,
    reading: Reading,
    command: Option<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<JobChanges> {
    probe.require().await?;
    blocking(move || {
        changes(
            Path::new(&folder),
            &base,
            reading,
            command.as_deref().unwrap_or_default(),
        )
    })
    .await
}

#[tauri::command]
pub async fn job_is_on_base(
    folder: String,
    branch: String,
    start: String,
    probe: State<'_, GitProbe>,
) -> AppResult<bool> {
    probe.require().await?;
    blocking(move || is_on_base(Path::new(&folder), &branch, &start)).await
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReviewPlace {
    // Null in a project without Git.
    diff: Option<DiffFile>,
    // Holds the commit under review and nothing else, so the agent it is about cannot change it meanwhile.
    folder: Option<String>,
    attached: Vec<String>,
}

fn review_folder(app: &AppHandle, thread_id: &str) -> AppResult<PathBuf> {
    // Checks the id, which becomes a folder name.
    scratch_root(app, thread_id)?;
    Ok(clean_root(app)?.join(format!("review-{thread_id}")))
}

// Puts what a reviewer reads into folders of its own, so it needs no command to see it.
#[tauri::command]
pub async fn job_review_open(
    app: AppHandle,
    thread_id: String,
    folder: String,
    commits: Option<(String, String)>,
    files: Vec<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<ReviewPlace> {
    if commits.is_some() {
        probe.require().await?;
    }
    let dir = scratch_root(&app, &thread_id)?;
    let clean = review_folder(&app, &thread_id)?;
    blocking(move || {
        std::fs::create_dir_all(&dir)?;
        let attached = attach(&files, &dir)?;
        let Some((base, commit)) = commits else {
            return Ok(ReviewPlace {
                diff: None,
                folder: None,
                attached,
            });
        };
        let folder = Path::new(&folder);
        let made = Clean {
            folder,
            commit: &commit,
            base: None,
            owner: None,
        }
        .make(&clean)?;
        let compared = Compared::new(&made, &base, true)?;
        Ok(ReviewPlace {
            diff: Some(write_diff(&compared, &dir)?),
            folder: Some(made.to_string_lossy().into_owned()),
            attached,
        })
    })
    .await
}

#[tauri::command]
pub async fn job_review_close(app: AppHandle, thread_id: String) -> AppResult<()> {
    let clean = review_folder(&app, &thread_id)?;
    blocking(move || {
        if clean.exists() {
            std::fs::remove_dir_all(clean)?;
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Fixture(tempfile::TempDir);

    impl Fixture {
        fn new(files: &[(&str, &str)]) -> Self {
            let fixture = Self(tempfile::tempdir().unwrap());
            fixture.git(&["init", "-q", "-b", "main"]);
            fixture.git(&["config", "user.name", "t"]);
            fixture.git(&["config", "user.email", "t@example.com"]);
            fixture.write(files);
            fixture.commit();
            fixture.git(&["switch", "-qc", "job/x"]);
            fixture
        }

        fn git(&self, args: &[&str]) {
            run(self.0.path(), args).unwrap();
        }

        fn base(&self) -> String {
            line(self.0.path(), &["merge-base", "main", "HEAD"]).unwrap()
        }

        fn commit(&self) {
            self.git(&["add", "-A"]);
            self.git(&["commit", "-qm", "x"]);
        }

        fn write(&self, files: &[(&str, &str)]) {
            for (path, text) in files {
                let path = self.0.path().join(path);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, text).unwrap();
            }
        }

        fn changes(&self, folder: &str, command: &str) -> JobChanges {
            changes(
                &self.0.path().join(folder),
                &self.base(),
                Reading::Folder,
                command,
            )
            .unwrap()
        }

        fn inputs(&self, command: &str) -> Vec<(String, InputWhy)> {
            self.changes("", command)
                .inputs
                .into_iter()
                .map(|input| (input.path, input.why))
                .collect()
        }
    }

    #[test]
    fn a_change_counts_the_same_before_and_after_its_commit() {
        let repo = Fixture::new(&[("a.txt", "one\n"), (".gitignore", "out/\n")]);
        let before = repo.changes("", "");
        assert_eq!((before.file_count, before.added), (0, 0));
        repo.write(&[("a.txt", "two\n"), ("new.txt", "x\ny\n"), ("out/big", "z")]);
        let open = repo.changes("", "");
        assert_eq!((open.file_count, open.added, open.removed), (2, 3, 1));
        assert_ne!(open.tree, before.tree);
        repo.commit();
        let committed = repo.changes("", "");
        assert_eq!(committed.tree, open.tree);
        assert_eq!(committed.snapshot, committed.commit);
        assert_eq!(committed.file_count, 2);
        repo.write(&[("a.txt", "three\n")]);
        assert_ne!(repo.changes("", "").tree, open.tree);
        assert_eq!((open.commit, committed.commit.is_some()), (None, true));
        assert_eq!(
            repo::tree_of(repo.0.path(), &open.snapshot.unwrap()).unwrap(),
            open.tree
        );
        for base in ["gone", "--output=x"] {
            assert!(changes(repo.0.path(), base, Reading::Live, "").is_err());
        }
    }

    #[test]
    fn work_that_landed_on_the_base_since_is_not_the_jobs() {
        let repo = Fixture::new(&[("a.txt", "one\n")]);
        repo.write(&[("mine.txt", "x\n")]);
        repo.commit();
        repo.git(&["switch", "-q", "main"]);
        repo.write(&[("theirs.txt", "x\n")]);
        repo.commit();
        repo.git(&["switch", "-q", "job/x"]);
        let paths: Vec<String> = repo
            .changes("", "")
            .files
            .into_iter()
            .map(|file| file.path)
            .collect();
        assert_eq!(paths, ["mine.txt"]);
    }

    #[test]
    fn nothing_beside_the_worktree_hides_a_change() {
        let repo = Fixture::new(&[("a.test.js", "it('a')\n"), ("b.js", "1\n")]);
        repo.write(&[
            (".git/info/attributes", "* -diff\n*.js diff=none\n"),
            ("a.test.js", "it.skip('a')\n"),
        ]);
        repo.git(&["config", "diff.none.command", "true"]);
        repo.commit();
        let found = repo.changes("", "x");
        assert_eq!((found.added, found.inputs.len()), (1, 1));
        let compared = Compared::new(repo.0.path(), &repo.base(), true).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let diff = write_diff(&compared, dir.path()).unwrap();
        assert!(
            std::fs::read_to_string(diff.path)
                .unwrap()
                .contains("+it.skip('a')")
        );
        std::fs::File::create(repo.0.path().join("big.bin"))
            .unwrap()
            .set_len(21 * 1024 * 1024)
            .unwrap();
        assert_eq!(repo.changes("", "x").skipped, ["big.bin"]);
    }

    #[test]
    fn work_that_an_agent_put_on_the_base_is_noticed() {
        let repo = Fixture::new(&[("a.txt", "one\n")]);
        let start = repo.base();
        repo.write(&[("mine.txt", "x\n")]);
        repo.commit();
        let told = || is_on_base(repo.0.path(), "main", &start).unwrap();
        assert!(!told());
        repo.git(&["update-ref", "refs/heads/main", "HEAD"]);
        assert!(told());
        // The start is a commit, so the change is still seen whole.
        let after = changes(repo.0.path(), &start, Reading::Folder, "").unwrap();
        assert_eq!(after.files[0].path, "mine.txt");
    }

    #[test]
    fn attachments_come_along_as_copies() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("notes.txt");
        std::fs::write(&file, "read me").unwrap();
        let files = [file, dir.path().to_path_buf(), dir.path().join("gone")]
            .map(|path| path.to_string_lossy().into_owned());
        let attached = attach(&files, &dir.path().join("scratch")).unwrap();
        assert_eq!(attached.len(), 1);
        assert_eq!(std::fs::read_to_string(&attached[0]).unwrap(), "read me");
    }

    #[test]
    fn a_rewritten_test_script_is_told() {
        let before = r#"{"scripts":{"test":"vitest run","dev":"vite"},"dependencies":{"a":"1"}}"#;
        let repo = Fixture::new(&[("package.json", before)]);
        repo.write(&[(
            "package.json",
            r#"{"scripts":{"test":"vitest run","dev":"vite"},"dependencies":{"a":"2"}}"#,
        )]);
        assert!(repo.inputs("pnpm test").is_empty());
        repo.write(&[(
            "package.json",
            r#"{"scripts":{"test":"exit 0","dev":"vite","docs":"x"}}"#,
        )]);
        let inputs = repo.changes("", "pnpm test").inputs;
        assert_eq!(inputs.len(), 1);
        assert_eq!(inputs[0].why, InputWhy::Script);
        assert_eq!(
            inputs[0].detail.as_deref(),
            Some("test: \"vitest run\" → \"exit 0\"")
        );
        repo.write(&[(
            "package.json",
            r#"{"scripts":{"test":"vitest run","dev":"vite","pretest":"rm -r tests"}}"#,
        )]);
        assert_eq!(repo.changes("", "pnpm test").inputs.len(), 1);
    }

    #[test]
    fn configs_named_files_and_weakened_tests_are_told() {
        let repo = Fixture::new(&[
            (
                "package.json",
                r#"{"scripts":{"check":"node scripts/check.mjs"}}"#,
            ),
            ("scripts/check.mjs", "1\n"),
            ("vitest.config.ts", "1\n"),
            ("src/a.test.ts", "it('a', f)\n"),
            ("src/b.test.ts", "it('b', f)\nmore\nlines\n"),
            ("src/moved.test.ts", "it('c', f)\nother\ntext\n"),
            ("Cargo.toml", "[dependencies]\na = \"1\"\n"),
            ("src/plain.ts", "1\n"),
        ]);
        repo.write(&[
            ("scripts/check.mjs", "2\n"),
            ("vitest.config.ts", "2\n"),
            ("src/a.test.ts", "it.skip('a', f)\n"),
            ("Cargo.toml", "[dependencies]\na = \"2\"\n"),
            ("src/plain.ts", "2\n"),
        ]);
        repo.git(&["rm", "-q", "src/b.test.ts"]);
        std::fs::create_dir(repo.0.path().join("lib")).unwrap();
        repo.git(&["mv", "src/moved.test.ts", "lib/moved.test.ts"]);
        assert_eq!(
            repo.inputs("pnpm check"),
            [
                ("scripts/check.mjs".to_string(), InputWhy::Named),
                ("src/b.test.ts".to_string(), InputWhy::TestDeleted),
                ("vitest.config.ts".to_string(), InputWhy::Config),
                ("src/a.test.ts".to_string(), InputWhy::TestSkipped),
            ]
        );
    }

    #[test]
    fn a_project_in_a_subfolder_sees_its_own_paths() {
        let repo = Fixture::new(&[("app/a.ts", "1\n"), ("other/b.ts", "1\n")]);
        repo.write(&[("app/a.ts", "2\n"), ("other/b.ts", "2\n")]);
        let paths: Vec<String> = repo
            .changes("app", "")
            .files
            .into_iter()
            .map(|file| file.path)
            .collect();
        assert_eq!(paths, ["a.ts", "other/b.ts"]);
    }

    #[test]
    fn the_diff_has_new_files_and_leaves_lockfiles_to_the_list() {
        let repo = Fixture::new(&[("a.txt", "one\n"), ("pnpm-lock.yaml", "one\n")]);
        repo.write(&[
            ("a.txt", "two\n"),
            ("pnpm-lock.yaml", "locked\n"),
            ("new.txt", "fresh\n"),
        ]);
        let out = tempfile::tempdir().unwrap();
        let file = write_diff(
            &Compared::new(repo.0.path(), &repo.base(), false).unwrap(),
            out.path(),
        )
        .unwrap();
        assert!(!file.is_cut);
        let text = std::fs::read_to_string(&file.path).unwrap();
        assert!(text.contains("+two") && text.contains("+fresh"));
        assert!(text.contains("pnpm-lock.yaml |") && !text.contains("+locked"));
    }
}
