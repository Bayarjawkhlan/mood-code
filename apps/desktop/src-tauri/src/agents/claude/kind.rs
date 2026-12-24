use std::path::{Path, PathBuf};

use crate::agents::AgentKind;
use crate::agents::provider::{Capabilities, Profile, Provider};

pub struct Kind;

// What the CLI takes in place of a sign-in of its own.
const SIGN_IN_VARIABLES: [(&str, &str); 3] = [
    ("ANTHROPIC_API_KEY", "API key"),
    ("ANTHROPIC_AUTH_TOKEN", "Token"),
    ("CLAUDE_CODE_OAUTH_TOKEN", "Token"),
];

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
        let given = SIGN_IN_VARIABLES.iter().find(|(wanted, _)| {
            env.iter()
                .any(|(name, value)| name == wanted && !value.trim().is_empty())
        });
        match given {
            Some((_, plan)) if !profile.signed_in => Profile {
                plan: Some((*plan).into()),
                signed_in: true,
                ..profile
            },
            _ => profile,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_or_token_in_the_environment_counts_as_a_sign_in() {
        let dir = tempfile::tempdir().unwrap();
        let signed_in = |name: &str, value: &str| {
            let env = [(name.to_string(), value.to_string())];
            Kind.profile(dir.path().to_str(), &env).signed_in
        };
        for (name, _) in SIGN_IN_VARIABLES {
            assert!(signed_in(name, "fake"), "{name}");
            assert!(!signed_in(name, " "), "{name}");
        }
        assert!(!signed_in("ANTHROPIC_BASE_URL", "http://127.0.0.1"));
    }
}
