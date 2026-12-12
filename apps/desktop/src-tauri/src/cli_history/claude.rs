use std::io;
use std::path::{Path, PathBuf};

use memchr::memmem;
use serde::Deserialize;
use serde_json::Value;

use super::reader::{
    Reader, Session, for_each_line, has_extension, modified_millis, parse_time, walk_files,
};

pub struct ClaudeReader;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Line {
    #[serde(rename = "type")]
    kind: Option<String>,
    cwd: Option<String>,
    git_branch: Option<String>,
    timestamp: Option<String>,
    is_meta: Option<bool>,
    is_sidechain: Option<bool>,
    message: Option<Message>,
    custom_title: Option<String>,
    ai_title: Option<String>,
    summary: Option<String>,
}

#[derive(Deserialize)]
struct Message {
    model: Option<String>,
    content: Option<Content>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Content {
    Text(String),
    Blocks(Vec<Block>),
}

// Tool results are not declared, so their often huge `content` is skipped instead of copied.
#[derive(Deserialize)]
struct Block {
    #[serde(rename = "type")]
    kind: String,
    text: Option<String>,
    name: Option<String>,
    input: Option<Value>,
}

const TITLE_TYPES: [&[u8]; 3] = [
    b"{\"type\":\"custom-title\"",
    b"{\"type\":\"ai-title\"",
    b"{\"type\":\"summary\"",
];

// Most lines are bookkeeping (`api-request-blob`, `data-flow-records`, …) written with `type` first; only messages
// and titles matter, so the rest is skipped without parsing.
fn wanted(line: &[u8]) -> bool {
    if line.starts_with(b"{\"type\":\"") {
        return TITLE_TYPES.iter().any(|prefix| line.starts_with(prefix))
            || line.starts_with(b"{\"type\":\"user\"")
            || line.starts_with(b"{\"type\":\"assistant\"");
    }
    memmem::find(line, b"\"type\":\"user\"").is_some()
        || memmem::find(line, b"\"type\":\"assistant\"").is_some()
}

impl Reader for ClaudeReader {
    // Subagent transcripts sit one level deeper and are not sessions.
    fn discover(&self, root: &Path, found: &mut Vec<PathBuf>) {
        walk_files(root, 1, &|path| has_extension(path, "jsonl"), found);
    }

    fn read(&self, path: &Path) -> io::Result<Vec<Session>> {
        let id = path
            .file_stem()
            .map(|stem| stem.to_string_lossy().into_owned())
            .unwrap_or_default();
        let mut session = Session {
            id,
            ..Session::default()
        };
        let mut custom_title = None;
        let mut ai_title = None;
        let mut summary = None;
        for_each_line(path, |bytes| {
            if !wanted(bytes) {
                return;
            }
            let Ok(line) = serde_json::from_slice::<Line>(bytes) else {
                return;
            };
            match line.kind.as_deref() {
                Some("custom-title") => custom_title = line.custom_title.or(custom_title.take()),
                Some("ai-title") => ai_title = line.ai_title.or(ai_title.take()),
                Some("summary") => summary = line.summary.or(summary.take()),
                Some(kind @ ("user" | "assistant")) => {
                    if line.is_sidechain == Some(true) {
                        return;
                    }
                    let at = line.timestamp.as_deref().and_then(parse_time);
                    session.seen_at(at);
                    if session.cwd.is_none() {
                        session.cwd = line.cwd;
                    }
                    if line
                        .git_branch
                        .as_deref()
                        .is_some_and(|branch| !branch.is_empty())
                    {
                        session.branch = line.git_branch;
                    }
                    let Some(message) = line.message else { return };
                    if kind == "assistant" {
                        if let Some(model) = message.model.filter(|model| !model.starts_with('<')) {
                            session.model = Some(model);
                        }
                        add_reply(&mut session, message.content);
                    } else if line.is_meta != Some(true) {
                        add_prompt(&mut session, message.content, at);
                    }
                }
                _ => {}
            }
        })?;
        session.title = custom_title.or(ai_title).or(summary);
        if session.updated_at.is_none() {
            session.updated_at = modified_millis(path);
        }
        Ok(vec![session])
    }
}

fn add_prompt(session: &mut Session, content: Option<Content>, at: Option<i64>) {
    match content {
        Some(Content::Text(text)) => session.push_prompt(&text, at),
        Some(Content::Blocks(blocks)) => {
            if blocks.iter().any(|block| block.kind == "tool_result") {
                return;
            }
            let text: Vec<&str> = blocks
                .iter()
                .filter(|block| block.kind == "text")
                .filter_map(|block| block.text.as_deref())
                .collect();
            session.push_prompt(&text.join("\n"), at);
        }
        None => {}
    }
}

fn add_reply(session: &mut Session, content: Option<Content>) {
    match content {
        Some(Content::Text(text)) => session.push_reply(&text),
        Some(Content::Blocks(blocks)) => {
            for block in blocks {
                match block.kind.as_str() {
                    "text" => session.push_reply(block.text.as_deref().unwrap_or_default()),
                    "tool_use" => session.push_tool(
                        block.name.as_deref().unwrap_or_default(),
                        &block.input.unwrap_or(Value::Null),
                    ),
                    _ => {}
                }
            }
        }
        None => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli_history::reader::Entry;
    use crate::cli_history::tests::fixture;

    #[test]
    fn a_transcript_reads_as_prompts_tools_and_replies() {
        let path = fixture("claude/projects/-tmp-demo/5b0c1a7e-0000-4000-8000-000000000001.jsonl");
        let sessions = ClaudeReader.read(&path).unwrap();
        let [session] = sessions.as_slice() else {
            panic!("one session per file")
        };
        assert_eq!(session.id, "5b0c1a7e-0000-4000-8000-000000000001");
        assert_eq!(session.cwd.as_deref(), Some("/tmp/demo"));
        assert_eq!(session.branch.as_deref(), Some("main"));
        assert_eq!(session.model.as_deref(), Some("claude-opus-4-1"));
        assert_eq!(session.title.as_deref(), Some("Per-origin rate limit"));
        assert_eq!(
            session.entries,
            vec![
                Entry::Prompt {
                    text: "Add a per-origin rate limit to preflight requests".into(),
                    at: parse_time("2026-12-09T08:40:00.000Z"),
                },
                Entry::Tool {
                    name: "Read".into(),
                    detail: "lib/index.js".into(),
                },
                Entry::Reply {
                    text: "Added a limiter keyed by origin.".into(),
                },
                Entry::Prompt {
                    text: "/review main".into(),
                    at: parse_time("2026-12-09T08:45:00.000Z"),
                },
                Entry::Reply {
                    text: "Looks good.".into(),
                },
            ]
        );
        assert_eq!(session.started_at, parse_time("2026-12-09T08:40:00.000Z"));
        assert_eq!(session.updated_at, parse_time("2026-12-09T08:45:05.000Z"));
    }

    #[test]
    fn subagent_transcripts_are_not_sessions() {
        let root = fixture("claude/projects");
        let mut found = Vec::new();
        ClaudeReader.discover(&root, &mut found);
        assert_eq!(found.len(), 1);
        assert!(found[0].ends_with("5b0c1a7e-0000-4000-8000-000000000001.jsonl"));
    }
}
