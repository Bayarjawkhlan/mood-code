use std::io;
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::reader::{
    Reader, Session, for_each_line, has_extension, modified_millis, parse_time, text_of, walk_files,
};

pub struct GeminiReader;

impl Reader for GeminiReader {
    // Older versions wrote one `.json` document per session.
    fn discover(&self, root: &Path, found: &mut Vec<PathBuf>) {
        let accept = |path: &Path| {
            (has_extension(path, "jsonl") || has_extension(path, "json"))
                && path
                    .parent()
                    .and_then(Path::file_name)
                    .is_some_and(|name| name == "chats")
                && path
                    .file_name()
                    .is_some_and(|name| name.to_string_lossy().starts_with("session-"))
        };
        walk_files(root, 2, &accept, found);
    }

    fn read(&self, path: &Path) -> io::Result<Vec<Session>> {
        let mut session = Session {
            cwd: project_root(path),
            ..Session::default()
        };
        let mut is_main = true;
        if has_extension(path, "json") {
            let document: Value = serde_json::from_slice(&std::fs::read(path)?)?;
            is_main = header(&mut session, &document);
            for message in document["messages"].as_array().into_iter().flatten() {
                add_message(&mut session, message);
            }
        } else {
            let mut first = true;
            for_each_line(path, |bytes| {
                let Ok(line) = serde_json::from_slice::<Value>(bytes) else {
                    return;
                };
                if std::mem::take(&mut first) && line.get("sessionId").is_some() {
                    is_main = header(&mut session, &line);
                } else if let Some(updated) = line["$set"]["lastUpdated"].as_str() {
                    session.seen_at(parse_time(updated));
                } else {
                    add_message(&mut session, &line);
                }
            })?;
        }
        if !is_main || session.id.is_empty() {
            return Ok(Vec::new());
        }
        if session.updated_at.is_none() {
            session.updated_at = modified_millis(path);
        }
        Ok(vec![session])
    }
}

// False for a subagent's chat: it is part of its parent session.
fn header(session: &mut Session, header: &Value) -> bool {
    session.id = header["sessionId"].as_str().unwrap_or_default().to_string();
    session.seen_at(header["startTime"].as_str().and_then(parse_time));
    session.seen_at(header["lastUpdated"].as_str().and_then(parse_time));
    header["kind"].as_str().is_none_or(|kind| kind == "main")
}

fn add_message(session: &mut Session, message: &Value) {
    let at = message["timestamp"].as_str().and_then(parse_time);
    match message["type"].as_str() {
        Some("user") => {
            session.seen_at(at);
            session.push_prompt(&text_of(&message["content"]), at);
        }
        Some("gemini") => {
            session.seen_at(at);
            if let Some(model) = message["model"].as_str() {
                session.model = Some(model.to_string());
            }
            for call in message["toolCalls"].as_array().into_iter().flatten() {
                session.push_tool(call["name"].as_str().unwrap_or_default(), &call["args"]);
            }
            session.push_reply(&text_of(&message["content"]));
        }
        _ => {}
    }
}

// The project folder's name is a slug or a hash of the working folder; `.project_root` beside `chats` holds the path.
fn project_root(chat: &Path) -> Option<String> {
    let project = chat.parent()?.parent()?;
    let root = std::fs::read_to_string(project.join(".project_root")).ok()?;
    let root = root.trim();
    root.starts_with('/').then(|| root.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli_history::reader::Entry;
    use crate::cli_history::tests::fixture;

    #[test]
    fn a_chat_reads_with_its_project_folder() {
        let path = fixture("gemini/tmp/demo/chats/session-2026-10-30T09-00-1a2b3c4d.jsonl");
        let sessions = GeminiReader.read(&path).unwrap();
        let [session] = sessions.as_slice() else {
            panic!("one session per file")
        };
        assert_eq!(session.id, "1a2b3c4d-0000-4000-8000-000000000006");
        assert_eq!(session.cwd.as_deref(), Some("/tmp/demo"));
        assert_eq!(session.model.as_deref(), Some("gemini-2.5-pro"));
        assert_eq!(
            session.entries,
            vec![
                Entry::Prompt {
                    text: "Compare token bucket and fixed window rate limiting".into(),
                    at: parse_time("2026-10-30T09:00:01.000Z"),
                },
                Entry::Tool {
                    name: "read_file".into(),
                    detail: "src/limit.ts".into(),
                },
                Entry::Reply {
                    text: "A token bucket allows bursts.".into(),
                },
            ]
        );
        assert_eq!(session.updated_at, parse_time("2026-10-30T09:00:20.000Z"));
    }

    #[test]
    fn only_chat_files_are_found() {
        let mut found = Vec::new();
        GeminiReader.discover(&fixture("gemini/tmp"), &mut found);
        assert_eq!(found.len(), 1);
    }
}
