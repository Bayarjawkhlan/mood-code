use std::borrow::Cow;
use std::io::BufRead;

use memchr::memmem;
use serde::Deserialize;

use super::scan::{Record, Tokens, for_each_line, key_of, parse_time};

#[derive(Deserialize)]
struct Line<'a> {
    #[serde(rename = "type", borrow)]
    kind: Option<Cow<'a, str>>,
    #[serde(borrow)]
    timestamp: Option<Cow<'a, str>>,
    #[serde(rename = "sessionId", borrow)]
    session_id: Option<Cow<'a, str>>,
    #[serde(rename = "requestId", borrow)]
    request_id: Option<Cow<'a, str>>,
    #[serde(borrow)]
    message: Option<Message<'a>>,
}

#[derive(Deserialize)]
struct Message<'a> {
    #[serde(borrow)]
    id: Option<Cow<'a, str>>,
    #[serde(borrow)]
    model: Option<Cow<'a, str>>,
    usage: Option<Usage>,
}

#[derive(Deserialize)]
struct Usage {
    input_tokens: Option<u64>,
    cache_creation_input_tokens: Option<u64>,
    cache_read_input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    cache_creation: Option<CacheCreation>,
}

#[derive(Deserialize)]
struct CacheCreation {
    ephemeral_1h_input_tokens: Option<u64>,
}

// Claude Code writes one line per streamed content block, each repeating the message's usage, so a message
// counts once by its id and request id.
pub fn parse(reader: impl BufRead, fallback_session: &str, since: i64) -> Vec<Record> {
    let usage = memmem::Finder::new(b"\"usage\"");
    let assistant = memmem::Finder::new(b"\"assistant\"");
    let mut seen = std::collections::HashSet::new();
    let mut records = Vec::new();
    for_each_line(reader, |line| {
        if usage.find(line).is_none() || assistant.find(line).is_none() {
            return;
        }
        let Some(record) = record(line, fallback_session) else {
            return;
        };
        if record.at < since || record.key.is_some_and(|key| !seen.insert(key)) {
            return;
        }
        records.push(record);
    });
    records
}

fn record(line: &[u8], fallback_session: &str) -> Option<Record> {
    let line: Line = serde_json::from_slice(line).ok()?;
    if line.kind.as_deref() != Some("assistant") {
        return None;
    }
    let message = line.message?;
    let usage = message.usage?;
    let cache_write = usage.cache_creation_input_tokens.unwrap_or(0);
    let tokens = Tokens {
        input: usage.input_tokens.unwrap_or(0),
        cache_write,
        cache_write_1h: usage
            .cache_creation
            .and_then(|cache| cache.ephemeral_1h_input_tokens)
            .unwrap_or(0)
            .min(cache_write),
        cache_read: usage.cache_read_input_tokens.unwrap_or(0),
        output: usage.output_tokens.unwrap_or(0),
    };
    let key = match (message.id.as_deref(), line.request_id.as_deref()) {
        (Some(id), Some(request)) => Some(key_of(&["claude", id, request])),
        (Some(id), None) => Some(key_of(&["claude", id])),
        _ => None,
    };
    Some(Record {
        at: parse_time(line.timestamp.as_deref()?)?,
        model: message.model.map(Cow::into_owned).unwrap_or_default(),
        session: line
            .session_id
            .map_or_else(|| fallback_session.to_string(), Cow::into_owned),
        key,
        tokens,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    // Captured from Claude Code 2.1.337 on 2026-12-06; the text content is scrubbed.
    const REAL: &str = r#"{"parentUuid":"35237d65-f6c4-4f30-91ec-1117d4901de2","isSidechain":false,"message":{"model":"claude-opus-5-5","id":"msg_011ChknBmUBRSTVsnBoxqcs3","type":"message","role":"assistant","content":[{"type":"text","text":"(scrubbed)"}],"container":null,"stop_reason":"end_turn","stop_sequence":null,"stop_details":null,"usage":{"input_tokens":2,"cache_creation_input_tokens":36353,"cache_read_input_tokens":11836,"output_tokens":412,"output_tokens_details":{"thinking_tokens":26},"server_tool_use":{"web_search_requests":0,"web_fetch_requests":0},"service_tier":"standard","cache_creation":{"ephemeral_1h_input_tokens":36353,"ephemeral_5m_input_tokens":0},"inference_geo":"global","iterations":[{"input_tokens":2,"output_tokens":412,"cache_read_input_tokens":11836,"cache_creation_input_tokens":36353,"cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":36353},"type":"message"}],"speed":"standard","fallback_credit":null},"input_transformations":[],"diagnostics":null,"context_management":null},"thinkingDurationMs":275,"thinkingDisplay":"updates","apiBlockIndex":0,"requestId":"req_011ChknBmJGJJufikeYRtquS","requestRef":"a43bc6e8-c315-46ef-a248-9837158a1e7c","requestedModel":"claude-opus-5-5","promptCacheRequested":"1h","type":"assistant","uuid":"0483e33f-c947-4605-b197-e1cfdd069e57","timestamp":"2026-12-06T16:22:27.467Z","advisorModel":"claude-opus-5-5","effort":"low","perTurnEffort":"low","madeBy":"model","sessionId":"399116ae-8bfe-4e41-a25d-f6d07b556161","version":"2.1.337","dataFlowOn":true}"#;

    // The same message again as its second streamed block.
    const REPEAT: &str = r#"{"type":"assistant","timestamp":"2026-12-06T16:22:28.001Z","sessionId":"399116ae-8bfe-4e41-a25d-f6d07b556161","requestId":"req_011ChknBmJGJJufikeYRtquS","message":{"id":"msg_011ChknBmUBRSTVsnBoxqcs3","model":"claude-opus-5-5","usage":{"input_tokens":2,"cache_creation_input_tokens":36353,"cache_read_input_tokens":11836,"output_tokens":412}}}"#;

    const SYNTHETIC: &str = r#"{"type":"assistant","timestamp":"2026-12-06T16:30:00.000Z","sessionId":"s","message":{"id":"x","model":"<synthetic>","usage":{"input_tokens":0,"output_tokens":0}}}"#;

    const USER: &str = r#"{"type":"user","timestamp":"2026-12-06T16:22:20.000Z","sessionId":"s","message":{"role":"user","content":"the assistant usage question"}}"#;

    fn parse_lines(lines: &[&str], since: i64) -> Vec<Record> {
        parse(lines.join("\n").as_bytes(), "file-stem", since)
    }

    #[test]
    fn reads_a_real_assistant_line() {
        let records = parse_lines(&[REAL], 0);
        assert_eq!(records.len(), 1);
        let record = &records[0];
        assert_eq!(record.model, "claude-opus-5-5");
        assert_eq!(record.session, "399116ae-8bfe-4e41-a25d-f6d07b556161");
        assert_eq!(
            record.at,
            parse_time("2026-12-06T16:22:27.467Z").expect("time")
        );
        assert_eq!(
            record.tokens,
            Tokens {
                input: 2,
                cache_write: 36353,
                cache_write_1h: 36353,
                cache_read: 11836,
                output: 412
            }
        );
    }

    #[test]
    fn counts_a_streamed_message_once() {
        let records = parse_lines(&[REAL, REPEAT, REAL], 0);
        assert_eq!(records.len(), 1);
        assert_eq!(
            records[0].key,
            Some(key_of(&[
                "claude",
                "msg_011ChknBmUBRSTVsnBoxqcs3",
                "req_011ChknBmJGJJufikeYRtquS"
            ]))
        );
    }

    #[test]
    fn skips_user_lines_and_old_or_broken_lines() {
        let since = parse_time("2026-12-07T00:00:00Z").expect("time");
        assert!(parse_lines(&[USER, "{not json", ""], 0).is_empty());
        assert!(parse_lines(&[REAL], since).is_empty());
        assert_eq!(parse_lines(&[SYNTHETIC], 0)[0].tokens.output, 0);
    }

    #[test]
    fn falls_back_to_the_file_name_for_the_session() {
        let line = r#"{"type":"assistant","timestamp":"2026-12-06T16:22:27Z","message":{"model":"claude-haiku-5-5","usage":{"input_tokens":5,"output_tokens":1}}}"#;
        let records = parse_lines(&[line], 0);
        assert_eq!(records[0].session, "file-stem");
        assert_eq!(records[0].key, None);
    }
}
