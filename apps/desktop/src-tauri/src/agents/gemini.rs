use std::path::{Path, PathBuf};
use std::time::Duration;

use super::provider::{Capabilities, Profile, Provider, Runtime, shell_quote};
use super::{Access, AgentKind, SessionOptions};

pub struct Kind;

const API_KEY_VARS: [&str; 3] = [
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "GOOGLE_GENAI_USE_VERTEXAI",
];

impl Provider for Kind {
    fn kind(&self) -> AgentKind {
        AgentKind::Gemini
    }

    fn label(&self) -> &'static str {
        "Gemini"
    }

    fn program(&self) -> &'static str {
        "gemini"
    }

    fn capabilities(&self) -> Capabilities {
        Capabilities {
            fork: false,
            rewind: false,
            side_question: false,
            images: true,
            effort: false,
            fast: false,
            ultracode: false,
            move_session: false,
            usage: false,
            allow_for_session: true,
            limits_reads: false,
        }
    }

    fn install_hint(&self) -> &'static str {
        "npm i -g @google/gemini-cli"
    }

    // GEMINI_CLI_HOME stands in for the home folder; the CLI keeps its files in `.gemini` inside it.
    fn default_config_dir(&self, home: &Path) -> PathBuf {
        home.to_path_buf()
    }

    fn config_env(&self, dir: &str) -> Vec<(&'static str, String)> {
        vec![("GEMINI_CLI_HOME", dir.to_string())]
    }

    fn default_env_removed(&self) -> &'static [&'static str] {
        &["GEMINI_CLI_HOME"]
    }

    fn sign_in_command(&self, config_dir: Option<&str>) -> String {
        match config_dir {
            None => "gemini".into(),
            Some(dir) => format!("GEMINI_CLI_HOME={} gemini", shell_quote(dir)),
        }
    }

    fn profile(&self, config_dir: Option<&str>, env: &[(String, String)]) -> Profile {
        let root = match config_dir {
            Some(dir) => Some(PathBuf::from(dir)),
            None => crate::providers::accounts::home(),
        }
        .map(|root| root.join(".gemini"));
        let oauth = root
            .as_ref()
            .is_some_and(|root| root.join("oauth_creds.json").is_file());
        let email = root
            .as_ref()
            .and_then(|root| {
                crate::providers::accounts::read_json(&root.join("google_accounts.json"))
            })
            .and_then(|accounts| accounts["active"].as_str().map(str::to_string));
        let api_key = API_KEY_VARS
            .iter()
            .any(|name| env.iter().any(|(key, _)| key == name) || std::env::var_os(name).is_some());
        Profile {
            email: email.filter(|_| oauth),
            plan: if oauth {
                Some("Google account".into())
            } else if api_key {
                Some("API key".into())
            } else {
                None
            },
            signed_in: oauth || api_key,
        }
    }
}

// Gemini CLI first shipped ACP as `--experimental-acp`; later versions name it `--acp`.
pub fn acp_flag(help: &str) -> &'static str {
    let has_plain = help
        .split(|c: char| c.is_whitespace() || c == ',')
        .any(|word| word == "--acp");
    if has_plain {
        "--acp"
    } else {
        "--experimental-acp"
    }
}

async fn help_text(runtime: &Runtime) -> String {
    let mut command = runtime.command();
    command.arg("--help").kill_on_drop(true);
    match crate::git::output(command, None, Duration::from_secs(15)).await {
        Ok(output) => String::from_utf8_lossy(&output.stdout).into_owned(),
        Err(_) => String::new(),
    }
}

pub async fn base_flags(runtime: &Runtime) -> Vec<String> {
    vec![acp_flag(&help_text(runtime).await).to_string()]
}

pub fn option_flags(options: &SessionOptions) -> Vec<String> {
    match &options.model {
        Some(model) => vec!["--model".to_string(), model.clone()],
        None => Vec::new(),
    }
}

// Gemini's approval modes: default asks, auto_edit applies edits, yolo never asks.
pub fn modes(access: Access) -> &'static [&'static str] {
    match access {
        Access::Supervised => &["default"],
        Access::AutoEdits | Access::Auto => &["autoEdit", "auto_edit", "default"],
        Access::Full => &["yolo", "autoEdit", "auto_edit", "default"],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_the_acp_flag_the_installed_cli_documents() {
        assert_eq!(
            acp_flag("  --experimental-acp  Starts the agent in ACP mode"),
            "--experimental-acp"
        );
        assert_eq!(acp_flag("  --acp  Starts the agent in ACP mode"), "--acp");
        assert_eq!(acp_flag(""), "--experimental-acp");
    }

    #[test]
    fn api_keys_in_the_instance_environment_count_as_signed_in() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path().to_str().unwrap();
        let signed_out = Kind.profile(Some(home), &[]);
        assert_eq!(
            signed_out.signed_in,
            std::env::var_os("GEMINI_API_KEY").is_some()
        );
        let keyed = Kind.profile(Some(home), &[("GEMINI_API_KEY".into(), "k".into())]);
        assert!(keyed.signed_in);
        std::fs::create_dir_all(dir.path().join(".gemini")).unwrap();
        std::fs::write(dir.path().join(".gemini/oauth_creds.json"), "{}").unwrap();
        std::fs::write(
            dir.path().join(".gemini/google_accounts.json"),
            r#"{"active":"me@example.com","old":[]}"#,
        )
        .unwrap();
        let oauth = Kind.profile(Some(home), &[]);
        assert!(oauth.signed_in);
        assert_eq!(oauth.email.as_deref(), Some("me@example.com"));
        assert_eq!(
            Kind.sign_in_command(Some("/a b")),
            "GEMINI_CLI_HOME='/a b' gemini"
        );
    }
}
