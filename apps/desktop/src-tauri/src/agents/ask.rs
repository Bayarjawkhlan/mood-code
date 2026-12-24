use std::time::Duration;

use super::provider::Runtime;
use super::{AgentKind, acp_kinds};
use crate::error::{AppError, AppResult};
use crate::git::{failure, output};

const CLAUDE_CHEAP_MODEL: &str = "haiku";
// The cheapest model the Codex CLI lists ("Fast and affordable model for easier tasks").
const CODEX_CHEAP_MODEL: &str = "gpt-6-luna";
// The input can carry a prompt injection, and `--sandbox read-only` still lets shell commands read any file.
// `-c features.*` rather than `--disable`, which fails on a key an older CLI does not know.
const CODEX_TOOLS_OFF: [&str; 11] = [
    "features.shell_tool=false",
    "features.unified_exec=false",
    "features.code_mode_host=false",
    "features.multi_agent=false",
    "features.apps=false",
    "features.plugins=false",
    "features.browser_use=false",
    "features.computer_use=false",
    "features.view_image=false",
    "features.hooks=false",
    "web_search=\"disabled\"",
];

// The model name becomes a CLI argument, so it must not read as a flag.
pub fn is_safe_model(model: &str) -> bool {
    !model.is_empty()
        && !model.starts_with('-')
        && model.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '/' | '[' | ']' | '@')
        })
}

pub fn can_ask(kind: AgentKind) -> bool {
    match kind {
        AgentKind::Claude | AgentKind::Codex => true,
        AgentKind::OpenCode | AgentKind::Ollama | acp_kinds!() => false,
    }
}

pub async fn ask(
    runtime: &Runtime,
    model: Option<&str>,
    system_prompt: &str,
    input: &str,
    limit: Duration,
) -> AppResult<String> {
    // The account's own flags may add MCP servers, hooks or permissions, which a one-line question must not have.
    let runtime = &Runtime {
        launch_args: Vec::new(),
        ..runtime.clone()
    };
    let kind = runtime.kind();
    if let Some(model) = model
        && !is_safe_model(model)
    {
        return Err(AppError::msg(format!("{model} is not a valid model name")));
    }
    let cwd = tempfile::tempdir()?;
    let output_file = cwd.path().join("answer.txt");
    let (mut command, input) = match kind {
        // Only project settings load, and the cwd is an empty folder, so no CLAUDE.md reaches the model.
        AgentKind::Claude => {
            let mut command = runtime.command();
            command.args([
                "-p",
                "--model",
                model.unwrap_or(CLAUDE_CHEAP_MODEL),
                "--output-format",
                "text",
                "--max-turns",
                "1",
                "--tools",
                "",
                "--no-session-persistence",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--setting-sources",
                "project",
                "--system-prompt",
                system_prompt,
            ]);
            (command, input.to_string())
        }
        AgentKind::Codex => {
            let mut command = runtime.command_with(&["exec"]);
            command
                .args([
                    "--ephemeral",
                    "--skip-git-repo-check",
                    "--ignore-user-config",
                    "--ignore-rules",
                    "--sandbox",
                    "read-only",
                    "-m",
                    model.unwrap_or(CODEX_CHEAP_MODEL),
                    "-c",
                    "model_reasoning_effort=\"low\"",
                ])
                .args(CODEX_TOOLS_OFF.iter().flat_map(|setting| ["-c", setting]))
                .arg("-o")
                .arg(&output_file)
                .arg("-");
            (command, format!("{system_prompt}\n\n{input}"))
        }
        AgentKind::OpenCode | AgentKind::Ollama | acp_kinds!() => {
            return Err(AppError::msg("A single question needs Claude or Codex"));
        }
    };
    command.current_dir(cwd.path()).kill_on_drop(true);
    let result = output(command, Some(&input), limit).await?;
    if !result.status.success() {
        return Err(failure(&result, "The agent CLI could not answer"));
    }
    match kind {
        AgentKind::Codex => Ok(tokio::fs::read_to_string(&output_file).await?),
        _ => Ok(String::from_utf8_lossy(&result.stdout).into_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_names_cannot_become_flags() {
        assert!(is_safe_model("haiku"));
        assert!(is_safe_model("claude-haiku-4-5[1m]"));
        assert!(is_safe_model("gpt-6-luna"));
        assert!(!is_safe_model("--dangerously-skip-permissions"));
        assert!(!is_safe_model("haiku extra"));
        assert!(!is_safe_model(""));
    }
}
