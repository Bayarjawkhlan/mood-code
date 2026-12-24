use std::path::{Path, PathBuf};
use std::time::Duration;

use super::provider::{Capabilities, Profile, Provider, Runtime, shell_quote};
use super::{Access, AgentKind, CatalogModel, SessionOptions};

pub struct Kind;

pub const EFFORTS: [&str; 8] = [
    "none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra",
];

impl Provider for Kind {
    fn kind(&self) -> AgentKind {
        AgentKind::Muse
    }

    fn label(&self) -> &'static str {
        "Muse Code"
    }

    fn program(&self) -> &'static str {
        "muse"
    }

    fn subcommand(&self) -> &'static [&'static str] {
        &["acp"]
    }

    fn capabilities(&self) -> Capabilities {
        Capabilities {
            fork: false,
            rewind: false,
            side_question: false,
            images: true,
            effort: true,
            fast: false,
            ultracode: false,
            move_session: false,
            usage: false,
            allow_for_session: true,
            limits_reads: false,
        }
    }

    fn install_hint(&self) -> &'static str {
        "Install Muse Code from Meta, then run `muse login`"
    }

    // Muse keeps its settings and `auth.json` in `$XDG_CONFIG_HOME/muse`; the folder here is that XDG root.
    fn default_config_dir(&self, home: &Path) -> PathBuf {
        home.join(".config")
    }

    fn config_env(&self, dir: &str) -> Vec<(&'static str, String)> {
        vec![("XDG_CONFIG_HOME", dir.to_string())]
    }

    fn sign_in_command(&self, config_dir: Option<&str>) -> String {
        match config_dir {
            None => "muse login".into(),
            Some(dir) => format!("XDG_CONFIG_HOME={} muse login", shell_quote(dir)),
        }
    }

    fn profile(&self, config_dir: Option<&str>, env: &[(String, String)]) -> Profile {
        let root = match config_dir {
            Some(dir) => Some(PathBuf::from(dir)),
            None => std::env::var_os("XDG_CONFIG_HOME")
                .filter(|dir| !dir.is_empty())
                .map(PathBuf::from)
                .or_else(|| {
                    crate::providers::accounts::home().map(|home| self.default_config_dir(&home))
                }),
        };
        let account = root.is_some_and(|root| root.join("muse/auth.json").is_file());
        let api_key = env.iter().any(|(key, _)| key == "META_API_KEY")
            || std::env::var_os("META_API_KEY").is_some();
        Profile {
            email: None,
            plan: if account {
                Some("Meta account".into())
            } else if api_key {
                Some("API key".into())
            } else {
                None
            },
            signed_in: account || api_key,
        }
    }
}

// `muse acp` takes the model and sandbox posture per process and the effort only as a `-c` setting.
pub fn launch_flags(options: &SessionOptions) -> Vec<String> {
    let mut flags = Vec::new();
    if let Some(model) = &options.model {
        flags.extend(["--model".to_string(), model.clone()]);
    }
    if let Some(effort) = options
        .effort
        .as_deref()
        .filter(|effort| EFFORTS.contains(effort))
    {
        flags.extend(["-c".to_string(), format!("reasoning_effort=\"{effort}\"")]);
    }
    if options.access == Access::Full {
        flags.push("--disable-sandbox".into());
    }
    flags
}

// Muse's ACP session modes (1.4.25): allowAll, promptUnmatched, onRequest, denyUnmatched.
pub fn modes(access: Access) -> &'static [&'static str] {
    match access {
        Access::Supervised => &["promptUnmatched", "onRequest"],
        Access::AutoEdits | Access::Auto => &["onRequest"],
        Access::Full => &["allowAll"],
    }
}

pub fn parse_model_list(output: &str) -> Vec<CatalogModel> {
    output
        .lines()
        .map(str::trim)
        .filter(|line| {
            !line.is_empty()
                && !line.starts_with("muse:")
                && !line.contains(' ')
                && !line.starts_with('-')
        })
        .map(|id| CatalogModel {
            id: id.to_string(),
            display_name: id.to_string(),
            description: String::new(),
            efforts: EFFORTS.iter().map(|effort| effort.to_string()).collect(),
            default_effort: None,
            supports_fast: false,
        })
        .collect()
}

pub async fn listed_models(runtime: &Runtime) -> Vec<CatalogModel> {
    let mut command = runtime.command_with(&["exec"]);
    command.arg("--list-models").kill_on_drop(true);
    match crate::git::output(command, None, Duration::from_secs(30)).await {
        Ok(output) if output.status.success() => {
            parse_model_list(&String::from_utf8_lossy(&output.stdout))
        }
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launch_flags_carry_model_effort_and_sandbox() {
        assert!(launch_flags(&SessionOptions::default()).is_empty());
        let flags = launch_flags(&SessionOptions {
            model: Some("muse-spark-1.3".into()),
            effort: Some("low".into()),
            access: Access::Full,
            ..SessionOptions::default()
        });
        assert_eq!(
            flags,
            [
                "--model",
                "muse-spark-1.3",
                "-c",
                "reasoning_effort=\"low\"",
                "--disable-sandbox"
            ]
        );
        let unknown_effort = launch_flags(&SessionOptions {
            effort: Some("--yolo".into()),
            ..SessionOptions::default()
        });
        assert!(unknown_effort.is_empty());
    }

    #[test]
    fn model_lists_skip_diagnostics() {
        // `muse exec --list-models` prints this line on stderr-like stdout when session logging is off.
        let models = parse_model_list(
            "muse: local session messaging disabled: session logging is required\nmuse-spark-1.3\n\n",
        );
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].id, "muse-spark-1.3");
    }

    #[test]
    fn signed_in_with_an_auth_file_in_the_config_root() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        assert_eq!(
            Kind.profile(Some(root), &[]).signed_in,
            std::env::var_os("META_API_KEY").is_some()
        );
        std::fs::create_dir_all(dir.path().join("muse")).unwrap();
        std::fs::write(dir.path().join("muse/auth.json"), "{}").unwrap();
        assert!(Kind.profile(Some(root), &[]).signed_in);
        assert!(Kind.profile(Some(root), &[]).plan.is_some());
    }
}
