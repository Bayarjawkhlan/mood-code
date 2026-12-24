use std::time::Duration;

use mood_protocol::handshake::Zeroizing;
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, HeaderMap, HeaderValue};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::appearance::themes::cause;
use crate::connections::{Failure, now_ms};

pub const ENDPOINT: &str = "https://api.linear.app/graphql";
const TIMEOUT: Duration = Duration::from_secs(30);
const BODY_MAX_BYTES: usize = 16 * 1024 * 1024;
const MESSAGE_MAX_CHARS: usize = 300;
const WAIT_USUAL_MS: i64 = 60_000;
// Linear counts by the hour, so a longer wait is a wrong clock or a wrong answer.
const WAIT_MAX_MS: i64 = 60 * 60 * 1000;

pub struct Linear {
    client: reqwest::Client,
    endpoint: String,
    key: Zeroizing<String>,
}

#[derive(Deserialize)]
struct Answer {
    data: Option<Value>,
    #[serde(default)]
    errors: Vec<GraphError>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct GraphError {
    message: String,
    extensions: Extensions,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Extensions {
    code: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
    user_presentable_message: Option<String>,
}

impl GraphError {
    // Linear names an error in `code` ("RATELIMITED") and in `type` ("authentication error").
    fn is(&self, name: &str) -> bool {
        let plain = |text: &str| {
            text.chars()
                .filter(char::is_ascii_alphanumeric)
                .collect::<String>()
                .to_ascii_lowercase()
        };
        [&self.extensions.code, &self.extensions.kind]
            .into_iter()
            .flatten()
            .any(|text| plain(text) == name)
    }

    fn text(&self) -> &str {
        self.extensions
            .user_presentable_message
            .as_deref()
            .unwrap_or(&self.message)
    }
}

impl Linear {
    pub fn new(endpoint: String, key: Zeroizing<String>) -> Result<Self, Failure> {
        // A redirect would carry the key to another address, so none is followed.
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(TIMEOUT)
            .redirect(reqwest::redirect::Policy::none())
            .https_only(!cfg!(test))
            .user_agent("Mood Code")
            .build()
            .map_err(|error| Failure::Other(format!("Could not reach Linear: {error}")))?;
        Ok(Self {
            client,
            endpoint,
            key,
        })
    }

    pub async fn ask<T: DeserializeOwned>(
        &self,
        query: &str,
        variables: Value,
    ) -> Result<T, Failure> {
        self.send(query, variables)
            .await
            .map_err(|failure| match failure {
                Failure::Other(text) => Failure::Other(without_key(&text, &self.key)),
                known => known,
            })
    }

    async fn send<T: DeserializeOwned>(&self, query: &str, variables: Value) -> Result<T, Failure> {
        let unreachable = |error: reqwest::Error| {
            Failure::Other(format!("Could not reach Linear: {}", cause(&error)))
        };
        let mut key = HeaderValue::from_str(&self.key).map_err(|_| Failure::Refused)?;
        key.set_sensitive(true);
        let body = serde_json::json!({ "query": query, "variables": variables }).to_string();
        let mut response = self
            .client
            .post(&self.endpoint)
            .header(AUTHORIZATION, key)
            .header(CONTENT_TYPE, "application/json")
            .body(body)
            .send()
            .await
            .map_err(unreachable)?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(unreachable)? {
            if bytes.len() + chunk.len() > BODY_MAX_BYTES {
                return Err(Failure::Other(
                    "Linear sent more than Mood Code reads at once.".into(),
                ));
            }
            bytes.extend_from_slice(&chunk);
        }
        read(
            response.status().as_u16(),
            response.headers(),
            &bytes,
            now_ms(),
        )
    }
}

fn without_key(text: &str, key: &str) -> String {
    text.replace(key, "[key]")
        .chars()
        .take(MESSAGE_MAX_CHARS)
        .collect()
}

fn number(headers: &HeaderMap, name: &str) -> Option<i64> {
    headers.get(name)?.to_str().ok()?.trim().parse().ok()
}

// `Retry-After` counts seconds. The resets are times in Unix milliseconds, and only the spent one says when to go on.
fn waits_until(headers: &HeaderMap, now: i64) -> i64 {
    let after = number(headers, "retry-after").map(|seconds| seconds.saturating_mul(1000));
    let reset = ["requests", "complexity"]
        .into_iter()
        .filter(|kind| number(headers, &format!("x-ratelimit-{kind}-remaining")) == Some(0))
        .filter_map(|kind| number(headers, &format!("x-ratelimit-{kind}-reset")))
        .max()
        .map(|at| at.saturating_sub(now));
    let wait = after
        .or(reset)
        .filter(|wait| *wait > 0)
        .unwrap_or(WAIT_USUAL_MS);
    now + wait.min(WAIT_MAX_MS)
}

// An answer with errors is no answer, although Linear can send part of the data and status 200 with them.
fn read<T: DeserializeOwned>(
    status: u16,
    headers: &HeaderMap,
    body: &[u8],
    now: i64,
) -> Result<T, Failure> {
    let answer = serde_json::from_slice::<Answer>(body).ok();
    let errors = answer.as_ref().map_or(&[][..], |answer| &answer.errors);
    let has = |name: &str| errors.iter().any(|error| error.is(name));
    if status == 429 || has("ratelimited") {
        return Err(Failure::Limited {
            until: waits_until(headers, now),
        });
    }
    if status == 401 || has("authenticationerror") {
        return Err(Failure::Refused);
    }
    if status == 403 || has("forbidden") {
        return Err(Failure::Other(
            "This Linear key may not read that. Give it the Read permission in Linear.".into(),
        ));
    }
    if let Some(error) = errors.first() {
        return Err(Failure::Other(format!("Linear says: {}", error.text())));
    }
    if !(200..300).contains(&status) {
        return Err(Failure::Other(format!("Linear answered with {status}.")));
    }
    let unreadable =
        |why: String| Failure::Other(format!("Linear sent an answer Mood Code cannot read{why}"));
    let data = answer
        .and_then(|answer| answer.data)
        .ok_or_else(|| unreadable(".".into()))?;
    serde_json::from_value(data).map_err(|error| unreadable(format!(": {error}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_000_000;

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        pairs
            .iter()
            .map(|(name, value)| {
                (
                    reqwest::header::HeaderName::from_static(name),
                    HeaderValue::from_str(value).unwrap(),
                )
            })
            .collect()
    }

    fn failure(status: u16, pairs: &[(&'static str, &str)], body: &str) -> Failure {
        read::<Value>(status, &headers(pairs), body.as_bytes(), NOW).unwrap_err()
    }

    const LIMITED: &str =
        r#"{"errors":[{"message":"Rate limit","extensions":{"code":"RATELIMITED"}}]}"#;

    #[test]
    fn a_rate_limit_waits_as_long_as_linear_says() {
        let until = |pairs: &[(&'static str, &str)]| match failure(429, pairs, LIMITED) {
            Failure::Limited { until } => until - NOW,
            other => panic!("{other:?}"),
        };
        assert_eq!(until(&[("retry-after", "30")]), 30_000);
        assert_eq!(
            until(&[
                ("x-ratelimit-requests-remaining", "12"),
                ("x-ratelimit-requests-reset", "1900000"),
                ("x-ratelimit-complexity-remaining", "0"),
                ("x-ratelimit-complexity-reset", "1200000"),
            ]),
            200_000
        );
        assert_eq!(until(&[]), WAIT_USUAL_MS);
        assert_eq!(until(&[("retry-after", "0")]), WAIT_USUAL_MS);
        assert_eq!(until(&[("retry-after", "99999999999999999")]), WAIT_MAX_MS);
        assert_eq!(
            failure(400, &[("retry-after", "5")], LIMITED),
            Failure::Limited { until: NOW + 5_000 }
        );
    }

    #[test]
    fn a_refused_key_is_told_from_a_missing_permission() {
        let by_type =
            r#"{"errors":[{"message":"x","extensions":{"type":"authentication error"}}]}"#;
        let by_code =
            r#"{"errors":[{"message":"x","extensions":{"code":"AUTHENTICATION_ERROR"}}]}"#;
        assert_eq!(failure(200, &[], by_type), Failure::Refused);
        assert_eq!(failure(400, &[], by_code), Failure::Refused);
        assert_eq!(failure(401, &[], "not json"), Failure::Refused);
        let forbidden = r#"{"errors":[{"message":"x","extensions":{"type":"forbidden"}}]}"#;
        assert!(
            matches!(failure(200, &[], forbidden), Failure::Other(text) if text.contains("Read permission"))
        );
    }

    #[test]
    fn errors_win_over_a_part_of_the_data() {
        let partly = r#"{"data":{"viewer":{"id":"1"}},"errors":[{"message":"Argument wrong"}]}"#;
        assert_eq!(
            failure(200, &[], partly),
            Failure::Other("Linear says: Argument wrong".into())
        );
        assert_eq!(
            failure(502, &[], "<html>"),
            Failure::Other("Linear answered with 502.".into())
        );
        assert!(matches!(
            failure(200, &[], r#"{"data":null}"#),
            Failure::Other(_)
        ));
    }
}
