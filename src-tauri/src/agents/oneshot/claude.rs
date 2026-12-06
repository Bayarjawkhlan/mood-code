use serde_json::Value;
use tokio::process::Command;

use super::{Access, Adapter, AgentEvent, RunRequest, truncate};

pub struct Claude;

impl Adapter for Claude {
    fn command(&self, request: &RunRequest) -> Command {
        let mut command = Command::new("claude");
        command.args([
            "-p",
            "--output-format",
            "stream-json",
            "--verbose",
            "--permission-mode",
        ]);
        command.arg(match request.access {
            Access::Supervised => "plan",
            Access::AutoEdits | Access::Auto => "acceptEdits",
            Access::Full => "bypassPermissions",
        });
        if let Some(id) = &request.resume_id {
            command.arg(format!("--resume={id}"));
        }
        if let Some(model) = &request.model {
            command.args(["--model", model]);
        }
        command
    }

    fn parse_line(&mut self, line: &str) -> Vec<AgentEvent> {
        let Ok(value) = serde_json::from_str::<Value>(line) else {
            return Vec::new();
        };
        let str_at = |pointer: &str| {
            value
                .pointer(pointer)
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string()
        };
        match value["type"].as_str() {
            Some("system") if value["subtype"] == "init" => {
                vec![AgentEvent::Started {
                    session_id: str_at("/session_id"),
                }]
            }
            Some("assistant") => content(&value).iter().filter_map(assistant_block).collect(),
            Some("user") => content(&value)
                .iter()
                .filter(|block| block["type"] == "tool_result")
                .map(|block| AgentEvent::ToolResult {
                    output: truncate(&tool_result_text(&block["content"]), 4000),
                    is_error: block["is_error"].as_bool().unwrap_or(false),
                })
                .collect(),
            Some("result") => {
                let is_error = value["is_error"].as_bool().unwrap_or(false);
                let mut events = Vec::new();
                if is_error {
                    events.push(AgentEvent::Error {
                        message: str_at("/result"),
                    });
                }
                events.push(AgentEvent::Done {
                    ok: !is_error,
                    cost_usd: value["total_cost_usd"].as_f64(),
                });
                events
            }
            _ => Vec::new(),
        }
    }
}

fn content(value: &Value) -> Vec<Value> {
    value
        .pointer("/message/content")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
}

fn assistant_block(block: &Value) -> Option<AgentEvent> {
    match block["type"].as_str()? {
        "text" => Some(AgentEvent::Text {
            text: block["text"].as_str()?.to_string(),
        }),
        "tool_use" => Some(AgentEvent::Tool {
            name: block["name"].as_str().unwrap_or("tool").to_string(),
            detail: tool_detail(&block["input"]),
        }),
        _ => None,
    }
}

fn tool_detail(input: &Value) -> String {
    for key in [
        "command",
        "file_path",
        "path",
        "pattern",
        "url",
        "query",
        "description",
    ] {
        if let Some(text) = input[key].as_str() {
            return truncate(text, 300);
        }
    }
    truncate(&input.to_string(), 300)
}

fn tool_result_text(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter_map(|part| part["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_init_text_tool_and_result() {
        let mut claude = Claude;
        assert_eq!(
            claude.parse_line(r#"{"type":"system","subtype":"init","session_id":"abc"}"#),
            vec![AgentEvent::Started {
                session_id: "abc".into()
            }]
        );
        assert_eq!(
            claude.parse_line(
                r#"{"type":"assistant","message":{"content":[{"type":"text","text":"hi"},{"type":"tool_use","name":"Bash","input":{"command":"ls"}}]}}"#
            ),
            vec![
                AgentEvent::Text { text: "hi".into() },
                AgentEvent::Tool { name: "Bash".into(), detail: "ls".into() }
            ]
        );
        assert_eq!(
            claude.parse_line(r#"{"type":"result","is_error":false,"total_cost_usd":0.5}"#),
            vec![AgentEvent::Done {
                ok: true,
                cost_usd: Some(0.5)
            }]
        );
    }
}
