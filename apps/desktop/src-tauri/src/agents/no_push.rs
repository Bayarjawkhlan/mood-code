use serde_json::{Value, json};

// What Git pushes to over a network. A folder stays reachable: tests push to repositories they make themselves.
const NETWORK: [&str; 5] = ["https://", "http://", "ssh://", "git://", "git@"];

const NOWHERE: &str = "url.mood-code-jobs-do-not-push://.pushInsteadOf";

// Git reads settings from numbered variables, so ours go after the ones that are there.
pub fn env(present: &[(String, String)]) -> Vec<(String, String)> {
    let first = present
        .iter()
        .rfind(|(name, _)| name == "GIT_CONFIG_COUNT")
        .map(|(_, value)| value.clone())
        .or_else(|| std::env::var("GIT_CONFIG_COUNT").ok())
        .and_then(|count| count.parse::<usize>().ok())
        .unwrap_or(0);
    let mut env = Vec::new();
    for (index, prefix) in NETWORK.iter().enumerate() {
        let at = first + index;
        env.push((format!("GIT_CONFIG_KEY_{at}"), NOWHERE.to_string()));
        env.push((format!("GIT_CONFIG_VALUE_{at}"), prefix.to_string()));
    }
    env.push((
        "GIT_CONFIG_COUNT".into(),
        (first + NETWORK.len()).to_string(),
    ));
    env
}

// One Codex server runs many threads, so there the variables go with the thread.
pub fn in_codex_config(config: Option<Value>, present: &[(String, String)]) -> Value {
    let mut config = config.unwrap_or_else(|| json!({}));
    for (name, value) in env(present) {
        config["shell_environment_policy"]["set"][name] = json!(value);
    }
    config
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::process::{Command, Output};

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

        let env = env(&[
            ("GIT_CONFIG_COUNT".into(), "1".into()),
            ("GIT_CONFIG_KEY_0".into(), "own.setting".into()),
            ("GIT_CONFIG_VALUE_0".into(), "kept".into()),
        ]);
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
        ] {
            let push = git(&work, &env, &["push", url, "HEAD:refs/heads/x"]);
            assert!(!push.status.success());
            let said = String::from_utf8_lossy(&push.stderr).into_owned();
            assert!(said.contains("mood-code-jobs-do-not-push"), "{said}");
        }
        let bare = bare.to_string_lossy().into_owned();
        assert!(
            git(&work, &env, &["push", "-q", &bare, "HEAD:refs/heads/x"])
                .status
                .success()
        );
        let own = git(&work, &env, &["config", "own.setting"]);
        assert_eq!(String::from_utf8_lossy(&own.stdout).trim(), "kept");
    }

    #[test]
    fn the_codex_config_keeps_what_it_had() {
        let config = in_codex_config(Some(json!({ "mcp_servers": { "own": {} } })), &[]);
        assert!(config["mcp_servers"]["own"].is_object());
        assert_eq!(
            config["shell_environment_policy"]["set"]["GIT_CONFIG_COUNT"],
            json!("5")
        );
    }
}
