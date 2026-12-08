use std::io;
use std::path::Path;

use rusqlite::{Connection, OpenFlags};
use serde::Deserialize;

use super::scan::{Record, Tokens, key_of, wal_path};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Message {
    role: Option<String>,
    #[serde(rename = "modelID")]
    model_id: Option<String>,
    tokens: Option<Counts>,
    time: Option<Times>,
}

#[derive(Deserialize)]
struct Counts {
    input: Option<u64>,
    output: Option<u64>,
    reasoning: Option<u64>,
    cache: Option<Cache>,
}

#[derive(Deserialize)]
struct Cache {
    read: Option<u64>,
    write: Option<u64>,
}

#[derive(Deserialize)]
struct Times {
    created: Option<i64>,
}

// The database is copied first: even a read-only SQLite connection writes the `-shm` index beside a WAL database,
// and OpenCode's files are never touched.
pub fn read(db: &Path, since: i64) -> io::Result<Vec<Record>> {
    let copy = tempfile::tempdir()?;
    let target = copy.path().join("opencode.db");
    std::fs::copy(db, &target)?;
    let wal = wal_path(db);
    if wal.exists() {
        std::fs::copy(&wal, wal_path(&target))?;
    }
    query(&target, since).map_err(io::Error::other)
}

fn query(db: &Path, since: i64) -> rusqlite::Result<Vec<Record>> {
    let connection = Connection::open_with_flags(db, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    let mut statement = connection.prepare(
        "SELECT id, session_id, data FROM message WHERE time_created >= ?1 AND data LIKE '%\"assistant\"%'",
    )?;
    let rows = statement.query_map([since], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, String>(1)?,
            row.get::<_, String>(2)?,
        ))
    })?;
    let mut records = Vec::new();
    for row in rows {
        let (id, session, data) = row?;
        if let Some(record) = record(&id, &session, &data) {
            records.push(record);
        }
    }
    Ok(records)
}

// OpenCode keeps cache reads and writes out of `input`, and reasoning out of `output`.
fn record(id: &str, session: &str, data: &str) -> Option<Record> {
    let message: Message = serde_json::from_str(data).ok()?;
    if message.role.as_deref() != Some("assistant") {
        return None;
    }
    let counts = message.tokens?;
    let cache = counts.cache;
    Some(Record {
        at: message.time?.created?,
        model: message.model_id.unwrap_or_default(),
        session: session.to_string(),
        key: Some(key_of(&["opencode", id])),
        tokens: Tokens {
            input: counts.input.unwrap_or(0),
            cache_write: cache.as_ref().and_then(|cache| cache.write).unwrap_or(0),
            cache_write_1h: 0,
            cache_read: cache.as_ref().and_then(|cache| cache.read).unwrap_or(0),
            output: counts.output.unwrap_or(0) + counts.reasoning.unwrap_or(0),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Captured from OpenCode's `message` table on this Mac (the working folder is shortened).
    const REAL: &str = r#"{"parentID":"msg_e8cf75dee001IyQfH57rqxFma1","role":"assistant","mode":"build","agent":"build","path":{"cwd":"/tmp/workspace","root":"/"},"cost":0.0161064,"tokens":{"total":25437,"input":24968,"output":469,"reasoning":0,"cache":{"write":0,"read":0}},"modelID":"MiniMax-M3","providerID":"minimax","time":{"created":1780481482272,"completed":1780481502116},"finish":"stop"}"#;
    const CACHED: &str = r#"{"role":"assistant","cost":0,"tokens":{"total":11935,"input":10022,"output":73,"reasoning":5,"cache":{"write":0,"read":1840}},"modelID":"big-pickle","providerID":"opencode","time":{"created":1776683869614}}"#;
    const USER: &str = r#"{"role":"user","time":{"created":1776683869000}}"#;

    #[test]
    fn reads_a_real_message() {
        let record = record(
            "msg_e8cf75e20001AUBPulr8n2T1oM",
            "ses_17308a37effevef4OMKs0KS8gL",
            REAL,
        )
        .expect("record");
        assert_eq!(record.model, "MiniMax-M3");
        assert_eq!(record.at, 1_780_481_482_272);
        assert_eq!(record.session, "ses_17308a37effevef4OMKs0KS8gL");
        assert_eq!(record.tokens.processed(), 25437);
    }

    #[test]
    fn cache_reads_and_reasoning_are_their_own_counts() {
        let record = record("m", "s", CACHED).expect("record");
        assert_eq!(record.tokens.input, 10022);
        assert_eq!(record.tokens.cache_read, 1840);
        assert_eq!(record.tokens.output, 78);
        assert!(super::record("u", "s", USER).is_none());
    }

    #[test]
    fn reads_a_copy_of_the_database() {
        let dir = tempfile::tempdir().expect("temp dir");
        let db = dir.path().join("opencode.db");
        let connection = Connection::open(&db).expect("open");
        connection
            .execute_batch(
                "CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL);",
            )
            .expect("schema");
        for (id, created, data) in [
            ("a", 1_780_481_482_272_i64, REAL),
            ("b", 1_776_683_869_614, CACHED),
            ("c", 1_776_683_869_000, USER),
        ] {
            connection
                .execute(
                    "INSERT INTO message VALUES (?1, 's', ?2, ?2, ?3)",
                    rusqlite::params![id, created, data],
                )
                .expect("insert");
        }
        drop(connection);
        let before = std::fs::read(&db).expect("bytes");

        let records = read(&db, 1_778_000_000_000).expect("read");
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].model, "MiniMax-M3");
        assert_eq!(std::fs::read(&db).expect("bytes"), before);
    }
}
