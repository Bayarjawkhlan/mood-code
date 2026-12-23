use std::collections::HashMap;

use serde_json::{Value, json};

use crate::agents::approval::{Ask, Replies};
use crate::agents::codex::rpc;
use crate::agents::edits::{self, MAX_THINKING_CHARS};
use crate::agents::{
    ApprovalKind, Catalog, CatalogCommand, CatalogModel, SessionEvent, str_at, tool_detail,
    truncate,
};

#[derive(Default)]
struct ToolState {
    finished: bool,
    edited: bool,
}

// Turns `session/update` notifications into session events. Text arrives in chunks; the full text of a stretch is
// sent as `text` when a tool call or the end of the turn closes it.
#[derive(Default)]
pub struct AcpMapper {
    text: String,
    thought: String,
    tools: HashMap<String, ToolState>,
}

impl AcpMapper {
    pub fn update(&mut self, update: &Value) -> Vec<SessionEvent> {
        match update["sessionUpdate"].as_str().unwrap_or_default() {
            "agent_message_chunk" => match content_text(&update["content"]) {
                Some(text) if !text.is_empty() => {
                    self.text.push_str(&text);
                    let mut events: Vec<SessionEvent> = self.take_thought().into_iter().collect();
                    events.push(SessionEvent::TextDelta {
                        text,
                        parent_tool_use_id: None,
                    });
                    events
                }
                _ => Vec::new(),
            },
            "agent_thought_chunk" => {
                if let Some(text) = content_text(&update["content"]) {
                    self.thought.push_str(&text);
                }
                Vec::new()
            }
            "tool_call" => {
                let mut events = self.flush();
                let id = str_at(update, "/toolCallId").unwrap_or_default();
                events.extend(self.tool_started(&id, update));
                events.extend(self.tool_finished(&id, update));
                events
            }
            "tool_call_update" => {
                let id = str_at(update, "/toolCallId").unwrap_or_default();
                let mut events = Vec::new();
                if !self.tools.contains_key(&id) {
                    events.extend(self.flush());
                    events.extend(self.tool_started(&id, update));
                }
                events.extend(self.tool_finished(&id, update));
                events
            }
            _ => Vec::new(),
        }
    }

    pub fn flush(&mut self) -> Vec<SessionEvent> {
        let mut events: Vec<SessionEvent> = self.take_thought().into_iter().collect();
        if !self.text.is_empty() {
            events.push(SessionEvent::Text {
                text: std::mem::take(&mut self.text),
                parent_tool_use_id: None,
            });
        }
        events
    }

    fn take_thought(&mut self) -> Option<SessionEvent> {
        let thought = std::mem::take(&mut self.thought);
        let text = thought.trim();
        (!text.is_empty()).then(|| SessionEvent::Thinking {
            text: truncate(text, MAX_THINKING_CHARS),
            parent_tool_use_id: None,
        })
    }

    fn tool_started(&mut self, id: &str, update: &Value) -> Vec<SessionEvent> {
        let mut events = vec![SessionEvent::Tool {
            id: id.to_string(),
            name: tool_name(update),
            detail: tool_call_detail(update),
            parent_tool_use_id: None,
        }];
        let edits = edits::from_acp(update);
        let edited = !edits.is_empty();
        if edited {
            events.push(SessionEvent::ToolEdits {
                id: id.to_string(),
                edits,
            });
        }
        self.tools.insert(
            id.to_string(),
            ToolState {
                finished: false,
                edited,
            },
        );
        events
    }

    fn tool_finished(&mut self, id: &str, update: &Value) -> Vec<SessionEvent> {
        let status = update["status"].as_str().unwrap_or_default();
        if !matches!(status, "completed" | "failed") {
            return Vec::new();
        }
        let Some(state) = self.tools.get_mut(id).filter(|state| !state.finished) else {
            return Vec::new();
        };
        state.finished = true;
        let mut events = Vec::new();
        let edits = edits::from_acp(update);
        if !state.edited && !edits.is_empty() {
            state.edited = true;
            events.push(SessionEvent::ToolEdits {
                id: id.to_string(),
                edits,
            });
        }
        events.push(SessionEvent::ToolResult {
            id: id.to_string(),
            output: tool_output(update),
            is_error: status == "failed",
        });
        events
    }
}

fn content_text(content: &Value) -> Option<String> {
    match content["type"].as_str()? {
        "text" => content["text"].as_str().map(str::to_string),
        "resource_link" => content["uri"].as_str().map(str::to_string),
        _ => None,
    }
}

fn tool_name(update: &Value) -> String {
    let kind = update["kind"].as_str().unwrap_or("other");
    let name = match kind {
        "read" => "Read",
        "edit" => "Edit",
        "delete" => "Delete",
        "move" => "Move",
        "search" => "Search",
        "execute" => "Run",
        "think" => "Think",
        "fetch" => "Fetch",
        "switch_mode" => "Mode",
        _ => "Tool",
    };
    name.to_string()
}

fn tool_call_detail(update: &Value) -> String {
    if let Some(title) = update["title"].as_str().filter(|title| !title.is_empty()) {
        return truncate(title, 300);
    }
    if let Some(path) = str_at(update, "/locations/0/path") {
        return path;
    }
    match update.get("rawInput") {
        Some(input) if input.is_object() => tool_detail(input),
        _ => String::new(),
    }
}

fn tool_output(update: &Value) -> String {
    let parts: Vec<String> = update["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|item| match item["type"].as_str()? {
            "content" => content_text(&item["content"]),
            "diff" => item["path"].as_str().map(str::to_string),
            "terminal" => item["terminalId"]
                .as_str()
                .map(|id| format!("terminal {id}")),
            _ => None,
        })
        .collect();
    if !parts.is_empty() {
        return truncate(&parts.join("\n"), 4000);
    }
    match update.get("rawOutput") {
        Some(Value::String(text)) => truncate(text, 4000),
        Some(output) if !output.is_null() => truncate(&output.to_string(), 4000),
        _ => String::new(),
    }
}

fn approval_kind(tool_call: &Value) -> ApprovalKind {
    match tool_call["kind"].as_str().unwrap_or_default() {
        "execute" => ApprovalKind::Command,
        "edit" | "delete" | "move" => ApprovalKind::FileChange,
        _ => ApprovalKind::Tool,
    }
}

fn approval_detail(tool_call: &Value) -> String {
    let diffs: Vec<String> = tool_call["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|item| item["type"] == "diff")
        .map(|item| {
            let path = item["path"].as_str().unwrap_or_default();
            let lines = item["newText"]
                .as_str()
                .unwrap_or_default()
                .lines()
                .take(40)
                .map(|line| format!("+{}", truncate(line, 300)));
            std::iter::once(path.to_string())
                .chain(lines)
                .collect::<Vec<_>>()
                .join("\n")
        })
        .collect();
    if !diffs.is_empty() {
        return diffs.join("\n");
    }
    match tool_call.get("rawInput") {
        Some(input) if input.is_object() => {
            let detail = tool_detail(input);
            if detail.is_empty() {
                tool_call_detail(tool_call)
            } else {
                detail
            }
        }
        _ => tool_call_detail(tool_call),
    }
}

fn option_with(options: &[Value], kinds: &[&str]) -> Option<String> {
    kinds.iter().find_map(|kind| {
        options
            .iter()
            .find(|option| option["kind"] == *kind)
            .and_then(|option| option["optionId"].as_str())
            .map(str::to_string)
    })
}

// Agents can offer both a session grant and a saved one under `allow_always`; a saved grant is never picked.
fn session_option(options: &[Value]) -> Option<String> {
    let text = |option: &Value| {
        format!(
            "{} {}",
            option["optionId"].as_str().unwrap_or_default(),
            option["name"].as_str().unwrap_or_default()
        )
        .to_lowercase()
    };
    let always: Vec<&Value> = options
        .iter()
        .filter(|option| option["kind"] == "allow_always")
        .collect();
    let persists = |option: &&Value| {
        let text = text(option);
        ["save", "future", "permanent", "forever", "settings"]
            .iter()
            .any(|word| text.contains(word))
    };
    always
        .iter()
        .find(|option| text(option).contains("session") && !persists(option))
        .or_else(|| always.iter().find(|option| !persists(option)))
        .and_then(|option| option["optionId"].as_str())
        .map(str::to_string)
}

fn selected(id: &Value, option: Option<String>) -> String {
    match option {
        Some(option_id) => rpc::response(
            id,
            json!({ "outcome": { "outcome": "selected", "optionId": option_id } }),
        ),
        None => rpc::response(id, json!({ "outcome": { "outcome": "cancelled" } })),
    }
}

// The answers to `session/request_permission`, picked from the options the agent offered.
pub fn permission(request_id: &str, id: &Value, params: &Value) -> (Ask, Replies) {
    let options: Vec<Value> = params["options"].as_array().cloned().unwrap_or_default();
    let tool_call = &params["toolCall"];
    let once = option_with(&options, &["allow_once"]).or_else(|| session_option(&options));
    let ask = Ask {
        request_id: request_id.to_string(),
        kind: approval_kind(tool_call),
        tool: tool_call["title"]
            .as_str()
            .map(|title| truncate(title, 120))
            .unwrap_or_else(|| tool_name(tool_call)),
        detail: approval_detail(tool_call),
    };
    let replies = Replies {
        once: selected(id, once.clone()),
        session: selected(id, session_option(&options).or(once)),
        deny: selected(id, option_with(&options, &["reject_once", "reject_always"])),
        reason_at: None,
    };
    (ask, replies)
}

pub fn allows_once(params: &Value) -> bool {
    let options: Vec<Value> = params["options"].as_array().cloned().unwrap_or_default();
    option_with(&options, &["allow_once"]).is_some()
}

pub fn cancelled_permission(id: &Value) -> String {
    selected(id, None)
}

fn normalize(id: &str) -> String {
    id.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

// The first of `wanted` the session offers, matched loosely (`auto_edit` = `autoEdit`).
pub fn pick_mode(available: &[String], wanted: &[&str]) -> Option<String> {
    wanted.iter().find_map(|want| {
        available
            .iter()
            .find(|mode| normalize(mode) == normalize(want))
            .cloned()
    })
}

pub fn modes(result: &Value) -> (Vec<String>, Option<String>) {
    let available = result
        .pointer("/modes/availableModes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|mode| mode["id"].as_str().map(str::to_string))
        .collect();
    (available, str_at(result, "/modes/currentModeId"))
}

pub fn model_option_id(result: &Value) -> Option<String> {
    config_option(result, "model")
        .and_then(|option| option["id"].as_str())
        .map(str::to_string)
}

fn config_option<'a>(result: &'a Value, category: &str) -> Option<&'a Value> {
    result["configOptions"]
        .as_array()?
        .iter()
        .find(|option| option["category"] == category)
}

fn option_values(option: Option<&Value>) -> Vec<(String, String, String)> {
    option
        .and_then(|option| option["options"].as_array())
        .into_iter()
        .flatten()
        .filter_map(|choice| {
            let value = choice["value"].as_str()?.to_string();
            let name = choice["name"].as_str().unwrap_or(&value).to_string();
            let description = choice["description"]
                .as_str()
                .unwrap_or_default()
                .to_string();
            Some((value, name, description))
        })
        .collect()
}

// Models from the session's config options, or the older `models` field some agents still send.
pub fn catalog(result: &Value, commands: &[Value]) -> Catalog {
    let efforts: Vec<String> = option_values(config_option(result, "thought_level"))
        .into_iter()
        .map(|(value, _, _)| value)
        .collect();
    let default_effort = config_option(result, "thought_level")
        .and_then(|option| option["currentValue"].as_str())
        .map(str::to_string);
    let model = |(id, display_name, description): (String, String, String)| CatalogModel {
        id,
        display_name,
        description,
        efforts: efforts.clone(),
        default_effort: default_effort.clone(),
        supports_fast: false,
    };
    let mut models: Vec<CatalogModel> = option_values(config_option(result, "model"))
        .into_iter()
        .map(model)
        .collect();
    if models.is_empty() {
        models = result
            .pointer("/models/availableModels")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|entry| {
                let id = entry["modelId"].as_str()?.to_string();
                let name = entry["name"].as_str().unwrap_or(&id).to_string();
                let description = entry["description"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string();
                Some(model((id, name, description)))
            })
            .collect();
    }
    Catalog {
        models,
        commands: commands
            .iter()
            .filter_map(|command| {
                Some(CatalogCommand {
                    name: command["name"].as_str()?.to_string(),
                    description: truncate(command["description"].as_str().unwrap_or_default(), 300),
                    argument_hint: str_at(command, "/input/hint").unwrap_or_default(),
                })
            })
            .collect(),
        account: None,
        fast_unavailable: None,
    }
}

pub fn is_auth_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("auth") || lower.contains("credential") || lower.contains("login")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_of(events: &[SessionEvent]) -> Vec<String> {
        events
            .iter()
            .map(|event| match event {
                SessionEvent::TextDelta { text, .. } => format!("delta:{text}"),
                SessionEvent::Text { text, .. } => format!("text:{text}"),
                SessionEvent::Tool {
                    id, name, detail, ..
                } => format!("tool:{id}:{name}:{detail}"),
                SessionEvent::ToolResult {
                    id,
                    output,
                    is_error,
                } => format!("result:{id}:{output}:{is_error}"),
                other => format!("{other:?}"),
            })
            .collect()
    }

    #[test]
    fn maps_real_muse_chunks_and_flushes_text_at_the_end() {
        // Captured from Muse Code 1.4.25 `muse acp --provider echo`.
        let line: Value = serde_json::from_str(r#"{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"01a24c7f-feee-7a21-978f-8d76e4bfa225","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"echo: hello there"},"messageId":"11ebc3bd-a919-4cce-b032-1ffa0da1b19e"}}}"#).unwrap();
        let usage: Value = serde_json::from_str(r#"{"sessionUpdate":"usage_update","used":0,"size":0,"_meta":{"dev.muse":{"contextSizeUnknown":true}}}"#).unwrap();
        let mut mapper = AcpMapper::default();
        assert_eq!(
            text_of(&mapper.update(&line["params"]["update"])),
            ["delta:echo: hello there"]
        );
        assert!(mapper.update(&usage).is_empty());
        assert_eq!(text_of(&mapper.flush()), ["text:echo: hello there"]);
        assert!(mapper.flush().is_empty());
    }

    #[test]
    fn thought_chunks_become_one_thinking_item_before_the_reply() {
        let mut mapper = AcpMapper::default();
        assert!(mapper.update(&json!({ "sessionUpdate": "agent_thought_chunk", "content": { "type": "text", "text": "Checking " } })).is_empty());
        mapper.update(&json!({ "sessionUpdate": "agent_thought_chunk", "content": { "type": "text", "text": "the file" } }));
        assert_eq!(
            text_of(&mapper.update(&json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "Done" } }))),
            ["Thinking { text: \"Checking the file\", parent_tool_use_id: None }", "delta:Done"]
        );
        assert_eq!(text_of(&mapper.flush()), ["text:Done"]);
    }

    #[test]
    fn a_diff_reported_with_the_result_is_sent_once() {
        let mut mapper = AcpMapper::default();
        mapper.update(&json!({ "sessionUpdate": "tool_call", "toolCallId": "e1", "title": "Edit a.py", "kind": "edit", "status": "pending" }));
        let done = mapper.update(&json!({
            "sessionUpdate": "tool_call_update", "toolCallId": "e1", "status": "completed",
            "content": [{ "type": "diff", "path": "/w/a.py", "oldText": "a", "newText": "b" }]
        }));
        assert!(
            matches!(&done[0], SessionEvent::ToolEdits { id, edits } if id == "e1" && edits.len() == 1)
        );
        assert!(matches!(&done[1], SessionEvent::ToolResult { .. }));
    }

    #[test]
    fn tool_calls_close_the_text_and_report_their_result_once() {
        let mut mapper = AcpMapper::default();
        mapper.update(&json!({ "sessionUpdate": "agent_message_chunk", "content": { "type": "text", "text": "Running" } }));
        let started = mapper.update(&json!({
            "sessionUpdate": "tool_call", "toolCallId": "t1", "title": "ls -la", "kind": "execute",
            "status": "pending", "rawInput": { "command": "ls -la" }
        }));
        assert_eq!(text_of(&started), ["text:Running", "tool:t1:Run:ls -la"]);
        let done = json!({
            "sessionUpdate": "tool_call_update", "toolCallId": "t1", "status": "completed",
            "content": [{ "type": "content", "content": { "type": "text", "text": "a.txt" } }]
        });
        assert_eq!(text_of(&mapper.update(&done)), ["result:t1:a.txt:false"]);
        assert!(mapper.update(&done).is_empty());
        let orphan = mapper.update(&json!({
            "sessionUpdate": "tool_call_update", "toolCallId": "t2", "status": "failed", "kind": "edit",
            "locations": [{ "path": "/w/a.rs" }], "rawOutput": "denied"
        }));
        assert_eq!(
            text_of(&orphan),
            ["tool:t2:Edit:/w/a.rs", "result:t2:denied:true"]
        );
    }

    #[test]
    fn permission_answers_use_the_offered_option_ids() {
        let params = json!({
            "sessionId": "s1",
            "toolCall": { "toolCallId": "t1", "title": "Write a.txt", "kind": "edit",
                "content": [{ "type": "diff", "path": "/w/a.txt", "oldText": null, "newText": "hello" }] },
            "options": [
                { "optionId": "yes", "name": "Allow", "kind": "allow_once" },
                { "optionId": "always", "name": "Always", "kind": "allow_always" },
                { "optionId": "no", "name": "Reject", "kind": "reject_once" }
            ]
        });
        let (ask, replies) = permission("acp-1", &json!(9), &params);
        assert_eq!(ask.kind, ApprovalKind::FileChange);
        assert_eq!(ask.tool, "Write a.txt");
        assert_eq!(ask.detail, "/w/a.txt\n+hello");
        let answer = |line: &str| serde_json::from_str::<Value>(line).unwrap();
        assert_eq!(
            answer(&replies.once)["result"]["outcome"]["optionId"],
            "yes"
        );
        assert_eq!(
            answer(&replies.session)["result"]["outcome"]["optionId"],
            "always"
        );
        assert_eq!(answer(&replies.deny)["result"]["outcome"]["optionId"], "no");
        assert_eq!(answer(&replies.deny)["id"], 9);

        let only_once = json!({ "toolCall": { "kind": "execute", "rawInput": { "command": "rm x" } },
            "options": [{ "optionId": "ok", "kind": "allow_once" }] });
        let (ask, replies) = permission("acp-2", &json!(3), &only_once);
        assert_eq!(ask.kind, ApprovalKind::Command);
        assert_eq!(ask.detail, "rm x");
        assert_eq!(
            answer(&replies.session)["result"]["outcome"]["optionId"],
            "ok"
        );
        assert_eq!(
            answer(&replies.deny)["result"]["outcome"]["outcome"],
            "cancelled"
        );

        let saved_first = json!({ "toolCall": { "kind": "execute" }, "options": [
            { "optionId": "proceed_always_and_save", "name": "Allow for all future sessions", "kind": "allow_always" },
            { "optionId": "proceed_always", "name": "Always allow ls", "kind": "allow_always" },
            { "optionId": "proceed_once", "name": "Allow", "kind": "allow_once" }] });
        let (_, replies) = permission("acp-3", &json!(4), &saved_first);
        assert_eq!(
            answer(&replies.session)["result"]["outcome"]["optionId"],
            "proceed_always"
        );
        let only_saved = json!({ "toolCall": { "kind": "execute" }, "options": [
            { "optionId": "save", "name": "Allow and save", "kind": "allow_always" },
            { "optionId": "once", "name": "Allow", "kind": "allow_once" }] });
        let (_, replies) = permission("acp-4", &json!(5), &only_saved);
        assert_eq!(
            answer(&replies.session)["result"]["outcome"]["optionId"],
            "once"
        );
    }

    #[test]
    fn modes_match_loosely_in_preference_order() {
        // Muse Code 1.4.25 offers these; Gemini CLI uses `default`, `autoEdit` and `yolo`.
        let result: Value = serde_json::from_str(r#"{"sessionId":"01a24c80","modes":{"currentModeId":"onRequest","availableModes":[{"id":"allowAll","name":"Allow all"},{"id":"promptUnmatched","name":"Ask before unmatched actions"},{"id":"onRequest","name":"Ask on request"},{"id":"denyUnmatched","name":"Deny unmatched actions"}]}}"#).unwrap();
        let (available, current) = modes(&result);
        assert_eq!(current.as_deref(), Some("onRequest"));
        assert_eq!(
            pick_mode(&available, &["promptUnmatched"]).as_deref(),
            Some("promptUnmatched")
        );
        let gemini = vec!["default".to_string(), "autoEdit".into(), "yolo".into()];
        assert_eq!(
            pick_mode(&gemini, &["auto_edit", "default"]).as_deref(),
            Some("autoEdit")
        );
        assert_eq!(pick_mode(&gemini, &["plan"]), None);
    }

    #[test]
    fn catalogs_read_config_options_or_legacy_models() {
        let result = json!({
            "configOptions": [
                { "id": "model", "category": "model", "type": "select", "currentValue": "a",
                  "options": [{ "value": "a", "name": "Model A" }, { "value": "b", "name": "Model B", "description": "fast" }] },
                { "id": "effort", "category": "thought_level", "type": "select", "currentValue": "high",
                  "options": [{ "value": "low", "name": "Low" }, { "value": "high", "name": "High" }] }
            ]
        });
        let commands = [json!({ "name": "compact", "description": "Compact the context" })];
        let catalog = catalog(&result, &commands);
        assert_eq!(catalog.models.len(), 2);
        assert_eq!(catalog.models[1].description, "fast");
        assert_eq!(catalog.models[0].efforts, ["low", "high"]);
        assert_eq!(catalog.models[0].default_effort.as_deref(), Some("high"));
        assert_eq!(catalog.commands[0].name, "compact");

        let legacy = json!({ "models": { "currentModelId": "gemini-x", "availableModels": [{ "modelId": "gemini-x", "name": "Gemini X" }] } });
        assert_eq!(catalog_ids(&legacy), ["gemini-x"]);
        assert!(catalog_ids(&json!({})).is_empty());
    }

    fn catalog_ids(result: &Value) -> Vec<String> {
        catalog(result, &[])
            .models
            .into_iter()
            .map(|model| model.id)
            .collect()
    }
}
