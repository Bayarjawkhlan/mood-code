use std::collections::HashSet;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult, blocking};
use crate::git::snapshots::whole_tree;
use crate::git::source_control::GitProbe;
use crate::git::{FileStat, parse_numstat};
use crate::workspace::projects::scratch_root;

const MAX_FILES: usize = 400;
const MAX_INPUTS: usize = 20;
const MAX_DETAIL_CHARS: usize = 300;
const DIFF_MAX_BYTES: usize = 2 * 1024 * 1024;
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
    added: u64,
    removed: u64,
    file_count: usize,
    files: Vec<FileStat>,
    inputs: Vec<CheckInput>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DiffFile {
    path: String,
    is_cut: bool,
}

struct Compared {
    top: std::path::PathBuf,
    base: String,
    tree: String,
    // The project's folder inside the repository, with its slash; empty for the top.
    prefix: String,
}

fn git(dir: &Path, args: &[&str]) -> AppResult<Vec<u8>> {
    let output = Command::new("git")
        .args(args)
        .current_dir(dir)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .output()
        .map_err(|error| AppError::msg(format!("Could not run git: {error}")))?;
    if !output.status.success() {
        return Err(AppError::msg(
            String::from_utf8_lossy(&output.stderr).trim().to_string(),
        ));
    }
    Ok(output.stdout)
}

fn git_text(dir: &Path, args: &[&str]) -> AppResult<String> {
    Ok(String::from_utf8_lossy(&git(dir, args)?).into_owned())
}

impl Compared {
    fn new(folder: &Path, base: &str) -> AppResult<Self> {
        if base.is_empty() || base.starts_with('-') {
            return Err(AppError::msg(format!("{base} is not a branch")));
        }
        let merge_base = git_text(folder, &["merge-base", base, "HEAD"])?;
        let prefix = git_text(folder, &["rev-parse", "--show-prefix"])?;
        let tree = whole_tree(folder)?;
        Ok(Self {
            top: tree.toplevel,
            base: merge_base.trim().to_string(),
            tree: tree.id,
            prefix: prefix.trim().to_string(),
        })
    }

    fn diff(&self, args: &[&str], paths: &[&str]) -> AppResult<Vec<u8>> {
        let mut all = vec!["diff", "--no-color", "--no-ext-diff", "--no-textconv", "-M"];
        all.extend(args);
        all.extend([self.base.as_str(), self.tree.as_str(), "--"]);
        all.extend(paths);
        git(&self.top, &all)
    }

    // Empty when the file is not there or is no text.
    fn read(&self, rev: &str, path: &str) -> String {
        git_text(&self.top, &["show", &format!("{rev}:{path}")]).unwrap_or_default()
    }

    // As the project's folder sees it; a file outside that folder keeps its path from the top.
    fn shown(&self, path: &str) -> String {
        path.strip_prefix(&self.prefix).unwrap_or(path).to_string()
    }
}

fn name_of(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

static CONFIG_NAME: LazyLock<Regex> = LazyLock::new(|| {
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
            _ if CONFIG_NAME.is_match(name) || path.contains(".cargo/config") => {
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

fn changes(folder: &Path, base: &str, command: &str) -> AppResult<JobChanges> {
    let compared = Compared::new(folder, base)?;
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
    Ok(JobChanges {
        tree: compared.tree,
        added,
        removed,
        file_count,
        files,
        inputs,
    })
}

fn write_diff(folder: &Path, base: &str, dir: &Path) -> AppResult<DiffFile> {
    let compared = Compared::new(folder, base)?;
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
    std::fs::create_dir_all(dir)?;
    let path = dir.join(DIFF_FILE);
    std::fs::write(&path, text)?;
    Ok(DiffFile {
        path: path.to_string_lossy().into_owned(),
        is_cut,
    })
}

#[tauri::command]
pub async fn job_changes(
    folder: String,
    base: String,
    command: Option<String>,
    probe: State<'_, GitProbe>,
) -> AppResult<JobChanges> {
    probe.require().await?;
    blocking(move || {
        changes(
            Path::new(&folder),
            &base,
            command.as_deref().unwrap_or_default(),
        )
    })
    .await
}

// Puts the whole change into the reviewer's own folder, so it needs no command to see it.
#[tauri::command]
pub async fn job_write_diff(
    app: AppHandle,
    thread_id: String,
    folder: String,
    base: String,
    probe: State<'_, GitProbe>,
) -> AppResult<DiffFile> {
    probe.require().await?;
    let dir = scratch_root(&app, &thread_id)?;
    blocking(move || write_diff(Path::new(&folder), &base, &dir)).await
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
            git(self.0.path(), args).unwrap();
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
            changes(&self.0.path().join(folder), "main", command).unwrap()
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
        assert_eq!(committed.file_count, 2);
        repo.write(&[("a.txt", "three\n")]);
        assert_ne!(repo.changes("", "").tree, open.tree);
        assert!(changes(repo.0.path(), "gone", "").is_err());
        assert!(changes(repo.0.path(), "--output=x", "").is_err());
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
        let file = write_diff(repo.0.path(), "main", &out.path().join("t")).unwrap();
        assert!(!file.is_cut);
        let text = std::fs::read_to_string(&file.path).unwrap();
        assert!(text.contains("+two") && text.contains("+fresh"));
        assert!(text.contains("pnpm-lock.yaml |") && !text.contains("+locked"));
    }
}
