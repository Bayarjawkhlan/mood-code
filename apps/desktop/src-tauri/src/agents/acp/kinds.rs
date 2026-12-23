use std::path::{Path, PathBuf};

use crate::agents::provider::{Capabilities, Profile, Provider};
use crate::agents::{Access, AgentKind};

// An agent CLI that speaks ACP and needs nothing but its launch line: the adapter reads models, modes and commands
// from the session it opens.
pub struct AcpAgent {
    kind: AgentKind,
    label: &'static str,
    program: &'static str,
    subcommand: &'static [&'static str],
    install_hint: &'static str,
    sign_in: &'static str,
    // Any of these set counts as signed in.
    key_vars: &'static [&'static str],
    // Files under the home folder that only exist after signing in. Empty means the sign-in can't be read, so it
    // counts as signed in and the agent reports its own auth error at session start.
    credential_files: &'static [&'static str],
}

pub static CURSOR: AcpAgent = AcpAgent {
    kind: AgentKind::Cursor,
    label: "Cursor",
    program: "agent",
    subcommand: &["acp"],
    install_hint: "curl https://cursor.com/install -fsS | bash",
    sign_in: "agent login",
    key_vars: &["CURSOR_API_KEY"],
    credential_files: &[".cursor/cli-config.json"],
};

pub static QWEN: AcpAgent = AcpAgent {
    kind: AgentKind::Qwen,
    label: "Qwen Code",
    program: "qwen",
    subcommand: &["--acp"],
    install_hint: "npm i -g @qwen-code/qwen-code",
    sign_in: "qwen",
    key_vars: &["DASHSCOPE_API_KEY", "OPENAI_API_KEY"],
    credential_files: &[".qwen/oauth_creds.json"],
};

pub static MINIMAX: AcpAgent = AcpAgent {
    kind: AgentKind::Minimax,
    label: "MiniMax Code",
    program: "mcode",
    subcommand: &["acp"],
    install_hint: "Install mcode from MiniMax Code's docs",
    sign_in: "mcode login",
    key_vars: &["MINIMAX_API_KEY"],
    credential_files: &[],
};

pub static GROK: AcpAgent = AcpAgent {
    kind: AgentKind::Grok,
    label: "Grok",
    program: "grok",
    subcommand: &["agent", "stdio"],
    install_hint: "npm i -g @xai-official/grok",
    sign_in: "grok login",
    key_vars: &["XAI_API_KEY", "GROK_API_KEY"],
    credential_files: &[],
};

pub static KIRO: AcpAgent = AcpAgent {
    kind: AgentKind::Kiro,
    label: "Kiro",
    program: "kiro-cli",
    subcommand: &["acp"],
    install_hint: "curl -fsSL https://cli.kiro.dev/install | bash",
    sign_in: "kiro-cli login",
    key_vars: &["KIRO_API_KEY"],
    credential_files: &[],
};

pub static KIMI: AcpAgent = AcpAgent {
    kind: AgentKind::Kimi,
    label: "Kimi",
    program: "kimi",
    subcommand: &["acp"],
    install_hint: "uv tool install kimi-cli",
    sign_in: "kimi login",
    key_vars: &["KIMI_API_KEY", "MOONSHOT_API_KEY"],
    credential_files: &[],
};

pub static CLINE: AcpAgent = AcpAgent {
    kind: AgentKind::Cline,
    label: "Cline",
    program: "cline",
    subcommand: &["--acp"],
    install_hint: "npm i -g cline",
    sign_in: "cline auth",
    key_vars: &[],
    credential_files: &[],
};

// Pi has no ACP mode of its own; the pi-acp adapter drives `pi --mode rpc` and speaks ACP.
pub static PI: AcpAgent = AcpAgent {
    kind: AgentKind::Pi,
    label: "Pi",
    program: "pi-acp",
    subcommand: &[],
    install_hint: "npm i -g @mariozechner/pi-coding-agent pi-acp",
    sign_in: "pi",
    key_vars: &["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY"],
    credential_files: &[".pi/agent/auth.json"],
};

const ACP_CAPABILITIES: Capabilities = Capabilities {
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
};

impl Provider for AcpAgent {
    fn kind(&self) -> AgentKind {
        self.kind
    }

    fn label(&self) -> &'static str {
        self.label
    }

    fn program(&self) -> &'static str {
        self.program
    }

    fn subcommand(&self) -> &'static [&'static str] {
        self.subcommand
    }

    fn capabilities(&self) -> Capabilities {
        ACP_CAPABILITIES
    }

    fn install_hint(&self) -> &'static str {
        self.install_hint
    }

    fn enabled_by_default(&self) -> bool {
        false
    }

    fn default_config_dir(&self, home: &Path) -> PathBuf {
        home.to_path_buf()
    }

    // These CLIs have no documented variable for another config folder, so instances differ by environment only.
    fn config_env(&self, _dir: &str) -> Vec<(&'static str, String)> {
        Vec::new()
    }

    fn sign_in_command(&self, _config_dir: Option<&str>) -> String {
        self.sign_in.to_string()
    }

    fn profile(&self, _config_dir: Option<&str>, env: &[(String, String)]) -> Profile {
        let home = crate::providers::accounts::home();
        let has_file = home.as_ref().is_some_and(|home| {
            self.credential_files
                .iter()
                .any(|file| home.join(file).is_file())
        });
        let has_key = self
            .key_vars
            .iter()
            .any(|name| env.iter().any(|(key, _)| key == name) || std::env::var_os(name).is_some());
        Profile {
            email: None,
            plan: has_key.then(|| "API key".to_string()),
            signed_in: has_file || has_key || self.credential_files.is_empty(),
        }
    }
}

pub struct CustomKind;

impl Provider for CustomKind {
    fn kind(&self) -> AgentKind {
        AgentKind::Custom
    }

    fn label(&self) -> &'static str {
        "Custom agent"
    }

    // Every custom instance names its own program; this is never run.
    fn program(&self) -> &'static str {
        ""
    }

    fn capabilities(&self) -> Capabilities {
        ACP_CAPABILITIES
    }

    fn install_hint(&self) -> &'static str {
        ""
    }

    fn default_config_dir(&self, home: &Path) -> PathBuf {
        home.to_path_buf()
    }

    fn config_env(&self, _dir: &str) -> Vec<(&'static str, String)> {
        Vec::new()
    }

    fn sign_in_command(&self, _config_dir: Option<&str>) -> String {
        String::new()
    }

    // Mood Code cannot know how a custom agent signs in; it counts as ready once its program is found.
    fn profile(&self, _config_dir: Option<&str>, _env: &[(String, String)]) -> Profile {
        Profile {
            email: None,
            plan: None,
            signed_in: true,
        }
    }
}

// Mode ids ACP agents commonly offer, from the most to the least fitting for each access level.
pub fn modes(access: Access) -> &'static [&'static str] {
    match access {
        Access::Supervised => &["default", "ask", "normal", "manual"],
        Access::AutoEdits => &["acceptEdits", "autoEdit", "auto_edit", "edit", "default"],
        Access::Auto => &["auto", "acceptEdits", "autoEdit", "auto_edit", "default"],
        Access::Full => &[
            "bypassPermissions",
            "yolo",
            "full",
            "fullAccess",
            "allowAll",
            "acceptEdits",
            "autoEdit",
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::super::events::pick_mode;
    use super::*;

    #[test]
    fn launch_lines_match_each_agent_s_acp_mode() {
        let line = |agent: &AcpAgent| {
            std::iter::once(agent.program)
                .chain(agent.subcommand.iter().copied())
                .collect::<Vec<_>>()
                .join(" ")
        };
        assert_eq!(line(&CURSOR), "agent acp");
        assert_eq!(line(&QWEN), "qwen --acp");
        assert_eq!(line(&MINIMAX), "mcode acp");
        assert_eq!(line(&GROK), "grok agent stdio");
        assert_eq!(line(&KIRO), "kiro-cli acp");
        assert_eq!(line(&KIMI), "kimi acp");
        assert_eq!(line(&CLINE), "cline --acp");
        assert_eq!(line(&PI), "pi-acp");
    }

    #[test]
    fn access_levels_pick_the_closest_offered_mode() {
        let offered = |ids: &[&str]| ids.iter().map(|id| id.to_string()).collect::<Vec<_>>();
        let claude_like = offered(&["default", "acceptEdits", "plan", "bypassPermissions"]);
        assert_eq!(
            pick_mode(&claude_like, modes(Access::Full)).as_deref(),
            Some("bypassPermissions")
        );
        assert_eq!(
            pick_mode(&claude_like, modes(Access::Auto)).as_deref(),
            Some("acceptEdits")
        );
        let plain = offered(&["ask", "code"]);
        assert_eq!(
            pick_mode(&plain, modes(Access::Supervised)).as_deref(),
            Some("ask")
        );
        assert_eq!(pick_mode(&plain, modes(Access::Full)), None);
    }
}
