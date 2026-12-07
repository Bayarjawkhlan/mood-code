use serde_json::Value;
use tokio::process::Command;

use super::{Access, Adapter, AgentEvent, RunRequest, truncate};

pub struct Codex;

impl Adapter for Codex {
    fn command(&self, request: &RunRequest) -> Command {
        let mut command = Command::new("codex");
        command.args(["exec", "--json", "--skip-git-repo-check"]);
        match request.access {
            Access::Supervised => command.args(["--sandbox", "read-only"]),
            Access::AutoEdits | Access::Auto => command.args(["--sandbox", "workspace-write"]),
            Access::Full => command.arg("--dangerously-bypass-approvals-and-sandbox"),
        };
        if let Some(model) = &request.model {
            command.args(["--model", model]);
        }
        if let Some(id) = &request.resume_id {
            command.args(["resume", id]);
        }
        // "-" makes codex read the prompt from stdin.
        command.arg("-");
        command
    }

    fn parse_line(&mut self, line: &str) -> Vec<AgentEvent> {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            return Vec::new();
        };
        let text_at = |pointer: &str| {
            value
                .pointer(pointer)
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string()
        };
        match value["type"].as_str() {
            Some("thread.started") => vec![AgentEvent::Started {
                session_id: text_at("/thread_id"),
            }],
            Some("item.completed") => completed_item(&value["item"]),
            Some("turn.completed") => vec![AgentEvent::Done {
                ok: true,
                cost_usd: None,
            }],
            Some("turn.failed") => vec![
                AgentEvent::Error {
                    message: text_at("/error/message"),
                },
                AgentEvent::Done {
                    ok: false,
                    cost_usd: None,
                },
            ],
            Some("error") => vec![AgentEvent::Error {
                message: text_at("/message"),
            }],
            _ => Vec::new(),
        }
    }
}

fn completed_item(item: &Value) -> Vec<AgentEvent> {
    let text = |key: &str| item[key].as_str().unwrap_or_default().to_string();
    match item["type"].as_str() {
        Some("agent_message") => vec![AgentEvent::Text { text: text("text") }],
        Some("command_execution") => vec![
            AgentEvent::Tool {
                name: "shell".into(),
                detail: truncate(&text("command"), 300),
            },
            AgentEvent::ToolResult {
                output: truncate(&text("aggregated_output"), 4000),
                is_error: item["exit_code"].as_i64().is_some_and(|code| code != 0),
            },
        ],
        Some("file_change") => {
            let paths = item["changes"]
                .as_array()
                .map(|changes| {
                    changes
                        .iter()
                        .filter_map(|change| change["path"].as_str())
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .unwrap_or_default();
            vec![AgentEvent::Tool {
                name: "edit".into(),
                detail: paths,
            }]
        }
        Some("mcp_tool_call") => vec![AgentEvent::Tool {
            name: text("tool"),
            detail: text("server"),
        }],
        Some("web_search") => vec![AgentEvent::Tool {
            name: "web_search".into(),
            detail: text("query"),
        }],
        Some("error") => vec![AgentEvent::Notice {
            message: text("message"),
        }],
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_thread_message_command_and_turn() {
        let mut codex = Codex;
        assert_eq!(
            codex.parse_line(r#"{"type":"thread.started","thread_id":"t1"}"#),
            vec![AgentEvent::Started {
                session_id: "t1".into()
            }]
        );
        assert_eq!(
            codex.parse_line(
                r#"{"type":"item.completed","item":{"type":"agent_message","text":"ok"}}"#
            ),
            vec![AgentEvent::Text { text: "ok".into() }]
        );
        assert_eq!(
            codex.parse_line(
                r#"{"type":"item.completed","item":{"type":"command_execution","command":"ls","aggregated_output":"a","exit_code":0}}"#
            )
            .len(),
            2
        );
        assert_eq!(
            codex.parse_line(r#"{"type":"turn.completed","usage":{}}"#),
            vec![AgentEvent::Done {
                ok: true,
                cost_usd: None
            }]
        );
    }
}
