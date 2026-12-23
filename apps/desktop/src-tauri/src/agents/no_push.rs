use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::workspace::fs::write_atomic;

// Keeps `git push` of a job's agent on this machine. It stops an agent that pushes out of habit, not one that wants to:
// the agent can clear these variables, and other programs do not read them.

const NETWORK: [&str; 5] = ["https://", "http://", "ssh://", "git://", "git@"];

const NOWHERE: &str = "mood-code-jobs-do-not-push://";

// Runs beside the repository's own hooks, from Git 2.54 on. The one that sees the address in its final form.
const HOOK: &str = "case \"$2\" in /*|./*|../*|file://*) exit 0;; *:*) ;; *) exit 0;; esac; echo \"Mood Code keeps the agents of a job from pushing. The owner pushes from the job.\" >&2; exit 1; :";

// Characters an address goes on with after a prefix.
const NEXT: &str = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789~/_.-";

const MAX_OWN_RULES: usize = 10;

static RULES_DIR: OnceLock<PathBuf> = OnceLock::new();

// Where the rules for single repositories are kept. Outside of them, so the owner's own Git never reads them.
pub fn keep_rules_in(dir: PathBuf) {
    let _ = RULES_DIR.set(dir);
}

pub fn rules_dir() -> Option<&'static Path> {
    RULES_DIR.get().map(PathBuf::as_path)
}

#[derive(Default, Debug)]
pub struct Addresses {
    // The repository's own folder, which its worktrees share.
    git_dir: Option<PathBuf>,
    remotes: Vec<String>,
    fetch: Vec<String>,
    push: Vec<String>,
    // What the owner's own `insteadOf` and `pushInsteadOf` rules begin with.
    short: Vec<String>,
    short_push: Vec<String>,
}

// What the repository and the owner have set up, read anew for each start of an agent.
pub fn addresses(dir: &Path) -> Addresses {
    let shared = Command::new("git")
        .current_dir(dir)
        .args(["rev-parse", "--path-format=absolute", "--git-common-dir"])
        .stdin(Stdio::null())
        .output();
    let mut found = Addresses {
        git_dir: shared
            .ok()
            .filter(|shared| shared.status.success())
            .and_then(|shared| String::from_utf8(shared.stdout).ok())
            .and_then(|path| Path::new(path.trim_end_matches('\n')).canonicalize().ok()),
        ..Addresses::default()
    };
    let asked = Command::new("git")
        .current_dir(dir)
        .args([
            "config",
            "--includes",
            "-z",
            "--get-regexp",
            r"^(remote\..*\.(push)?url|url\..*\.(push)?insteadof)$",
        ])
        .stdin(Stdio::null())
        .output();
    let Ok(asked) = asked else {
        return found;
    };
    for entry in String::from_utf8_lossy(&asked.stdout).split('\0') {
        let Some((key, value)) = entry.split_once('\n') else {
            continue;
        };
        let value = value.to_string();
        if key.ends_with(".pushinsteadof") {
            found.short_push.push(value);
        } else if key.ends_with(".insteadof") {
            found.short.push(value);
        } else if let Some(rest) = key.strip_prefix("remote.") {
            let (name, is_push) = match rest.strip_suffix(".pushurl") {
                Some(name) => (name, true),
                None => (rest.strip_suffix(".url").unwrap_or(rest), false),
            };
            if !found.remotes.iter().any(|known| known == name) {
                found.remotes.push(name.to_string());
            }
            if is_push {
                found.push.push(value);
            } else {
                found.fetch.push(value);
            }
        }
    }
    found
}

// `host:` of `user@host:path`, also when the host is a name from the SSH config.
fn host_of(address: &str) -> Option<&str> {
    let (host, _) = address.split_once(':')?;
    let is_host = !host.is_empty() && !host.contains('/') && !address.contains("://");
    is_host.then(|| &address[..=host.len()])
}

struct Rule {
    section: &'static str,
    name: String,
    key: &'static str,
    value: String,
}

// Only for the repository itself: another one has remotes of the same names, and a test may push to its own.
fn repository_rules(addresses: &Addresses) -> Vec<Rule> {
    let mut rules = Vec::new();
    for remote in &addresses.remotes {
        // The empty one drops what the repository has set.
        for value in ["", NOWHERE] {
            rules.push(Rule {
                section: "remote",
                name: remote.clone(),
                key: "pushurl",
                value: value.to_string(),
            });
        }
    }
    // A Git before 2.46 does not know the empty one. An address it also fetches from has to stay.
    for address in &addresses.push {
        if !addresses
            .fetch
            .iter()
            .any(|fetch| fetch.starts_with(address))
        {
            rules.push(Rule {
                section: "url",
                name: NOWHERE.to_string(),
                key: "insteadOf",
                value: address.clone(),
            });
        }
    }
    rules
}

fn quoted(text: &str) -> String {
    let text = text
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
        .replace('\n', "\\n");
    format!("\"{text}\"")
}

// Git reads the file only where the repository's folder, or that of one of its worktrees, is the one in use.
fn as_include(rules: &[Rule], git_dir: &Path, dir: &Path) -> Option<Vec<(String, String)>> {
    let git_dir = git_dir.to_str()?;
    let text: String = rules
        .iter()
        .map(|rule| {
            let (section, name) = (rule.section, quoted(&rule.name));
            format!(
                "[{section} {name}]\n\t{} = {}\n",
                rule.key,
                quoted(&rule.value)
            )
        })
        .collect();
    let hash: String = Sha256::digest(git_dir.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    let file = dir.join(format!("{hash}.gitconfig"));
    std::fs::create_dir_all(dir).ok()?;
    write_atomic(&file, text.as_bytes()).ok()?;
    let file = file.to_str()?.to_string();
    let mut pattern = String::new();
    for letter in git_dir.chars() {
        if matches!(letter, '\\' | '*' | '?' | '[') {
            pattern.push('\\');
        }
        pattern.push(letter);
    }
    let include = |end: &str| {
        (
            format!("includeIf.gitdir/i:{pattern}{end}.path"),
            file.clone(),
        )
    };
    Some(vec![include(""), include("/**")])
}

fn settings(addresses: &Addresses, dir: Option<&Path>) -> Vec<(String, String)> {
    let mut settings = vec![
        (
            "hook.mood-code-jobs.event".to_string(),
            "pre-push".to_string(),
        ),
        ("hook.mood-code-jobs.command".to_string(), HOOK.to_string()),
    ];
    let rules = repository_rules(addresses);
    if !rules.is_empty() {
        let include = addresses
            .git_dir
            .as_deref()
            .zip(dir)
            .and_then(|(git_dir, dir)| as_include(&rules, git_dir, dir));
        // Without the file they hold in every repository, which stops too much rather than too little.
        settings.extend(include.unwrap_or_else(|| {
            rules
                .into_iter()
                .map(|rule| {
                    (
                        format!("{}.{}.{}", rule.section, rule.name, rule.key),
                        rule.value,
                    )
                })
                .collect()
        }));
    }
    let mut prefixes: Vec<String> = NETWORK.iter().map(ToString::to_string).collect();
    let all = addresses.fetch.iter().chain(&addresses.push);
    prefixes.extend(
        all.filter_map(|address| host_of(address))
            .map(str::to_string),
    );
    prefixes.extend(addresses.short.iter().cloned());
    // Of two rules Git takes the longer one, and of two equally long ones the owner's.
    for prefix in addresses.short_push.iter().take(MAX_OWN_RULES) {
        prefixes.extend(NEXT.chars().map(|next| format!("{prefix}{next}")));
    }
    prefixes.sort();
    prefixes.dedup();
    let key = format!("url.{NOWHERE}.pushInsteadOf");
    settings.extend(prefixes.into_iter().map(|prefix| (key.clone(), prefix)));
    settings
}

// Git reads settings from numbered variables, so ours go after the ones that are there.
pub fn env(present: &[(String, String)], addresses: &Addresses) -> Vec<(String, String)> {
    env_with(present, addresses, rules_dir())
}

fn env_with(
    present: &[(String, String)],
    addresses: &Addresses,
    dir: Option<&Path>,
) -> Vec<(String, String)> {
    let first = present
        .iter()
        .rfind(|(name, _)| name == "GIT_CONFIG_COUNT")
        .map(|(_, value)| value.clone())
        .or_else(|| std::env::var("GIT_CONFIG_COUNT").ok())
        .and_then(|count| count.parse::<usize>().ok())
        .unwrap_or(0);
    let settings = settings(addresses, dir);
    let count = first + settings.len();
    let mut env = Vec::new();
    for (index, (key, value)) in settings.into_iter().enumerate() {
        let at = first + index;
        env.push((format!("GIT_CONFIG_KEY_{at}"), key));
        env.push((format!("GIT_CONFIG_VALUE_{at}"), value));
    }
    env.push(("GIT_CONFIG_COUNT".into(), count.to_string()));
    env
}

// One Codex server runs many threads, so there the variables go with the thread.
pub fn in_codex_config(
    config: Option<Value>,
    present: &[(String, String)],
    addresses: &Addresses,
) -> Value {
    let mut config = config.unwrap_or_else(|| json!({}));
    for (name, value) in env(present, addresses) {
        config["shell_environment_policy"]["set"][name] = json!(value);
    }
    config
}

#[cfg(test)]
mod tests {
    use std::process::Output;

    use super::*;

    fn git(dir: &Path, env: &[(String, String)], args: &[&str]) -> Output {
        Command::new("git")
            .current_dir(dir)
            .args(args)
            .envs(env.iter().map(|(name, value)| (name, value)))
            .env("GIT_TERMINAL_PROMPT", "0")
            .output()
            .unwrap()
    }

    #[test]
    fn a_push_over_the_network_goes_nowhere_and_one_to_a_folder_works() {
        let dir = tempfile::tempdir().unwrap();
        let (work, bare) = (dir.path().join("work"), dir.path().join("bare.git"));
        let none: [(String, String); 0] = [];
        for (path, args) in [
            (&work, vec!["init", "-q"]),
            (&bare, vec!["init", "-q", "--bare"]),
        ] {
            std::fs::create_dir(path).unwrap();
            assert!(git(path, &none, &args).status.success());
        }
        let who = ["-c", "user.name=a", "-c", "user.email=a@b.c"];
        let commit = [&who[..], &["commit", "-q", "--allow-empty", "-m", "a"]].concat();
        assert!(git(&work, &none, &commit).status.success());

        let origin = dir.path().join("origin.git");
        std::fs::create_dir(&origin).unwrap();
        assert!(
            git(&origin, &none, &["init", "-q", "--bare"])
                .status
                .success()
        );
        let folder = origin.to_string_lossy().into_owned();
        for args in [
            ["remote", "add", "origin", "https://mood-code.invalid/a.git"],
            ["remote", "add", "alias", "work-gh:o/r"],
            ["remote", "add", "deploy", "deploy@mood-code.invalid:o/r"],
            ["remote", "add", "folder", &folder],
            ["remote", "add", "own", "https://mood-code.invalid/b.git"],
            [
                "config",
                "remote.own.pushurl",
                "ssh://x.invalid/b.git",
                "--add",
            ],
            ["config", "remote.folder.pushurl", &folder, "--add"],
            [
                "config",
                "url.git@longer.invalid:.pushInsteadOf",
                "https://mood-code.invalid/",
                "--add",
            ],
            ["config", "url.ssh://gh.invalid/.insteadOf", "gh:", "--add"],
        ] {
            assert!(git(&work, &none, &args).status.success(), "{args:?}");
        }
        let env = env_with(
            &[
                ("GIT_CONFIG_COUNT".into(), "1".into()),
                ("GIT_CONFIG_KEY_0".into(), "own.setting".into()),
                ("GIT_CONFIG_VALUE_0".into(), "kept".into()),
            ],
            &addresses(&work),
            None,
        );
        let env = [
            vec![
                ("GIT_CONFIG_KEY_0".to_string(), "own.setting".to_string()),
                ("GIT_CONFIG_VALUE_0".to_string(), "kept".to_string()),
            ],
            env,
        ]
        .concat();
        for url in [
            "https://mood-code.invalid/a.git",
            "git@mood-code.invalid:a.git",
            "work-gh:other/r",
            "deploy@mood-code.invalid:other/r",
            "gh:o/r",
            "origin",
            "alias",
            "deploy",
            "folder",
            "own",
        ] {
            let push = git(
                &work,
                &env,
                &["push", "--no-verify", url, "HEAD:refs/heads/x"],
            );
            assert!(!push.status.success());
            let said = String::from_utf8_lossy(&push.stderr).into_owned();
            assert!(said.contains("mood-code-jobs-do-not-push"), "{url}: {said}");
        }
        let bare = bare.to_string_lossy().into_owned();
        assert!(
            git(&work, &env, &["push", "-q", &bare, "HEAD:refs/heads/x"])
                .status
                .success()
        );
        assert!(
            git(&work, &env, &["fetch", "-q", "folder"])
                .status
                .success()
        );
        let own = git(&work, &env, &["config", "own.setting"]);
        assert_eq!(String::from_utf8_lossy(&own.stdout).trim(), "kept");
    }

    #[test]
    fn only_the_jobs_own_repository_is_kept_from_pushing() {
        let dir = tempfile::tempdir().unwrap();
        // Characters that mean something in a pattern.
        let top = dir.path().join("My [code] *");
        std::fs::create_dir(&top).unwrap();
        let at = |name: &str| top.join(name);
        let path = |name: &str| at(name).to_str().unwrap().to_string();
        let none: [(String, String); 0] = [];
        let ok = |dir: &Path, args: &[&str]| {
            let ran = git(dir, &none, args);
            let said = String::from_utf8_lossy(&ran.stderr).into_owned();
            assert!(ran.status.success(), "{args:?}: {said}");
        };
        let start = |name: &str| {
            ok(&top, &["init", "-q", name]);
            ok(&at(name), &["config", "user.name", "a"]);
            ok(&at(name), &["config", "user.email", "a@b.c"]);
            ok(&at(name), &["commit", "-q", "--allow-empty", "-m", "a"]);
        };
        start("owner");
        for bare in ["owner.git", "test.git"] {
            ok(&top, &["init", "-q", "--bare", bare]);
        }
        let owner = at("owner");
        ok(&owner, &["remote", "add", "origin", &path("owner.git")]);
        ok(&owner, &["remote", "add", "alias", "work-gh:o/r"]);
        ok(&owner, &["remote", "add", "own", &path("owner.git")]);
        ok(
            &owner,
            &["config", "remote.own.pushurl", "ssh://x.invalid/b.git"],
        );
        ok(
            &owner,
            &["worktree", "add", "-q", &path("job"), "-b", "job"],
        );
        let config = std::fs::read(owner.join(".git/config")).unwrap();

        let rules = at("app data/no-push");
        let env = env_with(&none, &addresses(&at("job")), Some(&rules));
        let push = |dir: &Path, more: &[&str]| {
            let args = [&["push", "-q"][..], more].concat();
            git(dir, &env, &args)
        };
        let expect_refused = |dir: &Path| {
            for remote in ["origin", "alias", "own"] {
                for args in [
                    &[remote, "HEAD:refs/heads/x"][..],
                    &["--no-verify", remote, "HEAD:refs/heads/x"],
                ] {
                    let ran = push(dir, args);
                    let said = String::from_utf8_lossy(&ran.stderr).into_owned();
                    assert!(!ran.status.success(), "{args:?}");
                    assert!(said.contains("mood-code-jobs-do-not-push"), "{said}");
                }
            }
        };
        expect_refused(&at("job"));
        expect_refused(&owner);
        assert!(
            git(&at("job"), &env, &["fetch", "-q", "origin"])
                .status
                .success()
        );

        start("fresh");
        let fresh = at("fresh");
        ok(&fresh, &["remote", "add", "origin", &path("test.git")]);
        let ran = push(&fresh, &["origin", "HEAD:refs/heads/x"]);
        let said = String::from_utf8_lossy(&ran.stderr).into_owned();
        assert!(ran.status.success(), "{said}");
        let away = push(
            &fresh,
            &["--no-verify", "https://mood-code.invalid/a.git", "HEAD"],
        );
        assert!(!away.status.success());

        assert_eq!(std::fs::read(owner.join(".git/config")).unwrap(), config);
        ok(&owner, &["push", "-q", "origin", "HEAD:refs/heads/x"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_remote_that_came_later_is_refused_beside_the_repositorys_own_hook() {
        let dir = tempfile::tempdir().unwrap();
        let none: [(String, String); 0] = [];
        let at = dir.path();
        assert!(git(at, &none, &["init", "-q"]).status.success());
        let env = env(&none, &addresses(at));
        let known = git(at, &env, &["hook", "list", "pre-push"]);
        if !String::from_utf8_lossy(&known.stdout).contains("mood-code-jobs") {
            // A Git from before such hooks.
            return;
        }
        let run = |address: &str| {
            let asked = git(
                at,
                &env,
                &["hook", "run", "pre-push", "--", "later", address],
            );
            asked.status.success()
        };
        assert!(!run("someone@new.invalid:o/r"));
        assert!(run("/some/folder.git"));
        assert!(run("folder.git"));
        let hook = at.join(".git/hooks/pre-push");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, "#!/bin/sh\ntouch ran\n").unwrap();
        let mode = std::os::unix::fs::PermissionsExt::from_mode(0o755);
        std::fs::set_permissions(&hook, mode).unwrap();
        assert!(run("/some/folder.git"));
        assert!(at.join("ran").exists());
    }

    #[test]
    fn the_codex_config_keeps_what_it_had() {
        let config = in_codex_config(
            Some(json!({ "mcp_servers": { "own": {} } })),
            &[],
            &Addresses::default(),
        );
        assert!(config["mcp_servers"]["own"].is_object());
        assert_eq!(
            config["shell_environment_policy"]["set"]["GIT_CONFIG_COUNT"],
            json!("7")
        );
    }
}
