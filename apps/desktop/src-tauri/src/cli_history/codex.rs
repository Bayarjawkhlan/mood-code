use std::io;
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::reader::{
    Reader, Session, for_each_line, has_extension, modified_millis, parse_time, text_of, walk_files,
};

pub struct CodexReader;

// Mood Code's own threads start Codex with this client name; they are not sessions to find.
const OWN_ORIGINATOR: &str = "mood-code";

// Newer rollouts record each message up to three times (the event, the completed item, the model input); one stream
// is read so nothing shows twice.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Stream {
    Event,
    Item,
    Response,
}

enum Part {
    Prompt(String, Option<i64>),
    Reply(String),
    Tool(String, Value),
}

#[derive(Default)]
struct Parsed {
    session: Session,
    originator: Option<String>,
    parts: Vec<(Stream, Part)>,
}

impl Reader for CodexReader {
    fn discover(&self, root: &Path, found: &mut Vec<PathBuf>) {
        let accept = |path: &Path| {
            has_extension(path, "jsonl")
                && path
                    .file_name()
                    .is_some_and(|name| name.to_string_lossy().starts_with("rollout-"))
        };
        walk_files(root, 3, &accept, found);
    }

    fn read(&self, path: &Path) -> io::Result<Vec<Session>> {
        let mut parsed = Parsed::default();
        let mut first = true;
        for_each_line(path, |bytes| {
            let Ok(line) = serde_json::from_slice::<Value>(bytes) else {
                return;
            };
            if std::mem::take(&mut first) && line.get("type").is_none() {
                legacy_meta(&mut parsed.session, &line);
                return;
            }
            read_line(&mut parsed, &line);
        })?;
        if parsed.originator.as_deref() == Some(OWN_ORIGINATOR) || parsed.session.id.is_empty() {
            return Ok(Vec::new());
        }
        let mut session = parsed.session;
        let chosen = [Stream::Event, Stream::Item]
            .into_iter()
            .find(|stream| {
                parsed
                    .parts
                    .iter()
                    .any(|(from, part)| from == stream && matches!(part, Part::Prompt(..)))
            })
            .unwrap_or(Stream::Response);
        for (stream, part) in parsed.parts {
            match part {
                Part::Tool(name, input) if stream == Stream::Response => {
                    session.push_tool(&name, &input);
                }
                Part::Prompt(text, at) if stream == chosen => {
                    if session.cwd.is_none() {
                        session.cwd = environment_cwd(&text);
                    }
                    session.push_prompt(&text, at);
                }
                Part::Prompt(text, _) if stream == Stream::Response && session.cwd.is_none() => {
                    session.cwd = environment_cwd(&text);
                }
                Part::Reply(text) if stream == chosen => session.push_reply(&text),
                _ => {}
            }
        }
        if session.updated_at.is_none() {
            session.updated_at = modified_millis(path);
        }
        Ok(vec![session])
    }
}

fn legacy_meta(session: &mut Session, line: &Value) {
    if let Some(id) = line["id"].as_str() {
        session.id = id.to_string();
    }
    session.seen_at(line["timestamp"].as_str().and_then(parse_time));
    session.branch = line["git"]["branch"].as_str().map(str::to_string);
}

fn read_line(parsed: &mut Parsed, line: &Value) {
    let at = line["timestamp"].as_str().and_then(parse_time);
    let (kind, payload) = match line.get("payload") {
        Some(payload) => (line["type"].as_str().unwrap_or_default(), payload),
        // Rollouts from before `payload` hold the model items at the top level.
        None => ("response_item", line),
    };
    let session = &mut parsed.session;
    match kind {
        "session_meta" => {
            session.seen_at(at.or_else(|| payload["timestamp"].as_str().and_then(parse_time)));
            session.id = payload["id"].as_str().unwrap_or_default().to_string();
            session.cwd = payload["cwd"].as_str().map(str::to_string);
            session.branch = payload["git"]["branch"].as_str().map(str::to_string);
            parsed.originator = payload["originator"].as_str().map(str::to_string);
        }
        "turn_context" => {
            if let Some(model) = payload["model"].as_str() {
                session.model = Some(model.to_string());
            }
            if session.cwd.is_none() {
                session.cwd = payload["cwd"].as_str().map(str::to_string);
            }
        }
        "event_msg" => {
            session.seen_at(at);
            let part = match payload["type"].as_str() {
                Some("user_message") => Part::Prompt(text_of(&payload["message"]), at),
                Some("agent_message") => Part::Reply(text_of(&payload["message"])),
                Some("item_completed") => match item_part(&payload["item"], at) {
                    Some(part) => {
                        parsed.parts.push((Stream::Item, part));
                        return;
                    }
                    None => return,
                },
                _ => return,
            };
            parsed.parts.push((Stream::Event, part));
        }
        "response_item" => {
            session.seen_at(at);
            if let Some(part) = response_part(payload, at) {
                parsed.parts.push((Stream::Response, part));
            }
        }
        _ => {}
    }
}

fn item_part(item: &Value, at: Option<i64>) -> Option<Part> {
    match item["type"].as_str()? {
        "UserMessage" => Some(Part::Prompt(text_of(&item["content"]), at)),
        "AgentMessage" => Some(Part::Reply(text_of(&item["content"]))),
        _ => None,
    }
}

fn response_part(payload: &Value, at: Option<i64>) -> Option<Part> {
    match payload["type"].as_str()? {
        "message" => match payload["role"].as_str()? {
            "user" => Some(Part::Prompt(text_of(&payload["content"]), at)),
            "assistant" => Some(Part::Reply(text_of(&payload["content"]))),
            _ => None,
        },
        "function_call" => Some(Part::Tool(
            payload["name"].as_str()?.to_string(),
            payload["arguments"].clone(),
        )),
        "custom_tool_call" => {
            let name = payload["name"].as_str()?.to_string();
            let input = payload["input"].as_str().unwrap_or_default();
            let input = match patched_files(input) {
                Some(files) => Value::String(files),
                None => payload["input"].clone(),
            };
            Some(Part::Tool(name, input))
        }
        "local_shell_call" => Some(Part::Tool("shell".to_string(), payload["action"].clone())),
        _ => None,
    }
}

fn patched_files(patch: &str) -> Option<String> {
    let files: Vec<&str> = patch
        .lines()
        .filter_map(|line| {
            ["*** Update File: ", "*** Add File: ", "*** Delete File: "]
                .iter()
                .find_map(|prefix| line.strip_prefix(prefix))
        })
        .collect();
    (!files.is_empty()).then(|| files.join(", "))
}

fn environment_cwd(text: &str) -> Option<String> {
    let start = text.find("<cwd>")? + "<cwd>".len();
    let end = text[start..].find("</cwd>")? + start;
    Some(text[start..end].trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli_history::reader::Entry;
    use crate::cli_history::tests::fixture;

    fn read_one(path: &str) -> Session {
        let mut sessions = CodexReader.read(&fixture(path)).unwrap();
        assert_eq!(sessions.len(), 1);
        sessions.remove(0)
    }

    #[test]
    fn a_rollout_reads_each_message_once() {
        let session = read_one(
            "codex/sessions/2026/11/28/rollout-2026-11-28T10-00-00-0199a000-0000-7000-8000-000000000002.jsonl",
        );
        assert_eq!(session.id, "0199a000-0000-7000-8000-000000000002");
        assert_eq!(session.cwd.as_deref(), Some("/tmp/auth-api"));
        assert_eq!(session.branch.as_deref(), Some("sliding"));
        assert_eq!(session.model.as_deref(), Some("gpt-5-codex"));
        assert_eq!(
            session.entries,
            vec![
                Entry::Prompt {
                    text: "Rate limit the login endpoint with a sliding window".into(),
                    at: parse_time("2026-11-28T10:00:05.000Z"),
                },
                Entry::Tool {
                    name: "shell".into(),
                    detail: "rg login".into(),
                },
                Entry::Tool {
                    name: "apply_patch".into(),
                    detail: "src/login.ts".into(),
                },
                Entry::Reply {
                    text: "The login route now allows five tries a minute.".into(),
                },
            ]
        );
        assert_eq!(session.updated_at, parse_time("2026-11-28T10:01:00.000Z"));
    }

    #[test]
    fn item_events_stand_in_when_the_rollout_has_no_message_events() {
        let session = read_one(
            "codex/sessions/2026/11/29/rollout-2026-11-29T09-00-00-0199a000-0000-7000-8000-000000000003.jsonl",
        );
        assert_eq!(session.first_prompt(), Some("Make the window configurable"));
        assert_eq!(
            session.replies().collect::<Vec<_>>(),
            vec!["Added windowMs."]
        );
    }

    #[test]
    fn a_legacy_rollout_finds_its_folder_in_the_environment_context() {
        let session = read_one(
            "codex/sessions/2025/09/02/rollout-2025-09-02T18-47-23-db8801c7-0000-4000-8000-000000000004.jsonl",
        );
        assert_eq!(session.id, "db8801c7-0000-4000-8000-000000000004");
        assert_eq!(session.cwd.as_deref(), Some("/tmp/legacy"));
        assert_eq!(session.branch.as_deref(), Some("codegen"));
        assert_eq!(session.first_prompt(), Some("Implement the parser"));
    }

    #[test]
    fn mood_code_threads_are_left_out() {
        let sessions = CodexReader
            .read(&fixture(
                "codex/sessions/2026/11/30/rollout-2026-11-30T09-00-00-0199a000-0000-7000-8000-000000000005.jsonl",
            ))
            .unwrap();
        assert!(sessions.is_empty());
    }
}
