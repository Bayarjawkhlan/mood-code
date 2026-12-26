use std::path::{Path, PathBuf};

use super::provider::provider;
use super::{Access, AgentKind, SessionOptions, claude_kinds};
use crate::bots::{SKILLS_DIR, SessionBot};
use crate::error::{AppResult, blocking};
use crate::git::worktrees;
use crate::jobs::repo::checkouts;

// Where compilers and package managers live. None of these holds a sign-in: cargo's, npm's and pnpm's are elsewhere.
const TOOL_DIRS: [&str; 10] = [
    ".nvm/versions",
    ".volta",
    ".cargo/bin",
    ".cargo/registry",
    ".cargo/git",
    ".rustup",
    ".bun/bin",
    ".pyenv/versions",
    "Library/pnpm",
    ".local/share/pnpm",
];

pub fn tool_dirs(home: &Path) -> Vec<PathBuf> {
    TOOL_DIRS
        .iter()
        .map(|dir| home.join(dir))
        .filter(|dir| dir.is_dir())
        .collect()
}

pub fn skill_dirs(bot: Option<&SessionBot>) -> Vec<PathBuf> {
    bot.map(|bot| bot.folder.join(SKILLS_DIR))
        .into_iter()
        .filter(|dir| dir.is_dir())
        .collect()
}

// A worktree's history is in the git folder of the checkout it came from.
pub async fn git_dirs(roots: &[PathBuf]) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    for root in roots {
        let args = ["rev-parse", "--path-format=absolute", "--git-common-dir"];
        let Ok(text) = crate::git::run(&root.to_string_lossy(), &args).await else {
            continue;
        };
        let dir = PathBuf::from(text.trim());
        if dir.is_absolute() && !dir.starts_with(root) && !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    dirs
}

// A thread that answers another project gets none: with the history of a repository above its folder, git prints files
// that its project does not hold.
pub async fn git_reads(roots: &[PathBuf], answers: bool) -> Vec<PathBuf> {
    if answers {
        return Vec::new();
    }
    git_dirs(roots).await
}

// Files that hold keys or a sign-in, by name at any depth. `.env` files are closed to every guarded session anyway.
pub const KEY_FILES: [&str; 13] = [
    "*.pem",
    "*.key",
    "*.p12",
    "id_rsa*",
    "id_ed25519*",
    ".npmrc",
    ".netrc",
    "credentials",
    "credentials*.json",
    "secrets.*",
    ".aws/**",
    ".ssh/**",
    ".git-credentials",
];

// Ignored files count too. A folder git cannot list counts as holding one when its top level does.
pub async fn holds_secrets(roots: &[PathBuf]) -> bool {
    let args = [
        "ls-files",
        "--cached",
        "--others",
        "--ignored",
        "--exclude=.env*",
    ];
    for root in roots {
        let found = match crate::git::run(&root.to_string_lossy(), &args).await {
            Ok(text) => !text.trim().is_empty(),
            Err(_) => std::fs::read_dir(root).is_ok_and(|entries| {
                entries
                    .flatten()
                    .any(|entry| entry.file_name().to_string_lossy().starts_with(".env"))
            }),
        };
        if found {
            return true;
        }
    }
    false
}

// The owner's ignored files that go into worktrees, in every checkout of these folders' repositories. The names that
// begin with `.env` are left out: every guarded session has them closed at any place.
pub async fn owner_files(roots: &[PathBuf]) -> AppResult<Vec<PathBuf>> {
    let roots = roots.to_vec();
    blocking(move || {
        let mut found = std::collections::BTreeSet::new();
        for root in &roots {
            // Not a repository, so there is no list of ignored files.
            let Ok(checkouts) = checkouts(root) else {
                continue;
            };
            let checkouts = || checkouts.iter().filter(|checkout| !checkout.is_gone);
            let mut names = std::collections::BTreeSet::new();
            let originals = checkouts().take(1).map(|checkout| checkout.path.as_path());
            for from in originals.chain([root.as_path()]) {
                names.extend(worktrees::owner_files(from)?.1);
            }
            for checkout in checkouts() {
                let paths = names.iter().map(|name| checkout.path.join(name));
                found.extend(paths.filter(|path| {
                    let is_env = path
                        .file_name()
                        .is_some_and(|name| name.to_string_lossy().starts_with(".env"));
                    !(is_env && path.is_file()) && path.symlink_metadata().is_ok()
                }));
            }
        }
        Ok(found.into_iter().collect())
    })
    .await
}

// `open_reads` is the owner's choice for one bot, never the agent's or the page's.
pub fn may_answer_others(kind: AgentKind, open_reads: bool) -> bool {
    open_reads || provider(kind).capabilities().limits_reads
}

// Claude Code asks before it reads outside the working folder in its two lower modes only.
pub fn limited_options(kind: AgentKind, options: SessionOptions) -> SessionOptions {
    match (kind, options.access) {
        (claude_kinds!(), Access::Auto | Access::Full) => SessionOptions {
            access: Access::AutoEdits,
            ..options
        },
        _ => options,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_code_stays_in_the_modes_that_ask_before_reading_elsewhere() {
        let capped = |kind, access| {
            limited_options(
                kind,
                SessionOptions {
                    access,
                    ..SessionOptions::default()
                },
            )
            .access
        };
        for kind in [AgentKind::Claude, AgentKind::Ollama] {
            assert_eq!(capped(kind, Access::Supervised), Access::Supervised);
            assert_eq!(capped(kind, Access::AutoEdits), Access::AutoEdits);
            assert_eq!(capped(kind, Access::Auto), Access::AutoEdits);
            assert_eq!(capped(kind, Access::Full), Access::AutoEdits);
        }
        assert_eq!(capped(AgentKind::Codex, Access::Auto), Access::Auto);
    }

    #[test]
    fn an_agent_that_reads_everything_works_for_others_only_when_the_owner_says_so() {
        for kind in [AgentKind::Claude, AgentKind::Ollama, AgentKind::Codex] {
            assert!(may_answer_others(kind, false), "{kind:?}");
        }
        for kind in AgentKind::ALL {
            assert!(may_answer_others(kind, true));
            if !matches!(kind, claude_kinds!() | AgentKind::Codex) {
                assert!(!may_answer_others(kind, false), "{kind:?}");
            }
        }
    }

    #[tokio::test]
    async fn finds_a_worktrees_git_folder_and_the_env_files() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        let (main, tree) = (home.join("main"), home.join("tree"));
        std::fs::create_dir(&main).unwrap();
        let git = |args: &[&str]| {
            let status = std::process::Command::new("git")
                .args(["-c", "user.name=t", "-c", "user.email=t@t"])
                .args(args)
                .current_dir(&main)
                .output()
                .unwrap()
                .status;
            assert!(status.success(), "{args:?}");
        };
        git(&["init", "-q"]);
        git(&["commit", "-q", "--allow-empty", "-m", "x"]);
        git(&["worktree", "add", "-q", tree.to_str().unwrap()]);
        let trees = [tree, main.join("app")];
        std::fs::create_dir(main.join("app")).unwrap();
        assert_eq!(git_reads(&trees, false).await, vec![main.join(".git")]);
        assert!(git_reads(&trees, true).await.is_empty());
        assert!(git_dirs(&[main.clone(), home.clone()]).await.is_empty());
        assert!(!holds_secrets(&[main.clone(), home.clone()]).await);
        std::fs::write(main.join(".gitignore"), ".env*\n").unwrap();
        std::fs::write(main.join("app/.env.local"), "KEY=1").unwrap();
        assert!(holds_secrets(&[main]).await);
        std::fs::write(home.join(".env"), "KEY=1").unwrap();
        assert!(holds_secrets(std::slice::from_ref(&home)).await);
        assert!(owner_files(&[home]).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn the_owners_ignored_files_are_known_in_every_checkout() {
        use crate::jobs::repo::testing::{commit_all, repo_line, write};
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().canonicalize().unwrap();
        let (main, tree) = (home.join("main"), home.join("tree"));
        std::fs::create_dir(&main).unwrap();
        repo_line(&main, &["init", "-q"]);
        repo_line(&main, &["config", "user.name", "T"]);
        repo_line(&main, &["config", "user.email", "t@example.com"]);
        let kept = "secret/\nkeys.json\n.env*\n";
        let files = [
            (".gitignore", kept),
            (".worktreeinclude", kept),
            ("app/a.txt", "1"),
        ];
        write(&main, &files);
        commit_all(&main, "start");
        repo_line(&main, &["worktree", "add", "-q", tree.to_str().unwrap()]);
        let private = [
            ("secret/a.txt", "x"),
            ("app/keys.json", "x"),
            (".envrc", "x"),
        ];
        write(&main, &private);
        write(&tree, &[("app/keys.json", "x")]);
        assert_eq!(
            owner_files(&[tree.join("app")]).await.unwrap(),
            [
                main.join("app/keys.json"),
                main.join("secret"),
                tree.join("app/keys.json")
            ]
        );
    }

    #[test]
    fn only_tool_folders_that_exist_are_readable() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".cargo/bin")).unwrap();
        std::fs::write(dir.path().join(".cargo/credentials.toml"), "x").unwrap();
        assert_eq!(tool_dirs(dir.path()), vec![dir.path().join(".cargo/bin")]);
    }
}
