use std::fmt::Write as _;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use md5::{Digest, Md5};
use regex::Regex;
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde_json::Value;

use super::reader::{Reader, Session, modified_millis, text_of, walk_files};
use crate::providers::usage::scan::wal_path;

pub struct CursorReader;

const UNNAMED: [&str; 2] = ["New Agent", "New Chat"];

static ABSOLUTE_PATH: LazyLock<Option<Regex>> =
    LazyLock::new(|| Regex::new(r"(?:/[A-Za-z0-9._@+~-]+)+").ok());

impl Reader for CursorReader {
    fn discover(&self, root: &Path, found: &mut Vec<PathBuf>) {
        walk_files(
            root,
            2,
            &|path| path.file_name().is_some_and(|name| name == "store.db"),
            found,
        );
    }

    // Copied first, like OpenCode's database: opening it in place could write beside it.
    fn read(&self, path: &Path) -> io::Result<Vec<Session>> {
        let copy = tempfile::tempdir()?;
        let target = copy.path().join("store.db");
        std::fs::copy(path, &target)?;
        let wal = wal_path(path);
        if wal.exists() {
            std::fs::copy(&wal, wal_path(&target))?;
        }
        let (mut session, context) = query(&target).map_err(io::Error::other)?;
        let agent_dir = path.parent();
        if session.id.is_empty() {
            session.id = agent_dir
                .and_then(Path::file_name)
                .map(|name| name.to_string_lossy().into_owned())
                .unwrap_or_default();
        }
        let folder_hash = agent_dir
            .and_then(Path::parent)
            .and_then(Path::file_name)
            .map(|name| name.to_string_lossy().into_owned());
        session.cwd = folder_hash.and_then(|hash| cwd_of(&hash, &context));
        session.updated_at = [modified_millis(path), modified_millis(&wal)]
            .into_iter()
            .flatten()
            .max()
            .or(session.started_at);
        if session.first_prompt().is_none() {
            return Ok(Vec::new());
        }
        Ok(vec![session])
    }
}

// Also returns the text the working folder may be named in.
fn query(db: &Path) -> rusqlite::Result<(Session, String)> {
    let connection = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    let raw: Option<String> = connection
        .query_row("SELECT value FROM meta WHERE key = '0'", [], |row| {
            row.get(0)
        })
        .optional()?;
    let meta: Value = raw
        .as_deref()
        .and_then(|raw| from_hex(raw).or_else(|| Some(raw.as_bytes().to_vec())))
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default();
    let mut session = Session {
        id: meta["agentId"].as_str().unwrap_or_default().to_string(),
        title: meta["name"]
            .as_str()
            .filter(|name| !UNNAMED.contains(name))
            .map(str::to_string),
        model: meta["lastUsedModel"].as_str().map(str::to_string),
        started_at: meta["createdAt"].as_i64(),
        ..Session::default()
    };
    let Some(root_id) = meta["latestRootBlobId"].as_str() else {
        return Ok((session, String::new()));
    };
    let mut blob = connection.prepare("SELECT data FROM blobs WHERE id = ?1")?;
    let root: Option<Vec<u8>> = blob.query_row([root_id], |row| row.get(0)).optional()?;
    let mut context = String::new();
    for id in root.as_deref().map(child_ids).unwrap_or_default() {
        let Some(data) = blob
            .query_row([&id], |row| row.get::<_, Vec<u8>>(0))
            .optional()?
        else {
            continue;
        };
        if data.first() != Some(&b'{') {
            continue;
        }
        if let Ok(message) = serde_json::from_slice::<Value>(&data) {
            add_message(&mut session, &message, &mut context);
        }
    }
    Ok((session, context))
}

fn add_message(session: &mut Session, message: &Value, context: &mut String) {
    match message["role"].as_str() {
        Some("system") => {
            context.push_str(&text_of(&message["content"]));
            context.push('\n');
        }
        Some("user") => {
            let text = text_of(&message["content"]);
            if session.first_prompt().is_none() {
                context.push_str(&text);
                context.push('\n');
            }
            session.push_prompt(&text, None);
        }
        Some("assistant") => match &message["content"] {
            Value::String(text) => session.push_reply(text),
            Value::Array(parts) => {
                for part in parts {
                    match part["type"].as_str() {
                        Some("text") => {
                            session.push_reply(part["text"].as_str().unwrap_or_default())
                        }
                        Some("tool-call") => session.push_tool(
                            part["toolName"].as_str().unwrap_or_default(),
                            &part["args"],
                        ),
                        _ => {}
                    }
                }
            }
            _ => {}
        },
        _ => {}
    }
}

// The root blob is a protobuf message whose field 1 repeats the 32-byte ids of the conversation's messages in order.
fn child_ids(bytes: &[u8]) -> Vec<String> {
    let mut ids = Vec::new();
    let mut at = 0;
    while let Some((key, next)) = varint(bytes, at) {
        at = next;
        match key & 7 {
            0 => match varint(bytes, at) {
                Some((_, next)) => at = next,
                None => break,
            },
            1 => at += 8,
            2 => {
                let Some((length, next)) = varint(bytes, at) else {
                    break;
                };
                let Some(end) = usize::try_from(length)
                    .ok()
                    .and_then(|length| next.checked_add(length))
                else {
                    break;
                };
                let Some(value) = bytes.get(next..end) else {
                    break;
                };
                if key >> 3 == 1 && value.len() == 32 {
                    ids.push(to_hex(value));
                }
                at = end;
            }
            5 => at += 4,
            _ => break,
        }
    }
    ids
}

fn varint(bytes: &[u8], mut at: usize) -> Option<(u64, usize)> {
    let mut value = 0u64;
    for shift in (0..64).step_by(7) {
        let byte = *bytes.get(at)?;
        at += 1;
        value |= u64::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            return Some((value, at));
        }
    }
    None
}

fn to_hex(bytes: &[u8]) -> String {
    let mut text = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _ = write!(text, "{byte:02x}");
    }
    text
}

fn from_hex(text: &str) -> Option<Vec<u8>> {
    let text = text.trim();
    if !text.len().is_multiple_of(2) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(text.get(at..at + 2)?, 16).ok())
        .collect()
}

pub fn folder_hash(path: &str) -> String {
    to_hex(&Md5::digest(path.as_bytes()))
}

// Cursor names the folder by the MD5 of the working folder; the path is found among those the chat mentions.
fn cwd_of(hash: &str, context: &str) -> Option<String> {
    let pattern = ABSOLUTE_PATH.as_ref()?;
    for found in pattern.find_iter(context) {
        let mut candidate = Some(Path::new(found.as_str()));
        while let Some(path) = candidate {
            let text = path.to_string_lossy();
            if text.len() > 1 && folder_hash(&text) == hash {
                return Some(text.into_owned());
            }
            candidate = path.parent();
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli_history::reader::Entry;
    use rusqlite::params;

    fn blob_id(index: u8) -> Vec<u8> {
        vec![index; 32]
    }

    fn store(dir: &Path) -> PathBuf {
        let agent = dir
            .join(folder_hash("/tmp/infix"))
            .join("8aea9f4f-0000-4000-8000-000000000007");
        std::fs::create_dir_all(&agent).unwrap();
        let path = agent.join("store.db");
        let connection = Connection::open(&path).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE blobs (id TEXT PRIMARY KEY, data BLOB); CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);",
            )
            .unwrap();
        let messages = [
            r#"{"role":"system","content":"You are an agent. Workspace Path: /tmp/infix/src"}"#,
            r#"{"role":"user","content":[{"type":"text","text":"<user_query>\nMove the rate limit counter to Redis\n</user_query>"}]}"#,
            r#"{"id":"1","role":"assistant","content":[{"type":"reasoning","text":"…"},{"type":"tool-call","toolCallId":"c1","toolName":"read_file","args":{"target_file":"src/limit.ts"}}]}"#,
            r#"{"id":"2","role":"tool","content":[{"type":"tool-result","toolCallId":"c1","result":"…"}]}"#,
            r#"{"id":"3","role":"assistant","content":[{"type":"text","text":"Moved it to a Redis INCR with a TTL."}]}"#,
        ];
        let mut root = Vec::new();
        for (index, message) in messages.iter().enumerate() {
            let id = blob_id(u8::try_from(index + 1).unwrap());
            root.extend([0x0a, 0x20]);
            root.extend(&id);
            connection
                .execute(
                    "INSERT INTO blobs VALUES (?1, ?2)",
                    params![to_hex(&id), message.as_bytes()],
                )
                .unwrap();
        }
        root.extend([0x12, 0x02, 0x08, 0x01]);
        connection
            .execute("INSERT INTO blobs VALUES ('root', ?1)", params![root])
            .unwrap();
        let meta = r#"{"agentId":"8aea9f4f-0000-4000-8000-000000000007","latestRootBlobId":"root","name":"Redis counter","createdAt":1763000000000,"lastUsedModel":"gpt-5"}"#;
        connection
            .execute(
                "INSERT INTO meta VALUES ('0', ?1)",
                params![to_hex(meta.as_bytes())],
            )
            .unwrap();
        path
    }

    #[test]
    fn a_chat_store_reads_in_the_order_of_its_root_blob() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = CursorReader.read(&store(dir.path())).unwrap();
        let [session] = sessions.as_slice() else {
            panic!("one session per store")
        };
        assert_eq!(session.id, "8aea9f4f-0000-4000-8000-000000000007");
        assert_eq!(session.cwd.as_deref(), Some("/tmp/infix"));
        assert_eq!(session.title.as_deref(), Some("Redis counter"));
        assert_eq!(session.model.as_deref(), Some("gpt-5"));
        assert_eq!(session.started_at, Some(1_763_000_000_000));
        assert_eq!(
            session.entries,
            vec![
                Entry::Prompt {
                    text: "Move the rate limit counter to Redis".into(),
                    at: None,
                },
                Entry::Tool {
                    name: "read_file".into(),
                    detail: "src/limit.ts".into(),
                },
                Entry::Reply {
                    text: "Moved it to a Redis INCR with a TTL.".into(),
                },
            ]
        );
    }

    #[test]
    fn a_folder_no_path_hashes_to_stays_unknown() {
        assert_eq!(cwd_of(&folder_hash("/gone"), "see /tmp/other/file"), None);
    }
}
