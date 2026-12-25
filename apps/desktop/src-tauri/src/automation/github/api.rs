use std::collections::HashMap;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{AppError, AppResult};
use crate::git::{failure, gh, output};

const GH_TIMEOUT: Duration = Duration::from_secs(60);
// Below this many calls left in the hour, polling waits for the reset so the owner's own `gh` use keeps working.
const REMAINING_FLOOR: u64 = 200;
const RETRY_BASE_SECS: i64 = 60;
const RETRY_MAX_SECS: i64 = 30 * 60;
// GitHub refuses comment bodies over 65,536 characters.
pub const BODY_MAX_CHARS: usize = 60_000;

#[derive(Debug, PartialEq)]
pub struct GhResponse {
    pub status: u16,
    headers: HashMap<String, String>,
    pub body: String,
}

impl GhResponse {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .get(&name.to_ascii_lowercase())
            .map(String::as_str)
    }

    pub fn is_ok(&self) -> bool {
        (200..300).contains(&self.status)
    }

    pub fn not_modified(&self) -> bool {
        self.status == 304
    }

    pub fn json(&self) -> AppResult<Value> {
        serde_json::from_str(&self.body).map_err(|error| {
            AppError::msg(format!(
                "GitHub sent a reply Mood Code cannot read: {error}"
            ))
        })
    }

    pub fn message(&self) -> String {
        serde_json::from_str::<Value>(&self.body)
            .ok()
            .and_then(|json| json["message"].as_str().map(str::to_string))
            .unwrap_or_else(|| format!("HTTP {}", self.status))
    }
}

// `gh api -i` prints the status line and headers before the body, on success and on HTTP errors alike.
pub fn parse_response(text: &str) -> Option<GhResponse> {
    let (head, body) = text
        .split_once("\r\n\r\n")
        .or_else(|| text.split_once("\n\n"))
        .unwrap_or((text, ""));
    let mut lines = head.lines();
    let status = lines
        .next()?
        .split_whitespace()
        .nth(1)?
        .parse::<u16>()
        .ok()?;
    let headers = lines
        .filter_map(|line| {
            let (name, value) = line.split_once(':')?;
            Some((name.trim().to_ascii_lowercase(), value.trim().to_string()))
        })
        .collect();
    Some(GhResponse {
        status,
        headers,
        body: body.to_string(),
    })
}

pub async fn get(path: &str, etag: Option<&str>) -> AppResult<GhResponse> {
    let mut command = gh();
    command.args(["api", "-i", "--method", "GET"]);
    if let Some(etag) = etag {
        command.args(["-H", &format!("If-None-Match: {etag}")]);
    }
    command.arg(path);
    let result = output(command, None, GH_TIMEOUT).await?;
    parse_response(&String::from_utf8_lossy(&result.stdout))
        .ok_or_else(|| failure(&result, "gh api failed"))
}

pub async fn signed_in_login() -> AppResult<String> {
    let mut command = gh();
    command.args(["api", "user", "--jq", ".login"]);
    let result = output(command, None, GH_TIMEOUT).await?;
    if !result.status.success() {
        return Err(failure(&result, "gh is not signed in to github.com"));
    }
    let login = String::from_utf8_lossy(&result.stdout).trim().to_string();
    if login.is_empty() {
        return Err(AppError::msg("gh is not signed in to github.com"));
    }
    Ok(login)
}

#[derive(Deserialize)]
pub struct User {
    pub login: String,
    pub id: u64,
}

pub async fn signed_in_user() -> AppResult<User> {
    let response = get("user", None).await?;
    if !response.is_ok() {
        return Err(AppError::msg("gh is not signed in to github.com"));
    }
    serde_json::from_value(response.json()?).map_err(|error| {
        AppError::msg(format!(
            "GitHub sent a reply Mood Code cannot read: {error}"
        ))
    })
}

// The body goes through stdin, so nothing an agent wrote can become a `gh` flag.
pub async fn post_comment(repo: &str, number: u64, body: &str) -> AppResult<Option<String>> {
    let mut command = gh();
    command.args([
        "api",
        "--method",
        "POST",
        &format!("repos/{repo}/issues/{number}/comments"),
        "--input",
        "-",
    ]);
    let payload = serde_json::json!({ "body": body }).to_string();
    let result = output(command, Some(&payload), GH_TIMEOUT).await?;
    if !result.status.success() {
        return Err(failure(&result, "Could not post the reply on GitHub"));
    }
    let posted: Value = serde_json::from_slice(&result.stdout).unwrap_or(Value::Null);
    Ok(posted["html_url"].as_str().map(str::to_string))
}

#[derive(Deserialize, Debug)]
pub struct Repository {
    pub full_name: String,
    pub default_branch: String,
    pub private: Option<bool>,
}

pub async fn repository(repo: &str) -> AppResult<Repository> {
    let response = get(&format!("repos/{repo}"), None).await?;
    if !response.is_ok() {
        return Err(AppError::msg(format!(
            "GitHub did not show {repo}: {}",
            response.message()
        )));
    }
    serde_json::from_value(response.json()?).map_err(|error| {
        AppError::msg(format!(
            "GitHub sent a reply Mood Code cannot read: {error}"
        ))
    })
}

#[derive(Serialize)]
pub struct DraftPull<'a> {
    pub title: &'a str,
    pub head: &'a str,
    pub base: &'a str,
    pub body: &'a str,
}

fn is_pull_of(url: &str, repo: &str) -> bool {
    let start = format!("https://github.com/{repo}/pull/");
    url.get(..start.len())
        .is_some_and(|begin| begin.eq_ignore_ascii_case(&start))
        && url[start.len()..].bytes().all(|byte| byte.is_ascii_digit())
}

// Resolves to the pull request's link, also to the one that is open for this branch already.
pub async fn open_draft(repo: &str, draft: &DraftPull<'_>) -> AppResult<String> {
    let mut payload = serde_json::to_value(draft)?;
    payload["draft"] = true.into();
    let mut command = gh();
    command.args([
        "api",
        "-i",
        "--method",
        "POST",
        &format!("repos/{repo}/pulls"),
        "--input",
        "-",
    ]);
    let result = output(command, Some(&payload.to_string()), GH_TIMEOUT).await?;
    let response = parse_response(&String::from_utf8_lossy(&result.stdout))
        .ok_or_else(|| failure(&result, "gh api failed"))?;
    let link = |value: &Value| {
        let url = value["html_url"].as_str()?;
        is_pull_of(url, repo).then(|| url.to_string())
    };
    if response.is_ok() {
        return link(&response.json()?)
            .ok_or_else(|| AppError::msg("GitHub did not name the pull request it opened"));
    }
    if response.body.contains("already exists") {
        let owner = repo.split('/').next().unwrap_or_default();
        let head = reqwest::Url::parse_with_params(
            "https://github.com",
            [
                ("state", "open"),
                ("head", &format!("{owner}:{}", draft.head)),
            ],
        )
        .ok()
        .and_then(|url| url.query().map(str::to_string))
        .unwrap_or_default();
        let open = get(&format!("repos/{repo}/pulls?{head}"), None)
            .await?
            .json()?;
        if let Some(url) = open.get(0).and_then(link) {
            return Ok(url);
        }
    }
    let why = response
        .json()
        .ok()
        .and_then(|json| json["errors"][0]["message"].as_str().map(str::to_string));
    Err(AppError::msg(format!(
        "GitHub did not open the draft pull request: {}",
        why.unwrap_or_else(|| response.message())
    )))
}

#[derive(Debug, PartialEq, Eq)]
pub enum Verdict {
    Go,
    // Unix seconds when polling may start again.
    RateLimited { until: i64 },
    Failed,
}

fn number(response: &GhResponse, name: &str) -> Option<i64> {
    response.header(name)?.parse().ok()
}

pub fn retry_after(failures: u32) -> i64 {
    let doubled = RETRY_BASE_SECS.saturating_mul(1_i64 << failures.min(10));
    doubled.min(RETRY_MAX_SECS)
}

// `failures` counts the rate limit answers in a row before this one, for GitHub's secondary limits that give no time.
pub fn verdict(response: &GhResponse, now: i64, failures: u32) -> Verdict {
    let remaining = number(response, "x-ratelimit-remaining");
    let reset = number(response, "x-ratelimit-reset").filter(|reset| *reset > now);
    if let Some(wait) = number(response, "retry-after") {
        return Verdict::RateLimited {
            until: now + wait.max(1),
        };
    }
    let limited = matches!(response.status, 403 | 429)
        && (remaining == Some(0)
            || response.status == 429
            || response.message().contains("rate limit"));
    if limited {
        return Verdict::RateLimited {
            until: reset
                .filter(|_| remaining == Some(0))
                .unwrap_or(now + retry_after(failures)),
        };
    }
    if response.is_ok() || response.not_modified() {
        return match (remaining, reset) {
            (Some(left), Some(reset)) if u64::try_from(left).unwrap_or(0) < REMAINING_FLOOR => {
                Verdict::RateLimited { until: reset }
            }
            _ => Verdict::Go,
        };
    }
    Verdict::Failed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn response(status: &str, headers: &[&str], body: &str) -> GhResponse {
        let mut text = format!("HTTP/2.0 {status}\r\n");
        for header in headers {
            text.push_str(header);
            text.push_str("\r\n");
        }
        text.push_str("\r\n");
        text.push_str(body);
        parse_response(&text).unwrap()
    }

    #[test]
    fn a_pull_request_is_named_only_by_its_own_link() {
        assert!(is_pull_of("https://github.com/rs/cors/pull/12", "RS/cors"));
        for bad in [
            "https://github.com/rs/cors/pull/12/files",
            "https://github.com/rs/other/pull/12",
            "https://evil.dev/rs/cors/pull/12",
        ] {
            assert!(!is_pull_of(bad, "rs/cors"), "{bad}");
        }
    }

    #[test]
    fn reads_the_status_headers_and_body_of_gh_api_i() {
        let text = include_str!("../../../tests/fixtures/bots/gh-api-i-comments.txt");
        let parsed = parse_response(text).unwrap();
        assert_eq!(parsed.status, 200);
        assert_eq!(
            parsed.header("ETag"),
            Some("W/\"13f25733abe356e1ebfaa2748ecb5060642e8e5ba4dcdcd408c29f6b084ee524\"")
        );
        assert_eq!(parsed.header("x-ratelimit-remaining"), Some("4952"));
        assert!(parsed.json().unwrap().is_array());
        let not_modified = response("304 Not Modified", &["Etag: W/\"a\""], "");
        assert!(not_modified.not_modified());
        assert_eq!(not_modified.body, "");
        assert_eq!(parse_response("gh: command not found"), None);
    }

    #[test]
    fn a_spent_limit_waits_for_the_reset() {
        let spent = response(
            "403 Forbidden",
            &["X-Ratelimit-Remaining: 0", "X-Ratelimit-Reset: 5000"],
            r#"{"message":"API rate limit exceeded for user ID 1."}"#,
        );
        assert_eq!(
            verdict(&spent, 1000, 0),
            Verdict::RateLimited { until: 5000 }
        );
    }

    #[test]
    fn retry_after_wins() {
        let secondary = response("429 Too Many Requests", &["Retry-After: 30"], "{}");
        assert_eq!(
            verdict(&secondary, 1000, 3),
            Verdict::RateLimited { until: 1030 }
        );
    }

    #[test]
    fn a_secondary_limit_without_a_time_backs_off_doubling() {
        let secondary = response(
            "403 Forbidden",
            &["X-Ratelimit-Remaining: 4000"],
            r#"{"message":"You have exceeded a secondary rate limit."}"#,
        );
        assert_eq!(
            verdict(&secondary, 1000, 0),
            Verdict::RateLimited { until: 1060 }
        );
        assert_eq!(
            verdict(&secondary, 1000, 2),
            Verdict::RateLimited { until: 1240 }
        );
        assert_eq!(
            verdict(&secondary, 1000, 30),
            Verdict::RateLimited {
                until: 1000 + RETRY_MAX_SECS
            }
        );
    }

    #[test]
    fn polling_pauses_before_the_owners_limit_runs_out() {
        let low = response(
            "200 OK",
            &["X-Ratelimit-Remaining: 12", "X-Ratelimit-Reset: 9000"],
            "[]",
        );
        assert_eq!(verdict(&low, 1000, 0), Verdict::RateLimited { until: 9000 });
        let fine = response(
            "200 OK",
            &["X-Ratelimit-Remaining: 4000", "X-Ratelimit-Reset: 9000"],
            "[]",
        );
        assert_eq!(verdict(&fine, 1000, 0), Verdict::Go);
        assert_eq!(
            verdict(&response("304 Not Modified", &[], ""), 1000, 0),
            Verdict::Go
        );
    }

    #[test]
    fn other_errors_are_failures() {
        let missing = response("404 Not Found", &[], r#"{"message":"Not Found"}"#);
        assert_eq!(verdict(&missing, 1000, 0), Verdict::Failed);
        assert_eq!(missing.message(), "Not Found");
        let denied = response(
            "403 Forbidden",
            &["X-Ratelimit-Remaining: 4000"],
            r#"{"message":"Resource not accessible"}"#,
        );
        assert_eq!(verdict(&denied, 1000, 0), Verdict::Failed);
    }
}
