use mood_protocol::handshake::Zeroizing;
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, HeaderMap, HeaderValue};
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::connections::http::{self, number, without_key};
use crate::connections::{Failure, now_ms};

pub const BASE: &str = "https://slack.com/api/";
const WAIT_USUAL_MS: i64 = 60_000;
const WAIT_MAX_MS: i64 = 60 * 60 * 1000;

pub struct Slack {
    client: reqwest::Client,
    base: String,
    token: Zeroizing<String>,
}

pub struct Said<T> {
    pub data: T,
    // What the token may do; Slack names it with every answer to a token's request.
    pub scopes: Option<Vec<String>>,
}

#[derive(Deserialize)]
struct Verdict {
    ok: bool,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    needed: Option<String>,
}

fn form(params: &[(&str, &str)]) -> String {
    reqwest::Url::parse_with_params("https://slack.com", params)
        .ok()
        .and_then(|url| url.query().map(str::to_string))
        .unwrap_or_default()
}

impl Slack {
    pub fn new(base: String, token: Zeroizing<String>) -> Result<Self, Failure> {
        Ok(Self {
            client: http::client("Slack")?,
            base,
            token,
        })
    }

    pub async fn call<T: DeserializeOwned>(
        &self,
        method: &str,
        params: &[(&str, &str)],
    ) -> Result<Said<T>, Failure> {
        let mut key = HeaderValue::from_str(&format!("Bearer {}", *self.token))
            .map_err(|_| Failure::Refused)?;
        key.set_sensitive(true);
        let request = self
            .client
            .post(format!("{}{method}", self.base))
            .header(AUTHORIZATION, key)
            .header(CONTENT_TYPE, "application/x-www-form-urlencoded")
            .body(form(params));
        let answer = http::send("Slack", request)
            .await
            .map_err(|failure| without_key(failure, &self.token))?;
        read(answer.status, &answer.headers, &answer.body, now_ms())
            .map_err(|failure| without_key(failure, &self.token))
    }
}

fn read<T: DeserializeOwned>(
    status: u16,
    headers: &HeaderMap,
    body: &[u8],
    now: i64,
) -> Result<Said<T>, Failure> {
    let value = serde_json::from_slice::<Value>(body).ok();
    let verdict = value
        .as_ref()
        .and_then(|value| Verdict::deserialize(value).ok());
    let error = verdict
        .as_ref()
        .and_then(|verdict| verdict.error.as_deref());
    if status == 429 || error == Some("ratelimited") || error == Some("rate_limited") {
        let wait = number(headers, "retry-after")
            .filter(|seconds| *seconds > 0)
            .map_or(WAIT_USUAL_MS, |seconds| seconds.saturating_mul(1000));
        return Err(Failure::Limited {
            until: now + wait.min(WAIT_MAX_MS),
        });
    }
    let unreadable = || Failure::Unsure("Slack sent an answer Mood Code cannot read.".into());
    match (verdict, value) {
        (Some(verdict), Some(value)) if verdict.ok => Ok(Said {
            data: serde_json::from_value(value).map_err(|_| unreadable())?,
            scopes: headers
                .get("x-oauth-scopes")
                .and_then(|scopes| scopes.to_str().ok())
                .map(|scopes| scopes.split(',').map(|scope| scope.trim().into()).collect()),
        }),
        (Some(verdict), _) => Err(failure_of(verdict)),
        _ if !(200..300).contains(&status) => {
            Err(Failure::Unsure(format!("Slack answered with {status}.")))
        }
        _ => Err(unreadable()),
    }
}

fn failure_of(verdict: Verdict) -> Failure {
    let error = verdict.error.unwrap_or_default();
    match error.as_str() {
        "invalid_auth"
        | "not_authed"
        | "account_inactive"
        | "token_revoked"
        | "token_expired"
        | "not_allowed_token_type" => Failure::Refused,
        "missing_scope" => {
            let needed = verdict.needed.unwrap_or_default();
            Failure::Other(format!(
                "The Slack app may not do that ({needed}). Paste the manifest again in the app's settings and install the app again."
            ))
        }
        "not_in_channel" | "channel_not_found" => Failure::NotThere(
            "The Slack app is not in that channel. Invite it there with /invite.".into(),
        ),
        "is_archived" => Failure::NotThere("That Slack channel is archived.".into()),
        "thread_not_found" => Failure::NotThere("That Slack thread is gone.".into()),
        "internal_error" | "fatal_error" | "request_timeout" | "service_unavailable" => {
            Failure::Unsure(format!("Slack says: {error}"))
        }
        _ => Failure::Other(format!("Slack says: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn failure(status: u16, headers: &[(&'static str, &str)], body: &str) -> Failure {
        let headers = headers
            .iter()
            .map(|(name, value)| {
                (
                    reqwest::header::HeaderName::from_static(name),
                    HeaderValue::from_str(value).unwrap(),
                )
            })
            .collect();
        match read::<Value>(status, &headers, body.as_bytes(), 1_000) {
            Ok(_) => panic!("{body}"),
            Err(failure) => failure,
        }
    }

    #[test]
    fn a_refused_token_is_told_from_a_limit_and_a_missing_scope() {
        for error in ["invalid_auth", "token_revoked", "account_inactive"] {
            let body = format!(r#"{{"ok":false,"error":"{error}"}}"#);
            assert_eq!(failure(200, &[], &body), Failure::Refused);
        }
        assert_eq!(
            failure(429, &[("retry-after", "30")], ""),
            Failure::Limited { until: 31_000 }
        );
        assert_eq!(
            failure(200, &[], r#"{"ok":false,"error":"ratelimited"}"#),
            Failure::Limited { until: 61_000 }
        );
        let missing = r#"{"ok":false,"error":"missing_scope","needed":"chat:write"}"#;
        assert!(
            matches!(failure(200, &[], missing), Failure::Other(text) if text.contains("chat:write"))
        );
        assert_eq!(
            failure(502, &[], "<html>"),
            Failure::Unsure("Slack answered with 502.".into())
        );
        let gone = r#"{"ok":false,"error":"not_in_channel"}"#;
        assert!(matches!(failure(200, &[], gone), Failure::NotThere(_)));
        let unclear = r#"{"ok":false,"error":"internal_error"}"#;
        assert!(matches!(failure(200, &[], unclear), Failure::Unsure(_)));
    }

    #[test]
    fn text_stays_one_value_of_the_form() {
        assert_eq!(
            form(&[("text", "a&channel=C2 b"), ("channel", "C1")]),
            "text=a%26channel%3DC2+b&channel=C1"
        );
    }
}
