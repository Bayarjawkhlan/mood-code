use std::path::{Path, PathBuf};

use serde_json::Value;

use crate::agents::ledger::Anchor;

fn config_root(config_dir: Option<&str>) -> Option<PathBuf> {
    match config_dir {
        Some(dir) => Some(PathBuf::from(dir)),
        None => std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".claude")),
    }
}

// The project folder name is the CLI's own encoding of the cwd, so search by file name instead of rebuilding it.
pub fn find(config_dir: Option<&str>, session_id: &str) -> Option<PathBuf> {
    let projects = config_root(config_dir)?.join("projects");
    let file_name = format!("{session_id}.jsonl");
    std::fs::read_dir(projects)
        .ok()?
        .flatten()
        .map(|entry| entry.path().join(&file_name))
        .find(|path| path.is_file())
}

// Overwrites: after A → B → A, the copy left in A is older than the one the session continued in B.
pub fn copy_between(from: Option<&str>, to: Option<&str>, session_id: &str) -> std::io::Result<()> {
    if from == to {
        return Ok(());
    }
    let (Some(source), Some(root)) = (find(from, session_id), config_root(to)) else {
        return Ok(());
    };
    let Some(project) = source.parent().and_then(Path::file_name) else {
        return Ok(());
    };
    let target_dir = root.join("projects").join(project);
    std::fs::create_dir_all(&target_dir)?;
    std::fs::copy(&source, target_dir.join(format!("{session_id}.jsonl")))?;
    Ok(())
}

struct Entry {
    uuid: String,
    parent: Option<String>,
    kind: String,
    is_prompt: bool,
}

fn entries(text: &str) -> Vec<Entry> {
    text.lines()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter(|value| value["isSidechain"] != true)
        .filter_map(|value| {
            let kind = value["type"].as_str()?.to_string();
            let is_prompt = kind == "user" && is_prompt(&value["message"]["content"]);
            Some(Entry {
                uuid: value["uuid"].as_str()?.to_string(),
                parent: value["parentUuid"].as_str().map(str::to_string),
                kind,
                is_prompt,
            })
        })
        .collect()
}

fn is_prompt(content: &Value) -> bool {
    match content {
        Value::String(_) => true,
        Value::Array(blocks) => !blocks.iter().any(|block| block["type"] == "tool_result"),
        _ => false,
    }
}

pub fn anchor_in(text: &str, message_id: &str) -> Option<Anchor> {
    let entries = entries(text);
    let index = entries.iter().position(|entry| entry.uuid == message_id)?;
    let mut before = None;
    let mut cursor = entries[index].parent.clone();
    while let Some(uuid) = cursor {
        let Some(entry) = entries.iter().find(|entry| entry.uuid == uuid) else {
            break;
        };
        if entry.kind == "assistant" {
            before = Some(entry.uuid.clone());
            break;
        }
        cursor = entry.parent.clone();
    }
    let after = entries[index + 1..]
        .iter()
        .take_while(|entry| !entry.is_prompt)
        .filter(|entry| entry.kind == "assistant")
        .last()
        .map(|entry| entry.uuid.clone());
    Some(Anchor::Claude { before, after })
}

pub fn anchor(config_dir: Option<&str>, session_id: &str, message_id: &str) -> Option<Anchor> {
    let text = std::fs::read_to_string(find(config_dir, session_id)?).ok()?;
    anchor_in(&text, message_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Shape of a real claude 2.1.335 transcript, reduced to the fields the lookup reads.
    const TRANSCRIPT: &str = r#"{"type":"session-owner"}
{"type":"attachment","uuid":"a1","parentUuid":null,"isSidechain":false}
{"type":"user","uuid":"m1","parentUuid":"a1","isSidechain":false,"message":{"role":"user","content":[{"type":"text","text":"first"}]}}
{"type":"assistant","uuid":"x1","parentUuid":"m1","isSidechain":false,"message":{"content":[{"type":"tool_use"}]}}
{"type":"user","uuid":"r1","parentUuid":"x1","isSidechain":false,"message":{"role":"user","content":[{"type":"tool_result","content":"hello"}]}}
{"type":"assistant","uuid":"s1","parentUuid":"r1","isSidechain":true,"message":{"content":[]}}
{"type":"assistant","uuid":"x2","parentUuid":"r1","isSidechain":false,"message":{"content":[{"type":"text","text":"done"}]}}
{"type":"attachment","uuid":"a2","parentUuid":"x2","isSidechain":false}
{"type":"user","uuid":"m2","parentUuid":"a2","isSidechain":false,"message":{"role":"user","content":[{"type":"text","text":"second"}]}}
{"type":"assistant","uuid":"x3","parentUuid":"m2","isSidechain":false,"message":{"content":[{"type":"text","text":"ok"}]}}"#;

    #[test]
    fn copies_a_transcript_over_an_older_copy() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        let (a_dir, b_dir) = (a.path().to_str(), b.path().to_str());
        let project = a.path().join("projects/-tmp-work");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::write(project.join("s1.jsonl"), "first").unwrap();
        copy_between(a_dir, b_dir, "s1").unwrap();
        let in_b = b.path().join("projects/-tmp-work/s1.jsonl");
        assert_eq!(std::fs::read_to_string(&in_b).unwrap(), "first");
        std::fs::write(&in_b, "first then more").unwrap();
        copy_between(b_dir, a_dir, "s1").unwrap();
        assert_eq!(
            std::fs::read_to_string(project.join("s1.jsonl")).unwrap(),
            "first then more"
        );
    }

    #[test]
    fn finds_heads_around_a_prompt() {
        assert_eq!(
            anchor_in(TRANSCRIPT, "m1"),
            Some(Anchor::Claude {
                before: None,
                after: Some("x2".into())
            })
        );
        assert_eq!(
            anchor_in(TRANSCRIPT, "m2"),
            Some(Anchor::Claude {
                before: Some("x2".into()),
                after: Some("x3".into())
            })
        );
        assert_eq!(anchor_in(TRANSCRIPT, "missing"), None);
    }
}
