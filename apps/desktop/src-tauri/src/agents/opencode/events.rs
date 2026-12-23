use std::collections::{HashMap, HashSet};

use serde_json::{Value, json};

use crate::agents::approval::{AllowRule, Ask};
use crate::agents::edits::{self, MAX_THINKING_CHARS};
use crate::agents::{ApprovalKind, SessionEvent, str_at, tool_detail, truncate};

#[derive(Debug, Clone, Copy, PartialEq)]
enum PartKind {
    Text,
    Other,
    Tool { started: bool, finished: bool },
}

#[derive(Debug, PartialEq)]
pub struct Permission {
    pub ask: Ask,
    // What "Allow for this session" checks later requests against, in Claude's tool terms (`Bash` + command).
    pub rule_tool: String,
    pub rule_input: Value,
    pub remember: Option<AllowRule>,
    pub asked: Value,
}

#[derive(Debug, PartialEq)]
pub enum Out {
    Event(SessionEvent),
    Permission(Permission),
    PermissionGone(String),
    Idle,
}

// One session's view of the server's event stream. Parts of user messages are the prompt echoed back and are skipped.
#[derive(Default)]
pub struct OpenCodeMapper {
    user_messages: HashSet<String>,
    parts: HashMap<String, PartKind>,
    costed: HashSet<String>,
    cost: f64,
    error: bool,
}

impl OpenCodeMapper {
    pub fn handle(&mut self, payload: &Value) -> Vec<Out> {
        let properties = &payload["properties"];
        match payload["type"].as_str().unwrap_or_default() {
            "message.updated" => {
                self.message(&properties["info"]);
                Vec::new()
            }
            "message.part.updated" => self.part(&properties["part"]),
            "message.part.delta" => self.delta(properties),
            "permission.asked" => vec![Out::Permission(permission(properties))],
            "permission.replied" => str_at(properties, "/requestID")
                .map(Out::PermissionGone)
                .into_iter()
                .collect(),
            "session.error" => self.session_error(&properties["error"]),
            "session.idle" => vec![Out::Idle],
            _ => Vec::new(),
        }
    }

    // The cost of the turn so far and whether it failed; both reset for the next turn.
    pub fn finish_turn(&mut self) -> (Option<f64>, bool) {
        let cost = (self.cost > 0.0).then_some(self.cost);
        let failed = self.error;
        *self = Self::default();
        (cost, failed)
    }

    fn message(&mut self, info: &Value) {
        let Some(id) = info["id"].as_str() else {
            return;
        };
        match info["role"].as_str() {
            Some("user") => {
                self.user_messages.insert(id.to_string());
            }
            Some("assistant")
                if info.pointer("/time/completed").is_some()
                    && self.costed.insert(id.to_string()) =>
            {
                self.cost += info["cost"].as_f64().unwrap_or_default();
            }
            _ => {}
        }
    }

    fn part(&mut self, part: &Value) -> Vec<Out> {
        let (Some(id), Some(message)) = (part["id"].as_str(), part["messageID"].as_str()) else {
            return Vec::new();
        };
        if self.user_messages.contains(message) || part["synthetic"] == true {
            return Vec::new();
        }
        match part["type"].as_str().unwrap_or_default() {
            "text" => {
                let finished = matches!(self.parts.get(id), Some(PartKind::Other));
                self.parts.entry(id.to_string()).or_insert(PartKind::Text);
                if part.pointer("/time/end").is_none() || finished {
                    return Vec::new();
                }
                self.parts.insert(id.to_string(), PartKind::Other);
                vec![Out::Event(SessionEvent::Text {
                    text: part["text"].as_str().unwrap_or_default().to_string(),
                    parent_tool_use_id: None,
                })]
            }
            "tool" => self.tool(id, part),
            "reasoning" => {
                if part.pointer("/time/end").is_none() || self.parts.contains_key(id) {
                    return Vec::new();
                }
                self.parts.insert(id.to_string(), PartKind::Other);
                let text = part["text"].as_str().unwrap_or_default().trim();
                if text.is_empty() {
                    return Vec::new();
                }
                vec![Out::Event(SessionEvent::Thinking {
                    text: truncate(text, MAX_THINKING_CHARS),
                    parent_tool_use_id: None,
                })]
            }
            _ => {
                self.parts.insert(id.to_string(), PartKind::Other);
                Vec::new()
            }
        }
    }

    fn tool(&mut self, part_id: &str, part: &Value) -> Vec<Out> {
        let state = &part["state"];
        let status = state["status"].as_str().unwrap_or_default();
        let (mut started, mut finished) = match self.parts.get(part_id) {
            Some(PartKind::Tool { started, finished }) => (*started, *finished),
            _ => (false, false),
        };
        let id = part["callID"].as_str().unwrap_or(part_id).to_string();
        let mut out = Vec::new();
        if !started && status != "pending" {
            started = true;
            let tool = part["tool"].as_str().unwrap_or("tool");
            out.push(Out::Event(SessionEvent::Tool {
                id: id.clone(),
                name: tool_name(tool),
                detail: input_detail(&state["input"]),
                parent_tool_use_id: None,
            }));
            let edits = edits::from_input(tool, &state["input"]);
            if !edits.is_empty() {
                out.push(Out::Event(SessionEvent::ToolEdits {
                    id: id.clone(),
                    edits,
                }));
            }
        }
        if !finished && matches!(status, "completed" | "error") {
            finished = true;
            let output = match status {
                "error" => state["error"].as_str().unwrap_or("Failed"),
                _ => state["output"].as_str().unwrap_or_default(),
            };
            out.push(Out::Event(SessionEvent::ToolResult {
                id,
                output: truncate(output, 4000),
                is_error: status == "error",
            }));
        }
        self.parts
            .insert(part_id.to_string(), PartKind::Tool { started, finished });
        out
    }

    fn delta(&mut self, properties: &Value) -> Vec<Out> {
        let part = properties["partID"].as_str().unwrap_or_default();
        if properties["field"] != "text" || self.parts.get(part) != Some(&PartKind::Text) {
            return Vec::new();
        }
        match properties["delta"].as_str() {
            Some(text) if !text.is_empty() => vec![Out::Event(SessionEvent::TextDelta {
                text: text.to_string(),
                parent_tool_use_id: None,
            })],
            _ => Vec::new(),
        }
    }

    fn session_error(&mut self, error: &Value) -> Vec<Out> {
        if error["name"] == "MessageAbortedError" {
            return Vec::new();
        }
        self.error = true;
        let message = str_at(error, "/data/message")
            .or_else(|| str_at(error, "/name"))
            .unwrap_or_else(|| "OpenCode reported an error".into());
        vec![Out::Event(SessionEvent::Error { message })]
    }
}

pub fn session_of(payload: &Value) -> Option<&str> {
    let properties = &payload["properties"];
    properties["sessionID"]
        .as_str()
        .or_else(|| {
            properties
                .pointer("/info/sessionID")
                .and_then(Value::as_str)
        })
        .or_else(|| {
            properties
                .pointer("/part/sessionID")
                .and_then(Value::as_str)
        })
}

fn tool_name(tool: &str) -> String {
    let mut chars = tool.chars();
    chars
        .next()
        .map(|first| first.to_uppercase().chain(chars).collect())
        .unwrap_or_default()
}

fn input_detail(input: &Value) -> String {
    for key in [
        "command",
        "filePath",
        "path",
        "pattern",
        "url",
        "description",
    ] {
        if let Some(text) = input[key].as_str() {
            return truncate(text, 300);
        }
    }
    if input.as_object().is_some_and(|object| object.is_empty()) {
        return String::new();
    }
    tool_detail(input)
}

fn permission(properties: &Value) -> Permission {
    let name = properties["permission"].as_str().unwrap_or("tool");
    let metadata = &properties["metadata"];
    let patterns: Vec<&str> = properties["patterns"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let command = metadata["command"]
        .as_str()
        .map(str::to_string)
        .unwrap_or_else(|| patterns.join(" "));
    let kind = match name {
        "bash" => ApprovalKind::Command,
        "edit" | "write" | "patch" | "multiedit" => ApprovalKind::FileChange,
        _ => ApprovalKind::Tool,
    };
    let detail = match kind {
        ApprovalKind::Command => truncate(&command, 4000),
        ApprovalKind::FileChange => {
            let path = metadata["filepath"]
                .as_str()
                .or_else(|| metadata["filePath"].as_str())
                .map(str::to_string)
                .unwrap_or_else(|| patterns.join("\n"));
            match metadata["diff"].as_str() {
                Some(diff) => {
                    let lines: Vec<&str> = diff
                        .lines()
                        .filter(|line| {
                            (line.starts_with('+') || line.starts_with('-'))
                                && !line.starts_with("+++")
                                && !line.starts_with("---")
                        })
                        .take(40)
                        .collect();
                    truncate(&format!("{path}\n{}", lines.join("\n")), 4000)
                }
                None => path,
            }
        }
        ApprovalKind::Tool => truncate(&patterns.join("\n"), 4000),
    };
    let file_path = metadata["filepath"]
        .as_str()
        .or_else(|| metadata["filePath"].as_str());
    let paths: Vec<&str> = match file_path {
        Some(path) => vec![path],
        None => patterns.clone(),
    };
    let (rule_tool, remember) = match name {
        "bash" => {
            let prefix = properties["always"]
                .as_array()
                .filter(|always| always.len() == 1)
                .and_then(|always| always[0].as_str())
                .and_then(|pattern| pattern.strip_suffix(" *"))
                .filter(|prefix| !prefix.trim().is_empty() && !prefix.contains('*'));
            (
                "Bash".to_string(),
                Some(match prefix {
                    Some(prefix) => AllowRule::BashPrefix(prefix.to_string()),
                    None => AllowRule::BashExact(command.clone()),
                }),
            )
        }
        "edit" | "write" | "patch" | "multiedit" | "read" => {
            (name.to_string(), Some(AllowRule::Files(name.to_string())))
        }
        // One approved outside folder must not approve every other one, and a fetch rule would need the domain.
        "external_directory" | "webfetch" => (name.to_string(), None),
        other => (other.to_string(), Some(AllowRule::Tool(other.to_string()))),
    };
    Permission {
        ask: Ask {
            request_id: properties["id"].as_str().unwrap_or_default().to_string(),
            kind,
            tool: name.to_string(),
            detail,
        },
        rule_tool,
        rule_input: json!({ "command": command, "paths": paths }),
        remember,
        asked: properties.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Captured from OpenCode 1.19.6 `opencode serve` `/global/event` (the payloads), with opencode/big-pickle.
    const TURN: &[&str] = &[
        r#"{"id":"evt_24c814063001DHAVjaTeGcZ6HX","type":"message.updated","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","info":{"id":"msg_24c814060001qWJfk5XeSoZPEd","role":"user","sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","time":{"created":1796579868768},"agent":"build","model":{"providerID":"opencode","modelID":"big-pickle"}}}}"#,
        r#"{"id":"evt_24c814063002hAUYKMA6fpkhwM","type":"message.part.updated","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","part":{"type":"text","text":"Use the bash tool to run exactly: touch made.txt  . Then reply done.","messageID":"msg_24c814060001qWJfk5XeSoZPEd","sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","id":"prt_24c814062001MI1GLs7l4GB5tN"},"time":1796579868771}}"#,
        r#"{"id":"evt_24c814f9d001kgz2Z2jJmYaAw2","type":"message.part.updated","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","part":{"id":"prt_24c814f9d0011YL8lKjfq5AYmO","messageID":"msg_24c814183001XZwG3hkYl7fFVy","sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","type":"reasoning","text":"","time":{"start":1796579872669}},"time":1796579872669}}"#,
        r#"{"id":"evt_24c814f9f001kZjutEjd2fh0I5","type":"message.part.delta","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","messageID":"msg_24c814183001XZwG3hkYl7fFVy","partID":"prt_24c814f9d0011YL8lKjfq5AYmO","field":"text","delta":"The"}}"#,
        r#"{"id":"evt_24c815020001KdNx773qmMeDN5","type":"message.part.updated","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","part":{"id":"prt_24c81501f001QEXyEOCBYFhT14","messageID":"msg_24c814183001XZwG3hkYl7fFVy","sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","type":"tool","tool":"bash","callID":"call_9a198281ef984ae5b3978c2e","state":{"status":"pending","input":{},"raw":""}},"time":1796579872800}}"#,
        r#"{"id":"evt_24c8150870018jJWL4z7F6ZfZz","type":"message.part.updated","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","part":{"type":"tool","tool":"bash","callID":"call_9a198281ef984ae5b3978c2e","state":{"status":"running","input":{"command":"touch made.txt"},"time":{"start":1796579872902}},"id":"prt_24c81501f001QEXyEOCBYFhT14","sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","messageID":"msg_24c814183001XZwG3hkYl7fFVy"},"time":1796579872903}}"#,
        r#"{"id":"evt_24c8150aa002x87JC8QrOc03E4","type":"permission.asked","properties":{"id":"per_24c8150aa001jtsWvX7NL7IUHA","sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","permission":"bash","patterns":["touch made.txt"],"metadata":{"command":"touch made.txt"},"always":["touch *"],"tool":{"messageID":"msg_24c814183001XZwG3hkYl7fFVy","callID":"call_9a198281ef984ae5b3978c2e"}}}"#,
        r#"{"id":"evt_24c81b874001BPKgTkB36VtiFS","type":"permission.replied","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","requestID":"per_24c8150aa001jtsWvX7NL7IUHA","reply":"once"}}"#,
        r#"{"id":"evt_24c81b882001yHRup2h37wQ81q","type":"message.part.updated","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","part":{"type":"tool","tool":"bash","callID":"call_9a198281ef984ae5b3978c2e","state":{"status":"completed","input":{"command":"touch made.txt"},"output":"(no output)","metadata":{"output":"(no output)","exit":0,"truncated":false},"title":"touch made.txt","time":{"start":1796579872902,"end":1796579899522}},"id":"prt_24c81501f001QEXyEOCBYFhT14","sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","messageID":"msg_24c814183001XZwG3hkYl7fFVy"},"time":1796579899522}}"#,
        r#"{"id":"evt_24c81c40a001a4IeguY6YKT3o9","type":"message.part.updated","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","part":{"id":"prt_24c81c40a001MrE9TvXPiYofsh","messageID":"msg_24c81b8e7001uqipm9Pdc1dCVE","sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","type":"text","text":"","time":{"start":1796579902474}},"time":1796579902474}}"#,
        r#"{"id":"evt_24c81c40c001eiGnpOH04Lq7My","type":"message.part.delta","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","messageID":"msg_24c81b8e7001uqipm9Pdc1dCVE","partID":"prt_24c81c40a001MrE9TvXPiYofsh","field":"text","delta":"done"}}"#,
        r#"{"id":"evt_24c81c48d001V2L57hvRaYRFZy","type":"message.part.updated","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","part":{"id":"prt_24c81c40a001MrE9TvXPiYofsh","messageID":"msg_24c81b8e7001uqipm9Pdc1dCVE","sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","type":"text","text":"done","time":{"start":1796579902474,"end":1796579902605}},"time":1796579902605}}"#,
        r#"{"id":"evt_24c81c4ca001dwWvcsTdEKIAGz","type":"message.updated","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","info":{"id":"msg_24c81b8e7001uqipm9Pdc1dCVE","parentID":"msg_24c814060001qWJfk5XeSoZPEd","role":"assistant","mode":"build","agent":"build","cost":0.0125,"tokens":{"total":21523,"input":191,"output":27,"reasoning":185,"cache":{"write":0,"read":21120}},"modelID":"big-pickle","providerID":"opencode","time":{"created":1796579899623,"completed":1796579902666},"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9","finish":"stop"}}}"#,
        r#"{"id":"evt_24c81c4cb002B8R7vSWkM1hPbj","type":"session.idle","properties":{"sessionID":"ses_db37ebfd8ffeoSN7hqFumxFTL9"}}"#,
    ];

    #[test]
    fn a_finished_reasoning_part_becomes_thinking_once() {
        let mut mapper = OpenCodeMapper::default();
        let part = |end: bool| {
            let mut part = json!({ "id": "prt_r", "messageID": "msg_a", "sessionID": "s", "type": "reasoning", "text": "Look at the tests first", "time": { "start": 1 } });
            if end {
                part["time"]["end"] = json!(2);
            }
            json!({ "type": "message.part.updated", "properties": { "sessionID": "s", "part": part } })
        };
        assert!(mapper.handle(&part(false)).is_empty());
        assert_eq!(
            mapper.handle(&part(true)),
            vec![Out::Event(SessionEvent::Thinking {
                text: "Look at the tests first".into(),
                parent_tool_use_id: None
            })]
        );
        assert!(mapper.handle(&part(true)).is_empty());
    }

    #[test]
    fn maps_a_real_turn_with_a_permission() {
        let mut mapper = OpenCodeMapper::default();
        let out: Vec<Out> = TURN
            .iter()
            .flat_map(|line| {
                let payload: Value = serde_json::from_str(line).unwrap();
                assert_eq!(session_of(&payload), Some("ses_db37ebfd8ffeoSN7hqFumxFTL9"));
                mapper.handle(&payload)
            })
            .collect();
        let call = "call_9a198281ef984ae5b3978c2e".to_string();
        assert_eq!(out.len(), 7, "{out:#?}");
        assert_eq!(
            out[0],
            Out::Event(SessionEvent::Tool {
                id: call.clone(),
                name: "Bash".into(),
                detail: "touch made.txt".into(),
                parent_tool_use_id: None
            })
        );
        let Out::Permission(permission) = &out[1] else {
            panic!("{:?}", out[1]);
        };
        assert_eq!(permission.ask.request_id, "per_24c8150aa001jtsWvX7NL7IUHA");
        assert_eq!(permission.ask.kind, ApprovalKind::Command);
        assert_eq!(permission.ask.detail, "touch made.txt");
        assert_eq!(
            permission.remember,
            Some(AllowRule::BashPrefix("touch".into()))
        );
        assert!(permission.remember.as_ref().unwrap().allows(
            &permission.rule_tool,
            &permission.rule_input,
            &[]
        ));
        assert_eq!(
            out[2],
            Out::PermissionGone("per_24c8150aa001jtsWvX7NL7IUHA".into())
        );
        assert_eq!(
            out[3],
            Out::Event(SessionEvent::ToolResult {
                id: call,
                output: "(no output)".into(),
                is_error: false
            })
        );
        assert_eq!(
            out[4],
            Out::Event(SessionEvent::TextDelta {
                text: "done".into(),
                parent_tool_use_id: None
            })
        );
        assert_eq!(
            out[5],
            Out::Event(SessionEvent::Text {
                text: "done".into(),
                parent_tool_use_id: None
            })
        );
        assert_eq!(out[6], Out::Idle);
        assert_eq!(mapper.finish_turn(), (Some(0.0125), false));
        assert_eq!(mapper.finish_turn(), (None, false));
    }

    #[test]
    fn aborts_are_quiet_and_other_errors_fail_the_turn() {
        let mut mapper = OpenCodeMapper::default();
        let aborted = json!({ "type": "session.error", "properties": { "sessionID": "s", "error": { "name": "MessageAbortedError", "data": { "message": "Aborted" } } } });
        assert!(mapper.handle(&aborted).is_empty());
        let failed = json!({ "type": "session.error", "properties": { "sessionID": "s", "error": { "name": "ProviderAuthError", "data": { "message": "No API key" } } } });
        assert_eq!(
            mapper.handle(&failed),
            [Out::Event(SessionEvent::Error {
                message: "No API key".into()
            })]
        );
        assert_eq!(mapper.finish_turn(), (None, true));
    }

    #[test]
    fn a_tool_that_fails_before_running_still_shows_its_card() {
        let mut mapper = OpenCodeMapper::default();
        let part = json!({ "type": "message.part.updated", "properties": { "sessionID": "s", "part": {
            "id": "prt_1", "messageID": "msg_a", "sessionID": "s", "type": "tool", "tool": "edit", "callID": "c1",
            "state": { "status": "error", "input": { "filePath": "/w/a.rs" }, "error": "rejected" } } } });
        let out = mapper.handle(&part);
        assert_eq!(out.len(), 2);
        assert!(
            matches!(&out[0], Out::Event(SessionEvent::Tool { detail, .. }) if detail == "/w/a.rs")
        );
        assert!(matches!(
            &out[1],
            Out::Event(SessionEvent::ToolResult { is_error: true, .. })
        ));
        assert!(mapper.handle(&part).is_empty());
    }

    #[test]
    fn edit_permissions_show_the_diff() {
        let asked = json!({ "id": "per_2", "sessionID": "s", "permission": "edit", "patterns": ["a.txt"],
            "metadata": { "filepath": "/w/a.txt", "diff": "Index: /w/a.txt\n--- /w/a.txt\n+++ /w/a.txt\n@@ -1 +1,2 @@\n hello\n+world\n" },
            "always": ["*"] });
        let permission = permission(&asked);
        assert_eq!(permission.ask.kind, ApprovalKind::FileChange);
        assert_eq!(permission.ask.detail, "/w/a.txt\n+world");
        assert_eq!(permission.remember, Some(AllowRule::Files("edit".into())));
        assert_eq!(permission.rule_input["paths"], json!(["/w/a.txt"]));
        let outside = json!({ "id": "per_3", "sessionID": "s", "permission": "external_directory",
            "patterns": ["/etc/*"], "metadata": {}, "always": ["/etc/*"] });
        assert_eq!(permission_of(&outside), None);
    }

    fn permission_of(asked: &Value) -> Option<AllowRule> {
        permission(asked).remember
    }
}
