use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;

use crate::error::AppError;
use crate::memory::{SECRET_NAMES, contains_secret, holds_key};
use crate::user_plugins::text::fold_name;
use crate::user_plugins::{is_git_name, is_secret_name};

// Why Mood Code opened no pull request. The web view has the words for each.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Hold {
    // The app has no note of how the project was when the run began.
    NoRecord,
    // The commit the run began at is on no branch of the repository on GitHub.
    StartNotPublished,
    OtherBranch { branch: String },
    RunsOnGithub { file: String },
    Secret { file: String },
    SecretInWords,
    Filter { file: String },
    // Something from the owner's own ignored files is in it.
    OwnersFile { file: String },
    // A list of ignored files that is too large or cannot be read.
    IgnoreList { file: String },
    // A pipe, a link that leads out of the repository, or a file with a second name.
    NotPlain { file: String },
    Nested { folder: String },
    TooLarge { file: String },
    TooMany { limit: usize },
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
// Names and calls after `token =`, which are code. A secret written into code stands in quotes.
pattern!(
    NAMED_CODE,
    &format!(
        r#"(?i)({SECRET_NAMES}["']?\s*(?::=|=>|[:=])\s*)(?:[&*!({{\[<]*[a-z_$][\w$.:?!<>()\[\]{{}}&,;|]*\s*)+"#
    )
);
pattern!(
    ENV_SAMPLE,
    r"(?i)^\.env.*\.(?:example|sample|template|dist)$"
);

// What other services run by themselves when a branch arrives.
pattern!(
    OTHER_CI,
    r"(?x)^(?:
        \.(?:circleci|buildkite|semaphore|teamcity|woodpecker|azure-pipelines|gitlab|harness|tekton|builds)(?:/.*)?
        | \.(?:gitea|forgejo)/workflows(?:/.*)?
        | (?:.*/)?(?:\.gitlab-ci | \.?azure-pipelines[^/]* | \.travis | \.?appveyor | \.cirrus | \.drone | \.woodpecker
            | bitbucket-pipelines | codefresh | buildspec | cloudbuild | bitrise | codemagic | wercker | \.shippable
            | \.vela | \.zuul | \.evergreen | \.build | \.readthedocs | \.pre-commit-config | amplify | render | vercel
            )\.(?:ya?ml|star|jsonnet|json)
        | (?:.*/)?netlify\.toml
        | (?:.*/)?jenkinsfile(?:\.[^/]*)?
    )$"
);

// Every way to write the name that a Mac or Windows takes for the same file.
pub fn runs_on_github(path: &str) -> bool {
    let parts: Vec<String> = path
        .split('/')
        .map(|part| fold_name(part).trim_end_matches(['.', ' ']).to_string())
        .collect();
    let path = parts.join("/");
    let is_under = parts[0] == ".github";
    (is_under && !GITHUB_WORDS.is_match(&path))
        || ACTION.is_match(&path)
        || OTHER_CI.is_match(&path)
}

// Judged by its text alone. A `..` after a folder is refused too, since that folder can be a link itself.
pub fn leads_out(path: &str, target: &str) -> bool {
    let mut depth = path.matches('/').count();
    let mut is_down = false;
    if target.is_empty() || target.starts_with('/') || target.contains(['\\', ':']) {
        return true;
    }
    for part in target.split('/') {
        match part {
            "" | "." => {}
            ".." if is_down || depth == 0 => return true,
            ".." => depth -= 1,
            part if is_git_name(part) => return true,
            _ => is_down = true,
        }
    }
    false
}

fn looks_private(text: &str) -> bool {
    contains_secret(text) || holds_key(text)
}

fn has_secret(path: &str, line: &str) -> bool {
    if !looks_private(line) {
        return false;
    }
    let mut line = LABELED_DIGEST.replace_all(line, " ").into_owned();
    if LOCKFILE.is_match(path) {
        line = HEX_DIGEST.replace_all(&line, " ").into_owned();
        line = GO_DIGEST.replace_all(&line, " ").into_owned();
    }
    if CODE.is_match(path) {
        line = NAMED_CODE.replace_all(&line, "$1; ").into_owned();
    }
    looks_private(&line)
}

pub fn text_has_secret(text: &str) -> bool {
    text.lines().any(|line| has_secret("", line))
}

// Files that programs read a sign-in from. Many projects have some of these without one, so other parts of the app do
// not close them.
pattern!(
    SIGN_IN,
    r"(?x)(?:^|/)(?:\.npmrc|\.pypirc|\.htpasswd|\.dockercfg|\.docker/config\.json|credentials(?:[^/]*\.json)?|\.aws/.*|\.ssh/.*)$"
);

pub fn is_private(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    let folded = path.split('/').map(fold_name).collect::<Vec<_>>().join("/");
    (is_secret_name(name) && !is_env_sample(name)) || SIGN_IN.is_match(&folded)
}

pub fn is_env_sample(name: &str) -> bool {
    ENV_SAMPLE.is_match(name)
}

pub fn is_code(path: &str) -> bool {
    CODE.is_match(path)
}

// The lines that look like a password or key. A byte order mark says how the text is written.
pub fn secret_lines(path: &str, bytes: &[u8]) -> Vec<String> {
    let (text, _, _) = encoding_rs::UTF_8.decode(bytes);
    text.lines()
        .filter(|line| has_secret(path, line))
        .map(str::to_string)
        .collect()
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
            // The Kelvin sign, a long s, a ligature and characters nobody sees.
            ".github/wor\u{212a}flows/ci.yml",
            ".github/workflow\u{17f}/ci.yml",
            ".github/work\u{fb02}ows/ci.yml",
            ".git\u{200c}hub/work\u{206b}flows/ci.yml",
            ".github./workflows /ci.yml",
            ".circleci/config.yml",
            ".gitlab-ci.yml",
            "apps/site/.gitlab-ci.yml",
            ".gitlab/ci/build.yml",
            "azure-pipelines-release.yml",
            "Jenkinsfile",
            "ci/Jenkinsfile.release",
            ".travis.yml",
            ".buildkite/pipeline.yml",
            ".Drone.yml",
            "site/netlify.toml",
            ".tekton/push.yaml",
        ] {
            assert!(runs_on_github(path), "{path}");
        }
        for path in [
            ".github/CODEOWNERS",
            ".github/ISSUE_TEMPLATE/bug.yml",
            ".github/pull_request_template.md",
            "docs/.github.md",
            "src/transaction.yml",
            "src/drone.yml",
            "docs/jenkinsfile-notes.md",
            "src/gitlab/ci.ts",
            ".gitignore",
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
    fn a_link_stays_inside_the_repository() {
        for (path, target) in [
            ("a", "b"),
            ("a", "./docs/b.md"),
            ("docs/a", "../b"),
            ("docs/deep/a", "../../src"),
        ] {
            assert!(!leads_out(path, target), "{path} -> {target}");
        }
        for (path, target) in [
            ("a", "/etc/passwd"),
            ("a", "../b"),
            ("docs/a", "../../b"),
            ("docs/a", "b/../../.."),
            ("a", ".git/config"),
            ("docs/a", "../.GIT/config"),
            ("a", "C:/Users"),
            ("a", "..\\b"),
            ("a", ""),
        ] {
            assert!(leads_out(path, target), "{path} -> {target}");
        }
    }

    #[test]
    fn a_key_is_seen_in_text_of_another_encoding() {
        let key = ["gh", "p_", &"aB3".repeat(12)].concat();
        let wide: Vec<u8> = std::iter::once(0xfeff)
            .chain(key.encode_utf16())
            .flat_map(u16::to_le_bytes)
            .collect();
        assert_eq!(secret_lines("a.txt", &wide), [key]);
    }
}
