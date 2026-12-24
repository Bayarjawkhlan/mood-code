use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Serialize;
use tokio::process::Command;

use super::{AgentKind, InstanceRef};

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    pub fork: bool,
    pub rewind: bool,
    pub side_question: bool,
    pub images: bool,
    pub effort: bool,
    pub fast: bool,
    pub ultracode: bool,
    pub move_session: bool,
    pub usage: bool,
    pub allow_for_session: bool,
    // Whether a turn for someone other than the owner can be kept from reading outside its folders without asking.
    pub limits_reads: bool,
}

pub struct Profile {
    pub email: Option<String>,
    pub plan: Option<String>,
    pub signed_in: bool,
}

// What the app knows about one kind of agent CLI, apart from driving its sessions (that is the host's dispatch on
// `Live`).
pub trait Provider: Sync {
    fn kind(&self) -> AgentKind;
    fn label(&self) -> &'static str;
    fn program(&self) -> &'static str;
    // Arguments that always follow the program, before the instance's launch arguments.
    fn subcommand(&self) -> &'static [&'static str] {
        &[]
    }
    fn capabilities(&self) -> Capabilities;
    fn install_hint(&self) -> &'static str;
    // A kind added after release starts switched off, so a CLI the user never installed stays out of the pickers.
    fn enabled_by_default(&self) -> bool {
        true
    }
    fn default_config_dir(&self, home: &Path) -> PathBuf;
    // The variables a custom config folder sets; the first one names the setting in the UI.
    fn config_env(&self, dir: &str) -> Vec<(&'static str, String)>;
    // Variables to clear for the CLI's default folder, so the app's own environment cannot redirect it.
    fn default_env_removed(&self) -> &'static [&'static str] {
        &[]
    }
    fn sign_in_command(&self, config_dir: Option<&str>) -> String;
    // None when the CLI has no non-interactive logout.
    fn sign_out_command(&self, _config_dir: Option<&str>) -> Option<String> {
        None
    }
    fn profile(&self, config_dir: Option<&str>, env: &[(String, String)]) -> Profile;
}

pub fn provider(kind: AgentKind) -> &'static dyn Provider {
    match kind {
        AgentKind::Claude => &super::claude::Kind,
        AgentKind::Codex => &super::codex::Kind,
        AgentKind::OpenCode => &super::opencode::Kind,
        AgentKind::Gemini => &super::gemini::Kind,
        AgentKind::Muse => &super::muse::Kind,
        AgentKind::Cursor => &super::acp::kinds::CURSOR,
        AgentKind::Qwen => &super::acp::kinds::QWEN,
        AgentKind::Minimax => &super::acp::kinds::MINIMAX,
        AgentKind::Grok => &super::acp::kinds::GROK,
        AgentKind::Kiro => &super::acp::kinds::KIRO,
        AgentKind::Kimi => &super::acp::kinds::KIMI,
        AgentKind::Cline => &super::acp::kinds::CLINE,
        AgentKind::Pi => &super::acp::kinds::PI,
        AgentKind::Ollama => &super::ollama::Kind,
        AgentKind::Custom => &super::acp::kinds::CustomKind,
    }
}

const HELP_TIMEOUT: Duration = Duration::from_secs(15);

// How to start one instance's CLI: the canonical ref plus what the instance adds to the plain program.
#[derive(Clone, Debug, PartialEq)]
pub struct Runtime {
    pub reference: InstanceRef,
    pub program: String,
    pub launch_args: Vec<String>,
    pub env: Vec<(String, String)>,
}

impl Runtime {
    pub fn bare(reference: &InstanceRef) -> Self {
        let env = match reference.provider {
            AgentKind::Ollama => super::ollama::claude_env(super::ollama::DEFAULT_BASE_URL),
            _ => Vec::new(),
        };
        Self {
            reference: reference.clone(),
            program: provider(reference.provider).program().to_string(),
            launch_args: Vec::new(),
            env,
        }
    }

    pub fn kind(&self) -> AgentKind {
        self.reference.provider
    }

    pub fn label(&self) -> &'static str {
        provider(self.kind()).label()
    }

    // Empty when the CLI does not answer, so a flag looked up in it counts as unknown.
    pub async fn help_text(&self) -> String {
        let mut command = self.command();
        command.arg("--help").kill_on_drop(true);
        match crate::git::output(command, None, HELP_TIMEOUT).await {
            Ok(output) => String::from_utf8_lossy(&output.stdout).into_owned(),
            Err(_) => String::new(),
        }
    }

    pub fn config_dir(&self) -> Option<&str> {
        self.reference.config_dir.as_deref()
    }

    // The program, its fixed subcommand, the instance's launch arguments, the config folder and environment.
    // Callers add their own flags after these.
    pub fn command(&self) -> Command {
        self.command_with(provider(self.kind()).subcommand())
    }

    pub fn command_with(&self, subcommand: &[&str]) -> Command {
        let kind = provider(self.kind());
        let mut command = Command::new(&self.program);
        command.args(subcommand).args(&self.launch_args);
        match self.config_dir() {
            Some(dir) => {
                for (name, value) in kind.config_env(dir) {
                    command.env(name, value);
                }
            }
            None => {
                for name in kind.default_env_removed() {
                    command.env_remove(name);
                }
            }
        }
        for (name, value) in &self.env {
            command.env(name, value);
        }
        command
    }
}

pub(crate) fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', r"'\''"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(command: &Command) -> Vec<String> {
        command
            .as_std()
            .get_args()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect()
    }

    fn env(command: &Command) -> Vec<(String, Option<String>)> {
        command
            .as_std()
            .get_envs()
            .map(|(name, value)| {
                (
                    name.to_string_lossy().into_owned(),
                    value.map(|value| value.to_string_lossy().into_owned()),
                )
            })
            .collect()
    }

    #[test]
    fn commands_put_the_subcommand_first_and_apply_the_config_folder() {
        let runtime = Runtime {
            reference: InstanceRef::new(AgentKind::OpenCode, Some("/x/oc".into())),
            program: "/opt/bin/opencode".into(),
            launch_args: vec!["--log-level".into(), "WARN".into()],
            env: vec![("OPENCODE_DISABLE_AUTOUPDATE".into(), "1".into())],
        };
        let command = runtime.command();
        assert_eq!(command.as_std().get_program(), "/opt/bin/opencode");
        assert_eq!(args(&command), ["serve", "--log-level", "WARN"]);
        let env = env(&command);
        assert!(env.contains(&("XDG_DATA_HOME".into(), Some("/x/oc/data".into()))));
        assert!(env.contains(&("OPENCODE_DISABLE_AUTOUPDATE".into(), Some("1".into()))));
    }

    #[test]
    fn the_default_folder_clears_the_config_variable() {
        let command = Runtime::bare(&InstanceRef::new(AgentKind::Codex, None)).command();
        assert_eq!(command.as_std().get_program(), "codex");
        assert_eq!(env(&command), [("CODEX_HOME".to_string(), None)]);
        let claude = Runtime::bare(&InstanceRef::new(AgentKind::Claude, Some("/c".into())));
        assert_eq!(
            env(&claude.command()),
            [("CLAUDE_CONFIG_DIR".to_string(), Some("/c".to_string()))]
        );
    }

    #[test]
    fn an_ollama_ref_without_an_instance_still_runs_against_ollama() {
        let command = Runtime::bare(&InstanceRef::new(AgentKind::Ollama, None)).command();
        assert_eq!(command.as_std().get_program(), "claude");
        let env = env(&command);
        assert!(env.contains(&(
            "ANTHROPIC_BASE_URL".to_string(),
            Some("http://localhost:11434".to_string())
        )));
        assert!(env.contains(&(
            "ANTHROPIC_AUTH_TOKEN".to_string(),
            Some("ollama".to_string())
        )));
    }

    #[test]
    fn kinds_serialize_as_lowercase_ids() {
        for kind in AgentKind::ALL {
            assert_eq!(serde_json::to_value(kind).unwrap(), kind.id());
        }
    }
}
