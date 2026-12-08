use std::collections::HashMap;
use std::io::BufRead;

use serde::Deserialize;

use super::scan::{Record, Tokens, for_each_line, key_of, parse_time};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Line {
    session_id: Option<String>,
    id: Option<String>,
    timestamp: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
    model: Option<String>,
    tokens: Option<Counts>,
}

#[derive(Deserialize)]
struct Counts {
    input: Option<u64>,
    output: Option<u64>,
    cached: Option<u64>,
    thoughts: Option<u64>,
    tool: Option<u64>,
}

// Gemini CLI appends a whole message again when its tokens arrive, so the last copy of each id wins. Its counts
// follow the Gemini API: `input` includes `cached`; `tool` and `thoughts` are counted apart.
pub fn parse(reader: impl BufRead, fallback_session: &str, since: i64) -> Vec<Record> {
    let mut session = fallback_session.to_string();
    let mut order: Vec<String> = Vec::new();
    let mut messages: HashMap<String, Record> = HashMap::new();
    for_each_line(reader, |line| {
        let Ok(line) = serde_json::from_slice::<Line>(line) else {
            return;
        };
        if let Some(id) = line.session_id
            && line.id.is_none()
        {
            session = id;
            return;
        }
        if line.kind.as_deref() != Some("gemini") {
            return;
        }
        let (Some(id), Some(counts), Some(at)) = (
            line.id,
            line.tokens,
            line.timestamp.as_deref().and_then(parse_time),
        ) else {
            return;
        };
        let cached = counts.cached.unwrap_or(0);
        let tokens = Tokens {
            input: (counts.input.unwrap_or(0) + counts.tool.unwrap_or(0)).saturating_sub(cached),
            cache_write: 0,
            cache_write_1h: 0,
            cache_read: cached,
            output: counts.output.unwrap_or(0) + counts.thoughts.unwrap_or(0),
        };
        let record = Record {
            at,
            model: line.model.unwrap_or_default(),
            session: String::new(),
            key: None,
            tokens,
        };
        if messages.insert(id.clone(), record).is_none() {
            order.push(id);
        }
    });
    order
        .into_iter()
        .filter_map(|id| {
            let mut record = messages.remove(&id)?;
            record.key = Some(key_of(&["gemini", &session, &id]));
            record.session.clone_from(&session);
            Some(record)
        })
        .filter(|record| record.at >= since)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    // The metadata and user lines are captured from Gemini CLI on 2026-12-08 (prompt scrubbed). No reply on this
    // Mac carries tokens yet, so the reply lines follow chatRecordingService.ts: a first copy without tokens, then
    // the same id again once they arrive.
    const META: &str = r#"{"sessionId":"5c769123-26c6-49a0-94ac-e88c4eb5d9ed","projectHash":"f7e2978c51566b8a4621510cd9b65d05613343f1814baa725bbe3ccb0d5e660f","startTime":"2026-12-08T06:46:29.422Z","lastUpdated":"2026-12-08T06:46:29.422Z","kind":"main"}"#;
    const USER: &str = r#"{"id":"d04923d38bb0f6017037e74183378ef4","timestamp":"2026-12-08T06:46:29.423Z","type":"user","content":[{"text":"(scrubbed)"}]}"#;
    const SET: &str = r#"{"$set":{"lastUpdated":"2026-12-08T06:46:29.424Z"}}"#;
    const REPLY: &str = r#"{"id":"a1","timestamp":"2026-12-08T06:46:35.000Z","type":"gemini","content":"(scrubbed)","model":"gemini-3.5-flash"}"#;
    const REPLY_TOKENS: &str = r#"{"id":"a1","timestamp":"2026-12-08T06:46:35.000Z","type":"gemini","content":"(scrubbed)","model":"gemini-3.5-flash","tokens":{"input":12000,"output":300,"cached":8000,"thoughts":120,"tool":50,"total":12470}}"#;

    #[test]
    fn counts_the_last_copy_of_each_reply() {
        let text = [META, USER, SET, REPLY, SET, REPLY_TOKENS, SET].join("\n");
        let records = parse(text.as_bytes(), "session-file", 0);
        assert_eq!(records.len(), 1);
        let record = &records[0];
        assert_eq!(record.session, "5c769123-26c6-49a0-94ac-e88c4eb5d9ed");
        assert_eq!(record.model, "gemini-3.5-flash");
        assert_eq!(
            record.tokens,
            Tokens {
                input: 4050,
                cache_write: 0,
                cache_write_1h: 0,
                cache_read: 8000,
                output: 420
            }
        );
        assert_eq!(record.tokens.processed(), 12470);
    }

    #[test]
    fn a_session_with_only_user_lines_has_no_records() {
        let text = [META, USER, SET].join("\n");
        assert!(parse(text.as_bytes(), "s", 0).is_empty());
    }
}
