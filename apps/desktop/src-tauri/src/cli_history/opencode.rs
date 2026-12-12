use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags};
use serde_json::Value;

use super::reader::{Reader, Session};
use crate::providers::usage::scan::wal_path;

pub struct OpenCodeReader;

impl Reader for OpenCodeReader {
    fn discover(&self, root: &Path, found: &mut Vec<PathBuf>) {
        if root.is_file() {
            found.push(root.to_path_buf());
        }
    }

    // The database is copied first: even a read-only SQLite connection writes the `-shm` index beside a WAL
    // database, and OpenCode's files are never touched.
    fn read(&self, path: &Path) -> io::Result<Vec<Session>> {
        let copy = tempfile::tempdir()?;
        let target = copy.path().join("opencode.db");
        std::fs::copy(path, &target)?;
        let wal = wal_path(path);
        if wal.exists() {
            std::fs::copy(&wal, wal_path(&target))?;
        }
        query(&target).map_err(io::Error::other)
    }
}

fn query(db: &Path) -> rusqlite::Result<Vec<Session>> {
    let connection = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    let mut sessions: Vec<Session> = connection
        .prepare(
            "SELECT id, directory, title, time_created, time_updated FROM session WHERE parent_id IS NULL \
             ORDER BY time_created",
        )?
        .query_map([], |row| {
            let title: String = row.get(2)?;
            Ok(Session {
                id: row.get(0)?,
                cwd: Some(row.get::<_, String>(1)?).filter(|dir| dir.starts_with('/')),
                // OpenCode names a session "New session - <time>" until its own title model renames it.
                title: Some(title).filter(|title| !title.starts_with("New session")),
                started_at: row.get(3)?,
                updated_at: row.get(4)?,
                ..Session::default()
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let mut parts: HashMap<String, Vec<Value>> = HashMap::new();
    let mut statement =
        connection.prepare("SELECT message_id, data FROM part ORDER BY time_created, id")?;
    let rows = statement.query_map([], |row| {
        Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (message, data) = row?;
        if let Ok(data) = serde_json::from_str::<Value>(&data) {
            parts.entry(message).or_default().push(data);
        }
    }
    let index: HashMap<String, usize> = sessions
        .iter()
        .enumerate()
        .map(|(position, session)| (session.id.clone(), position))
        .collect();
    let mut statement = connection.prepare(
        "SELECT id, session_id, time_created, data FROM message ORDER BY time_created, id",
    )?;
    let rows = statement.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, i64>(2)?,
            row.get::<_, String>(3)?,
        ))
    })?;
    for row in rows {
        let (id, session_id, created, data) = row?;
        let Some(session) = index
            .get(&session_id)
            .and_then(|position| sessions.get_mut(*position))
        else {
            continue;
        };
        let Ok(data) = serde_json::from_str::<Value>(&data) else {
            continue;
        };
        add_message(
            session,
            &data,
            created,
            parts.get(&id).map_or(&[][..], Vec::as_slice),
        );
    }
    Ok(sessions)
}

fn add_message(session: &mut Session, message: &Value, created: i64, parts: &[Value]) {
    let is_user = message["role"].as_str() == Some("user");
    if !is_user && let Some(model) = message["modelID"].as_str() {
        session.model = Some(model.to_string());
    }
    let text: Vec<&str> = parts
        .iter()
        .filter(|part| part["type"] == "text" && part["synthetic"] != true)
        .filter_map(|part| part["text"].as_str())
        .collect();
    if is_user {
        session.push_prompt(&text.join("\n"), Some(created));
        return;
    }
    for part in parts {
        match part["type"].as_str() {
            Some("tool") => session.push_tool(
                part["tool"].as_str().unwrap_or_default(),
                &part["state"]["input"],
            ),
            Some("text") if part["synthetic"] != true => {
                session.push_reply(part["text"].as_str().unwrap_or_default());
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cli_history::reader::Entry;
    use rusqlite::params;

    fn database(dir: &Path) -> PathBuf {
        let path = dir.join("opencode.db");
        let connection = Connection::open(&path).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE session (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, parent_id TEXT, slug TEXT NOT NULL,
                   directory TEXT NOT NULL, title TEXT NOT NULL, version TEXT NOT NULL, time_created INTEGER NOT NULL,
                   time_updated INTEGER NOT NULL);
                 CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL,
                   time_updated INTEGER NOT NULL, data TEXT NOT NULL);
                 CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL,
                   time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);",
            )
            .unwrap();
        let session = "INSERT INTO session VALUES (?1, 'p', ?2, 's', ?3, ?4, '1', ?5, ?6)";
        connection
            .execute(
                session,
                params![
                    "ses_1",
                    None::<String>,
                    "/tmp/scratch",
                    "Explain express-rate-limit options",
                    1000,
                    5000
                ],
            )
            .unwrap();
        connection
            .execute(
                session,
                params!["ses_2", "ses_1", "/tmp/scratch", "Subagent", 2000, 3000],
            )
            .unwrap();
        let message = "INSERT INTO message VALUES (?1, ?2, ?3, ?3, ?4)";
        connection
            .execute(
                message,
                params!["msg_1", "ses_1", 1000, r#"{"role":"user"}"#],
            )
            .unwrap();
        connection
            .execute(
                message,
                params![
                    "msg_2",
                    "ses_1",
                    1100,
                    r#"{"role":"assistant","modelID":"big-pickle"}"#
                ],
            )
            .unwrap();
        connection
            .execute(
                message,
                params!["msg_3", "ses_2", 2000, r#"{"role":"user"}"#],
            )
            .unwrap();
        let part = "INSERT INTO part VALUES (?1, ?2, ?3, ?4, ?4, ?5)";
        for (id, message, session, at, data) in [
            (
                "prt_1",
                "msg_1",
                "ses_1",
                1000,
                r#"{"type":"text","text":"Explain express-rate-limit options"}"#,
            ),
            (
                "prt_2",
                "msg_1",
                "ses_1",
                1001,
                r#"{"type":"text","text":"Context the app added","synthetic":true}"#,
            ),
            ("prt_3", "msg_2", "ses_1", 1100, r#"{"type":"step-start"}"#),
            (
                "prt_4",
                "msg_2",
                "ses_1",
                1101,
                r#"{"type":"tool","tool":"read","state":{"input":{"filePath":"/tmp/scratch/package.json"}}}"#,
            ),
            (
                "prt_5",
                "msg_2",
                "ses_1",
                1102,
                r#"{"type":"text","text":"windowMs and limit are the main ones."}"#,
            ),
            (
                "prt_6",
                "msg_3",
                "ses_2",
                2000,
                r#"{"type":"text","text":"Subagent prompt"}"#,
            ),
        ] {
            connection
                .execute(part, params![id, message, session, at, data])
                .unwrap();
        }
        path
    }

    #[test]
    fn top_level_sessions_read_with_their_parts() {
        let dir = tempfile::tempdir().unwrap();
        let sessions = OpenCodeReader.read(&database(dir.path())).unwrap();
        let [session] = sessions.as_slice() else {
            panic!("subagent sessions are part of their parent")
        };
        assert_eq!(session.id, "ses_1");
        assert_eq!(session.cwd.as_deref(), Some("/tmp/scratch"));
        assert_eq!(session.model.as_deref(), Some("big-pickle"));
        assert_eq!(session.updated_at, Some(5000));
        assert_eq!(
            session.entries,
            vec![
                Entry::Prompt {
                    text: "Explain express-rate-limit options".into(),
                    at: Some(1000),
                },
                Entry::Tool {
                    name: "read".into(),
                    detail: "/tmp/scratch/package.json".into(),
                },
                Entry::Reply {
                    text: "windowMs and limit are the main ones.".into(),
                },
            ]
        );
    }
}
