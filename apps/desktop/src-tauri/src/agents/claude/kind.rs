use std::path::{Path, PathBuf};

use crate::agents::AgentKind;
use crate::agents::provider::{Capabilities, Profile, Provider};

pub struct Kind;

impl Provider for Kind {
    fn kind(&self) -> AgentKind {
        AgentKind::Claude
    }

    fn label(&self) -> &'static str {
        "Claude"
    }

    fn program(&self) -> &'static str {
        "claude"
    }

    fn capabilities(&self) -> Capabilities {
        Capabilities {
            fork: true,
            rewind: true,
            side_question: true,
            images: true,
            effort: true,
            fast: true,
            ultracode: true,
            move_session: true,
            usage: true,
            allow_for_session: true,
            limits_reads: true,
        }
    }

    fn install_hint(&self) -> &'static str {
        "curl -fsSL https://claude.ai/install.sh | bash"
    }

    fn default_config_dir(&self, home: &Path) -> PathBuf {
        home.join(".claude")
    }

    fn config_env(&self, dir: &str) -> Vec<(&'static str, String)> {
        vec![("CLAUDE_CONFIG_DIR", dir.to_string())]
    }

    fn default_env_removed(&self) -> &'static [&'static str] {
        &["CLAUDE_CONFIG_DIR"]
    }

    fn sign_in_command(&self, config_dir: Option<&str>) -> String {
        crate::providers::accounts::claude_sign_in_command(config_dir)
    }

    fn sign_out_command(&self, config_dir: Option<&str>) -> Option<String> {
        Some(crate::providers::accounts::claude_sign_out_command(
            config_dir,
        ))
    }

    fn profile(&self, config_dir: Option<&str>, env: &[(String, String)]) -> Profile {
        let profile = crate::providers::accounts::claude_profile(config_dir);
        if !profile.signed_in && env.iter().any(|(name, _)| name == "ANTHROPIC_API_KEY") {
            return Profile {
                plan: Some("API key".into()),
                signed_in: true,
                ..profile
            };
        }
        profile
    }
}
