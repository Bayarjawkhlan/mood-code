mod claude;
mod codex;
pub mod dashboard;
mod gemini;
mod opencode;
mod prices;
pub mod scan;

use std::collections::HashMap;
use std::process::Stdio;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{ChildStdout, Command};

use crate::agents::{AccountRef, AgentKind};
use crate::error::{AppError, AppResult, blocking};
use crate::providers::accounts::{self, keychain};

const CLAUDE_USAGE_URL: &str = "https://api.anthropic.com/api/oauth/usage";
const CLAUDE_TIMEOUT: Duration = Duration::from_secs(10);
const CODEX_TIMEOUT: Duration = Duration::from_secs(15);
const FIVE_HOURS_MINS: i64 = 300;
const WEEK_MINS: i64 = 10_080;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum WindowKind {
    FiveHour,
    Weekly,
    WeeklyModel { label: String },
    Other { label: String },
}

impl WindowKind {
    fn rank(&self) -> u8 {
        match self {
            Self::FiveHour => 0,
            Self::Weekly => 1,
            Self::WeeklyModel { .. } => 2,
            Self::Other { .. } => 3,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageWindow {
    #[serde(flatten)]
    pub kind: WindowKind,
    pub used_fraction: f64,
    // Unix milliseconds, so the frontend can pass it straight to `new Date()`.
    pub resets_at: Option<i64>,
}

pub fn sort_windows(windows: &mut [UsageWindow]) {
    windows.sort_by_key(|window| window.kind.rank());
}

pub fn seconds_to_millis(seconds: i64) -> i64 {
    seconds.saturating_mul(1000)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UsageSource {
    Api,
    Cli,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    windows: Vec<UsageWindow>,
    // Unix milliseconds.
    fetched_at: i64,
    source: UsageSource,
}

#[derive(Debug, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum UsageRead {
    Fresh { usage: Usage },
    NotSignedIn,
    TokenExpired,
    KeychainDenied,
}

#[tauri::command]
pub async fn usage_read(account: AccountRef) -> AppResult<UsageRead> {
    match account.provider {
        AgentKind::Claude => claude_usage(account.config_dir).await,
        AgentKind::Codex => codex_usage(account.config_dir).await,
        kind => Err(AppError::msg(format!(
            "Usage limits are shown for Claude and Codex only, not {}",
            crate::agents::provider::provider(kind).label()
        ))),
    }
}

fn fresh(windows: Vec<UsageWindow>, source: UsageSource) -> UsageRead {
    UsageRead::Fresh {
        usage: Usage {
            windows,
            fetched_at: now_millis(),
            source,
        },
    }
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or_default()
}

// Deliberately no Debug or Serialize: the token must never reach a log, an error or the frontend.
#[derive(Clone)]
struct AccessToken {
    secret: String,
    expires_at: Option<i64>,
}

impl AccessToken {
    fn is_expired(&self) -> bool {
        self.expires_at
            .is_some_and(|expires| expires <= now_millis())
    }
}

enum Credential {
    Token(AccessToken),
    Expired,
    Denied,
    Missing,
}

// Keyed by keychain service. Each keychain read can prompt, so a token is read again only once it stops working.
static CLAUDE_TOKENS: LazyLock<Mutex<HashMap<String, AccessToken>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn cached_token(service: &str) -> AppResult<Option<AccessToken>> {
    let tokens = CLAUDE_TOKENS
        .lock()
        .map_err(|error| AppError::msg(error.to_string()))?;
    Ok(tokens
        .get(service)
        .filter(|token| !token.is_expired())
        .cloned())
}

fn cache_token(service: &str, token: Option<AccessToken>) -> AppResult<()> {
    let mut tokens = CLAUDE_TOKENS
        .lock()
        .map_err(|error| AppError::msg(error.to_string()))?;
    match token {
        Some(token) => tokens.insert(service.to_string(), token),
        None => tokens.remove(service),
    };
    Ok(())
}

enum Fetched {
    Usage(UsageRead),
    Unauthorized,
}

#[derive(Deserialize)]
struct CredentialFile {
    #[serde(rename = "claudeAiOauth")]
    oauth: Option<OauthCredential>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OauthCredential {
    access_token: Option<String>,
    expires_at: Option<i64>,
}

fn parse_credential(bytes: &[u8]) -> Credential {
    let Some(oauth) = serde_json::from_slice::<CredentialFile>(bytes)
        .ok()
        .and_then(|file| file.oauth)
    else {
        return Credential::Missing;
    };
    match oauth.access_token {
        None => Credential::Missing,
        Some(secret) => {
            let token = AccessToken {
                secret,
                expires_at: oauth.expires_at,
            };
            if token.is_expired() {
                Credential::Expired
            } else {
                Credential::Token(token)
            }
        }
    }
}

// Never refreshes the token: refreshing would rotate the CLI's refresh token under its feet.
fn claude_credential(service: &str, config_dir: Option<&str>) -> AppResult<Credential> {
    match keychain::read(service)? {
        keychain::Read::Found(bytes) => Ok(parse_credential(&bytes)),
        keychain::Read::Denied => Ok(Credential::Denied),
        keychain::Read::NotFound => {
            let file =
                accounts::config_path(AgentKind::Claude, config_dir)?.join(".credentials.json");
            Ok(std::fs::read(file).map_or(Credential::Missing, |bytes| parse_credential(&bytes)))
        }
    }
}

async fn claude_usage(config_dir: Option<String>) -> AppResult<UsageRead> {
    let service = accounts::claude_keychain_service(config_dir.as_deref());
    if let Some(token) = cached_token(&service)? {
        match fetch_claude_usage(token).await? {
            Fetched::Usage(usage) => return Ok(usage),
            Fetched::Unauthorized => cache_token(&service, None)?,
        }
    }
    let read_service = service.clone();
    let credential =
        blocking(move || claude_credential(&read_service, config_dir.as_deref())).await?;
    let token = match credential {
        Credential::Token(token) => token,
        Credential::Expired => return Ok(UsageRead::TokenExpired),
        Credential::Denied => return Ok(UsageRead::KeychainDenied),
        Credential::Missing => return Ok(UsageRead::NotSignedIn),
    };
    cache_token(&service, Some(token.clone()))?;
    match fetch_claude_usage(token).await? {
        Fetched::Usage(usage) => Ok(usage),
        Fetched::Unauthorized => {
            cache_token(&service, None)?;
            Ok(UsageRead::TokenExpired)
        }
    }
}

async fn fetch_claude_usage(token: AccessToken) -> AppResult<Fetched> {
    let client = reqwest::Client::builder()
        .timeout(CLAUDE_TIMEOUT)
        .build()
        .map_err(|error| AppError::msg(format!("Could not set up the usage request: {error}")))?;
    let response = client
        .get(CLAUDE_USAGE_URL)
        .bearer_auth(&token.secret)
        .header("anthropic-beta", "oauth-2025-04-20")
        .send()
        .await
        .map_err(|error| AppError::msg(format!("Could not reach Anthropic for usage: {error}")))?;
    drop(token);
    let status = response.status();
    if status == reqwest::StatusCode::UNAUTHORIZED {
        return Ok(Fetched::Unauthorized);
    }
    if !status.is_success() {
        return Err(AppError::msg(format!(
            "Anthropic usage request failed (HTTP {status})"
        )));
    }
    let bytes = response
        .bytes()
        .await
        .map_err(|error| AppError::msg(format!("Could not read the usage response: {error}")))?;
    let body: Value = serde_json::from_slice(&bytes)?;
    Ok(Fetched::Usage(fresh(
        parse_claude_usage(&body),
        UsageSource::Api,
    )))
}

// The endpoint reports utilisation as a percentage (0–100), checked against a live response on 2026-12-04.
fn percent_to_fraction(percent: f64) -> f64 {
    (percent / 100.0).clamp(0.0, 1.0)
}

fn parse_claude_usage(body: &Value) -> Vec<UsageWindow> {
    let mut windows = match body.get("limits").and_then(Value::as_array) {
        Some(limits) if !limits.is_empty() => limits.iter().filter_map(claude_limit).collect(),
        _ => legacy_claude_windows(body),
    };
    sort_windows(&mut windows);
    windows
}

fn claude_limit(limit: &Value) -> Option<UsageWindow> {
    let model = limit
        .pointer("/scope/model/display_name")
        .and_then(Value::as_str)
        .map(str::to_string);
    let kind = match (limit.get("kind").and_then(Value::as_str)?, model) {
        ("session", _) => WindowKind::FiveHour,
        ("weekly_all", _) => WindowKind::Weekly,
        (name, Some(label)) if name.starts_with("weekly") => WindowKind::WeeklyModel { label },
        (_, Some(label)) => WindowKind::Other { label },
        (name, None) => WindowKind::Other {
            label: name.replace('_', " "),
        },
    };
    let percent = limit
        .get("percent_precise")
        .and_then(Value::as_f64)
        .or_else(|| limit.get("percent").and_then(Value::as_f64))?;
    Some(UsageWindow {
        kind,
        used_fraction: percent_to_fraction(percent),
        resets_at: limit
            .get("resets_at")
            .and_then(Value::as_str)
            .and_then(parse_rfc3339)
            .map(seconds_to_millis),
    })
}

fn legacy_claude_windows(body: &Value) -> Vec<UsageWindow> {
    let model = |label: &str| WindowKind::WeeklyModel {
        label: label.to_string(),
    };
    let named = [
        ("five_hour", WindowKind::FiveHour),
        ("seven_day", WindowKind::Weekly),
        ("seven_day_opus", model("Opus")),
        ("seven_day_sonnet", model("Sonnet")),
    ];
    let mut windows: Vec<UsageWindow> = named
        .into_iter()
        .filter_map(|(key, kind)| claude_window(body.get(key)?, kind))
        .collect();
    let scoped = body
        .get("model_scoped")
        .and_then(Value::as_array)
        .into_iter()
        .flatten();
    windows.extend(scoped.filter_map(|entry| {
        let label = entry
            .get("display_name")
            .and_then(Value::as_str)?
            .to_string();
        claude_window(entry, WindowKind::WeeklyModel { label })
    }));
    windows
}

fn claude_window(window: &Value, kind: WindowKind) -> Option<UsageWindow> {
    Some(UsageWindow {
        kind,
        used_fraction: percent_to_fraction(window.get("utilization").and_then(Value::as_f64)?),
        resets_at: window
            .get("resets_at")
            .and_then(Value::as_str)
            .and_then(parse_rfc3339)
            .map(seconds_to_millis),
    })
}

// Parses "2026-12-04T06:10:00.441074+00:00" (or "...Z") to epoch seconds.
fn parse_rfc3339(text: &str) -> Option<i64> {
    let number = |range: std::ops::Range<usize>| text.get(range)?.parse::<i64>().ok();
    let (year, month, day) = (number(0..4)?, number(5..7)?, number(8..10)?);
    let (hour, minute, second) = (number(11..13)?, number(14..16)?, number(17..19)?);
    let rest = text.get(19..)?;
    let zone = rest.trim_start_matches(|c: char| c == '.' || c.is_ascii_digit());
    let offset = match zone {
        "Z" | "z" => 0,
        _ => {
            let sign = match zone.chars().next()? {
                '+' => 1,
                '-' => -1,
                _ => return None,
            };
            let hours = zone.get(1..3)?.parse::<i64>().ok()?;
            let minutes = zone.get(4..6)?.parse::<i64>().ok()?;
            sign * (hours * 3600 + minutes * 60)
        }
    };
    let days = days_from_civil(year, month, day);
    Some(days * 86_400 + hour * 3600 + minute * 60 + second - offset)
}

// Howard Hinnant's days_from_civil: days since 1970-01-01 in the proleptic Gregorian calendar.
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let day_of_year = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

async fn codex_usage(config_dir: Option<String>) -> AppResult<UsageRead> {
    let dir = config_dir.clone();
    if !blocking(move || Ok(accounts::is_signed_in(AgentKind::Codex, dir.as_deref()))).await? {
        return Ok(UsageRead::NotSignedIn);
    }
    let result = tokio::time::timeout(CODEX_TIMEOUT, codex_rate_limits(config_dir.as_deref()))
        .await
        .map_err(|_| AppError::msg("Codex did not report usage within 15 seconds"))??;
    Ok(fresh(parse_codex_limits(&result), UsageSource::Cli))
}

// The child is spawned with kill_on_drop, so a timeout that drops this future also ends the process.
async fn codex_rate_limits(config_dir: Option<&str>) -> AppResult<Value> {
    let mut command = Command::new("codex");
    command
        .arg("app-server")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if let Some(dir) = config_dir {
        command.env("CODEX_HOME", dir);
    }
    let mut child = command
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not start codex app-server: {error}")))?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| AppError::msg("codex app-server has no stdin"))?;
    let mut lines = BufReader::new(
        child
            .stdout
            .take()
            .ok_or_else(|| AppError::msg("codex app-server has no stdout"))?,
    )
    .lines();

    let initialize = json!({"id": 1, "method": "initialize", "params": {"clientInfo": {
        "name": "mood-code", "title": "Mood Code", "version": env!("CARGO_PKG_VERSION")
    }}});
    send(&mut stdin, &initialize).await?;
    response(&mut lines, 1).await?;
    send(&mut stdin, &json!({"method": "initialized"})).await?;
    send(
        &mut stdin,
        &json!({"id": 2, "method": "account/rateLimits/read"}),
    )
    .await?;
    let result = response(&mut lines, 2).await;
    let _ = child.kill().await;
    result
}

async fn send(stdin: &mut tokio::process::ChildStdin, message: &Value) -> AppResult<()> {
    let mut line = serde_json::to_vec(message)?;
    line.push(b'\n');
    stdin.write_all(&line).await?;
    stdin.flush().await?;
    Ok(())
}

async fn response(lines: &mut Lines<BufReader<ChildStdout>>, id: i64) -> AppResult<Value> {
    while let Some(line) = lines.next_line().await? {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if message.get("id").and_then(Value::as_i64) != Some(id) {
            continue;
        }
        if let Some(error) = message.get("error") {
            let text = error
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("unknown error");
            return Err(AppError::msg(format!("Codex could not read usage: {text}")));
        }
        return Ok(message.get("result").cloned().unwrap_or(Value::Null));
    }
    Err(AppError::msg(
        "codex app-server exited before reporting usage",
    ))
}

fn parse_codex_limits(result: &Value) -> Vec<UsageWindow> {
    let main = result.get("rateLimits");
    let main_id = main
        .and_then(|limits| limits.get("limitId"))
        .and_then(Value::as_str);
    let snapshots: Vec<&Value> = match result.get("rateLimitsByLimitId").and_then(Value::as_object)
    {
        Some(by_id) if !by_id.is_empty() => by_id.values().collect(),
        _ => main.into_iter().collect(),
    };
    let mut windows: Vec<UsageWindow> = snapshots
        .into_iter()
        .flat_map(|snapshot| {
            let id = snapshot.get("limitId").and_then(Value::as_str);
            codex_snapshot_windows(snapshot, main_id.is_none() || id == main_id)
        })
        .collect();
    sort_windows(&mut windows);
    windows
}

// The main snapshot holds the plan's own windows; any other snapshot is a per-model limit.
pub fn codex_snapshot_windows(snapshot: &Value, is_main: bool) -> Vec<UsageWindow> {
    let name = snapshot
        .get("limitName")
        .and_then(Value::as_str)
        .or_else(|| snapshot.get("limitId").and_then(Value::as_str))
        .unwrap_or("Codex");
    ["primary", "secondary"]
        .into_iter()
        .filter_map(|slot| codex_window(snapshot.get(slot)?, is_main, name))
        .collect()
}

fn codex_window(window: &Value, is_main: bool, name: &str) -> Option<UsageWindow> {
    let used = window.get("usedPercent").and_then(Value::as_f64)?;
    let minutes = window.get("windowDurationMins").and_then(Value::as_i64);
    let kind = match (is_main, minutes) {
        (true, Some(FIVE_HOURS_MINS)) => WindowKind::FiveHour,
        (true, Some(WEEK_MINS)) => WindowKind::Weekly,
        (true, Some(minutes)) => WindowKind::Other {
            label: window_label(minutes),
        },
        (true, None) => WindowKind::Other {
            label: name.to_string(),
        },
        (false, Some(WEEK_MINS) | None) => WindowKind::WeeklyModel {
            label: name.to_string(),
        },
        (false, Some(minutes)) => WindowKind::Other {
            label: format!("{name} · {}", window_label(minutes)),
        },
    };
    Some(UsageWindow {
        kind,
        used_fraction: percent_to_fraction(used),
        resets_at: window
            .get("resetsAt")
            .and_then(Value::as_i64)
            .map(seconds_to_millis),
    })
}

fn window_label(minutes: i64) -> String {
    match minutes {
        m if m % 1440 == 0 => format!("{}-day", m / 1440),
        m if m % 60 == 0 => format!("{}-hour", m / 60),
        m => format!("{m}-minute"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Shape of a live response (2026-12-04), values changed.
    const CLAUDE_BODY: &str = r#"{
        "five_hour": {"utilization": 23.0, "utilization_precise": 22.1, "resets_at": "2026-12-04T06:10:00.441074+00:00"},
        "seven_day": {"utilization": 8.0, "resets_at": "2026-12-09T07:00:00.441096+00:00"},
        "seven_day_opus": null, "seven_day_sonnet": null,
        "limits": [
            {"kind": "session", "percent": 23, "percent_precise": 22.1, "resets_at": "2026-12-04T06:10:00.441074+00:00", "scope": null},
            {"kind": "weekly_all", "percent": 8, "percent_precise": 7.3, "resets_at": "2026-12-09T07:00:00.441096+00:00", "scope": null},
            {"kind": "weekly_scoped", "percent": 0, "percent_precise": 0.0, "resets_at": "2026-12-09T07:00:00+00:00",
             "scope": {"model": {"id": null, "display_name": "Fable"}, "surface": null}}
        ]
    }"#;

    fn approx(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-9
    }

    #[test]
    fn parses_claude_limits() {
        let windows = parse_claude_usage(&serde_json::from_str(CLAUDE_BODY).unwrap());
        assert_eq!(windows.len(), 3);
        assert_eq!(windows[0].kind, WindowKind::FiveHour);
        assert!(approx(windows[0].used_fraction, 0.221));
        assert_eq!(windows[0].resets_at, Some(1_796_364_600_000));
        assert_eq!(windows[1].kind, WindowKind::Weekly);
        assert!(approx(windows[1].used_fraction, 0.073));
        assert_eq!(windows[2].kind, model("Fable"));
        assert_eq!(windows[2].resets_at, Some(1_796_799_600_000));
    }

    fn model(label: &str) -> WindowKind {
        WindowKind::WeeklyModel {
            label: label.into(),
        }
    }

    fn other(label: &str) -> WindowKind {
        WindowKind::Other {
            label: label.into(),
        }
    }

    #[test]
    fn unknown_claude_limits_are_other_windows() {
        let body = serde_json::json!({"limits": [
            {"kind": "monthly_spend", "percent": 40, "resets_at": null, "scope": null},
            {"kind": "session", "percent": 10, "resets_at": null, "scope": null}
        ]});
        let windows = parse_claude_usage(&body);
        assert_eq!(windows[0].kind, WindowKind::FiveHour);
        assert_eq!(windows[1].kind, other("monthly spend"));
    }

    #[test]
    fn windows_serialize_flat_with_a_kind_tag() {
        let window = UsageWindow {
            kind: other("30-day"),
            used_fraction: 0.5,
            resets_at: Some(1),
        };
        assert_eq!(
            serde_json::to_value(&window).unwrap(),
            json!({"kind": "other", "label": "30-day", "usedFraction": 0.5, "resetsAt": 1})
        );
        let five = UsageWindow {
            kind: WindowKind::FiveHour,
            used_fraction: 0.0,
            resets_at: None,
        };
        assert_eq!(
            serde_json::to_value(&five).unwrap(),
            json!({"kind": "fiveHour", "usedFraction": 0.0, "resetsAt": null})
        );
    }

    #[test]
    fn falls_back_to_the_named_claude_windows() {
        let body = serde_json::json!({
            "five_hour": {"utilization": 50.0, "resets_at": "2026-12-04T06:10:00Z"},
            "seven_day": null,
            "seven_day_opus": {"utilization": 100.0, "resets_at": null},
            "model_scoped": [{"display_name": "Fable", "utilization": 12.5, "resets_at": null}],
        });
        let windows = parse_claude_usage(&body);
        assert_eq!(windows.len(), 3);
        assert!(approx(windows[0].used_fraction, 0.5));
        assert_eq!(windows[1].kind, model("Opus"));
        assert!(approx(windows[1].used_fraction, 1.0));
        assert_eq!(windows[2].kind, model("Fable"));
    }

    #[test]
    fn parses_rfc3339_with_offsets() {
        assert_eq!(parse_rfc3339("1970-01-01T00:00:00Z"), Some(0));
        assert_eq!(
            parse_rfc3339("2000-03-01T00:00:00+00:00"),
            Some(951_868_800)
        );
        assert_eq!(
            parse_rfc3339("2026-12-04T08:10:00.5+02:00"),
            Some(1_796_364_600)
        );
        assert_eq!(parse_rfc3339("not a date"), None);
    }

    #[test]
    fn credential_expiry_and_shape() {
        let expired = br#"{"claudeAiOauth":{"accessToken":"t","expiresAt":1}}"#;
        assert!(matches!(parse_credential(expired), Credential::Expired));
        let valid = br#"{"claudeAiOauth":{"accessToken":"t","expiresAt":99999999999999}}"#;
        assert!(matches!(parse_credential(valid), Credential::Token(_)));
        assert!(matches!(parse_credential(b"{}"), Credential::Missing));
    }

    #[test]
    fn maps_codex_windows_by_duration() {
        let result = serde_json::json!({
            "rateLimits": {"limitId": "codex", "primary": {"usedPercent": 40, "windowDurationMins": 300, "resetsAt": 10},
                           "secondary": {"usedPercent": 5, "windowDurationMins": 10080, "resetsAt": 20}},
            "rateLimitsByLimitId": {
                "codex": {"limitId": "codex", "primary": {"usedPercent": 40, "windowDurationMins": 300, "resetsAt": 10},
                          "secondary": {"usedPercent": 5, "windowDurationMins": 10080, "resetsAt": 20}},
                "codex_other": {"limitId": "codex_other", "limitName": "GPT-5.9 Spark",
                                "primary": {"usedPercent": 70, "windowDurationMins": 10080, "resetsAt": 30}, "secondary": null}
            }
        });
        let windows = parse_codex_limits(&result);
        assert_eq!(windows.len(), 3);
        assert_eq!(windows[0].kind, WindowKind::FiveHour);
        assert_eq!(windows[0].resets_at, Some(10_000));
        assert!(approx(windows[0].used_fraction, 0.4));
        assert_eq!(windows[1].kind, WindowKind::Weekly);
        assert_eq!(windows[2].kind, model("GPT-5.9 Spark"));
    }

    // Real free-plan response from codex-cli 0.172.0: one 30-day primary window, no secondary.
    #[test]
    fn labels_unusual_codex_windows() {
        let result = serde_json::json!({
            "rateLimits": {"limitId": "codex", "limitName": null,
                           "primary": {"usedPercent": 1, "windowDurationMins": 43200, "resetsAt": 1798213898},
                           "secondary": null, "planType": "free"},
            "rateLimitsByLimitId": {"codex": {"limitId": "codex", "limitName": null,
                           "primary": {"usedPercent": 1, "windowDurationMins": 43200, "resetsAt": 1798213898},
                           "secondary": null, "planType": "free"}}
        });
        let windows = parse_codex_limits(&result);
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].kind, other("30-day"));
        assert_eq!(windows[0].resets_at, Some(1_798_213_898_000));
        assert!(approx(windows[0].used_fraction, 0.01));
    }

    #[test]
    fn per_model_codex_windows_that_are_not_weekly_are_other() {
        let snapshot = serde_json::json!({"limitId": "codex_spark", "limitName": "Spark",
            "primary": {"usedPercent": 20, "windowDurationMins": 300, "resetsAt": 5}, "secondary": null});
        let windows = codex_snapshot_windows(&snapshot, false);
        assert_eq!(windows[0].kind, other("Spark · 5-hour"));
    }

    #[test]
    fn usage_read_serializes_as_a_tagged_union() {
        let value = serde_json::to_value(fresh(Vec::new(), UsageSource::Api)).unwrap();
        assert_eq!(value["type"], "fresh");
        assert_eq!(value["usage"]["source"], "api");
        assert_eq!(
            serde_json::to_value(UsageRead::TokenExpired).unwrap(),
            json!({"type": "tokenExpired"})
        );
    }

    fn print_windows(read: AppResult<UsageRead>) {
        match read {
            Ok(UsageRead::Fresh { usage }) => {
                for window in usage.windows {
                    let (kind, used) = (window.kind, window.used_fraction);
                    println!("{kind:?} {used:.3} resets_at={:?}", window.resets_at);
                }
            }
            Ok(other) => println!("{other:?}"),
            Err(error) => println!("error: {error}"),
        }
    }

    #[test]
    #[ignore = "spawns the real codex app-server for the default account"]
    fn live_codex_usage() {
        print_windows(tauri::async_runtime::block_on(usage_read(AccountRef::new(
            AgentKind::Codex,
            None,
        ))));
    }

    // Reading the keychain from a test binary would raise a prompt, so the credential JSON comes on stdin:
    // `security find-generic-password -s "Claude Code-credentials" -w | cargo test live_claude -- --ignored --nocapture`
    #[test]
    #[ignore = "calls the real usage endpoint with a credential piped on stdin"]
    fn live_claude_usage_from_stdin() {
        let mut bytes = Vec::new();
        std::io::Read::read_to_end(&mut std::io::stdin(), &mut bytes).unwrap();
        let Credential::Token(token) = parse_credential(&bytes) else {
            panic!("no usable credential on stdin");
        };
        let read =
            tauri::async_runtime::block_on(fetch_claude_usage(token)).map(
                |fetched| match fetched {
                    Fetched::Usage(usage) => usage,
                    Fetched::Unauthorized => UsageRead::TokenExpired,
                },
            );
        print_windows(read);
    }
}
