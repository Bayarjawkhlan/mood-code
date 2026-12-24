use std::path::{Path, PathBuf};

use crate::agents::AgentKind;
use crate::agents::provider::{Capabilities, Profile, Provider};

pub struct Kind;

impl Provider for Kind {
    fn kind(&self) -> AgentKind {
        AgentKind::Codex
    }

    fn label(&self) -> &'static str {
        "Codex"
    }

    fn program(&self) -> &'static str {
        "codex"
    }

    fn subcommand(&self) -> &'static [&'static str] {
        &["app-server"]
    }

    fn capabilities(&self) -> Capabilities {
        Capabilities {
            fork: true,
            rewind: true,
            side_question: false,
            images: true,
            effort: true,
            fast: true,
            ultracode: false,
            move_session: true,
            usage: true,
            allow_for_session: true,
            limits_reads: true,
        }
    }

    fn install_hint(&self) -> &'static str {
        "npm i -g @openai/codex"
    }

    fn default_config_dir(&self, home: &Path) -> PathBuf {
        home.join(".codex")
    }

    fn config_env(&self, dir: &str) -> Vec<(&'static str, String)> {
        vec![("CODEX_HOME", dir.to_string())]
    }

    fn default_env_removed(&self) -> &'static [&'static str] {
        &["CODEX_HOME"]
    }

    fn sign_in_command(&self, config_dir: Option<&str>) -> String {
        crate::providers::accounts::codex_sign_in_command(config_dir)
    }

    fn sign_out_command(&self, config_dir: Option<&str>) -> Option<String> {
        Some(crate::providers::accounts::codex_sign_out_command(
            config_dir,
        ))
    }

    fn profile(&self, config_dir: Option<&str>, _env: &[(String, String)]) -> Profile {
        crate::providers::accounts::codex_profile(config_dir)
    }
}
