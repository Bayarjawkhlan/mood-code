use std::collections::{HashMap, HashSet};

use serde_json::Value;

use crate::agents::edits::{self, MAX_THINKING_CHARS};
use crate::agents::question::CLAUDE_TOOL as QUESTION_TOOL;
use crate::agents::{
    AccountRef, SessionEvent, SubagentStatus, UsageWindow, str_at, tool_detail, truncate,
};
use crate::providers::usage::{self, WindowKind};

const SUBAGENT_TOOLS: [&str; 2] = ["Task", "Agent"];

struct Subagent {
    name: String,
    description: String,
    background: bool,
}

pub struct StreamParser {
    account: AccountRef,
    session_id: Option<String>,
    head: Option<String>,
    reported_cost: f64,
    subagents: HashMap<String, Subagent>,
    finished_subagents: HashSet<String>,
    // Question tool calls: the Questions panel and its answer card stand for them, so their JSON never shows.
    question_tools: HashSet<String>,
    background_tasks: usize,
}

#[derive(Debug, PartialEq)]
pub struct Parsed {
    pub events: Vec<SessionEvent>,
    pub head: Option<String>,
    pub turn_ended: bool,
}

impl StreamParser {
    pub fn new(account: AccountRef, session_id: Option<String>) -> Self {
        Self {
            account,
            session_id,
            head: None,
            reported_cost: 0.0,
            subagents: HashMap::new(),
            finished_subagents: HashSet::new(),
            question_tools: HashSet::new(),
            background_tasks: 0,
        }
    }

    pub fn background_tasks(&self) -> usize {
        self.background_tasks
    }

    pub fn parse(&mut self, value: &Value) -> Parsed {
        let parent = str_at(value, "/parent_tool_use_id");
        let mut turn_ended = false;
        let events = match value["type"].as_str() {
            Some("system") => self.system(value),
            Some("stream_event") => text_delta(value, parent).into_iter().collect(),
            Some("assistant") => {
                if parent.is_none() {
                    self.head = str_at(value, "/uuid").or(self.head.take());
                }
                self.assistant(value, parent)
            }
            Some("user") if value["isReplay"] != true => self.tool_results(value),
            Some("rate_limit_event") => self
                .usage(value)
                .into_iter()
                .chain(limit_reached(value))
                .collect(),
            Some("prompt_suggestion") => str_at(value, "/suggestion")
                .map(|text| SessionEvent::PromptSuggestion { text })
                .into_iter()
                .collect(),
            Some("result") => {
                turn_ended = true;
                self.result(value)
            }
            _ => Vec::new(),
        };
        Parsed {
            events,
            head: self.head.clone(),
            turn_ended,
        }
    }

    fn system(&mut self, value: &Value) -> Vec<SessionEvent> {
        match value["subtype"].as_str() {
            Some("init") => {
                let Some(id) = str_at(value, "/session_id") else {
                    return Vec::new();
                };
                if self.session_id.as_deref() == Some(id.as_str()) {
                    return Vec::new();
                }
                self.session_id = Some(id.clone());
                vec![SessionEvent::Started {
                    provider_session_id: id,
                }]
            }
            Some("task_notification") => {
                let Some(id) = str_at(value, "/tool_use_id") else {
                    return Vec::new();
                };
                let status = match value["status"].as_str() {
                    Some("completed") => SubagentStatus::Done,
                    Some("failed") => SubagentStatus::Failed,
                    _ => SubagentStatus::Stopped,
                };
                self.finish_subagent(&id, status).into_iter().collect()
            }
            // Always the full list; ambient ones are the CLI's own housekeeping.
            Some("background_tasks_changed") => {
                let tasks = value["tasks"].as_array().map_or(&[][..], Vec::as_slice);
                self.background_tasks = tasks.iter().filter(|task| task["ambient"] != true).count();
                Vec::new()
            }
            Some("api_retry") => vec![SessionEvent::Notice {
                message: "The API request failed; retrying".into(),
            }],
            _ => Vec::new(),
        }
    }

    fn assistant(&mut self, value: &Value, parent: Option<String>) -> Vec<SessionEvent> {
        content(value)
            .iter()
            .filter_map(|block| match block["type"].as_str()? {
                "text" => Some(vec![SessionEvent::Text {
                    text: block["text"].as_str()?.to_string(),
                    parent_tool_use_id: parent.clone(),
                }]),
                "thinking" => {
                    let text = block["thinking"].as_str()?.trim();
                    (!text.is_empty()).then(|| {
                        vec![SessionEvent::Thinking {
                            text: truncate(text, MAX_THINKING_CHARS),
                            parent_tool_use_id: parent.clone(),
                        }]
                    })
                }
                "tool_use" => {
                    let id = block["id"].as_str()?.to_string();
                    let name = block["name"].as_str().unwrap_or("tool").to_string();
                    let input = &block["input"];
                    if name == QUESTION_TOOL {
                        self.question_tools.insert(id);
                        return None;
                    }
                    if SUBAGENT_TOOLS.contains(&name.as_str()) {
                        let subagent = Subagent {
                            name: input["subagent_type"]
                                .as_str()
                                .unwrap_or("agent")
                                .to_string(),
                            description: input["description"]
                                .as_str()
                                .or(input["prompt"].as_str())
                                .map(|text| truncate(text, 300))
                                .unwrap_or_default(),
                            background: input["run_in_background"] == true,
                        };
                        let event = SessionEvent::Subagent {
                            id: id.clone(),
                            name: subagent.name.clone(),
                            description: subagent.description.clone(),
                            status: SubagentStatus::Running,
                        };
                        self.subagents.insert(id, subagent);
                        return Some(vec![event]);
                    }
                    let edits = edits::from_input(&name, input);
                    let mut events = vec![SessionEvent::Tool {
                        id: id.clone(),
                        name,
                        detail: tool_detail(input),
                        parent_tool_use_id: parent.clone(),
                    }];
                    if !edits.is_empty() {
                        events.push(SessionEvent::ToolEdits { id, edits });
                    }
                    Some(events)
                }
                _ => None,
            })
            .flatten()
            .collect()
    }

    fn tool_results(&mut self, value: &Value) -> Vec<SessionEvent> {
        let mut events = Vec::new();
        for block in content(value)
            .iter()
            .filter(|block| block["type"] == "tool_result")
        {
            let Some(id) = block["tool_use_id"].as_str() else {
                continue;
            };
            if self.question_tools.remove(id) {
                continue;
            }
            let is_error = block["is_error"].as_bool().unwrap_or(false);
            if let Some(subagent) = self.subagents.get(id) {
                if subagent.background && !is_error {
                    continue;
                }
                let status = if is_error {
                    SubagentStatus::Failed
                } else {
                    SubagentStatus::Done
                };
                events.extend(self.finish_subagent(id, status));
                continue;
            }
            events.push(SessionEvent::ToolResult {
                id: id.to_string(),
                output: truncate(&tool_result_text(&block["content"]), 4000),
                is_error,
            });
        }
        events
    }

    fn finish_subagent(&mut self, id: &str, status: SubagentStatus) -> Option<SessionEvent> {
        let subagent = self.subagents.get(id)?;
        if !self.finished_subagents.insert(id.to_string()) {
            return None;
        }
        Some(SessionEvent::Subagent {
            id: id.to_string(),
            name: subagent.name.clone(),
            description: subagent.description.clone(),
            status,
        })
    }

    fn usage(&self, value: &Value) -> Option<SessionEvent> {
        let mut windows: Vec<UsageWindow> = value
            .pointer("/rate_limit_info/unifiedWindows")?
            .as_object()?
            .iter()
            .filter_map(|(key, window)| {
                let kind = match key.as_str() {
                    "five_hour" => WindowKind::FiveHour,
                    "seven_day" => WindowKind::Weekly,
                    other => match other.strip_prefix("seven_day_") {
                        Some(model) => WindowKind::WeeklyModel {
                            label: capitalize(model),
                        },
                        None => WindowKind::Other {
                            label: other.replace('_', " "),
                        },
                    },
                };
                Some(UsageWindow {
                    kind,
                    used_fraction: window["utilization"].as_f64()?,
                    resets_at: window["resetsAt"].as_i64().map(usage::seconds_to_millis),
                })
            })
            .collect();
        usage::sort_windows(&mut windows);
        (!windows.is_empty()).then(|| SessionEvent::Usage {
            account: self.account.clone(),
            windows,
        })
    }
}

fn capitalize(word: &str) -> String {
    let mut chars = word.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

impl StreamParser {
    fn result(&mut self, value: &Value) -> Vec<SessionEvent> {
        let aborted = value["terminal_reason"]
            .as_str()
            .is_some_and(|reason| reason.starts_with("aborted"));
        let is_error = value["is_error"].as_bool().unwrap_or(false);
        let cost_usd = value["total_cost_usd"].as_f64().map(|total| {
            let turn = (total - self.reported_cost).max(0.0);
            self.reported_cost = total;
            turn
        });
        let mut events = Vec::new();
        if is_error && !aborted {
            let message = str_at(value, "/result")
                .filter(|text| !text.is_empty())
                .or_else(|| {
                    value["errors"].as_array().map(|errors| {
                        errors
                            .iter()
                            .filter_map(Value::as_str)
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
                })
                .unwrap_or_else(|| "The agent turn failed".into());
            if let Some(resets_at) = legacy_limit_reset(&message) {
                events.push(SessionEvent::LimitReached { resets_at });
            }
            events.push(SessionEvent::Error { message });
        }
        let tokens: u64 = [
            "input_tokens",
            "output_tokens",
            "cache_creation_input_tokens",
            "cache_read_input_tokens",
        ]
        .iter()
        .filter_map(|key| value["usage"][*key].as_u64())
        .sum();
        if tokens > 0 {
            events.push(SessionEvent::TurnTokens { tokens });
        }
        events.push(SessionEvent::TurnDone {
            ok: !is_error,
            stopped: aborted,
            cost_usd,
            duration_ms: value["duration_ms"].as_u64(),
        });
        events
    }
}

fn limit_reached(value: &Value) -> Option<SessionEvent> {
    let info = value.get("rate_limit_info")?;
    if info["status"] != "rejected" {
        return None;
    }
    let resets_at = info["resetsAt"].as_i64().or_else(|| {
        info["unifiedWindows"]
            .as_object()?
            .values()
            .filter(|window| window["status"] == "rejected")
            .filter_map(|window| window["resetsAt"].as_i64())
            .max()
    });
    Some(SessionEvent::LimitReached {
        resets_at: resets_at.map(usage::seconds_to_millis),
    })
}

// Older CLIs end a limited turn with "Claude AI usage limit reached|<reset, Unix seconds>".
fn legacy_limit_reset(message: &str) -> Option<Option<i64>> {
    let (head, tail) = message.split_once('|').unwrap_or((message, ""));
    if !head.to_lowercase().contains("usage limit reached") {
        return None;
    }
    Some(
        tail.trim()
            .parse::<i64>()
            .ok()
            .map(usage::seconds_to_millis),
    )
}

fn text_delta(value: &Value, parent: Option<String>) -> Option<SessionEvent> {
    let event = &value["event"];
    if event["type"] != "content_block_delta" || event["delta"]["type"] != "text_delta" {
        return None;
    }
    Some(SessionEvent::TextDelta {
        text: event["delta"]["text"].as_str()?.to_string(),
        parent_tool_use_id: parent,
    })
}

fn content(value: &Value) -> &[Value] {
    value
        .pointer("/message/content")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or_default()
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
    use crate::agents::AgentKind;

    fn parser() -> StreamParser {
        StreamParser::new(AccountRef::new(AgentKind::Claude, None), None)
    }

    fn parse(parser: &mut StreamParser, line: &str) -> Parsed {
        parser.parse(&serde_json::from_str(line).unwrap())
    }

    #[test]
    fn maps_thinking_summaries_and_skips_empty_thinking() {
        // claude 2.1.341 with `--settings {"showThinkingSummaries":true}` (signature trimmed), then without it.
        let summary = r#"{"type":"assistant","message":{"model":"claude-haiku-5-5","id":"msg_011ChtLJCDdA7Ms7nKNhLUKu","type":"message","role":"assistant","content":[{"type":"thinking","thinking":"I'm working out 17 × 23, which comes to 391.\n\n","signature":"CAQS"}],"stop_reason":null},"parent_tool_use_id":null,"session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e","uuid":"2802b886-8005-4dbe-b059-5d755f4aa353"}"#;
        let hidden = r#"{"type":"assistant","message":{"model":"claude-haiku-5-5","id":"msg_011ChtLGirZeD7N7QwcsHu3z","type":"message","role":"assistant","content":[{"type":"thinking","thinking":"","signature":"CAQS"}],"stop_reason":null},"parent_tool_use_id":null,"session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e","uuid":"2802b886-8005-4dbe-b059-5d755f4aa354"}"#;
        let mut parser = parser();
        assert_eq!(
            parse(&mut parser, summary).events,
            vec![SessionEvent::Thinking {
                text: "I'm working out 17 × 23, which comes to 391.".into(),
                parent_tool_use_id: None
            }]
        );
        assert!(parse(&mut parser, hidden).events.is_empty());
    }

    #[test]
    fn sends_an_edit_tool_with_its_change() {
        let edit = r#"{"type":"assistant","message":{"id":"m","type":"message","role":"assistant","content":[{"type":"tool_use","id":"toolu_e","name":"Edit","input":{"file_path":"/w/a.ts","old_string":"let a = 1","new_string":"let a = 2"}}]},"parent_tool_use_id":null,"session_id":"s","uuid":"u"}"#;
        let events = parse(&mut parser(), edit).events;
        assert_eq!(events.len(), 2);
        assert_eq!(
            events[1],
            SessionEvent::ToolEdits {
                id: "toolu_e".into(),
                edits: vec![edits::ToolEdit {
                    path: "/w/a.ts".into(),
                    old_text: Some("let a = 1".into()),
                    new_text: Some("let a = 2".into())
                }]
            }
        );
    }

    // Lines below are real output of claude 2.1.335 (long fields trimmed).
    const INIT: &str = r#"{"type":"system","subtype":"init","cwd":"/private/tmp/mc-bs1/claude","session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e","tools":["Task","Bash"],"model":"claude-haiku-5-5","permissionMode":"bypassPermissions"}"#;
    const REPLAY: &str = r#"{"type":"user","message":{"role":"user","content":[{"type":"text","text":"Run `cat a.txt` with Bash and tell me its content in 3 words."}]},"session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e","parent_tool_use_id":null,"uuid":"11111111-1111-4111-8111-111111111111","timestamp":"2026-12-04T02:20:31.197Z","isReplay":true}"#;
    const DELTA: &str = r#"{"type":"stream_event","event":{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":" file contains one"}},"session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e","parent_tool_use_id":null,"uuid":"893e4265-df54-4c3c-80e4-6f04145db2b3","api_message_id":"msg_011ChftNUdPy63YsuScw6QiA"}"#;
    const INPUT_DELTA: &str = r#"{"type":"stream_event","event":{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"command\": \"cat a.txt"}},"session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e","parent_tool_use_id":null,"uuid":"71e1e6e5-92b3-4e14-8040-e293fc935199"}"#;
    const TOOL_USE: &str = r#"{"type":"assistant","message":{"model":"claude-haiku-5-5","id":"msg_011ChftNH8MCYJXtD5zvftYB","type":"message","role":"assistant","content":[{"type":"tool_use","id":"toolu_01YY5ySQqt85Derp6g5zxk75","name":"Bash","input":{"command":"cat a.txt","description":"Print contents of a.txt"},"caller":{"type":"direct"}}],"stop_reason":null},"parent_tool_use_id":null,"session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e","uuid":"9450602d-2f01-4af4-b915-2847cff1c9ca"}"#;
    const TOOL_RESULT: &str = r#"{"type":"user","message":{"role":"user","content":[{"tool_use_id":"toolu_01YY5ySQqt85Derp6g5zxk75","type":"tool_result","content":"hello","is_error":false}]},"parent_tool_use_id":null,"session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e","uuid":"594ba147-2f70-48fc-8e62-1b8fe83e1c8c","timestamp":"2026-12-04T02:20:34.357Z","tool_use_result":{"stdout":"hello","stderr":"","interrupted":false,"isImage":false,"noOutputExpected":false}}"#;
    const TEXT: &str = r#"{"type":"assistant","message":{"model":"claude-haiku-5-5","id":"msg_011ChftNUdPy63YsuScw6QiA","type":"message","role":"assistant","content":[{"type":"text","text":"The file contains one word: **\"hello\"**."}],"stop_reason":null},"parent_tool_use_id":null,"session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e","uuid":"2802b886-8005-4dbe-b059-5d755f4aa352"}"#;
    const RATE_LIMIT: &str = r#"{"type":"rate_limit_event","rate_limit_info":{"status":"allowed","resetsAt":1796364600,"rateLimitType":"five_hour","overageStatus":"rejected","overageDisabledReason":"org_level_disabled","isUsingOverage":false,"unifiedWindows":{"five_hour":{"utilization":0.21,"resetsAt":1796364600,"status":"allowed"},"seven_day":{"utilization":0.07,"resetsAt":1796799600,"status":"allowed"}}},"uuid":"9e03c0e4-6869-42e3-a9ee-0c4bf752aafc","session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e"}"#;
    const RESULT: &str = r#"{"type":"result","subtype":"success","is_error":false,"duration_ms":6940,"duration_api_ms":5893,"num_turns":2,"result":"The file contains one word.","stop_reason":"end_turn","session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e","total_cost_usd":0.0112546,"terminal_reason":"completed","uuid":"0ad352ff-5234-4291-96ea-0b7730cc66e2"}"#;
    const INTERRUPTED: &str = r#"{"type":"result","subtype":"error_during_execution","duration_ms":3509,"is_error":true,"num_turns":1,"stop_reason":null,"session_id":"b48eff22-44e8-42eb-9701-edf4457d5a14","total_cost_usd":0.021415924999999995,"terminal_reason":"aborted_streaming","errors":["[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=null"]}"#;
    const INTERRUPT_MARKER: &str = r#"{"type":"user","message":{"role":"user","content":[{"type":"text","text":"[Request interrupted by user]"}]},"parent_tool_use_id":null,"session_id":"b48eff22-44e8-42eb-9701-edf4457d5a14","uuid":"7cc39346-8701-4d9a-961c-725da5695821","timestamp":"2026-12-04T02:23:20.852Z"}"#;
    const AGENT_USE: &str = r#"{"type":"assistant","message":{"model":"claude-haiku-5-5","id":"msg_011ChftZZryGh7dapSe2gA9q","type":"message","role":"assistant","content":[{"type":"tool_use","id":"toolu_01BLrikzFyszbGN82Taj4oSm","name":"Agent","input":{"description":"List scratch folder files","prompt":"run ls and reply with the file names","subagent_type":"general-purpose","model":"haiku","run_in_background":false},"caller":{"type":"direct"}}]},"parent_tool_use_id":null,"session_id":"b48eff22-44e8-42eb-9701-edf4457d5a14","uuid":"5f1c0e7e-7f63-4a52-9a3c-111111111111"}"#;
    const SUB_TOOL_USE: &str = r#"{"type":"assistant","message":{"model":"claude-haiku-5-5","id":"msg_011ChftZqe1C3VK73fS8UQXa","type":"message","role":"assistant","content":[{"type":"tool_use","id":"toolu_01T1zHzMBAt3KaeGzdvJFBtA","name":"Bash","input":{"command":"ls -la /private/tmp/mc-bs1/claude","description":"List files in the primary working directory"},"caller":{"type":"direct"}}]},"parent_tool_use_id":"toolu_01BLrikzFyszbGN82Taj4oSm","session_id":"b48eff22-44e8-42eb-9701-edf4457d5a14","uuid":"5f1c0e7e-7f63-4a52-9a3c-222222222222"}"#;
    const TASK_NOTIFICATION: &str = r#"{"type":"system","subtype":"task_notification","task_id":"abb0eb730aeb6ce4c","run_id":"0mx8czxkg-37d202e4","tool_use_id":"toolu_01BLrikzFyszbGN82Taj4oSm","status":"completed","summary":"Contents: a.txt","session_id":"b48eff22-44e8-42eb-9701-edf4457d5a14"}"#;
    const AGENT_RESULT: &str = r#"{"type":"user","message":{"role":"user","content":[{"tool_use_id":"toolu_01BLrikzFyszbGN82Taj4oSm","type":"tool_result","content":[{"type":"text","text":"a.txt"}]}]},"parent_tool_use_id":null,"session_id":"b48eff22-44e8-42eb-9701-edf4457d5a14","uuid":"5f1c0e7e-7f63-4a52-9a3c-333333333333"}"#;

    #[test]
    fn parses_a_real_turn() {
        let mut p = parser();
        assert_eq!(
            parse(&mut p, INIT).events,
            vec![SessionEvent::Started {
                provider_session_id: "0edd5034-81a1-41a9-9509-2cd79cf01a3e".into()
            }]
        );
        assert!(parse(&mut p, INIT).events.is_empty());
        assert!(parse(&mut p, REPLAY).events.is_empty());
        assert!(parse(&mut p, INPUT_DELTA).events.is_empty());
        assert_eq!(
            parse(&mut p, DELTA).events,
            vec![SessionEvent::TextDelta {
                text: " file contains one".into(),
                parent_tool_use_id: None
            }]
        );
        let tool = parse(&mut p, TOOL_USE);
        assert_eq!(
            tool.events,
            vec![SessionEvent::Tool {
                id: "toolu_01YY5ySQqt85Derp6g5zxk75".into(),
                name: "Bash".into(),
                detail: "cat a.txt".into(),
                parent_tool_use_id: None
            }]
        );
        assert_eq!(
            tool.head.as_deref(),
            Some("9450602d-2f01-4af4-b915-2847cff1c9ca")
        );
        assert_eq!(
            parse(&mut p, TOOL_RESULT).events,
            vec![SessionEvent::ToolResult {
                id: "toolu_01YY5ySQqt85Derp6g5zxk75".into(),
                output: "hello".into(),
                is_error: false
            }]
        );
        let text = parse(&mut p, TEXT);
        assert_eq!(
            text.events,
            vec![SessionEvent::Text {
                text: "The file contains one word: **\"hello\"**.".into(),
                parent_tool_use_id: None
            }]
        );
        assert_eq!(
            text.head.as_deref(),
            Some("2802b886-8005-4dbe-b059-5d755f4aa352")
        );
        let usage = parse(&mut p, RATE_LIMIT).events;
        let SessionEvent::Usage { windows, .. } = &usage[0] else {
            panic!("expected usage, got {usage:?}");
        };
        assert_eq!(
            windows[0],
            UsageWindow {
                kind: WindowKind::FiveHour,
                used_fraction: 0.21,
                resets_at: Some(1_796_364_600_000)
            }
        );
        assert_eq!(windows[1].kind, WindowKind::Weekly);
        let done = parse(&mut p, RESULT);
        assert!(done.turn_ended);
        assert_eq!(
            done.events,
            vec![SessionEvent::TurnDone {
                ok: true,
                stopped: false,
                cost_usd: Some(0.0112546),
                duration_ms: Some(6940)
            }]
        );
    }

    #[test]
    fn question_tool_calls_and_results_stay_out_of_the_transcript() {
        // Captured from claude 2.1.339; the answer comes back through the permission reply.
        const QUESTION_USE: &str = r#"{"type":"assistant","message":{"model":"claude-haiku-5-5","id":"msg_011Chp7Y1zauML4nH4PSGTsD","type":"message","role":"assistant","content":[{"type":"tool_use","id":"toolu_01YTwH4UH8iZT9S7V3ikjZwq","name":"AskUserQuestion","input":{"questions":[{"question":"Which color do you want?","header":"Color","multiSelect":false,"options":[{"label":"Red","description":"Red"},{"label":"Blue","description":"Blue"}]}]},"caller":{"type":"direct"}}],"stop_reason":null},"parent_tool_use_id":null,"session_id":"5b4ceb50-098b-4a0b-bd97-18b63d291e13","uuid":"cbde1613-d47c-42e0-a184-3d89c329ada5"}"#;
        const QUESTION_RESULT: &str = r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"Your questions have been answered: \"Which color do you want?\"=\"Blue\". You can now continue with these answers in mind.","tool_use_id":"toolu_01YTwH4UH8iZT9S7V3ikjZwq"}]},"parent_tool_use_id":null,"session_id":"5b4ceb50-098b-4a0b-bd97-18b63d291e13","uuid":"d8fc485c-bbea-474f-9dce-88d2b135aeb0"}"#;
        let mut parser = parser();
        let used = parse(&mut parser, QUESTION_USE);
        assert!(used.events.is_empty());
        assert_eq!(
            used.head.as_deref(),
            Some("cbde1613-d47c-42e0-a184-3d89c329ada5")
        );
        assert!(parse(&mut parser, QUESTION_RESULT).events.is_empty());
    }

    #[test]
    fn interrupted_turn_is_stopped_not_failed() {
        let mut p = parser();
        assert!(parse(&mut p, INTERRUPT_MARKER).events.is_empty());
        let SessionEvent::TurnDone {
            ok,
            stopped,
            cost_usd,
            ..
        } = parse(&mut p, INTERRUPTED).events[0]
        else {
            panic!("expected turn done");
        };
        assert!(!ok && stopped);
        assert!(cost_usd.is_some());
    }

    #[test]
    fn cost_is_reported_per_turn() {
        let mut p = parser();
        parse(&mut p, RESULT);
        let second = RESULT.replace("0.0112546", "0.0212546");
        let SessionEvent::TurnDone { cost_usd, .. } = parse(&mut p, &second).events[0] else {
            panic!("expected turn done");
        };
        assert!((cost_usd.unwrap() - 0.01).abs() < 1e-9);
    }

    #[test]
    fn subagent_messages_attach_to_their_card() {
        let mut p = parser();
        assert_eq!(
            parse(&mut p, AGENT_USE).events,
            vec![SessionEvent::Subagent {
                id: "toolu_01BLrikzFyszbGN82Taj4oSm".into(),
                name: "general-purpose".into(),
                description: "List scratch folder files".into(),
                status: SubagentStatus::Running
            }]
        );
        let inner = parse(&mut p, SUB_TOOL_USE);
        assert_eq!(
            inner.events,
            vec![SessionEvent::Tool {
                id: "toolu_01T1zHzMBAt3KaeGzdvJFBtA".into(),
                name: "Bash".into(),
                detail: "ls -la /private/tmp/mc-bs1/claude".into(),
                parent_tool_use_id: Some("toolu_01BLrikzFyszbGN82Taj4oSm".into())
            }]
        );
        assert_eq!(
            inner.head.as_deref(),
            Some("5f1c0e7e-7f63-4a52-9a3c-111111111111"),
            "subagent messages never move the main-chain head"
        );
        let finished = parse(&mut p, TASK_NOTIFICATION).events;
        assert!(matches!(
            finished.as_slice(),
            [SessionEvent::Subagent {
                status: SubagentStatus::Done,
                ..
            }]
        ));
        assert!(
            parse(&mut p, AGENT_RESULT).events.is_empty(),
            "the card finishes once"
        );
    }

    const RATE_LIMITED: &str = r#"{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":1796364600,"rateLimitType":"five_hour","overageStatus":"rejected","overageDisabledReason":"org_level_disabled","isUsingOverage":false,"unifiedWindows":{"five_hour":{"utilization":1.0,"resetsAt":1796364600,"status":"rejected"},"seven_day":{"utilization":0.4,"resetsAt":1796799600,"status":"allowed"}}},"uuid":"9e03c0e4-6869-42e3-a9ee-0c4bf752aafd","session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e"}"#;
    const LIMITED_RESULT: &str = r#"{"type":"result","subtype":"success","is_error":true,"duration_ms":412,"num_turns":1,"result":"Claude AI usage limit reached|1796364600","session_id":"0edd5034-81a1-41a9-9509-2cd79cf01a3e","total_cost_usd":0,"terminal_reason":"completed"}"#;

    #[test]
    fn an_allowed_rate_limit_event_is_only_usage() {
        let events = parse(&mut parser(), RATE_LIMIT).events;
        assert!(matches!(events.as_slice(), [SessionEvent::Usage { .. }]));
    }

    #[test]
    fn a_rejected_rate_limit_event_reports_the_limit_and_its_reset() {
        let events = parse(&mut parser(), RATE_LIMITED).events;
        assert!(matches!(events[0], SessionEvent::Usage { .. }));
        assert_eq!(
            events[1],
            SessionEvent::LimitReached {
                resets_at: Some(1_796_364_600_000)
            }
        );
    }

    #[test]
    fn a_rejected_event_without_a_top_level_reset_uses_the_rejected_window() {
        let line = RATE_LIMITED.replace(
            r#""resetsAt":1796364600,"rateLimitType""#,
            r#""rateLimitType""#,
        );
        let events = parse(&mut parser(), &line).events;
        assert_eq!(
            events.last(),
            Some(&SessionEvent::LimitReached {
                resets_at: Some(1_796_364_600_000)
            })
        );
    }

    #[test]
    fn the_legacy_limit_result_reports_the_limit_before_the_error() {
        let events = parse(&mut parser(), LIMITED_RESULT).events;
        assert_eq!(
            events[0],
            SessionEvent::LimitReached {
                resets_at: Some(1_796_364_600_000)
            }
        );
        assert!(matches!(events[1], SessionEvent::Error { .. }));
        assert!(matches!(
            events[2],
            SessionEvent::TurnDone { ok: false, .. }
        ));
        assert_eq!(
            legacy_limit_reset("Claude AI usage limit reached"),
            Some(None)
        );
        assert_eq!(legacy_limit_reset("Prompt is too long"), None);
    }

    #[test]
    fn reads_the_prompt_the_cli_suggests() {
        // Captured from claude 2.1.358 launched with `--prompt-suggestions true`; it follows the turn's `result`.
        let value = serde_json::from_str(
            r#"{"type":"prompt_suggestion","suggestion":"yes, write it","uuid":"bbfc9970-fa83-4763-b32d-346000fa60dc","session_id":"ded8b711-1dfd-413a-8f73-d28f3cca7e90","written_at":"2026-12-24T12:09:33.941Z"}"#,
        )
        .unwrap();
        let account = AccountRef::new(crate::agents::AgentKind::Claude, None);
        let parsed = StreamParser::new(account, None).parse(&value);
        assert_eq!(
            parsed.events,
            [SessionEvent::PromptSuggestion {
                text: "yes, write it".into()
            }]
        );
        assert!(!parsed.turn_ended);
    }
}
