mod fetch;
mod files;
mod git;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::library::{Library, Plugin};
use super::manifest::{MAX_STATUS_TEXT, Permission, is_hidden_char};
use super::{run, storage};
use crate::error::{AppError, AppResult, blocking};

pub const MAX_CALL_BYTES: usize = 1024 * 1024;
pub const MAX_REPLY_BYTES: usize = 5 * 1024 * 1024;

const CALL_TIMEOUT: Duration = Duration::from_secs(30);
const RUN_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_RUN_BYTES: usize = 1024 * 1024;
const CALLS_PER_SECOND: usize = 50;
const NOTICES_PER_MINUTE: usize = 6;
const MAX_RUNS: usize = 4;
const MAX_RUN_ARGS: usize = 256;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Need {
    Nothing,
    Permission(Permission),
    // `fetch` and `run` are approved per host and per program, checked where the name is known.
    Listed,
}

pub const CALLS: [(&str, Need); 23] = [
    ("context", Need::Nothing),
    ("storage.get", Need::Nothing),
    ("storage.set", Need::Nothing),
    ("storage.delete", Need::Nothing),
    ("storage.keys", Need::Nothing),
    ("openFile", Need::Nothing),
    ("openTool", Need::Nothing),
    ("openUrl", Need::Nothing),
    ("status.set", Need::Nothing),
    ("files.read", Need::Permission(Permission::WorkspaceRead)),
    ("files.list", Need::Permission(Permission::WorkspaceRead)),
    ("files.search", Need::Permission(Permission::WorkspaceRead)),
    ("files.stat", Need::Permission(Permission::WorkspaceRead)),
    ("files.write", Need::Permission(Permission::WorkspaceWrite)),
    ("files.delete", Need::Permission(Permission::WorkspaceWrite)),
    ("git.status", Need::Permission(Permission::GitRead)),
    ("git.diff", Need::Permission(Permission::GitRead)),
    ("git.log", Need::Permission(Permission::GitRead)),
    ("threads.list", Need::Permission(Permission::ThreadsRead)),
    (
        "composer.insert",
        Need::Permission(Permission::ComposerWrite),
    ),
    ("notify", Need::Permission(Permission::Notifications)),
    ("fetch", Need::Listed),
    ("run", Need::Listed),
];

// What the page does for an accepted call; the values in it are checked.
#[derive(Serialize, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Reply {
    // JSON text, so a large answer is written once.
    Value {
        json: String,
    },
    Context,
    Threads,
    OpenFile {
        path: String,
        line: Option<u32>,
    },
    OpenTool {
        tool: String,
    },
    OpenUrl {
        url: String,
        host: String,
        is_allowed: bool,
    },
    SetStatus {
        item: String,
        text: String,
    },
    InsertText {
        text: String,
    },
    Notify {
        title: String,
        body: String,
    },
}

#[derive(Default)]
struct Pace {
    calls: VecDeque<Instant>,
    notices: VecDeque<Instant>,
}

fn admit(times: &mut VecDeque<Instant>, now: Instant, window: Duration, max: usize) -> bool {
    while times
        .front()
        .is_some_and(|time| now.duration_since(*time) >= window)
    {
        times.pop_front();
    }
    if times.len() >= max {
        return false;
    }
    times.push_back(now);
    true
}

#[derive(Default)]
pub struct Limits {
    paces: Mutex<HashMap<String, Pace>>,
    runs: Mutex<HashMap<String, Arc<tokio::sync::Semaphore>>>,
    storage: Mutex<()>,
}

impl Limits {
    fn call(&self, id: &str, now: Instant) -> AppResult<()> {
        let mut paces = self.paces.lock().map_err(|_| unavailable())?;
        let pace = paces.entry(id.to_owned()).or_default();
        if admit(
            &mut pace.calls,
            now,
            Duration::from_secs(1),
            CALLS_PER_SECOND,
        ) {
            return Ok(());
        }
        Err(AppError::msg(format!(
            "Too many calls: a plugin can make {CALLS_PER_SECOND} a second."
        )))
    }

    fn notice(&self, id: &str, now: Instant) -> AppResult<()> {
        let mut paces = self.paces.lock().map_err(|_| unavailable())?;
        let pace = paces.entry(id.to_owned()).or_default();
        if admit(
            &mut pace.notices,
            now,
            Duration::from_secs(60),
            NOTICES_PER_MINUTE,
        ) {
            return Ok(());
        }
        Err(AppError::msg(format!(
            "Too many notifications: a plugin can show {NOTICES_PER_MINUTE} a minute."
        )))
    }

    fn run_slot(&self, id: &str) -> AppResult<tokio::sync::OwnedSemaphorePermit> {
        let mut runs = self.runs.lock().map_err(|_| unavailable())?;
        let slots = runs
            .entry(id.to_owned())
            .or_insert_with(|| Arc::new(tokio::sync::Semaphore::new(MAX_RUNS)));
        Arc::clone(slots).try_acquire_owned().map_err(|_| {
            AppError::msg(format!(
                "{MAX_RUNS} programs of this plugin are already running."
            ))
        })
    }
}

fn unavailable() -> AppError {
    AppError::msg("Plugins are unavailable. Restart Mood Code.")
}

fn need(call: &str) -> AppResult<Need> {
    CALLS
        .iter()
        .find(|(name, _)| *name == call)
        .map(|(_, need)| *need)
        .ok_or_else(|| AppError::msg(format!("There is no call named {call:.64}.")))
}

fn args<T: DeserializeOwned>(value: Value) -> AppResult<T> {
    serde_json::from_value(value)
        .map_err(|error| AppError::msg(format!("The call has a wrong argument: {error}")))
}

fn value(value: &impl Serialize) -> AppResult<Reply> {
    let json = serde_json::to_string(value)?;
    if json.len() > MAX_REPLY_BYTES {
        return Err(AppError::msg("The answer is larger than 5 MB."));
    }
    Ok(Reply::Value { json })
}

// Shown in Mood Code's own interface, so no line breaks or characters that change how the rest reads.
fn line(text: &str, max: usize) -> String {
    text.chars()
        .filter(|char| !is_hidden_char(*char))
        .take(max)
        .collect::<String>()
        .trim()
        .to_owned()
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NoArgs {}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KeyArgs {
    key: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetArgs {
    key: String,
    value: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PathArgs {
    path: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OpenFileArgs {
    path: String,
    line: Option<u32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct IdArgs {
    id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UrlArgs {
    url: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StatusArgs {
    id: String,
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SearchArgs {
    query: String,
    #[serde(default)]
    path: String,
    #[serde(default)]
    match_case: bool,
    #[serde(default)]
    regex: bool,
    limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WriteArgs {
    path: String,
    text: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct DiffArgs {
    path: Option<String>,
    #[serde(default)]
    staged: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LogArgs {
    path: Option<String>,
    limit: Option<u32>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TextArgs {
    text: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NotifyArgs {
    title: String,
    #[serde(default)]
    body: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RunArgs {
    program: String,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    stdin: String,
}

#[derive(Serialize, Debug)]
pub struct RunReply {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

pub async fn run_program(
    limits: &Limits,
    plugin: Arc<Plugin>,
    root: PathBuf,
    program: &str,
    extra: Vec<String>,
    stdin: String,
) -> AppResult<RunReply> {
    let found = plugin
        .manifest
        .program(program)
        .ok_or_else(|| AppError::msg(format!("The plugin has no program called {program:.64}.")))?;
    if !extra.is_empty() && !found.allow_args {
        return Err(AppError::msg(format!(
            "{program} runs without extra arguments. Set allowArgs in the manifest."
        )));
    }
    if extra.len() > MAX_RUN_ARGS || extra.iter().any(|arg| arg.contains('\0')) {
        return Err(AppError::msg("The program’s arguments are not valid."));
    }
    let _slot = limits.run_slot(&plugin.id)?;
    let command = found.command.clone();
    let cwd = root.clone();
    let mut launch = blocking(move || plugin.launch(&command, None)).await?;
    launch.args.extend(extra);
    let output = run::capped(
        launch.command(&cwd),
        stdin.into_bytes(),
        RUN_TIMEOUT,
        MAX_RUN_BYTES,
    )
    .await?;
    Ok(RunReply {
        code: output.code,
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
    })
}

fn move_to_trash(path: &Path) -> AppResult<()> {
    trash::delete(path)
        .map_err(|error| AppError::msg(format!("Could not move it to the Trash: {error}")))
}

fn link_reply(library: &Library, id: &str, url: &str) -> AppResult<Reply> {
    let parsed = reqwest::Url::parse(url)
        .ok()
        .filter(|url| url.scheme() == "https")
        .filter(|url| url.username().is_empty() && url.password().is_none())
        .ok_or_else(|| AppError::msg("Only full https:// links can be opened."))?;
    let host = parsed.host_str().unwrap_or_default().to_owned();
    Ok(Reply::OpenUrl {
        is_allowed: library.allows_links_to(id, &host),
        url: parsed.into(),
        host,
    })
}

struct Call<'a> {
    library: &'a Library,
    limits: &'a Limits,
    plugin: Arc<Plugin>,
    root: Option<PathBuf>,
}

impl Call<'_> {
    fn project(&self) -> AppResult<PathBuf> {
        self.root
            .clone()
            .ok_or_else(|| AppError::msg("No project on this computer is open."))
    }

    async fn on_files<T: Serialize + Send + 'static>(
        &self,
        work: impl FnOnce(&Path) -> AppResult<T> + Send + 'static,
    ) -> AppResult<Reply> {
        let root = self.project()?;
        value(&blocking(move || work(&root)).await?)
    }

    fn storage(&self, call: &str, input: Value) -> AppResult<Reply> {
        let _one_at_a_time = self.limits.storage.lock().map_err(|_| unavailable())?;
        let file = self.library.storage_file(&self.plugin.id);
        match call {
            "storage.get" => value(&storage::get(&file, &args::<KeyArgs>(input)?.key)?),
            "storage.set" => {
                let SetArgs { key, value: item } = args(input)?;
                storage::set(&file, &key, item)?;
                value(&())
            }
            "storage.delete" => {
                storage::delete(&file, &args::<KeyArgs>(input)?.key)?;
                value(&())
            }
            _ => {
                args::<NoArgs>(input)?;
                value(&storage::keys(&file)?)
            }
        }
    }

    async fn answer(&self, call: &str, input: Value) -> AppResult<Reply> {
        let contributes = &self.plugin.manifest.contributes;
        match call {
            "context" => args::<NoArgs>(input).map(|_| Reply::Context),
            "threads.list" => args::<NoArgs>(input).map(|_| Reply::Threads),
            "storage.get" | "storage.set" | "storage.delete" | "storage.keys" => {
                self.storage(call, input)
            }
            "openFile" => {
                let OpenFileArgs { path, line } = args(input)?;
                let root = self.project()?;
                let path = blocking(move || files::locate(&root, &path)).await?;
                Ok(Reply::OpenFile {
                    path: path.to_string_lossy().into_owned(),
                    line,
                })
            }
            "openTool" => {
                let IdArgs { id } = args(input)?;
                if !contributes.tools.iter().any(|tool| tool.id == id) {
                    return Err(AppError::msg("The plugin has no tool with this id."));
                }
                Ok(Reply::OpenTool { tool: id })
            }
            "openUrl" => {
                let UrlArgs { url } = args(input)?;
                link_reply(self.library, &self.plugin.id, &url)
            }
            "status.set" => {
                let StatusArgs { id, text } = args(input)?;
                if !contributes.status_items.iter().any(|item| item.id == id) {
                    return Err(AppError::msg("The plugin has no status item with this id."));
                }
                Ok(Reply::SetStatus {
                    item: id,
                    text: line(&text, MAX_STATUS_TEXT),
                })
            }
            "files.read" => {
                let PathArgs { path } = args(input)?;
                self.on_files(move |root| files::read(root, &path)).await
            }
            "files.list" => {
                let PathArgs { path } = args(input)?;
                self.on_files(move |root| files::list(root, &path)).await
            }
            "files.stat" => {
                let PathArgs { path } = args(input)?;
                self.on_files(move |root| files::stat(root, &path)).await
            }
            "files.search" => {
                let input: SearchArgs = args(input)?;
                let search = files::Search {
                    query: input.query,
                    path: input.path,
                    match_case: input.match_case,
                    is_regex: input.regex,
                    limit: input.limit,
                };
                self.on_files(move |root| files::search(root, &search))
                    .await
            }
            "files.write" => {
                let WriteArgs { path, text } = args(input)?;
                self.on_files(move |root| files::write(root, &path, &text))
                    .await
            }
            "files.delete" => {
                let PathArgs { path } = args(input)?;
                self.on_files(move |root| files::delete(root, &path, move_to_trash))
                    .await
            }
            "git.status" => {
                args::<NoArgs>(input)?;
                value(&git::status(&self.project()?).await?)
            }
            "git.diff" => {
                let DiffArgs { path, staged } = args(input)?;
                value(&git::diff(&self.project()?, path.as_deref(), staged).await?)
            }
            "git.log" => {
                let LogArgs { path, limit } = args(input)?;
                value(&git::log(&self.project()?, path.as_deref(), limit).await?)
            }
            "composer.insert" => {
                let TextArgs { text } = args(input)?;
                let text: String = text
                    .chars()
                    .filter(|char| matches!(char, '\n' | '\t') || !is_hidden_char(*char))
                    .collect();
                Ok(Reply::InsertText { text })
            }
            "notify" => {
                let NotifyArgs { title, body } = args(input)?;
                self.limits.notice(&self.plugin.id, Instant::now())?;
                Ok(Reply::Notify {
                    title: line(&title, 80),
                    body: line(&body, 240),
                })
            }
            "fetch" => {
                let hosts = &self.plugin.manifest.network;
                value(&fetch::fetch(args(input)?, hosts).await?)
            }
            "run" => {
                let input: RunArgs = args(input)?;
                let ran = run_program(
                    self.limits,
                    Arc::clone(&self.plugin),
                    self.project()?,
                    &input.program,
                    input.args,
                    input.stdin,
                );
                value(&ran.await?)
            }
            _ => Err(AppError::msg("This call has no answer.")),
        }
    }
}

// The one way in for a tool: on and approved, known call, granted, valid, and within the limits.
pub async fn handle(
    library: &Library,
    limits: &Limits,
    id: &str,
    call: &str,
    input: &str,
    root: Option<PathBuf>,
) -> AppResult<Reply> {
    limits.call(id, Instant::now())?;
    let plugin = library.active(id)?;
    if let Need::Permission(permission) = need(call)?
        && !plugin.allows(permission)
    {
        return Err(AppError::msg(format!(
            "{call} needs the permission “{}” in the manifest.",
            permission.name()
        )));
    }
    if input.len() > MAX_CALL_BYTES {
        return Err(AppError::msg("A call can carry at most 1 MB."));
    }
    let input: Value = serde_json::from_str(input)?;
    let limit = if call == "run" {
        RUN_TIMEOUT + CALL_TIMEOUT
    } else {
        CALL_TIMEOUT
    };
    let running = Call {
        library,
        limits,
        plugin,
        root,
    };
    tokio::time::timeout(limit, running.answer(call, input))
        .await
        .map_err(|_| AppError::msg(format!("{call} took too long, so it was stopped.")))?
}

#[cfg(test)]
mod tests {
    use super::super::library::tests::{Fixture, manifest, write_manifest};
    use super::*;
    use serde_json::json;

    struct Host {
        fixture: Fixture,
        limits: Limits,
        project: PathBuf,
    }

    impl Host {
        fn new(change: impl FnOnce(&mut Value)) -> Self {
            let fixture = Fixture::new();
            let mut value = manifest("one");
            value["contributes"]["statusItems"] = json!([{ "id": "count", "text": "0" }]);
            change(&mut value);
            fixture.add_folder("one", &value);
            let project = fixture.temp.path().join("project");
            std::fs::create_dir_all(&project).unwrap();
            std::fs::write(project.join("a.txt"), "hello").unwrap();
            Self {
                fixture,
                limits: Limits::default(),
                project,
            }
        }

        async fn call(&self, call: &str, input: Value) -> AppResult<Reply> {
            handle(
                &self.fixture.library,
                &self.limits,
                "one",
                call,
                &input.to_string(),
                Some(self.project.clone()),
            )
            .await
        }

        async fn value(&self, call: &str, input: Value) -> Value {
            match self.call(call, input).await.unwrap() {
                Reply::Value { json } => serde_json::from_str(&json).unwrap(),
                other => panic!("{other:?}"),
            }
        }

        async fn error(&self, call: &str, input: Value) -> String {
            self.call(call, input).await.unwrap_err().to_string()
        }
    }

    #[tokio::test]
    async fn every_call_that_needs_a_permission_is_refused_without_it() {
        let host = Host::new(|value| value["permissions"] = json!([]));
        let mut checked = 0;
        for (call, need) in CALLS {
            if let Need::Permission(permission) = need {
                let error = host.error(call, json!({})).await;
                assert!(error.contains(permission.name()), "{call}: {error}");
                checked += 1;
            }
        }
        assert_eq!(checked, 12);
        let error = host
            .error("fetch", json!({ "url": "https://example.com/" }))
            .await;
        assert!(error.contains("network"), "{error}");
        let error = host.error("run", json!({ "program": "other" })).await;
        assert!(error.contains("no program"), "{error}");
        assert!(
            host.error("write_file", json!({}))
                .await
                .contains("no call")
        );
    }

    #[tokio::test]
    async fn a_permission_opens_only_its_own_calls() {
        for permission in Permission::ALL {
            let host = Host::new(|value| value["permissions"] = json!([permission.name()]));
            for (call, need) in CALLS {
                if let Need::Permission(needed) = need {
                    let is_refused = host
                        .error_or_none(call)
                        .await
                        .is_some_and(|error| error.contains("needs the permission"));
                    assert_eq!(is_refused, needed != permission, "{call} {permission:?}");
                }
            }
        }
    }

    impl Host {
        async fn error_or_none(&self, call: &str) -> Option<String> {
            self.call(call, json!({ "unknown": 1 }))
                .await
                .err()
                .map(|error| error.to_string())
        }
    }

    #[tokio::test]
    async fn a_plugin_that_is_off_or_changed_gets_no_answer() {
        let host = Host::new(|_| {});
        assert!(host.call("context", json!({})).await.is_ok());
        host.fixture.library.set_enabled("one", false).unwrap();
        assert!(
            host.error("context", json!({}))
                .await
                .contains("turned off")
        );
        host.fixture.library.set_enabled("one", true).unwrap();
        let mut value = manifest("one");
        value["permissions"] = json!(["workspace:read", "workspace:write"]);
        write_manifest(&host.fixture.temp.path().join("one"), &value);
        let error = host
            .error("files.write", json!({ "path": "x", "text": "y" }))
            .await;
        assert!(error.contains("something new"), "{error}");
        assert!(!host.project.join("x").exists());
    }

    #[tokio::test]
    async fn files_and_storage_answer() {
        let host = Host::new(|_| {});
        assert_eq!(
            host.value("files.read", json!({ "path": "a.txt" })).await,
            "hello"
        );
        let error = host
            .error("files.read", json!({ "path": "../one/index.html" }))
            .await;
        assert!(error.contains(".."), "{error}");
        host.value("storage.set", json!({ "key": "a", "value": [1] }))
            .await;
        assert_eq!(
            host.value("storage.get", json!({ "key": "a" })).await,
            json!([1])
        );
        assert_eq!(host.value("storage.keys", json!({})).await, json!(["a"]));
        let nowhere = handle(
            &host.fixture.library,
            &host.limits,
            "one",
            "files.read",
            "{\"path\":\"a.txt\"}",
            None,
        );
        assert!(nowhere.await.is_err());
    }

    #[tokio::test]
    async fn input_is_checked_before_the_page_sees_it() {
        let host = Host::new(|value| {
            value["permissions"] = json!(["composer:write", "notifications"]);
        });
        for (call, input) in [
            ("openTool", json!({ "id": "other" })),
            ("openUrl", json!({ "url": "http://example.com" })),
            ("openUrl", json!({ "url": "javascript:alert(1)" })),
            ("openUrl", json!({ "url": "file:///etc/passwd" })),
            ("openUrl", json!({ "url": "https://a:b@example.com" })),
            ("status.set", json!({ "id": "other", "text": "x" })),
            ("openFile", json!({ "path": "../x" })),
            ("context", json!({ "extra": 1 })),
            ("composer.insert", json!({ "text": 5 })),
        ] {
            assert!(
                host.call(call, input.clone()).await.is_err(),
                "{call} {input}"
            );
        }
        let text = "a\u{202e}b\u{7}\nlonger than twenty-four characters";
        assert_eq!(
            host.call("status.set", json!({ "id": "count", "text": text }))
                .await
                .unwrap(),
            Reply::SetStatus {
                item: "count".into(),
                text: "ablonger than twenty-fou".into()
            }
        );
        assert_eq!(
            host.call("composer.insert", json!({ "text": "one\n\ttwo\r\u{1b}" }))
                .await
                .unwrap(),
            Reply::InsertText {
                text: "one\n\ttwo".into()
            }
        );
        let large = "x".repeat(MAX_CALL_BYTES);
        let error = host
            .error("composer.insert", json!({ "text": large }))
            .await;
        assert!(error.contains("1 MB"), "{error}");
    }

    #[tokio::test]
    async fn links_ask_once_per_host() {
        let host = Host::new(|_| {});
        let open = json!({ "url": "https://example.com/a?b=1" });
        let is_allowed = |reply| {
            matches!(
                reply,
                Reply::OpenUrl {
                    is_allowed: true,
                    ..
                }
            )
        };
        assert!(!is_allowed(
            host.call("openUrl", open.clone()).await.unwrap()
        ));
        host.fixture
            .library
            .allow_links_to("one", "example.com")
            .unwrap();
        assert!(is_allowed(host.call("openUrl", open).await.unwrap()));
        let other = json!({ "url": "https://example.com.evil.com/" });
        assert!(!is_allowed(host.call("openUrl", other).await.unwrap()));
    }

    #[tokio::test]
    async fn calls_and_notices_are_paced() {
        let limits = Limits::default();
        let start = Instant::now();
        for _ in 0..CALLS_PER_SECOND {
            limits.call("one", start).unwrap();
        }
        assert!(limits.call("one", start).is_err());
        assert!(limits.call("two", start).is_ok());
        assert!(limits.call("one", start + Duration::from_secs(1)).is_ok());
        for _ in 0..NOTICES_PER_MINUTE {
            limits.notice("one", start).unwrap();
        }
        assert!(
            limits
                .notice("one", start + Duration::from_secs(59))
                .is_err()
        );
        assert!(
            limits
                .notice("one", start + Duration::from_secs(60))
                .is_ok()
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn programs_run_in_the_project_with_the_arguments_the_user_allowed() {
        let host = Host::new(|value| {
            value["programs"] = json!([
                { "id": "fixed", "command": ["pwd"] },
                { "id": "open", "command": ["printf", "%s|"], "allowArgs": true },
                { "id": "echo", "command": ["cat"] },
                { "id": "own", "command": ["{plugin}/run.sh"] },
                { "id": "flood", "command": ["yes"] }
            ]);
        });
        let run = |program: &str, args: Value, stdin: &str| {
            host.value(
                "run",
                json!({ "program": program, "args": args, "stdin": stdin }),
            )
        };
        let cwd = run("fixed", json!([]), "").await;
        assert_eq!(
            cwd["stdout"].as_str().unwrap().trim(),
            host.project.canonicalize().unwrap().to_string_lossy()
        );
        let args = run("open", json!(["a b", "$(id)", "; ls", "--x"]), "").await;
        assert_eq!(args["stdout"], "a b|$(id)|; ls|--x|");
        assert_eq!(run("echo", json!([]), "in").await["stdout"], "in");
        assert_eq!(run("own", json!([]), "").await["stdout"], "hello\n");
        let error = host
            .error("run", json!({ "program": "fixed", "args": ["-L"] }))
            .await;
        assert!(error.contains("without extra arguments"), "{error}");
        let error = host.error("run", json!({ "program": "flood" })).await;
        assert!(error.contains("more than 1 MB"), "{error}");
    }

    #[tokio::test]
    async fn only_a_few_programs_run_at_once() {
        let limits = Limits::default();
        let slots: Vec<_> = (0..MAX_RUNS)
            .map(|_| limits.run_slot("one").unwrap())
            .collect();
        assert!(limits.run_slot("one").is_err());
        assert!(limits.run_slot("two").is_ok());
        drop(slots);
        assert!(limits.run_slot("one").is_ok());
    }
}
