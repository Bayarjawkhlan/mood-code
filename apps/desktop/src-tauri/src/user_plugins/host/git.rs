use std::path::Path;
use std::time::Duration;

use serde::Serialize;
use tokio::process::Command;

use super::super::{paths, run};
use super::MAX_REPLY_BYTES;
use super::files::Project;
use crate::error::{AppError, AppResult};

const TIMEOUT: Duration = Duration::from_secs(25);
const MAX_LOG: u32 = 500;

fn git(root: &Path) -> Command {
    let mut command = Command::new("git");
    command
        .current_dir(root)
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .args(["-c", "core.fsmonitor=false"]);
    command
}

async fn run_git(command: Command) -> AppResult<String> {
    let output = run::capped(command, Vec::new(), TIMEOUT, MAX_REPLY_BYTES).await?;
    if output.code != Some(0) {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let reason = stderr.lines().next().unwrap_or("Git failed.");
        return Err(AppError::msg(reason.to_owned()));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Status {
    branch: Option<String>,
    files: Vec<StatusFile>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct StatusFile {
    path: String,
    // Git's two letters: the staged state, then the one in the folder.
    status: String,
}

pub async fn status(root: &Path) -> AppResult<Status> {
    let mut command = git(root);
    command.args(["status", "--porcelain=v1", "-z", "--branch", "--no-renames"]);
    let text = run_git(command).await?;
    let mut status = Status {
        branch: None,
        files: Vec::new(),
    };
    for line in text.split('\0').filter(|line| !line.is_empty()) {
        if let Some(branch) = line.strip_prefix("## ") {
            let branch = branch.strip_prefix("No commits yet on ").unwrap_or(branch);
            let name = branch.split("...").next().unwrap_or(branch);
            status.branch = (!name.starts_with("HEAD (")).then(|| name.to_owned());
        } else if let Some((state, path)) = line.split_at_checked(3) {
            status.files.push(StatusFile {
                path: path.to_owned(),
                status: state.trim_end().to_owned(),
            });
        }
    }
    Ok(status)
}

// Secret files stay out of a diff as they stay out of `mood.files`.
fn pathspecs(project: &Project, path: Option<&str>) -> AppResult<Vec<String>> {
    let wanted = match path {
        Some(path) => paths::clean_relative(path).map_err(AppError::msg)?,
        None => String::new(),
    };
    let mut specs = vec![format!(":(top,literal){wanted}")];
    if wanted.is_empty() {
        specs = vec![":(top)".into()];
    }
    specs.extend(
        paths::secret_globs()
            .iter()
            .map(|name| format!(":(top,exclude,icase,glob)**/{name}")),
    );
    specs.extend(
        project
            .own_folders()
            .map(|folder| format!(":(exclude,literal){}", folder.display())),
    );
    Ok(specs)
}

// A run of full base64 lines is the middle of a key whose first line is outside the hunk.
fn holds_key(hunk: &[&str]) -> bool {
    const KEY_LINES: usize = 4;
    let is_key_line = |line: &str| {
        let text = line.get(1..).unwrap_or_default().trim();
        (60..=76).contains(&text.len())
            && text
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/' | b'='))
    };
    hunk.iter()
        .any(|line| line.contains("PRIVATE KEY") && line.contains("-----"))
        || hunk
            .chunk_by(|a, b| is_key_line(a) == is_key_line(b))
            .any(|run| run.len() >= KEY_LINES && is_key_line(run[0]))
}

fn without_keys(diff: &str) -> String {
    let lines: Vec<&str> = diff.split_inclusive('\n').collect();
    let starts = |line: &str| line.starts_with("@@") || line.starts_with("diff --");
    lines
        .chunk_by(|_, next| !starts(next))
        .filter(|hunk| !holds_key(hunk))
        .flat_map(|hunk| hunk.iter().copied())
        .collect()
}

pub async fn diff(project: &Project, path: Option<&str>, staged: bool) -> AppResult<String> {
    let mut command = git(&project.root);
    command.args(["diff", "--no-ext-diff", "--no-textconv", "--no-color"]);
    if staged {
        command.arg("--cached");
    }
    command.arg("--").args(pathspecs(project, path)?);
    Ok(without_keys(&run_git(command).await?))
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    hash: String,
    author: String,
    date: String,
    subject: String,
}

pub async fn log(root: &Path, path: Option<&str>, limit: Option<u32>) -> AppResult<Vec<Commit>> {
    let limit = limit.unwrap_or(50).clamp(1, MAX_LOG);
    let mut command = git(root);
    command
        .args(["log", "--no-color", "--no-show-signature", "-z"])
        .arg("--format=%H%x1f%an%x1f%aI%x1f%s")
        .arg(format!("--max-count={limit}"))
        .arg("--");
    if let Some(path) = path {
        let path = paths::clean_relative(path).map_err(AppError::msg)?;
        command.arg(format!(":(top,literal){path}"));
    }
    let text = run_git(command).await?;
    Ok(text
        .split('\0')
        .filter_map(|line| {
            let mut parts = line.split('\u{1f}').map(str::to_owned);
            Some(Commit {
                hash: parts.next().filter(|hash| !hash.is_empty())?,
                author: parts.next()?,
                date: parts.next()?,
                subject: parts.next()?,
            })
        })
        .collect())
}

#[cfg(all(test, unix))]
mod tests {
    use super::super::super::paths::Private;
    use super::*;

    fn repo() -> tempfile::TempDir {
        let temp = tempfile::tempdir().unwrap();
        let write = |path: &str, text: &str| {
            let path = temp.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        let git = |args: &[&str]| {
            let status = std::process::Command::new("git")
                .args(["-c", "user.name=T", "-c", "user.email=t@example.com"])
                .args(["-c", "commit.gpgsign=false"])
                .args(args)
                .current_dir(temp.path())
                .status()
                .unwrap();
            assert!(status.success(), "git {args:?}");
        };
        git(&["init", "-q", "-b", "main"]);
        for file in ["a.txt", "sub/b.txt", ".env", "sub/.ENV.local", "k/x.pem"] {
            write(file, "one\n");
        }
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "first: commit"]);
        for file in ["a.txt", "sub/b.txt", ".env", "sub/.ENV.local", "k/x.pem"] {
            write(file, "SECRET\n");
        }
        write("new.txt", "new");
        temp
    }

    #[tokio::test]
    async fn status_log_and_diff_are_read() {
        let repo = repo();
        let status = status(repo.path()).await.unwrap();
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert!(status.files.contains(&StatusFile {
            path: "a.txt".into(),
            status: " M".into()
        }));
        let log = log(repo.path(), None, None).await.unwrap();
        assert_eq!(log.len(), 1);
        assert_eq!(
            (log[0].subject.as_str(), log[0].author.as_str()),
            ("first: commit", "T")
        );

        let project = Project::open(repo.path(), &Private::default()).unwrap();
        let all = diff(&project, None, false).await.unwrap();
        assert!(all.contains("a.txt") && all.contains("sub/b.txt"));
        for hidden in [".env", ".ENV.local", "x.pem"] {
            assert!(!all.contains(hidden), "{hidden}");
            assert_eq!(
                diff(&project, Some(".env"), false).await.unwrap(),
                "",
                "{hidden}"
            );
        }
        let one = diff(&project, Some("sub/b.txt"), false).await.unwrap();
        assert!(!one.contains("a.txt") && one.contains("+SECRET"));
        assert_eq!(diff(&project, None, true).await.unwrap(), "");
        assert!(diff(&project, Some("../x"), false).await.is_err());
    }

    #[tokio::test]
    async fn a_diff_leaves_out_secret_files_keys_and_mood_codes_folders() {
        let repo = repo();
        let write = |path: &str, text: &str| {
            let path = repo.path().join(path);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, text).unwrap();
        };
        let secrets = [
            "a.ppk",
            "k/b.JKS",
            "c.keystore",
            "d.kdbx",
            "id_rsa",
            "own/state.json",
        ];
        for path in secrets {
            write(path, "LEAK\n");
        }
        let body = format!("{}\n", "Ab1+".repeat(16)).repeat(20);
        let fences = |body: &str| {
            let (start, end) = (
                "-----BEGIN RSA PRIVATE KEY-----",
                "-----END RSA PRIVATE KEY-----",
            );
            format!("{start}\n{body}{end}\n")
        };
        let filler = "line\n".repeat(20);
        write("notes.txt", &format!("{filler}{}", fences(&body)));
        let add = std::process::Command::new("git")
            .args(["add", "-A"])
            .current_dir(repo.path())
            .status();
        assert!(add.unwrap().success());
        let private = Private::new(&repo.path().join("own"), None);
        let project = Project::open(repo.path(), &private).unwrap();
        let all = diff(&project, None, true).await.unwrap();
        assert!(all.contains("+SECRET") && !all.contains("LEAK"), "{all}");
        assert!(!all.contains("Ab1+"), "{all}");

        // Only the middle of the key and a line far from it change.
        let changed = body.replacen("Ab1+Ab1+", "Zz9/Zz9/", 11);
        let start = filler.replacen("line", "first", 1);
        write("notes.txt", &format!("{start}{}", fences(&changed)));
        let later = diff(&project, Some("notes.txt"), false).await.unwrap();
        assert!(later.contains("+first"), "{later}");
        assert!(
            !later.contains("Ab1+") && !later.contains("Zz9/"),
            "{later}"
        );
    }
}
