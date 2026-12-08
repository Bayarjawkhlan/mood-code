use std::io::BufRead;

use memchr::memmem;
use serde_json::Value;

use super::scan::{Record, Tokens, for_each_line, key_of, parse_time};

const MARKERS: [&str; 4] = [
    "session_meta",
    "turn_context",
    "token_usage_record",
    "token_count",
];

// Newer Codex writes a `token_usage_record` per model response; older rollouts only have `token_count` events,
// which can repeat, so those count only when the running total moved.
pub fn parse(reader: impl BufRead, fallback_session: &str, since: i64) -> Vec<Record> {
    let finders: Vec<memmem::Finder> = MARKERS.iter().map(memmem::Finder::new).collect();
    let mut session = fallback_session.to_string();
    let mut model = String::new();
    let mut responses = Vec::new();
    let mut counts = Vec::new();
    let mut last_total: Option<Value> = None;
    for_each_line(reader, |line| {
        if !finders.iter().any(|finder| finder.find(line).is_some()) {
            return;
        }
        let Ok(line) = serde_json::from_slice::<Value>(line) else {
            return;
        };
        let payload = &line["payload"];
        let at = line["timestamp"].as_str().and_then(parse_time);
        match (line["type"].as_str(), payload["type"].as_str()) {
            (Some("session_meta"), _) => {
                if let Some(id) = payload["id"].as_str()
                    && session == fallback_session
                {
                    session = id.to_string();
                }
            }
            (Some("turn_context"), _) => {
                if let Some(name) = payload["model"].as_str() {
                    model = name.to_string();
                }
            }
            (Some("token_usage_record"), _) => {
                let Some(at) = at else { return };
                let response = payload["response_id"].as_str();
                responses.push(Record {
                    at,
                    model: model.clone(),
                    session: payload["session_id"]
                        .as_str()
                        .map_or_else(|| session.clone(), str::to_string),
                    key: response.map(|id| key_of(&["codex", id])),
                    tokens: tokens(&payload["usage"]),
                });
            }
            (Some("event_msg"), Some("token_count")) => {
                let info = &payload["info"];
                let total = &info["total_token_usage"];
                let Some(at) = at else { return };
                if info.is_null() || last_total.as_ref() == Some(total) {
                    return;
                }
                last_total = Some(total.clone());
                let stamp = line["timestamp"].as_str().unwrap_or_default();
                counts.push(Record {
                    at,
                    model: model.clone(),
                    session: session.clone(),
                    key: Some(key_of(&["codex", &session, stamp])),
                    tokens: tokens(&info["last_token_usage"]),
                });
            }
            _ => {}
        }
    });
    let records = if responses.is_empty() {
        counts
    } else {
        responses
    };
    records
        .into_iter()
        .filter(|record| record.at >= since)
        .collect()
}

// OpenAI counts cached and cache-written tokens inside `input_tokens`, and reasoning inside `output_tokens`.
fn tokens(usage: &Value) -> Tokens {
    let count = |name: &str| usage[name].as_u64().unwrap_or(0);
    let cache_read = count("cached_input_tokens");
    let cache_write = count("cache_write_input_tokens");
    Tokens {
        input: count("input_tokens").saturating_sub(cache_read + cache_write),
        cache_write,
        cache_write_1h: 0,
        cache_read,
        output: count("output_tokens"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Captured from Codex 0.172.0 on 2026-12-06; instructions and rate limits removed.
    const META: &str = r#"{"timestamp":"2026-12-06T17:15:36.871Z","ordinal":0,"type":"session_meta","payload":{"id":"01a24c5a-9c05-7ce1-b304-e84ae44d83fd","timestamp":"2026-12-06T17:15:36.710Z","cli_version":"0.172.0","originator":"mood-code","model_provider":"openai"}}"#;
    const TURN: &str = r#"{"timestamp":"2026-12-06T17:15:38.793Z","ordinal":9,"type":"turn_context","payload":{"turn_id":"01a24c5a-9e07-7d33-97f3-c92e9e5d02b8","model":"gpt-6-luna","effort":"low"}}"#;
    const RECORD_1: &str = r#"{"timestamp":"2026-12-06T17:15:40.414Z","ordinal":15,"type":"token_usage_record","payload":{"thread_id":"01a24c5a-9c05-7ce1-b304-e84ae44d83fd","turn_id":"01a24c5a-9e07-7d33-97f3-c92e9e5d02b8","session_id":"01a24c5a-9c05-7ce1-b304-e84ae44d83fd","root_turn_id":"01a24c5a-9e07-7d33-97f3-c92e9e5d02b8","response_id":"resp_0e909f8072ed88ed016b15983b09b887d0b56e70df826bc94f","usage":{"input_tokens":20843,"cached_input_tokens":7296,"cache_write_input_tokens":0,"output_tokens":50,"reasoning_output_tokens":0,"total_tokens":20893},"turn_token_usage":{"input_tokens":20843,"cached_input_tokens":7296,"cache_write_input_tokens":0,"output_tokens":50,"reasoning_output_tokens":0,"total_tokens":20893},"thread_token_usage":{"input_tokens":20843,"cached_input_tokens":7296,"cache_write_input_tokens":0,"output_tokens":50,"reasoning_output_tokens":0,"total_tokens":20893}}}"#;
    const COUNT_1: &str = r#"{"timestamp":"2026-12-06T17:15:40.698Z","ordinal":18,"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":20843,"cached_input_tokens":7296,"cache_write_input_tokens":0,"output_tokens":50,"reasoning_output_tokens":0,"total_tokens":20893},"last_token_usage":{"input_tokens":20843,"cached_input_tokens":7296,"cache_write_input_tokens":0,"output_tokens":50,"reasoning_output_tokens":0,"total_tokens":20893},"last_usage_includes_reasoning":true,"model_context_window":258400}}}"#;
    const RECORD_2: &str = r#"{"timestamp":"2026-12-06T17:15:43.510Z","ordinal":21,"type":"token_usage_record","payload":{"thread_id":"01a24c5a-9c05-7ce1-b304-e84ae44d83fd","turn_id":"01a24c5a-9e07-7d33-97f3-c92e9e5d02b8","session_id":"01a24c5a-9c05-7ce1-b304-e84ae44d83fd","root_turn_id":"01a24c5a-9e07-7d33-97f3-c92e9e5d02b8","response_id":"resp_0e909f8072ed88ed016b15983d2eec87d089e8a3bf6184d3ca","usage":{"input_tokens":20923,"cached_input_tokens":20736,"cache_write_input_tokens":0,"output_tokens":80,"reasoning_output_tokens":0,"total_tokens":21003},"turn_token_usage":{"input_tokens":41766,"cached_input_tokens":28032,"cache_write_input_tokens":0,"output_tokens":130,"reasoning_output_tokens":0,"total_tokens":41896},"thread_token_usage":{"input_tokens":41766,"cached_input_tokens":28032,"cache_write_input_tokens":0,"output_tokens":130,"reasoning_output_tokens":0,"total_tokens":41896}}}"#;
    const COUNT_2: &str = r#"{"timestamp":"2026-12-06T17:15:43.511Z","ordinal":22,"type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":41766,"cached_input_tokens":28032,"cache_write_input_tokens":0,"output_tokens":130,"reasoning_output_tokens":0,"total_tokens":41896},"last_token_usage":{"input_tokens":20923,"cached_input_tokens":20736,"cache_write_input_tokens":0,"output_tokens":80,"reasoning_output_tokens":0,"total_tokens":21003},"last_usage_includes_reasoning":true,"model_context_window":258400}}}"#;
    const COUNT_2_AGAIN: &str = r#"{"timestamp":"2026-12-06T17:15:44.000Z","type":"event_msg","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":41766,"cached_input_tokens":28032,"cache_write_input_tokens":0,"output_tokens":130,"reasoning_output_tokens":0,"total_tokens":41896},"last_token_usage":{"input_tokens":20923,"cached_input_tokens":20736,"cache_write_input_tokens":0,"output_tokens":80,"reasoning_output_tokens":0,"total_tokens":21003}}}}"#;

    fn parse_lines(lines: &[&str]) -> Vec<Record> {
        parse(lines.join("\n").as_bytes(), "rollout-file", 0)
    }

    #[test]
    fn reads_one_record_per_response() {
        let records = parse_lines(&[META, TURN, RECORD_1, COUNT_1, RECORD_2, COUNT_2]);
        assert_eq!(records.len(), 2);
        assert_eq!(records[0].model, "gpt-6-luna");
        assert_eq!(records[0].session, "01a24c5a-9c05-7ce1-b304-e84ae44d83fd");
        assert_eq!(
            records[0].tokens,
            Tokens {
                input: 20843 - 7296,
                cache_write: 0,
                cache_write_1h: 0,
                cache_read: 7296,
                output: 50
            }
        );
        assert_eq!(records[1].tokens.processed(), 21003);
        assert_eq!(
            records[1].key,
            Some(key_of(&[
                "codex",
                "resp_0e909f8072ed88ed016b15983d2eec87d089e8a3bf6184d3ca"
            ]))
        );
    }

    #[test]
    fn older_rollouts_count_token_events_once() {
        let records = parse_lines(&[META, TURN, COUNT_1, COUNT_2, COUNT_2_AGAIN]);
        assert_eq!(records.len(), 2);
        let total: u64 = records.iter().map(|record| record.tokens.processed()).sum();
        assert_eq!(total, 41896);
    }

    #[test]
    fn the_model_follows_the_latest_turn() {
        let next_turn = TURN.replace("gpt-6-luna", "gpt-5.6-luna");
        let records = parse_lines(&[META, TURN, RECORD_1, &next_turn, RECORD_2]);
        assert_eq!(records[0].model, "gpt-6-luna");
        assert_eq!(records[1].model, "gpt-5.6-luna");
    }

    #[test]
    fn without_session_meta_the_file_names_the_session() {
        let records = parse_lines(&[TURN, COUNT_1]);
        assert_eq!(records[0].session, "rollout-file");
    }
}
