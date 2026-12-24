use std::collections::HashMap;

use serde_json::Value;

use crate::agents::edits::{self, MAX_THINKING_CHARS};
use crate::agents::{SessionEvent, SubagentStatus, UsageWindow, str_at, tool_detail, truncate};
use crate::providers::usage;

struct Card {
    name: String,
    description: String,
    status: SubagentStatus,
}

#[derive(Default)]
pub struct ThreadMapper {
    cards: HashMap<String, Card>,
    card_by_thread: HashMap<String, String>,
    // An approval request names only the item; its diff arrived with `item/started`.
    file_changes: HashMap<String, Value>,
}

#[derive(Debug, Default, PartialEq)]
pub struct Mapped {
    pub events: Vec<SessionEvent>,
    pub turn_started: Option<String>,
    pub turn_completed: bool,
    // (child thread id, collab item id) for agents this thread spawned.
    pub spawned: Vec<(String, String)>,
}

impl ThreadMapper {
    // `parent` is set when the notification belongs to a spawned agent's thread.
    pub fn map(&mut self, method: &str, params: &Value, parent: Option<&str>) -> Mapped {
        let mut mapped = Mapped::default();
        let parent_id = parent.map(str::to_string);
        match method {
            "item/agentMessage/delta" => {
                if let Some(text) = str_at(params, "/delta") {
                    mapped.events.push(SessionEvent::TextDelta {
                        text,
                        parent_tool_use_id: parent_id,
                    });
                }
            }
            "item/started" => self.item_started(&params["item"], parent_id, &mut mapped),
            "item/completed" => self.item_completed(&params["item"], parent_id, &mut mapped),
            "thread/tokenUsage/updated" => {
                let tokens = params.pointer("/tokenUsage/last/totalTokens");
                if let Some(tokens) = tokens.and_then(Value::as_u64) {
                    mapped.events.push(SessionEvent::TurnTokens { tokens });
                }
            }
            "turn/started" if parent.is_none() => {
                mapped.turn_started = str_at(params, "/turn/id");
            }
            "turn/completed" if parent.is_none() => {
                mapped.turn_completed = true;
                let turn = &params["turn"];
                let status = turn["status"].as_str().unwrap_or("completed");
                if status == "failed" {
                    if is_usage_limit(&turn["error"]) {
                        mapped
                            .events
                            .push(SessionEvent::LimitReached { resets_at: None });
                    }
                    mapped.events.push(SessionEvent::Error {
                        message: str_at(turn, "/error/message")
                            .unwrap_or_else(|| "The Codex turn failed".into()),
                    });
                }
                mapped.events.push(SessionEvent::TurnDone {
                    ok: status == "completed",
                    stopped: status == "interrupted",
                    cost_usd: None,
                    duration_ms: turn["durationMs"].as_u64(),
                });
            }
            "error" if parent.is_none() => {
                let message = str_at(params, "/error/message").unwrap_or_default();
                let will_retry = params["willRetry"] == true;
                if !will_retry && is_usage_limit(&params["error"]) {
                    mapped
                        .events
                        .push(SessionEvent::LimitReached { resets_at: None });
                }
                mapped.events.push(if will_retry {
                    SessionEvent::Notice {
                        message: format!("{message} (retrying)"),
                    }
                } else {
                    SessionEvent::Error { message }
                });
            }
            "warning" if parent.is_none() => {
                if let Some(message) = str_at(params, "/message") {
                    mapped.events.push(SessionEvent::Notice { message });
                }
            }
            _ => {}
        }
        mapped
    }

    fn item_started(&mut self, item: &Value, parent: Option<String>, mapped: &mut Mapped) {
        let Some(id) = str_at(item, "/id") else {
            return;
        };
        let tool = |name: &str, detail: String| SessionEvent::Tool {
            id: id.clone(),
            name: name.to_string(),
            detail: truncate(&detail, 300),
            parent_tool_use_id: parent.clone(),
        };
        match item["type"].as_str() {
            Some("commandExecution") => mapped.events.push(tool("shell", command_text(item))),
            Some("fileChange") => {
                self.file_changes
                    .insert(id.clone(), item["changes"].clone());
                mapped.events.push(tool("edit", changed_paths(item)));
                let edits = edits::from_codex(&item["changes"]);
                if !edits.is_empty() {
                    mapped.events.push(SessionEvent::ToolEdits {
                        id: id.clone(),
                        edits,
                    });
                }
            }
            Some("mcpToolCall") => {
                let name = format!(
                    "mcp__{}__{}",
                    str_at(item, "/server").unwrap_or_else(|| "mcp".into()),
                    str_at(item, "/tool").unwrap_or_else(|| "tool".into())
                );
                mapped
                    .events
                    .push(tool(&name, arguments_detail(&item["arguments"])));
            }
            Some("collabAgentToolCall") if item["tool"] == "spawnAgent" => {
                self.collab(item, mapped);
            }
            _ => {}
        }
    }

    fn item_completed(&mut self, item: &Value, parent: Option<String>, mapped: &mut Mapped) {
        let Some(id) = str_at(item, "/id") else {
            return;
        };
        let status = item["status"].as_str().unwrap_or("completed");
        let failed = matches!(status, "failed" | "declined");
        let result = |output: String, is_error: bool| SessionEvent::ToolResult {
            id: id.clone(),
            output: truncate(&output, 4000),
            is_error,
        };
        match item["type"].as_str() {
            Some("agentMessage") => {
                if let Some(text) = str_at(item, "/text") {
                    mapped.events.push(SessionEvent::Text {
                        text,
                        parent_tool_use_id: parent,
                    });
                }
            }
            Some("commandExecution") => {
                let exit_error = item["exitCode"].as_i64().is_some_and(|code| code != 0);
                mapped.events.push(result(
                    str_at(item, "/aggregatedOutput").unwrap_or_default(),
                    failed || exit_error,
                ));
            }
            Some("fileChange") => {
                self.file_changes.remove(&id);
                mapped.events.push(result(status.to_string(), failed));
            }
            Some("mcpToolCall") => {
                let output = str_at(item, "/error/message").unwrap_or_else(|| mcp_text(item));
                mapped.events.push(result(output, failed));
            }
            Some("webSearch") => {
                mapped.events.push(SessionEvent::Tool {
                    id: id.clone(),
                    name: "web_search".into(),
                    detail: truncate(&str_at(item, "/query").unwrap_or_default(), 300),
                    parent_tool_use_id: parent,
                });
                mapped.events.push(result(String::new(), false));
            }
            Some("collabAgentToolCall") => self.collab(item, mapped),
            Some("reasoning") => {
                let text = reasoning_text(item);
                if !text.is_empty() {
                    mapped.events.push(SessionEvent::Thinking {
                        text: truncate(&text, MAX_THINKING_CHARS),
                        parent_tool_use_id: parent,
                    });
                }
            }
            _ => {}
        }
    }

    pub fn file_changes(&self, item_id: &str) -> Option<&Value> {
        self.file_changes.get(item_id)
    }

    fn collab(&mut self, item: &Value, mapped: &mut Mapped) {
        let Some(id) = str_at(item, "/id") else {
            return;
        };
        if item["tool"] == "spawnAgent" && !self.cards.contains_key(&id) {
            self.cards.insert(
                id.clone(),
                Card {
                    name: str_at(item, "/model").unwrap_or_else(|| "agent".into()),
                    description: truncate(&str_at(item, "/prompt").unwrap_or_default(), 300),
                    status: SubagentStatus::Running,
                },
            );
            mapped.events.push(self.card_event(&id));
        }
        if item["tool"] == "spawnAgent" {
            for thread in item["receiverThreadIds"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                if self
                    .card_by_thread
                    .insert(thread.to_string(), id.clone())
                    .is_none()
                {
                    mapped.spawned.push((thread.to_string(), id.clone()));
                }
            }
            if item["status"] == "failed" {
                self.set_status(&id, SubagentStatus::Failed, mapped);
            }
        }
        if let Some(states) = item["agentsStates"].as_object() {
            for (thread, state) in states {
                let Some(card_id) = self.card_by_thread.get(thread).cloned() else {
                    continue;
                };
                let status = match state["status"].as_str() {
                    Some("completed") => SubagentStatus::Done,
                    Some("errored" | "notFound") => SubagentStatus::Failed,
                    Some("interrupted" | "shutdown") => SubagentStatus::Stopped,
                    _ => SubagentStatus::Running,
                };
                self.set_status(&card_id, status, mapped);
            }
        }
    }

    fn set_status(&mut self, id: &str, status: SubagentStatus, mapped: &mut Mapped) {
        let Some(card) = self.cards.get_mut(id) else {
            return;
        };
        if card.status != status {
            card.status = status;
            mapped.events.push(self.card_event(id));
        }
    }

    fn card_event(&self, id: &str) -> SessionEvent {
        let card = &self.cards[id];
        SessionEvent::Subagent {
            id: id.to_string(),
            name: card.name.clone(),
            description: card.description.clone(),
            status: card.status,
        }
    }
}

// The error and the failed turn both carry it; the web view keeps one limit per turn.
fn is_usage_limit(error: &Value) -> bool {
    error["codexErrorInfo"] == "usageLimitExceeded"
}

fn command_text(item: &Value) -> String {
    str_at(item, "/commandActions/0/command")
        .or_else(|| str_at(item, "/command"))
        .unwrap_or_default()
}

fn changed_paths(item: &Value) -> String {
    item["changes"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|change| change["path"].as_str())
        .collect::<Vec<_>>()
        .join(", ")
}

fn arguments_detail(arguments: &Value) -> String {
    match arguments {
        Value::Object(_) => tool_detail(arguments),
        Value::String(text) => text.clone(),
        _ => String::new(),
    }
}

// The summary when Codex sends one; raw reasoning only from models that expose it.
fn reasoning_text(item: &Value) -> String {
    let joined = |key: &str| {
        item[key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|part| part.as_str().or(part["text"].as_str()))
            .map(str::trim)
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n")
    };
    let summary = joined("summary");
    if summary.is_empty() {
        joined("content")
    } else {
        summary
    }
}

fn mcp_text(item: &Value) -> String {
    item.pointer("/result/content")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|part| part["text"].as_str())
        .collect::<Vec<_>>()
        .join("\n")
}

// The notification carries one snapshot; `limitId` "codex" (or none) is the plan's own limit.
pub fn usage_windows(rate_limits: &Value) -> Vec<UsageWindow> {
    let is_main = rate_limits["limitId"]
        .as_str()
        .is_none_or(|id| id == "codex");
    let mut windows = usage::codex_snapshot_windows(rate_limits, is_main);
    usage::sort_windows(&mut windows);
    windows
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::usage::WindowKind;
    use serde_json::json;

    fn map(mapper: &mut ThreadMapper, line: &str, parent: Option<&str>) -> Mapped {
        let value: Value = serde_json::from_str(line).unwrap();
        mapper.map(value["method"].as_str().unwrap(), &value["params"], parent)
    }

    // Lines below are real codex-cli 0.172.0 app-server notifications (long fields trimmed).
    const TURN_STARTED: &str = r#"{"method":"turn/started","params":{"threadId":"01a23ede-0467-7ca2-8beb-90e9b2595697","turn":{"id":"01a23ede-059b-7c31-af34-e99caed737a8","items":[],"itemsView":"notLoaded","status":"inProgress","error":null,"startedAt":1796351067,"completedAt":null,"durationMs":null}},"emittedAtMs":1796351067735}"#;
    const CMD_STARTED: &str = r#"{"method":"item/started","params":{"item":{"type":"commandExecution","id":"exec-b839d770-ec0f-4d99-9e1e-e13b2ef373e1","command":"/bin/zsh -lc 'cat a.txt'","cwd":"/tmp/mc-bs1/codex","processId":"54206","source":"unifiedExecStartup","status":"inProgress","commandActions":[{"type":"read","command":"cat a.txt","name":"a.txt","path":"/tmp/mc-bs1/codex/a.txt"}],"aggregatedOutput":null,"exitCode":null,"durationMs":null},"threadId":"01a23ede-0467-7ca2-8beb-90e9b2595697","turnId":"01a23ede-059b-7c31-af34-e99caed737a8"}}"#;
    const CMD_DONE: &str = r#"{"method":"item/completed","params":{"item":{"type":"commandExecution","id":"exec-b839d770-ec0f-4d99-9e1e-e13b2ef373e1","command":"/bin/zsh -lc 'cat a.txt'","status":"completed","commandActions":[{"type":"read","command":"cat a.txt"}],"aggregatedOutput":"hello\n","exitCode":0,"durationMs":0},"threadId":"01a23ede-0467-7ca2-8beb-90e9b2595697","turnId":"01a23ede-059b-7c31-af34-e99caed737a8"}}"#;
    const DELTA: &str = r#"{"method":"item/agentMessage/delta","params":{"threadId":"01a23ede-0467-7ca2-8beb-90e9b2595697","turnId":"01a23ede-059b-7c31-af34-e99caed737a8","itemId":"msg_0997902060eb7875016b122463e0f087d0ab27fb05cf9bd214","delta":" content"},"emittedAtMs":1796351075973}"#;
    const MESSAGE_DONE: &str = r#"{"method":"item/completed","params":{"item":{"type":"agentMessage","moderation":null,"id":"msg_0997902060eb7875016b122463e0f087d0ab27fb05cf9bd214","text":"The content is hello.","phase":"final_answer"},"threadId":"01a23ede-0467-7ca2-8beb-90e9b2595697","turnId":"01a23ede-059b-7c31-af34-e99caed737a8"}}"#;
    const USER_MESSAGE: &str = r#"{"method":"item/started","params":{"item":{"type":"userMessage","id":"01a23ede-0df9-7c81-a5ed-3732bcb67707","clientId":"msg-1","content":[{"type":"text","text":"Run `cat a.txt`","text_elements":[]}]},"threadId":"01a23ede-0467-7ca2-8beb-90e9b2595697","turnId":"01a23ede-059b-7c31-af34-e99caed737a8"}}"#;
    const TURN_DONE: &str = r#"{"method":"turn/completed","params":{"threadId":"01a23ede-0467-7ca2-8beb-90e9b2595697","turn":{"id":"01a23ede-059b-7c31-af34-e99caed737a8","items":[],"itemsView":"summary","status":"completed","error":null,"startedAt":1796351067,"completedAt":1796351076,"durationMs":9378}},"emittedAtMs":1796351076948}"#;
    const TURN_INTERRUPTED: &str = r#"{"method":"turn/completed","params":{"threadId":"01a23ede-0467-7ca2-8beb-90e9b2595697","turn":{"id":"01a23ede-2a9b-7a33-960d-6557bde154a8","items":[],"itemsView":"notLoaded","status":"interrupted","error":null,"startedAt":1796351077,"completedAt":1796351078,"durationMs":1109}},"emittedAtMs":1796351078135}"#;
    const RATE_LIMITS: &str = r#"{"method":"account/rateLimits/updated","params":{"rateLimits":{"limitId":"codex","limitName":null,"normalModelSlug":null,"primary":{"usedPercent":1,"windowDurationMins":43200,"resetsAt":1798213898},"secondary":null,"credits":{"hasCredits":false,"unlimited":false,"balance":null},"individualLimit":null,"spendControlReached":null,"planType":"free","rateLimitReachedType":null}},"emittedAtMs":1796351073924}"#;

    #[test]
    fn maps_reasoning_mcp_calls_and_file_change_edits() {
        let mut mapper = ThreadMapper::default();
        let reasoning = r#"{"method":"item/completed","params":{"item":{"type":"reasoning","id":"rs_1","summary":["**Planning** the change"],"content":[]},"threadId":"t","turnId":"u"}}"#;
        assert_eq!(
            map(&mut mapper, reasoning, None).events,
            vec![SessionEvent::Thinking {
                text: "**Planning** the change".into(),
                parent_tool_use_id: None
            }]
        );
        let empty = r#"{"method":"item/completed","params":{"item":{"type":"reasoning","id":"rs_2","summary":[],"content":[]},"threadId":"t","turnId":"u"}}"#;
        assert!(map(&mut mapper, empty, None).events.is_empty());
        let mcp = r#"{"method":"item/started","params":{"item":{"type":"mcpToolCall","id":"call_1","server":"sentry","tool":"search_issues","status":"inProgress","arguments":{"query":"login crash"}},"threadId":"t","turnId":"u"}}"#;
        assert_eq!(
            map(&mut mapper, mcp, None).events,
            vec![SessionEvent::Tool {
                id: "call_1".into(),
                name: "mcp__sentry__search_issues".into(),
                detail: "login crash".into(),
                parent_tool_use_id: None
            }]
        );
        let change = r#"{"method":"item/started","params":{"item":{"type":"fileChange","id":"fc_1","status":"inProgress","changes":[{"path":"/w/a.txt","kind":{"type":"update","move_path":null},"diff":"@@ -1 +1 @@\n-a\n+b\n"}]},"threadId":"t","turnId":"u"}}"#;
        let events = map(&mut mapper, change, None).events;
        assert_eq!(events.len(), 2);
        assert_eq!(
            events[1],
            SessionEvent::ToolEdits {
                id: "fc_1".into(),
                edits: vec![edits::ToolEdit {
                    path: "/w/a.txt".into(),
                    old_text: Some("a\n".into()),
                    new_text: Some("b\n".into())
                }]
            }
        );
    }

    #[test]
    fn maps_a_real_turn() {
        let mut mapper = ThreadMapper::default();
        assert_eq!(
            map(&mut mapper, TURN_STARTED, None).turn_started.as_deref(),
            Some("01a23ede-059b-7c31-af34-e99caed737a8")
        );
        assert!(map(&mut mapper, USER_MESSAGE, None).events.is_empty());
        assert_eq!(
            map(&mut mapper, CMD_STARTED, None).events,
            vec![SessionEvent::Tool {
                id: "exec-b839d770-ec0f-4d99-9e1e-e13b2ef373e1".into(),
                name: "shell".into(),
                detail: "cat a.txt".into(),
                parent_tool_use_id: None
            }]
        );
        assert_eq!(
            map(&mut mapper, CMD_DONE, None).events,
            vec![SessionEvent::ToolResult {
                id: "exec-b839d770-ec0f-4d99-9e1e-e13b2ef373e1".into(),
                output: "hello\n".into(),
                is_error: false
            }]
        );
        assert_eq!(
            map(&mut mapper, DELTA, None).events,
            vec![SessionEvent::TextDelta {
                text: " content".into(),
                parent_tool_use_id: None
            }]
        );
        assert_eq!(
            map(&mut mapper, MESSAGE_DONE, None).events,
            vec![SessionEvent::Text {
                text: "The content is hello.".into(),
                parent_tool_use_id: None
            }]
        );
        let done = map(&mut mapper, TURN_DONE, None);
        assert!(done.turn_completed);
        assert_eq!(
            done.events,
            vec![SessionEvent::TurnDone {
                ok: true,
                stopped: false,
                cost_usd: None,
                duration_ms: Some(9378)
            }]
        );
        assert_eq!(
            map(&mut mapper, TURN_INTERRUPTED, None).events,
            vec![SessionEvent::TurnDone {
                ok: false,
                stopped: true,
                cost_usd: None,
                duration_ms: Some(1109)
            }]
        );
    }

    #[test]
    fn spawned_agent_becomes_a_card_and_its_thread_is_attributed() {
        let mut mapper = ThreadMapper::default();
        let spawn = json!({
            "item": {
                "type": "collabAgentToolCall", "id": "call-1", "tool": "spawnAgent",
                "status": "completed", "prompt": "list files", "model": "gpt-6-luna",
                "senderThreadId": "parent", "receiverThreadIds": ["child"],
                "agentsStates": { "child": { "status": "running", "message": null } }
            }
        });
        let started = mapper.map("item/completed", &spawn, None);
        assert_eq!(
            started.spawned,
            vec![("child".to_string(), "call-1".to_string())]
        );
        assert_eq!(
            started.events,
            vec![SessionEvent::Subagent {
                id: "call-1".into(),
                name: "gpt-6-luna".into(),
                description: "list files".into(),
                status: SubagentStatus::Running
            }]
        );
        let child_text = mapper.map(
            "item/agentMessage/delta",
            &json!({ "delta": "hi" }),
            Some("call-1"),
        );
        assert_eq!(
            child_text.events,
            vec![SessionEvent::TextDelta {
                text: "hi".into(),
                parent_tool_use_id: Some("call-1".into())
            }]
        );
        assert!(
            !mapper
                .map(
                    "turn/completed",
                    &json!({ "turn": { "status": "completed" } }),
                    Some("call-1")
                )
                .turn_completed,
            "a child's turn never ends the parent's"
        );
        let wait = json!({
            "item": {
                "type": "collabAgentToolCall", "id": "call-2", "tool": "wait", "status": "completed",
                "receiverThreadIds": ["child"],
                "agentsStates": { "child": { "status": "completed", "message": "done" } }
            }
        });
        assert!(matches!(
            mapper.map("item/completed", &wait, None).events.as_slice(),
            [SessionEvent::Subagent {
                status: SubagentStatus::Done,
                ..
            }]
        ));
    }

    #[test]
    fn maps_real_rate_limits() {
        let value: Value = serde_json::from_str(RATE_LIMITS).unwrap();
        assert_eq!(
            usage_windows(&value["params"]["rateLimits"]),
            vec![UsageWindow {
                kind: WindowKind::Other {
                    label: "30-day".into()
                },
                used_fraction: 0.01,
                resets_at: Some(1_798_213_898_000)
            }]
        );
        let plus = json!({
            "limitId": "codex",
            "primary": { "usedPercent": 40, "windowDurationMins": 300, "resetsAt": 1 },
            "secondary": { "usedPercent": 10, "windowDurationMins": 10080, "resetsAt": 2 }
        });
        let kinds: Vec<WindowKind> = usage_windows(&plus)
            .into_iter()
            .map(|window| window.kind)
            .collect();
        assert_eq!(kinds, vec![WindowKind::FiveHour, WindowKind::Weekly]);
        let spark = json!({
            "limitId": "codex_spark", "limitName": "Spark",
            "primary": { "usedPercent": 70, "windowDurationMins": 10080, "resetsAt": 3 }
        });
        assert_eq!(
            usage_windows(&spark)[0].kind,
            WindowKind::WeeklyModel {
                label: "Spark".into()
            }
        );
    }

    // Shaped by the app-server schema's `ErrorNotification` and `TurnError` (`codexErrorInfo: "usageLimitExceeded"`).
    const LIMIT_ERROR: &str = r#"{"method":"error","params":{"error":{"message":"You've hit your usage limit. Try again later.","codexErrorInfo":"usageLimitExceeded","additionalDetails":null},"willRetry":false,"threadId":"01a23ede-0467-7ca2-8beb-90e9b2595697","turnId":"01a23ede-059b-7c31-af34-e99caed737a8"}}"#;
    const LIMIT_TURN: &str = r#"{"method":"turn/completed","params":{"threadId":"01a23ede-0467-7ca2-8beb-90e9b2595697","turn":{"id":"01a23ede-059b-7c31-af34-e99caed737a8","items":[],"status":"failed","error":{"message":"You've hit your usage limit.","codexErrorInfo":"usageLimitExceeded","additionalDetails":null},"durationMs":812}}}"#;

    #[test]
    fn a_usage_limit_error_reports_the_limit_without_a_reset() {
        let mut mapper = ThreadMapper::default();
        let events = map(&mut mapper, LIMIT_ERROR, None).events;
        assert_eq!(events[0], SessionEvent::LimitReached { resets_at: None });
        assert!(matches!(events[1], SessionEvent::Error { .. }));
        let done = map(&mut mapper, LIMIT_TURN, None);
        assert!(done.turn_completed);
        assert_eq!(
            done.events[0],
            SessionEvent::LimitReached { resets_at: None }
        );
        assert!(matches!(
            done.events[2],
            SessionEvent::TurnDone { ok: false, .. }
        ));
    }

    #[test]
    fn a_retried_or_other_error_is_no_limit() {
        let mut mapper = ThreadMapper::default();
        let retried = LIMIT_ERROR.replace(r#""willRetry":false"#, r#""willRetry":true"#);
        assert!(matches!(
            map(&mut mapper, &retried, None).events.as_slice(),
            [SessionEvent::Notice { .. }]
        ));
        let other = LIMIT_ERROR.replace("usageLimitExceeded", "contextWindowExceeded");
        assert!(matches!(
            map(&mut mapper, &other, None).events.as_slice(),
            [SessionEvent::Error { .. }]
        ));
    }
}
