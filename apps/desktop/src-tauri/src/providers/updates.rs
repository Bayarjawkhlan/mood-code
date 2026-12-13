use std::cmp::Ordering;
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;
use tokio::sync::OnceCell;

use super::{Providers, binary_of, lock_error, now_millis};
use crate::agents::AgentKind;
use crate::error::{AppError, AppResult, blocking};

const FILE: &str = "cli-updates.json";
const FETCH_TIMEOUT: Duration = Duration::from_secs(10);
const PREFIX_TIMEOUT: Duration = Duration::from_secs(5);
const RESPONSE_CAP: usize = 1 << 20;
const SHIM_CAP: u64 = 64 * 1024;
const CLAUDE_PACKAGE: &str = "@anthropic-ai/claude-code";

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Feed {
    Npm(String),
    GitHub(&'static str),
    BrewFormula(String),
    BrewCask(String),
}

impl Feed {
    fn key(&self) -> String {
        match self {
            Self::Npm(package) => format!("npm:{package}"),
            Self::GitHub(repo) => format!("github:{repo}"),
            Self::BrewFormula(name) => format!("brew:{name}"),
            Self::BrewCask(name) => format!("cask:{name}"),
        }
    }

    fn url(&self) -> String {
        match self {
            Self::Npm(package) => format!("https://registry.npmjs.org/{package}/latest"),
            Self::GitHub(repo) => format!("https://api.github.com/repos/{repo}/releases/latest"),
            Self::BrewFormula(name) => format!("https://formulae.brew.sh/api/formula/{name}.json"),
            Self::BrewCask(name) => format!("https://formulae.brew.sh/api/cask/{name}.json"),
        }
    }

    fn version_in(&self, body: &Value) -> Option<String> {
        let raw = match self {
            Self::Npm(_) => body["version"].as_str()?,
            Self::GitHub(_) => body["tag_name"].as_str()?,
            Self::BrewFormula(_) => body["versions"]["stable"].as_str()?,
            // A cask version can carry a build after a comma: `1.2.3,abcdef`.
            Self::BrewCask(_) => body["version"].as_str()?.split(',').next()?,
        };
        let version = raw.trim().trim_start_matches('v');
        parse(version).map(|_| version.to_string())
    }
}

fn npm_package(kind: AgentKind) -> Option<&'static str> {
    match kind {
        AgentKind::Claude | AgentKind::Ollama => Some(CLAUDE_PACKAGE),
        AgentKind::Codex => Some("@openai/codex"),
        AgentKind::OpenCode => Some("opencode-ai"),
        AgentKind::Gemini => Some("@google/gemini-cli"),
        AgentKind::Qwen => Some("@qwen-code/qwen-code"),
        AgentKind::Grok => Some("@xai-official/grok"),
        AgentKind::Cline => Some("cline"),
        AgentKind::Pi => Some("pi-acp"),
        AgentKind::Muse
        | AgentKind::Cursor
        | AgentKind::Minimax
        | AgentKind::Kiro
        | AgentKind::Kimi
        | AgentKind::Custom => None,
    }
}

// Kinds with no public feed (Cursor, Muse, Kiro, MiniMax, custom agents) never get an update badge.
fn default_feed(kind: AgentKind) -> Option<Feed> {
    match kind {
        AgentKind::Kimi => Some(Feed::GitHub("MoonshotAI/kimi-cli")),
        _ => npm_package(kind).map(|package| Feed::Npm(package.to_string())),
    }
}

// Ollama runs Claude Code's binary, so skipping a Claude Code version skips it for both.
fn skip_key(kind: AgentKind) -> &'static str {
    match kind {
        AgentKind::Ollama => AgentKind::Claude.id(),
        _ => kind.id(),
    }
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum InstallMethod {
    Homebrew { name: String, cask: bool },
    Npm { package: String },
    Pnpm { package: String },
    Bun { package: String },
    ClaudeNative,
    Uv { tool: String },
    Unknown,
}

impl InstallMethod {
    fn command(&self) -> Option<String> {
        Some(match self {
            Self::Homebrew { name, cask: false } => format!("brew upgrade {name}"),
            Self::Homebrew { name, cask: true } => format!("brew upgrade --cask {name}"),
            Self::Npm { package } => format!("npm i -g {package}@latest"),
            Self::Pnpm { package } => format!("pnpm add -g {package}@latest"),
            Self::Bun { package } => format!("bun add -g {package}@latest"),
            Self::ClaudeNative => "claude update".to_string(),
            Self::Uv { tool } => format!("uv tool upgrade {tool}"),
            Self::Unknown => return None,
        })
    }

    fn feed(&self, kind: AgentKind) -> Option<Feed> {
        let fallback = default_feed(kind)?;
        Some(match self {
            Self::Homebrew { name, cask: false } => Feed::BrewFormula(name.clone()),
            Self::Homebrew { name, cask: true } => Feed::BrewCask(name.clone()),
            Self::Npm { package } | Self::Pnpm { package } | Self::Bun { package } => {
                Feed::Npm(package.clone())
            }
            Self::ClaudeNative => Feed::Npm(CLAUDE_PACKAGE.to_string()),
            Self::Uv { .. } | Self::Unknown => fallback,
        })
    }
}

#[derive(Default, Clone, Debug)]
pub struct InstallContext {
    pub home: Option<PathBuf>,
    pub npm_prefix: Option<PathBuf>,
    pub pnpm_home: Option<PathBuf>,
    pub bun_install: Option<PathBuf>,
}

// Names land in a shell command and a URL, so anything outside npm's and Homebrew's own charset is refused.
fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with(['-', '.'])
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '@' | '/' | '.' | '_' | '-' | '+'))
}

fn names(path: &Path) -> Vec<&str> {
    path.components()
        .filter_map(|component| match component {
            Component::Normal(name) => name.to_str(),
            _ => None,
        })
        .collect()
}

fn after<'a>(parts: &[&'a str], folder: &str) -> Option<&'a str> {
    let at = parts.iter().position(|part| *part == folder)?;
    parts.get(at + 1).copied()
}

// The package that owns the file: the folder after the last `node_modules`, with its scope.
fn node_package(parts: &[&str]) -> Option<String> {
    let at = parts.iter().rposition(|part| *part == "node_modules")?;
    let first = parts.get(at + 1)?;
    if first.starts_with('@') {
        Some(format!("{first}/{}", parts.get(at + 2)?))
    } else {
        Some((*first).to_string())
    }
}

pub fn install_method(real: &Path, context: &InstallContext) -> InstallMethod {
    let method = detect_method(real, context);
    let name = match &method {
        InstallMethod::Homebrew { name, .. } | InstallMethod::Uv { tool: name } => name,
        InstallMethod::Npm { package }
        | InstallMethod::Pnpm { package }
        | InstallMethod::Bun { package } => package,
        InstallMethod::ClaudeNative | InstallMethod::Unknown => return method,
    };
    if safe_name(name) {
        method
    } else {
        InstallMethod::Unknown
    }
}

fn detect_method(real: &Path, context: &InstallContext) -> InstallMethod {
    let parts = names(real);
    if let Some(name) = after(&parts, "Cellar") {
        return InstallMethod::Homebrew {
            name: name.to_string(),
            cask: false,
        };
    }
    if let Some(name) = after(&parts, "Caskroom") {
        return InstallMethod::Homebrew {
            name: name.to_string(),
            cask: true,
        };
    }
    if let Some(home) = &context.home {
        if real.starts_with(claude_versions_dir(home)) {
            return InstallMethod::ClaudeNative;
        }
        let uv_tools = home.join(".local/share/uv/tools");
        if let Ok(rest) = real.strip_prefix(&uv_tools)
            && let Some(tool) = names(rest).first()
        {
            return InstallMethod::Uv {
                tool: (*tool).to_string(),
            };
        }
    }
    let Some(package) = node_package(&parts) else {
        return InstallMethod::Unknown;
    };
    let under = |root: &Option<PathBuf>, inner: &str| {
        root.as_ref()
            .is_some_and(|root| real.starts_with(root.join(inner)))
    };
    if under(&context.bun_install, "install/global") {
        InstallMethod::Bun { package }
    } else if under(&context.pnpm_home, "global") {
        InstallMethod::Pnpm { package }
    } else if under(&context.npm_prefix, "lib/node_modules") {
        InstallMethod::Npm { package }
    } else {
        InstallMethod::Unknown
    }
}

// pnpm puts a shell script in PNPM_HOME instead of a symlink; it names the package's real file.
pub fn shim_target(script: &str) -> Option<PathBuf> {
    script
        .split(['"', '\'', ' ', '\n'])
        .map(|token| token.trim_start_matches("$basedir/"))
        .find(|token| token.starts_with('/') && token.contains("/node_modules/"))
        .map(PathBuf::from)
}

fn claude_versions_dir(home: &Path) -> PathBuf {
    home.join(".local/share/claude/versions")
}

#[derive(Debug, PartialEq, Eq)]
struct Parsed {
    numbers: Vec<u64>,
    pre: Option<String>,
}

fn parse(version: &str) -> Option<Parsed> {
    let version = version.trim().trim_start_matches('v');
    let version = version.split('+').next()?;
    let (core, pre) = match version.split_once('-') {
        Some((core, pre)) => (core, Some(pre.to_string())),
        None => (version, None),
    };
    let numbers = core
        .split('.')
        .map(|part| part.parse::<u64>().ok())
        .collect::<Option<Vec<_>>>()?;
    Some(Parsed { numbers, pre })
}

fn compare_pre(a: &str, b: &str) -> Ordering {
    let mut left = a.split('.');
    let mut right = b.split('.');
    loop {
        match (left.next(), right.next()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) => {
                let order = match (x.parse::<u64>(), y.parse::<u64>()) {
                    (Ok(x), Ok(y)) => x.cmp(&y),
                    (Ok(_), Err(_)) => Ordering::Less,
                    (Err(_), Ok(_)) => Ordering::Greater,
                    (Err(_), Err(_)) => x.cmp(y),
                };
                if order != Ordering::Equal {
                    return order;
                }
            }
        }
    }
}

// None when either side does not parse, so an odd version never shows a badge.
pub fn compare_versions(a: &str, b: &str) -> Option<Ordering> {
    let (a, b) = (parse(a)?, parse(b)?);
    let length = a.numbers.len().max(b.numbers.len());
    let at = |numbers: &[u64], index: usize| numbers.get(index).copied().unwrap_or(0);
    let numbers = (0..length)
        .map(|index| at(&a.numbers, index).cmp(&at(&b.numbers, index)))
        .find(|order| *order != Ordering::Equal)
        .unwrap_or(Ordering::Equal);
    Some(numbers.then_with(|| match (&a.pre, &b.pre) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(a), Some(b)) => compare_pre(a, b),
    }))
}

fn is_newer(candidate: &str, than: &str) -> bool {
    compare_versions(candidate, than) == Some(Ordering::Greater)
}

// The native installer fetches new versions on its own and switches on the next start, so a version already in its
// folder counts as installed.
pub fn is_behind(installed: &str, latest: &str, native_versions: Option<&[String]>) -> bool {
    let newest = native_versions
        .into_iter()
        .flatten()
        .map(String::as_str)
        .filter(|version| parse(version).is_some())
        .fold(installed, |newest, version| {
            if is_newer(version, newest) {
                version
            } else {
                newest
            }
        });
    is_newer(latest, newest)
}

pub fn is_skipped(skipped: Option<&str>, latest: &str) -> bool {
    skipped.is_some_and(|skipped| !is_newer(latest, skipped))
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CliUpdate {
    pub latest: String,
    pub method: InstallMethod,
    pub command: String,
    // False for an unknown install: the command is a suggestion to copy, not one to run.
    pub runnable: bool,
    pub skipped: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct FeedEntry {
    version: String,
    checked_at: i64,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct Cache {
    feeds: BTreeMap<String, FeedEntry>,
    // Provider kind id → the version the user chose to skip.
    skipped: BTreeMap<String, String>,
}

#[derive(Clone, Debug)]
struct Plan {
    method: InstallMethod,
    feed: Feed,
    native_versions: Option<Vec<String>>,
}

#[derive(Default)]
struct Inner {
    path: OnceLock<PathBuf>,
    cache: Mutex<Cache>,
    npm_prefix: OnceCell<Option<PathBuf>>,
    checking: tokio::sync::Mutex<()>,
}

#[derive(Default, Clone)]
pub struct CliUpdates(Arc<Inner>);

impl CliUpdates {
    pub fn init(&self, data_dir: &Path) {
        let path = data_dir.join(FILE);
        let cache = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Cache>(&bytes).ok())
            .unwrap_or_default();
        if let Ok(mut current) = self.0.cache.lock() {
            *current = cache;
        }
        let _ = self.0.path.set(path);
    }

    fn save(&self) -> AppResult<()> {
        let Some(path) = self.0.path.get() else {
            return Ok(());
        };
        let bytes = serde_json::to_vec_pretty(&*self.0.cache.lock().map_err(lock_error)?)?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let temp = path.with_extension("json.tmp");
        std::fs::write(&temp, bytes)?;
        std::fs::rename(&temp, path)?;
        Ok(())
    }

    async fn npm_prefix(&self) -> Option<PathBuf> {
        self.0
            .npm_prefix
            .get_or_init(|| async {
                let npm = super::resolve_binary("npm")?;
                let mut command = tokio::process::Command::new(npm);
                command.args(["prefix", "-g"]).kill_on_drop(true);
                let output = crate::git::output(command, None, PREFIX_TIMEOUT)
                    .await
                    .ok()?;
                let prefix = String::from_utf8_lossy(&output.stdout).trim().to_string();
                (output.status.success() && !prefix.is_empty()).then(|| PathBuf::from(prefix))
            })
            .await
            .clone()
    }

    async fn plan(&self, kind: AgentKind, binary: &Path) -> Option<Plan> {
        default_feed(kind)?;
        let home = super::accounts::home();
        let mut context = InstallContext {
            pnpm_home: std::env::var_os("PNPM_HOME")
                .map(PathBuf::from)
                .or_else(|| home.as_ref().map(|home| home.join("Library/pnpm"))),
            bun_install: std::env::var_os("BUN_INSTALL")
                .map(PathBuf::from)
                .or_else(|| home.as_ref().map(|home| home.join(".bun"))),
            home,
            npm_prefix: None,
        };
        let binary = binary.to_path_buf();
        let pnpm_home = context.pnpm_home.clone();
        let real = blocking(move || {
            let real = std::fs::canonicalize(&binary).unwrap_or(binary);
            let is_shim = pnpm_home.is_some_and(|dir| real.parent() == Some(dir.as_path()))
                && std::fs::metadata(&real).is_ok_and(|meta| meta.len() <= SHIM_CAP);
            let shim = is_shim
                .then(|| std::fs::read_to_string(&real).ok())
                .flatten()
                .and_then(|text| shim_target(&text));
            Ok(shim.unwrap_or(real))
        })
        .await
        .ok()?;
        if names(&real).contains(&"node_modules") {
            context.npm_prefix = self.npm_prefix().await;
        }
        let method = install_method(&real, &context);
        let native_versions = match (&method, &context.home) {
            (InstallMethod::ClaudeNative, Some(home)) => {
                let dir = claude_versions_dir(home);
                Some(
                    blocking(move || {
                        Ok(std::fs::read_dir(dir)?
                            .filter_map(Result::ok)
                            .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
                            .collect())
                    })
                    .await
                    .unwrap_or_default(),
                )
            }
            _ => None,
        };
        let feed = method.feed(kind)?;
        Some(Plan {
            method,
            feed,
            native_versions,
        })
    }

    pub async fn update_for(
        &self,
        kind: AgentKind,
        binary: &Path,
        installed: &str,
    ) -> Option<CliUpdate> {
        let plan = self.plan(kind, binary).await?;
        let (latest, skipped) = {
            let cache = self.0.cache.lock().ok()?;
            let latest = cache.feeds.get(&plan.feed.key())?.version.clone();
            let skipped = is_skipped(
                cache.skipped.get(skip_key(kind)).map(String::as_str),
                &latest,
            );
            (latest, skipped)
        };
        if !is_behind(installed, &latest, plan.native_versions.as_deref()) {
            return None;
        }
        let runnable = plan.method.command();
        let command = runnable.clone().unwrap_or_else(|| suggestion(kind));
        Some(CliUpdate {
            latest,
            method: plan.method,
            command,
            runnable: runnable.is_some(),
            skipped,
        })
    }

    fn stale(&self, feed: &Feed, max_age_ms: i64, now: i64) -> bool {
        self.0.cache.lock().is_ok_and(|cache| {
            cache
                .feeds
                .get(&feed.key())
                .is_none_or(|entry| now - entry.checked_at >= max_age_ms)
        })
    }

    // Returns whether any latest version changed. A feed that cannot be reached keeps its last answer.
    pub async fn check(&self, targets: Vec<(AgentKind, PathBuf)>, max_age_ms: i64) -> bool {
        let _checking = self.0.checking.lock().await;
        let mut wanted = BTreeMap::new();
        for (kind, binary) in targets {
            if let Some(plan) = self.plan(kind, &binary).await
                && self.stale(&plan.feed, max_age_ms, now_millis())
            {
                wanted.insert(plan.feed.key(), plan.feed);
            }
        }
        if wanted.is_empty() {
            return false;
        }
        let Ok(client) = client() else {
            return false;
        };
        let mut fetches = tokio::task::JoinSet::new();
        for feed in wanted.into_values() {
            let client = client.clone();
            fetches.spawn(async move {
                let version = latest(&client, &feed).await;
                (feed, version)
            });
        }
        let mut answers = Vec::new();
        while let Some(result) = fetches.join_next().await {
            if let Ok((feed, Some(version))) = result {
                answers.push((feed, version));
            }
        }
        if answers.is_empty() {
            return false;
        }
        let now = now_millis();
        let changed = {
            let Ok(mut cache) = self.0.cache.lock() else {
                return false;
            };
            let mut changed = false;
            for (feed, version) in answers {
                let key = feed.key();
                changed |= cache
                    .feeds
                    .get(&key)
                    .is_none_or(|entry| entry.version != version);
                cache.feeds.insert(
                    key,
                    FeedEntry {
                        version,
                        checked_at: now,
                    },
                );
            }
            changed
        };
        let updates = self.clone();
        if let Err(error) = blocking(move || updates.save()).await {
            eprintln!("Could not write {FILE}: {error}");
        }
        changed
    }

    pub fn skip(&self, kind: AgentKind, version: Option<String>) -> AppResult<()> {
        {
            let mut cache = self.0.cache.lock().map_err(lock_error)?;
            match version {
                Some(version) => cache.skipped.insert(skip_key(kind).to_string(), version),
                None => cache.skipped.remove(skip_key(kind)),
            };
        }
        self.save()
    }
}

fn suggestion(kind: AgentKind) -> String {
    match (npm_package(kind), kind) {
        (Some(package), _) => format!("npm i -g {package}@latest"),
        (None, AgentKind::Kimi) => "uv tool upgrade kimi-cli".to_string(),
        (None, _) => crate::agents::provider::provider(kind)
            .install_hint()
            .to_string(),
    }
}

fn client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .connect_timeout(FETCH_TIMEOUT)
        .timeout(FETCH_TIMEOUT)
        .https_only(true)
        .user_agent("Mood Code")
        .build()
}

async fn latest(client: &reqwest::Client, feed: &Feed) -> Option<String> {
    let mut request = client.get(feed.url());
    if matches!(feed, Feed::GitHub(_)) {
        request = request.header("Accept", "application/vnd.github+json");
    }
    let mut response = request.send().await.ok()?.error_for_status().ok()?;
    if response
        .content_length()
        .is_some_and(|length| length > RESPONSE_CAP as u64)
    {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > RESPONSE_CAP {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    feed.version_in(&serde_json::from_slice(&bytes).ok()?)
}

#[tauri::command]
pub async fn cli_updates_check(
    providers: State<'_, Providers>,
    updates: State<'_, CliUpdates>,
    ids: Option<Vec<String>>,
    max_age_secs: u64,
) -> AppResult<bool> {
    let targets = providers
        .list()?
        .into_iter()
        .filter(|instance| ids.as_ref().is_none_or(|ids| ids.contains(&instance.id)))
        .filter_map(|instance| Some((instance.kind, binary_of(&instance)?)))
        .collect();
    let max_age_ms = i64::try_from(max_age_secs.saturating_mul(1000)).unwrap_or(i64::MAX);
    Ok(updates.check(targets, max_age_ms).await)
}

#[tauri::command]
pub async fn cli_update_skip(
    updates: State<'_, CliUpdates>,
    kind: AgentKind,
    version: Option<String>,
) -> AppResult<()> {
    if version
        .as_deref()
        .is_some_and(|version| parse(version).is_none())
    {
        return Err(AppError::msg("That is not a version number."));
    }
    let updates = updates.inner().clone();
    blocking(move || updates.skip(kind, version)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context() -> InstallContext {
        InstallContext {
            home: Some(PathBuf::from("/Users/me")),
            npm_prefix: Some(PathBuf::from("/Users/me/.nvm/versions/node/v24.1.0")),
            pnpm_home: Some(PathBuf::from("/Users/me/Library/pnpm")),
            bun_install: Some(PathBuf::from("/Users/me/.bun")),
        }
    }

    fn method(path: &str) -> InstallMethod {
        install_method(Path::new(path), &context())
    }

    #[test]
    fn versions_compare_by_number_with_prereleases_first() {
        assert_eq!(
            compare_versions("0.45.0", "0.41.2"),
            Some(Ordering::Greater)
        );
        assert_eq!(compare_versions("1.10.0", "1.9.9"), Some(Ordering::Greater));
        assert_eq!(compare_versions("v2.1.0", "2.1"), Some(Ordering::Equal));
        assert_eq!(
            compare_versions("1.0.0-beta.2", "1.0.0"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_versions("1.0.0-beta.10", "1.0.0-beta.2"),
            Some(Ordering::Greater)
        );
        assert_eq!(
            compare_versions("1.0.0-alpha", "1.0.0-alpha.1"),
            Some(Ordering::Less)
        );
        assert_eq!(
            compare_versions("1.2.3+build.5", "1.2.3"),
            Some(Ordering::Equal)
        );
        assert_eq!(compare_versions("nightly", "1.0.0"), None);
        assert!(!is_newer("garbage", "1.0.0"));
    }

    #[test]
    fn homebrew_installs_are_read_from_the_cellar_or_caskroom() {
        assert_eq!(
            method("/opt/homebrew/Cellar/opencode/1.19.6/bin/opencode"),
            InstallMethod::Homebrew {
                name: "opencode".into(),
                cask: false
            }
        );
        assert_eq!(
            method(
                "/usr/local/Cellar/gemini-cli/0.73.0/libexec/lib/node_modules/@google/gemini-cli/dist/index.js"
            ),
            InstallMethod::Homebrew {
                name: "gemini-cli".into(),
                cask: false
            }
        );
        assert_eq!(
            method("/opt/homebrew/Caskroom/codex/0.177.3/codex-aarch64-apple-darwin"),
            InstallMethod::Homebrew {
                name: "codex".into(),
                cask: true
            }
        );
    }

    #[test]
    fn package_manager_installs_need_their_global_folder() {
        assert_eq!(
            method(
                "/Users/me/.nvm/versions/node/v24.1.0/lib/node_modules/@openai/codex/bin/codex.js"
            ),
            InstallMethod::Npm {
                package: "@openai/codex".into()
            }
        );
        assert_eq!(
            method("/Users/me/.bun/install/global/node_modules/cline/bin/cline"),
            InstallMethod::Bun {
                package: "cline".into()
            }
        );
        assert_eq!(
            method(
                "/Users/me/Library/pnpm/global/5/node_modules/.pnpm/opencode-ai@1.0.0/node_modules/opencode-ai/bin/opencode"
            ),
            InstallMethod::Pnpm {
                package: "opencode-ai".into()
            }
        );
        assert_eq!(
            method(
                "/Users/me/.nvm/versions/node/v20.0.0/lib/node_modules/@openai/codex/bin/codex.js"
            ),
            InstallMethod::Unknown
        );
        assert_eq!(method("/usr/local/bin/codex"), InstallMethod::Unknown);
        assert_eq!(
            method("/Users/me/.nvm/versions/node/v24.1.0/lib/node_modules/x;rm -rf ~/bin/x"),
            InstallMethod::Unknown
        );
    }

    #[test]
    fn native_and_uv_installs_live_under_home() {
        assert_eq!(
            method("/Users/me/.local/share/claude/versions/2.1.346"),
            InstallMethod::ClaudeNative
        );
        assert_eq!(
            method("/Users/me/.local/share/uv/tools/kimi-cli/bin/kimi"),
            InstallMethod::Uv {
                tool: "kimi-cli".into()
            }
        );
        assert_eq!(
            InstallMethod::ClaudeNative.command().as_deref(),
            Some("claude update")
        );
        assert_eq!(InstallMethod::Unknown.command(), None);
    }

    #[test]
    fn pnpm_shims_name_the_real_file() {
        let script = "#!/bin/sh\nbasedir=$(dirname \"$0\")\nexec node  \"$basedir/global/5/node_modules/x/bin.js\" \"$@\"\nexec node \"/Users/me/Library/pnpm/global/5/node_modules/@openai/codex/bin/codex.js\" \"$@\"\n";
        assert_eq!(
            shim_target(script),
            Some(PathBuf::from(
                "/Users/me/Library/pnpm/global/5/node_modules/@openai/codex/bin/codex.js"
            ))
        );
        assert_eq!(shim_target("#!/bin/sh\necho hi\n"), None);
    }

    #[test]
    fn feeds_follow_the_install_method() {
        let brew = InstallMethod::Homebrew {
            name: "opencode".into(),
            cask: false,
        };
        assert_eq!(
            brew.feed(AgentKind::OpenCode),
            Some(Feed::BrewFormula("opencode".into()))
        );
        assert_eq!(
            InstallMethod::Unknown.feed(AgentKind::Kimi),
            Some(Feed::GitHub("MoonshotAI/kimi-cli"))
        );
        for kind in [
            AgentKind::Cursor,
            AgentKind::Muse,
            AgentKind::Kiro,
            AgentKind::Minimax,
            AgentKind::Custom,
        ] {
            assert_eq!(brew.feed(kind), None);
        }
        assert_eq!(
            InstallMethod::ClaudeNative.feed(AgentKind::Ollama),
            Some(Feed::Npm(CLAUDE_PACKAGE.into()))
        );
    }

    #[test]
    fn feed_answers_are_read_per_source() {
        let npm = Feed::Npm("@openai/codex".into());
        assert_eq!(
            npm.version_in(&serde_json::json!({ "version": "0.177.3" }))
                .as_deref(),
            Some("0.177.3")
        );
        assert_eq!(
            Feed::GitHub("MoonshotAI/kimi-cli")
                .version_in(&serde_json::json!({ "tag_name": "v1.52.0" }))
                .as_deref(),
            Some("1.52.0")
        );
        assert_eq!(
            Feed::BrewCask("codex".into())
                .version_in(&serde_json::json!({ "version": "0.177.3,abc" }))
                .as_deref(),
            Some("0.177.3")
        );
        assert_eq!(
            Feed::BrewFormula("opencode".into())
                .version_in(&serde_json::json!({ "versions": { "stable": "1.19.6" } }))
                .as_deref(),
            Some("1.19.6")
        );
        assert_eq!(
            npm.version_in(&serde_json::json!({ "version": "latest" })),
            None
        );
    }

    #[test]
    fn a_skipped_version_hides_only_until_a_newer_one() {
        assert!(is_skipped(Some("0.45.0"), "0.45.0"));
        assert!(!is_skipped(Some("0.45.0"), "0.46.0"));
        assert!(!is_skipped(None, "0.45.0"));
        assert_eq!(skip_key(AgentKind::Ollama), skip_key(AgentKind::Claude));
    }

    #[test]
    fn claude_native_counts_as_behind_only_without_a_newer_download() {
        assert!(is_behind("2.1.340", "2.1.346", None));
        let downloaded = vec![
            "2.1.340".to_string(),
            "2.1.346".to_string(),
            ".tmp".to_string(),
        ];
        assert!(!is_behind("2.1.340", "2.1.346", Some(&downloaded)));
        let older = vec!["2.1.340".to_string(), "2.1.341".to_string()];
        assert!(is_behind("2.1.340", "2.1.346", Some(&older)));
        assert!(!is_behind("2.1.346", "2.1.346", Some(&[])));
    }

    #[test]
    fn skips_and_latest_versions_persist() {
        let dir = tempfile::tempdir().expect("temp dir");
        let updates = CliUpdates::default();
        updates.init(dir.path());
        updates
            .skip(AgentKind::Codex, Some("0.45.0".into()))
            .expect("skip");
        if let Ok(mut cache) = updates.0.cache.lock() {
            cache.feeds.insert(
                "npm:@openai/codex".into(),
                FeedEntry {
                    version: "0.45.0".into(),
                    checked_at: 1,
                },
            );
        }
        updates.save().expect("save");
        let again = CliUpdates::default();
        again.init(dir.path());
        let cache = again.0.cache.lock().expect("lock").clone();
        assert_eq!(
            cache.skipped.get("codex").map(String::as_str),
            Some("0.45.0")
        );
        assert_eq!(cache.feeds["npm:@openai/codex"].version, "0.45.0");
        assert!(again.stale(&Feed::Npm("@openai/codex".into()), 0, 2));
        assert!(!again.stale(&Feed::Npm("@openai/codex".into()), 1000, 2));
        again.skip(AgentKind::Codex, None).expect("unskip");
        assert!(again.0.cache.lock().expect("lock").skipped.is_empty());
    }
}
