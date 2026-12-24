use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;

use super::record::Record;
use crate::error::{AppError, AppResult};
use crate::memory::contains_secret;
use crate::user_plugins::is_secret_name;

const DIFF_MAX_BYTES: usize = 64 * 1024 * 1024;
const LFS_POINTER: &str = "version https://git-lfs.github.com/spec/";

// Why Mood Code left a branch as it is. The web view has the words for each.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Hold {
    // The app has no note of how the project was when the run began.
    NoRecord,
    // The commit the run began at is not on GitHub.
    StartNotPublished,
    // Commits that were there before, or came from another branch or person.
    OtherCommits,
    OwnersBranch { branch: String },
    RunsOnGithub { file: String },
    Secret { file: String },
    SecretInWords,
    Filter { file: String },
}

#[derive(Debug)]
pub enum Stop {
    Hold(Hold),
    Error(AppError),
}

impl<E: Into<AppError>> From<E> for Stop {
    fn from(error: E) -> Self {
        Self::Error(error.into())
    }
}

pub type Settled<T> = Result<T, Stop>;

pub fn hold<T>(hold: Hold) -> Settled<T> {
    Err(Stop::Hold(hold))
}

macro_rules! pattern {
    ($name:ident, $text:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| {
            #[allow(clippy::expect_used)]
            Regex::new($text).expect("a fixed pattern")
        });
    };
}

// Words and lists for people. Everything else under `.github` is taken for something GitHub acts on.
pattern!(
    GITHUB_WORDS,
    r"(?ix)^\.github/(?: [^/]+\.md | CODEOWNERS | FUNDING\.ya?ml | ISSUE_TEMPLATE/.+ | PULL_REQUEST_TEMPLATE/.+ )$"
);
pattern!(ACTION, r"(?i)(?:^|/)action\.ya?ml$");
pattern!(
    LOCKFILE,
    r"(?i)(?:\.lock|-lock\.(?:json|ya?ml)|\.lockb|\.resolved|(?:^|/)go\.sum|(?:^|/)npm-shrinkwrap\.json)$"
);
pattern!(
    LABELED_DIGEST,
    r"\bsha(?:1|256|384|512)[-:=][A-Za-z0-9+/_=-]+"
);
pattern!(HEX_DIGEST, r"\b[0-9a-f]{64}\b");
// `h1:` and a hash, as go.sum writes it.
pattern!(GO_DIGEST, r"\bh1:[A-Za-z0-9+/=]+");
pattern!(
    CODE,
    r"(?i)\.(?:[cm]?[jt]sx?|vue|svelte|astro|rs|go|py|rb|java|kts?|swift|mm?|c|h|cc|cpp|hpp|cs|php|exs?|dart|lua|scala)$"
);
// A name or a call after `token =`, which is code. A secret written into code stands in quotes.
pattern!(
    NAMED_VALUE,
    r"(?i)(\b(?:api[_-]?key|secret|token|passw(?:or)?d|bearer)\b\s*[:=]\s*)[&*!(\[<]*[a-z_$][\w$.:?!<>()\[\]&,;|]*"
);
pattern!(
    ENV_SAMPLE,
    r"(?i)^\.env.*\.(?:example|sample|template|dist)$"
);

pub fn runs_on_github(path: &str) -> bool {
    let lower = path.to_lowercase();
    let is_under = lower == ".github" || lower.starts_with(".github/");
    (is_under && !GITHUB_WORDS.is_match(path)) || ACTION.is_match(path)
}

pub fn has_secret(path: &str, line: &str) -> bool {
    if !contains_secret(line) {
        return false;
    }
    let mut line = LABELED_DIGEST.replace_all(line, " ").into_owned();
    if LOCKFILE.is_match(path) {
        line = HEX_DIGEST.replace_all(&line, " ").into_owned();
        line = GO_DIGEST.replace_all(&line, " ").into_owned();
    }
    if CODE.is_match(path) {
        line = NAMED_VALUE.replace_all(&line, "$1").into_owned();
    }
    contains_secret(&line)
}

pub fn text_has_secret(text: &str) -> bool {
    text.lines().any(|line| has_secret("", line))
}

fn is_private(record: &Record, path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    let is_copy = record.copied.iter().any(|copied| {
        path.strip_prefix(copied.as_str())
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    });
    is_copy || (is_secret_name(name) && !ENV_SAMPLE.is_match(name))
}

#[derive(Debug, PartialEq)]
pub struct Changed {
    pub path: String,
    pub mode: String,
    pub object: String,
    pub is_deleted: bool,
}

// `--raw -z`, also of a merge, which has a colon, a mode and an object for every parent.
pub fn changed(raw: &str) -> Vec<Changed> {
    let mut fields = raw.split('\0');
    let mut found = Vec::new();
    while let (Some(head), Some(path)) = (fields.next(), fields.next()) {
        let parents = head.bytes().take_while(|byte| *byte == b':').count();
        let values: Vec<&str> = head[parents..].split(' ').collect();
        let (Some(mode), Some(object), Some(status)) = (
            values.get(parents),
            values.get(2 * parents + 1),
            values.last(),
        ) else {
            continue;
        };
        found.push(Changed {
            path: path.to_string(),
            mode: (*mode).to_string(),
            object: (*object).to_string(),
            is_deleted: status.contains('D'),
        });
    }
    found
}

// The lines no parent has, without the marks in front.
fn added(diff: &str, parents: usize) -> impl Iterator<Item = &str> {
    diff.lines().filter_map(move |line| {
        let marks = line.as_bytes().get(..parents)?;
        marks
            .iter()
            .all(|mark| *mark == b'+')
            .then(|| line.get(parents..))
            .flatten()
    })
}

fn is_pointer(line: &str) -> bool {
    line.starts_with(LFS_POINTER)
}

// `diff` runs one comparison with more arguments. Its files come back when none of them has to stay on this computer.
pub fn look_through(
    record: &Record,
    parents: usize,
    diff: &dyn Fn(&[&str]) -> AppResult<String>,
) -> Settled<Vec<Changed>> {
    const TEXT: [&str; 7] = [
        "-p",
        "-U0",
        "--text",
        "--no-renames",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
    ];
    let files = changed(&diff(&["--raw", "-z", "--no-renames"])?);
    let mut left = files.iter().filter(|file| !file.is_deleted);
    if let Some(file) = left.clone().find(|file| is_private(record, &file.path)) {
        return hold(Hold::Secret {
            file: file.path.clone(),
        });
    }
    let all = diff(&TEXT)?;
    if all.len() > DIFF_MAX_BYTES {
        return Err(
            AppError::msg("The changes are too large to look through for passwords").into(),
        );
    }
    if !added(&all, parents).any(|line| is_pointer(line) || contains_secret(line)) {
        return Ok(files);
    }
    let found = left.find_map(|file| {
        let only = format!(":(top,literal){}", file.path);
        let args: Vec<&str> = TEXT.into_iter().chain(["--", &only]).collect();
        let diff = match diff(&args) {
            Ok(diff) => diff,
            Err(error) => return Some(Stop::Error(error)),
        };
        let text = diff.find("\n@@").map_or("", |at| &diff[at..]);
        let file = || file.path.clone();
        added(text, parents).find_map(|line| {
            if is_pointer(line) {
                Some(Stop::Hold(Hold::Filter { file: file() }))
            } else {
                has_secret(&file(), line).then(|| Stop::Hold(Hold::Secret { file: file() }))
            }
        })
    });
    match found {
        Some(stop) => Err(stop),
        None => Ok(files),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn github_runs_more_than_workflows() {
        for path in [
            ".github",
            ".github/workflows/ci.yml",
            ".GitHub/Workflows/ci.yml",
            ".github/actions/setup/index.js",
            ".github/dependabot.yml",
            "tools/setup/action.yaml",
        ] {
            assert!(runs_on_github(path), "{path}");
        }
        for path in [
            ".github/CODEOWNERS",
            ".github/ISSUE_TEMPLATE/bug.yml",
            ".github/pull_request_template.md",
            "docs/.github.md",
            "src/transaction.yml",
        ] {
            assert!(!runs_on_github(path), "{path}");
        }
    }

    #[test]
    fn everyday_changes_are_no_secrets() {
        let hash = "0f".repeat(32);
        let digest = format!("{}==", "aB3+".repeat(21));
        for (path, line) in [
            (
                "src/a.ts",
                "const token = await readToken(session)".to_string(),
            ),
            ("src/a.rs", "    token: &session.token_text,".to_string()),
            ("Cargo.lock", format!("checksum = \"{hash}\"")),
            (
                "package-lock.json",
                format!("\"integrity\": \"sha512-{digest}\""),
            ),
            ("Dockerfile", format!("FROM node@sha256:{hash}")),
        ] {
            assert!(!has_secret(path, &line), "{line}");
        }
        for (path, line) in [
            ("src/a.ts", "const token = 'hunter2hunter2'".to_string()),
            ("app.yml", "password: correcthorse".to_string()),
            ("notes.txt", hash.clone()),
            ("Cargo.lock", format!("token = \"{}\"", "aB3".repeat(12))),
        ] {
            assert!(has_secret(path, &line), "{line}");
        }
    }

    #[test]
    fn a_merge_counts_only_for_what_no_parent_has() {
        let diff = "@@@ -1,1 -1,1 +1,3 @@@\n +one\n++two\n";
        assert_eq!(added(diff, 2).collect::<Vec<_>>(), ["two"]);
        let raw = "::100644 100644 100755 1 2 3 MM\0a b\0:100644 000000 1 0 D\0c\0";
        let files = changed(raw);
        assert_eq!(files[0].object, "3");
        assert_eq!(
            files
                .iter()
                .map(|file| (file.path.as_str(), file.mode.as_str(), file.is_deleted))
                .collect::<Vec<_>>(),
            [("a b", "100755", false), ("c", "000000", true)]
        );
    }
}
