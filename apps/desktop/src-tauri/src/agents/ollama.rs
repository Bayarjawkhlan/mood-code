use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::provider::{Capabilities, Profile, Provider, shell_quote};
use super::{AgentKind, CatalogModel, SessionOptions};
use crate::error::{AppError, AppResult};

pub const DEFAULT_BASE_URL: &str = "http://localhost:11434";
// Ollama's advice for agent use: a context window of at least 64k tokens.
pub const MIN_CONTEXT: u64 = 64_000;
const SUGGESTED_MODEL: &str = "qwen3-coder";
const INSTALL_HINT: &str = "brew install ollama";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(3);
const BASE_URL_VAR: &str = "ANTHROPIC_BASE_URL";
// Claude Code calls these aliases for subagents and background work; Ollama serves none of them.
const MODEL_ALIAS_VARS: [&str; 3] = [
    "ANTHROPIC_DEFAULT_HAIKU_MODEL",
    "ANTHROPIC_DEFAULT_SONNET_MODEL",
    "ANTHROPIC_DEFAULT_OPUS_MODEL",
];
const OWN_VARS: [&str; 3] = [BASE_URL_VAR, "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"];

pub struct Kind;

impl Provider for Kind {
    fn kind(&self) -> AgentKind {
        AgentKind::Ollama
    }

    fn label(&self) -> &'static str {
        "Ollama"
    }

    fn program(&self) -> &'static str {
        "claude"
    }

    fn capabilities(&self) -> Capabilities {
        Capabilities {
            fork: true,
            rewind: true,
            side_question: true,
            images: true,
            effort: false,
            fast: false,
            ultracode: false,
            move_session: true,
            usage: false,
            allow_for_session: true,
            limits_reads: true,
        }
    }

    fn install_hint(&self) -> &'static str {
        super::claude::Kind.install_hint()
    }

    fn enabled_by_default(&self) -> bool {
        false
    }

    fn default_config_dir(&self, home: &Path) -> PathBuf {
        home.join(".claude")
    }

    fn config_env(&self, dir: &str) -> Vec<(&'static str, String)> {
        vec![("CLAUDE_CONFIG_DIR", dir.to_string())]
    }

    fn default_env_removed(&self) -> &'static [&'static str] {
        &["CLAUDE_CONFIG_DIR"]
    }

    fn sign_in_command(&self, _config_dir: Option<&str>) -> String {
        serve_command(DEFAULT_BASE_URL)
    }

    // No sign-in: `providers::detect` asks the Ollama server instead.
    fn profile(&self, _config_dir: Option<&str>, _env: &[(String, String)]) -> Profile {
        Profile {
            email: None,
            plan: None,
            signed_in: true,
        }
    }
}

// Normalised so the same server always reads the same: no trailing slash.
pub fn parse_base_url(raw: &str) -> AppResult<String> {
    let raw = raw.trim();
    let url = reqwest::Url::parse(raw).map_err(|_| {
        AppError::msg(format!(
            "{raw} is not an address; write it like {DEFAULT_BASE_URL}"
        ))
    })?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err(AppError::msg(
            "The Ollama address must start with http:// or https://",
        ));
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err(AppError::msg("The Ollama address needs a host"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(AppError::msg(
            "Leave the user name and password out of the Ollama address",
        ));
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err(AppError::msg(
            "The Ollama address cannot have a ? or # part",
        ));
    }
    Ok(url.as_str().trim_end_matches('/').to_string())
}

pub fn claude_env(base_url: &str) -> Vec<(String, String)> {
    vec![
        (BASE_URL_VAR.into(), base_url.into()),
        ("ANTHROPIC_AUTH_TOKEN".into(), "ollama".into()),
        ("ANTHROPIC_API_KEY".into(), String::new()),
    ]
}

pub fn model_env(model: &str) -> Vec<(String, String)> {
    MODEL_ALIAS_VARS
        .iter()
        .map(|name| (name.to_string(), model.to_string()))
        .collect()
}

pub fn sets_variable(name: &str) -> bool {
    OWN_VARS.contains(&name) || MODEL_ALIAS_VARS.contains(&name)
}

pub fn base_url_of(env: &[(String, String)]) -> &str {
    env.iter()
        .rev()
        .find(|(name, _)| name == BASE_URL_VAR)
        .map_or(DEFAULT_BASE_URL, |(_, value)| value.as_str())
}

// A thread without a model runs on the first one installed, and Claude Code's own aliases point at it too.
pub async fn session_options(
    env: &mut Vec<(String, String)>,
    options: &SessionOptions,
) -> AppResult<SessionOptions> {
    let model = match &options.model {
        Some(model) => model.clone(),
        None => {
            let base_url = base_url_of(env).to_string();
            models(&base_url)
                .await?
                .into_iter()
                .next()
                .map(|model| model.id)
                .ok_or_else(|| {
                    AppError::msg(format!(
                        "Ollama has no models yet. Run `{}`, then try again.",
                        pull_command(&base_url)
                    ))
                })?
        }
    };
    env.extend(model_env(&model));
    Ok(SessionOptions {
        model: Some(model),
        ..options.clone()
    })
}

fn host_of(base_url: &str) -> Option<String> {
    reqwest::Url::parse(base_url)
        .ok()
        .and_then(|url| url.host_str().map(str::to_string))
}

fn is_local(base_url: &str) -> bool {
    host_of(base_url).is_some_and(|host| {
        host == "localhost"
            || host
                .trim_matches(['[', ']'])
                .parse::<std::net::IpAddr>()
                .is_ok_and(|ip| ip.is_loopback())
    })
}

fn with_host(base_url: &str, command: &str) -> String {
    if base_url == DEFAULT_BASE_URL {
        command.to_string()
    } else {
        format!("OLLAMA_HOST={} {command}", shell_quote(base_url))
    }
}

pub fn serve_command(base_url: &str) -> String {
    format!(
        "OLLAMA_CONTEXT_LENGTH={MIN_CONTEXT} {}",
        with_host(base_url, "ollama serve")
    )
}

pub fn pull_command(base_url: &str) -> String {
    with_host(base_url, &format!("ollama pull {SUGGESTED_MODEL}"))
}

#[derive(Deserialize)]
struct Tags {
    #[serde(default)]
    models: Vec<Tag>,
}

#[derive(Deserialize)]
struct Tag {
    name: String,
    #[serde(default)]
    size: u64,
    #[serde(default)]
    details: Option<TagDetails>,
}

#[derive(Deserialize)]
struct TagDetails {
    #[serde(default)]
    parameter_size: Option<String>,
    #[serde(default)]
    quantization_level: Option<String>,
}

// Ollama prints sizes in decimal gigabytes.
fn format_size(bytes: u64) -> Option<String> {
    match bytes {
        0 => None,
        bytes if bytes >= 1_000_000_000 => Some(format!("{:.1} GB", bytes as f64 / 1e9)),
        bytes => Some(format!("{} MB", bytes / 1_000_000)),
    }
}

pub fn parse_tags(body: &[u8]) -> AppResult<Vec<CatalogModel>> {
    let tags: Tags = serde_json::from_slice(body).map_err(|error| {
        AppError::msg(format!(
            "Ollama sent a model list Mood Code cannot read: {error}"
        ))
    })?;
    Ok(tags
        .models
        .into_iter()
        .filter(|tag| crate::agents::ask::is_safe_model(&tag.name))
        .map(|tag| {
            let details = tag.details.as_ref();
            let description = [
                details.and_then(|details| details.parameter_size.clone()),
                details.and_then(|details| details.quantization_level.clone()),
                format_size(tag.size),
            ]
            .into_iter()
            .flatten()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join(" · ");
            CatalogModel {
                display_name: tag
                    .name
                    .strip_suffix(":latest")
                    .unwrap_or(&tag.name)
                    .to_string(),
                id: tag.name,
                description,
                efforts: Vec::new(),
                default_effort: None,
                supports_fast: false,
            }
        })
        .collect())
}

#[derive(Deserialize)]
struct Running {
    #[serde(default)]
    models: Vec<RunningModel>,
}

#[derive(Deserialize)]
struct RunningModel {
    #[serde(default)]
    context_length: Option<u64>,
}

// The smallest context of the models loaded now; None when none is loaded or the server does not say.
fn parse_running_context(body: &[u8]) -> Option<u64> {
    serde_json::from_slice::<Running>(body)
        .ok()?
        .models
        .iter()
        .filter_map(|model| model.context_length)
        .min()
}

enum Fetch {
    Unreachable,
    Failed(String),
}

async fn get(base_url: &str, path: &str) -> Result<Vec<u8>, Fetch> {
    let mut builder = reqwest::Client::builder()
        .timeout(REQUEST_TIMEOUT)
        .connect_timeout(REQUEST_TIMEOUT);
    if is_local(base_url) {
        builder = builder.no_proxy();
    }
    let client = builder
        .build()
        .map_err(|error| Fetch::Failed(error.to_string()))?;
    let response = client
        .get(format!("{base_url}{path}"))
        .send()
        .await
        .map_err(|error| {
            if error.is_connect() || error.is_timeout() {
                Fetch::Unreachable
            } else {
                Fetch::Failed(error.to_string())
            }
        })?;
    let status = response.status();
    if !status.is_success() {
        return Err(Fetch::Failed(format!("{path} answered {status}")));
    }
    response
        .bytes()
        .await
        .map(|bytes| bytes.to_vec())
        .map_err(|error| Fetch::Failed(error.to_string()))
}

pub async fn models(base_url: &str) -> AppResult<Vec<CatalogModel>> {
    match get(base_url, "/api/tags").await {
        Ok(body) => parse_tags(&body),
        Err(Fetch::Unreachable) => Err(AppError::msg(format!(
            "Ollama is not running at {base_url}. Start it with `{}`.",
            serve_command(base_url)
        ))),
        Err(Fetch::Failed(reason)) => Err(AppError::msg(format!(
            "Could not list the Ollama models at {base_url}: {reason}"
        ))),
    }
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Setup {
    NotInstalled,
    NotRunning,
    NoModels,
    Ready,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OllamaStatus {
    pub setup: Setup,
    pub base_url: String,
    pub version: Option<String>,
    pub models: usize,
    pub context_length: Option<u64>,
    pub min_context: u64,
    // `ollama serve` with the context length, or the pull command, for the step the setup is at.
    pub next_command: Option<String>,
    pub install_hint: String,
}

fn setup_of(installed: bool, base_url: &str, models: Option<usize>) -> Setup {
    match models {
        None if !installed && is_local(base_url) => Setup::NotInstalled,
        None => Setup::NotRunning,
        Some(0) => Setup::NoModels,
        Some(_) => Setup::Ready,
    }
}

fn is_installed() -> bool {
    crate::providers::resolve_binary("ollama").is_some()
        || Path::new("/Applications/Ollama.app").is_dir()
}

pub async fn probe(base_url: &str) -> OllamaStatus {
    let models = get(base_url, "/api/tags")
        .await
        .ok()
        .and_then(|body| parse_tags(&body).ok())
        .map(|models| models.len());
    let (version, context_length) = if models.is_some() {
        let version = get(base_url, "/api/version").await.ok().and_then(|body| {
            serde_json::from_slice::<serde_json::Value>(&body)
                .ok()?
                .get("version")?
                .as_str()
                .map(str::to_string)
        });
        let context = get(base_url, "/api/ps")
            .await
            .ok()
            .and_then(|body| parse_running_context(&body));
        (version, context)
    } else {
        (None, None)
    };
    let installed = models.is_some() || is_installed();
    let setup = setup_of(installed, base_url, models);
    OllamaStatus {
        setup,
        base_url: base_url.to_string(),
        version,
        models: models.unwrap_or(0),
        context_length,
        min_context: MIN_CONTEXT,
        next_command: match setup {
            Setup::NotInstalled | Setup::NotRunning => Some(serve_command(base_url)),
            Setup::NoModels => Some(pull_command(base_url)),
            Setup::Ready => None,
        },
        install_hint: INSTALL_HINT.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // `GET /api/tags` from Ollama 0.12.
    const TAGS: &str = r#"{"models":[
        {"name":"qwen3-coder:latest","model":"qwen3-coder:latest","modified_at":"2025-11-02T10:12:01.5+01:00","size":18556700761,"digest":"06c1097efce0431c2045fe7b2e5108366e43bee1b4603a7aded8f21689e90bca","details":{"parent_model":"","format":"gguf","family":"qwen3moe","families":["qwen3moe"],"parameter_size":"30.5B","quantization_level":"Q4_K_M"}},
        {"name":"gpt-oss:20b","model":"gpt-oss:20b","size":13780173839,"details":{"parameter_size":"20.9B","quantization_level":"MXFP4"}},
        {"name":"tiny","size":45000000,"details":null},
        {"name":"--evil","size":1}
    ]}"#;

    #[test]
    fn tags_become_catalog_models() {
        let models = parse_tags(TAGS.as_bytes()).unwrap();
        let ids: Vec<&str> = models.iter().map(|model| model.id.as_str()).collect();
        assert_eq!(ids, ["qwen3-coder:latest", "gpt-oss:20b", "tiny"]);
        assert_eq!(models[0].display_name, "qwen3-coder");
        assert_eq!(models[0].description, "30.5B · Q4_K_M · 18.6 GB");
        assert_eq!(models[1].display_name, "gpt-oss:20b");
        assert_eq!(models[2].description, "45 MB");
        assert!(
            models
                .iter()
                .all(|model| model.efforts.is_empty() && !model.supports_fast)
        );
    }

    #[test]
    fn an_empty_or_odd_tag_list_reads_as_no_models() {
        assert!(parse_tags(br#"{"models":[]}"#).unwrap().is_empty());
        assert!(parse_tags(b"{}").unwrap().is_empty());
        assert!(parse_tags(b"<html>").is_err());
    }

    #[test]
    fn running_context_is_the_smallest_loaded_one() {
        let body = br#"{"models":[{"name":"a","context_length":131072},{"name":"b","context_length":4096},{"name":"c"}]}"#;
        assert_eq!(parse_running_context(body), Some(4096));
        assert_eq!(parse_running_context(br#"{"models":[]}"#), None);
    }

    #[test]
    fn base_urls_must_be_plain_http() {
        assert_eq!(
            parse_base_url(" http://localhost:11434/ ").unwrap(),
            "http://localhost:11434"
        );
        assert_eq!(
            parse_base_url("https://gpu.example.com/ollama").unwrap(),
            "https://gpu.example.com/ollama"
        );
        for bad in [
            "localhost:11434",
            "file:///tmp/socket",
            "ftp://host",
            "javascript:alert(1)",
            "http://user:pass@host:11434",
            "http://host:11434/?x=1",
            "http://host#frag",
            "",
        ] {
            assert!(parse_base_url(bad).is_err(), "{bad} should be refused");
        }
    }

    #[test]
    fn claude_code_is_pointed_at_the_server() {
        let mut env = claude_env("http://gpu:11434");
        assert_eq!(
            env,
            [
                (
                    "ANTHROPIC_BASE_URL".to_string(),
                    "http://gpu:11434".to_string()
                ),
                ("ANTHROPIC_AUTH_TOKEN".to_string(), "ollama".to_string()),
                ("ANTHROPIC_API_KEY".to_string(), String::new()),
            ]
        );
        assert_eq!(base_url_of(&env), "http://gpu:11434");
        env.push(("ANTHROPIC_BASE_URL".into(), "http://later:1".into()));
        assert_eq!(base_url_of(&env), "http://later:1");
        assert_eq!(base_url_of(&[]), DEFAULT_BASE_URL);
    }

    #[test]
    fn a_chosen_model_also_answers_claude_codes_aliases() {
        let mut env = claude_env(DEFAULT_BASE_URL);
        let options = SessionOptions {
            model: Some("qwen3-coder:latest".into()),
            ..SessionOptions::default()
        };
        let launched = tauri::async_runtime::block_on(session_options(&mut env, &options)).unwrap();
        assert_eq!(launched.model.as_deref(), Some("qwen3-coder:latest"));
        for name in MODEL_ALIAS_VARS {
            assert!(env.contains(&(name.to_string(), "qwen3-coder:latest".to_string())));
            assert!(sets_variable(name));
        }
        assert!(sets_variable("ANTHROPIC_BASE_URL"));
        assert!(!sets_variable("OLLAMA_HOST"));
    }

    #[test]
    fn setup_steps_follow_what_the_server_says() {
        let local = DEFAULT_BASE_URL;
        assert_eq!(setup_of(false, local, None), Setup::NotInstalled);
        assert_eq!(setup_of(true, local, None), Setup::NotRunning);
        assert_eq!(
            setup_of(false, "http://gpu.lan:11434", None),
            Setup::NotRunning
        );
        assert_eq!(setup_of(true, local, Some(0)), Setup::NoModels);
        assert_eq!(setup_of(true, local, Some(2)), Setup::Ready);
        assert!(is_local("http://127.0.0.1:11434"));
        assert!(is_local("http://[::1]:11434"));
        assert!(!is_local("http://10.0.0.2:11434"));
    }

    #[test]
    fn hints_name_the_server_when_it_is_not_the_default() {
        assert_eq!(
            serve_command(DEFAULT_BASE_URL),
            "OLLAMA_CONTEXT_LENGTH=64000 ollama serve"
        );
        assert_eq!(pull_command(DEFAULT_BASE_URL), "ollama pull qwen3-coder");
        assert_eq!(
            pull_command("http://127.0.0.1:11500"),
            "OLLAMA_HOST='http://127.0.0.1:11500' ollama pull qwen3-coder"
        );
    }
}
