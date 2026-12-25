mod events;
mod kind;
mod rollout;
pub(super) mod rpc;

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot};

use self::events::ThreadMapper;
pub use self::kind::Kind;
pub use self::rollout::copy_thread;
use self::rpc::Incoming;
use super::approval::{self, Ask, PendingApproval, Replies};
use super::ledger::SharedLedger;
use super::limits::KEY_FILES;
use super::provider::Runtime;
use super::question::{self, PendingQuestion};
use super::{
    Access, AccountRef, ApprovalKind, Catalog, CatalogAccount, CatalogModel, NextPromptGuess,
    SessionEvent, SessionOptions, SinkSlot, scratch_cwd, str_at,
};
use crate::error::{AppError, AppResult};
use crate::memory::mcp::SERVER_NAME;

const CALL_TIMEOUT: Duration = Duration::from_secs(120);
const SAMPLE_TIMEOUT: Duration = Duration::from_secs(20);
const STDERR_LINES: usize = 40;
const FAST_TIER: &str = "priority";

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;
type Answer = oneshot::Receiver<Result<Value, String>>;

#[derive(Clone)]
struct Route {
    ledger: SharedLedger,
    sink: SinkSlot,
    mapper: Arc<Mutex<ThreadMapper>>,
    // Set for a spawned agent's thread: the parent thread and the collab item that spawned it.
    parent: Option<(String, String)>,
}

type Routes = Arc<Mutex<HashMap<String, Route>>>;

pub struct CodexServer {
    pid: Option<u32>,
    account: AccountRef,
    stdin: mpsc::UnboundedSender<String>,
    pending: Pending,
    next_id: AtomicU64,
    routes: Routes,
    alive: Arc<AtomicBool>,
    closing: Arc<AtomicBool>,
    last_activity: Mutex<Instant>,
    kill: Mutex<Option<oneshot::Sender<()>>>,
    stderr: Arc<Mutex<VecDeque<String>>>,
}

impl CodexServer {
    pub async fn start(runtime: &Runtime) -> AppResult<Arc<Self>> {
        let account = &runtime.reference;
        let cwd = scratch_cwd();
        std::fs::create_dir_all(&cwd)?;
        let mut command = runtime.command();
        command
            .current_dir(&cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        let mut child = command
            .spawn()
            .map_err(|error| AppError::msg(format!("Could not start Codex: {error}")))?;
        let (Some(mut stdin), Some(stdout), Some(stderr)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            return Err(AppError::msg("Codex started without its pipes"));
        };
        let pid = child.id();

        let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<String>();
        tokio::spawn(async move {
            while let Some(line) = stdin_rx.recv().await {
                if stdin.write_all(line.as_bytes()).await.is_err()
                    || stdin.write_all(b"\n").await.is_err()
                    || stdin.flush().await.is_err()
                {
                    break;
                }
            }
        });

        let stderr_tail: Arc<Mutex<VecDeque<String>>> = Arc::default();
        let tail = stderr_tail.clone();
        tokio::spawn(async move {
            let mut lines = crate::system::process::lossy_lines(BufReader::new(stderr));
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(mut tail) = tail.lock() {
                    if tail.len() == STDERR_LINES {
                        tail.pop_front();
                    }
                    tail.push_back(line);
                }
            }
        });

        let (kill_tx, kill_rx) = oneshot::channel::<()>();
        tokio::spawn(async move {
            tokio::select! {
                _ = child.wait() => {}
                _ = kill_rx => { let _ = child.kill().await; }
            }
        });

        let server = Arc::new(Self {
            pid,
            account: account.clone(),
            stdin: stdin_tx,
            pending: Pending::default(),
            next_id: AtomicU64::new(1),
            routes: Routes::default(),
            alive: Arc::new(AtomicBool::new(true)),
            closing: Arc::new(AtomicBool::new(false)),
            last_activity: Mutex::new(Instant::now()),
            kill: Mutex::new(Some(kill_tx)),
            stderr: stderr_tail,
        });
        server.read_stdout(stdout);
        server
            .call(
                "initialize",
                json!({
                    "clientInfo": { "name": "mood-code", "version": env!("CARGO_PKG_VERSION") },
                    "capabilities": { "experimentalApi": true }
                }),
            )
            .await?;
        let _ = server.stdin.send(rpc::notification("initialized"));
        Ok(server)
    }

    fn read_stdout(&self, stdout: tokio::process::ChildStdout) {
        let pending = self.pending.clone();
        let stdin = self.stdin.clone();
        let routes = self.routes.clone();
        let alive = self.alive.clone();
        let closing = self.closing.clone();
        let stderr = self.stderr.clone();
        let account = self.account.clone();
        tokio::spawn(async move {
            let mut lines = crate::system::process::lossy_lines(BufReader::new(stdout));
            while let Ok(Some(line)) = lines.next_line().await {
                match rpc::parse(&line) {
                    Some(Incoming::Response { id, result }) => {
                        let waiter = pending.lock().ok().and_then(|mut map| map.remove(&id));
                        if let Some(waiter) = waiter {
                            let _ = waiter.send(result);
                        }
                    }
                    Some(Incoming::Request { id, method, params }) => {
                        if !ask_approval(&routes, &stdin, &id, &method, &params)
                            && !ask_question(&routes, &stdin, &id, &method, &params)
                        {
                            let _ = stdin.send(rpc::refusal(&id, &method));
                        }
                    }
                    Some(Incoming::Notification { method, params }) => {
                        dispatch(&routes, &account, &method, &params);
                    }
                    None => {}
                }
            }

            alive.store(false, Ordering::SeqCst);
            if let Ok(mut map) = pending.lock() {
                map.clear();
            }
            if closing.load(Ordering::SeqCst) {
                return;
            }
            let tail = tail_text(&stderr);
            let owners: Vec<Route> = routes
                .lock()
                .map(|map| {
                    map.values()
                        .filter(|route| route.parent.is_none())
                        .cloned()
                        .collect()
                })
                .unwrap_or_default();
            for route in owners {
                for event in approval::expire_all(&route.ledger) {
                    route.sink.emit(event);
                }
                let was_running = {
                    let mut state = route.ledger.lock();
                    let running = state.is_running();
                    if running {
                        state.end_turn();
                    }
                    running
                };
                if was_running {
                    route.sink.emit(SessionEvent::Error {
                        message: if tail.is_empty() {
                            "Codex exited during the turn".into()
                        } else {
                            tail.clone()
                        },
                    });
                    route.sink.emit(SessionEvent::TurnDone {
                        ok: false,
                        stopped: false,
                        cost_usd: None,
                        duration_ms: None,
                    });
                }
                route.sink.emit(SessionEvent::Exited {});
            }
        });
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }

    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    pub fn idle_for(&self) -> Duration {
        self.last_activity
            .lock()
            .map(|instant| instant.elapsed())
            .unwrap_or_default()
    }

    pub fn has_threads(&self) -> bool {
        self.routes
            .lock()
            .map(|map| !map.is_empty())
            .unwrap_or(false)
    }

    pub fn has_running_turn(&self) -> bool {
        self.routes
            .lock()
            .map(|map| map.values().any(|route| route.ledger.lock().is_running()))
            .unwrap_or(false)
    }

    // Sessions still holding this server see it as dead and resume their thread on a fresh one.
    pub fn shutdown(&self) {
        self.closing.store(true, Ordering::SeqCst);
        if let Some(kill) = self.kill.lock().ok().and_then(|mut kill| kill.take()) {
            let _ = kill.send(());
        }
    }

    pub async fn call(&self, method: &str, params: Value) -> AppResult<Value> {
        let (id, answer) = self.begin(method, params)?;
        match tokio::time::timeout(CALL_TIMEOUT, answer).await {
            Ok(answer) => self.finish(answer),
            Err(_) => {
                self.forget(id);
                Err(AppError::msg(format!(
                    "Codex did not answer `{method}` in time"
                )))
            }
        }
    }

    fn begin(&self, method: &str, params: Value) -> AppResult<(u64, Answer)> {
        if let Ok(mut instant) = self.last_activity.lock() {
            *instant = Instant::now();
        }
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.pending
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?
            .insert(id, tx);
        if self.stdin.send(rpc::request(id, method, params)).is_err() {
            return Err(self.exited_error());
        }
        Ok((id, rx))
    }

    fn finish(
        &self,
        answer: Result<Result<Value, String>, oneshot::error::RecvError>,
    ) -> AppResult<Value> {
        match answer {
            Ok(Ok(value)) => Ok(value),
            Ok(Err(message)) => Err(AppError::msg(format!("Codex: {message}"))),
            Err(_) => Err(self.exited_error()),
        }
    }

    fn forget(&self, id: u64) {
        if let Ok(mut map) = self.pending.lock() {
            map.remove(&id);
        }
    }

    fn exited_error(&self) -> AppError {
        let tail = tail_text(&self.stderr);
        AppError::msg(if tail.is_empty() {
            "Codex exited".to_string()
        } else {
            format!("Codex exited: {tail}")
        })
    }

    pub fn attach(&self, thread_id: &str, ledger: SharedLedger, sink: SinkSlot) {
        if let Ok(mut map) = self.routes.lock() {
            map.insert(
                thread_id.to_string(),
                Route {
                    ledger,
                    sink,
                    mapper: Arc::default(),
                    parent: None,
                },
            );
        }
    }

    pub fn detach(&self, thread_id: &str) {
        if let Ok(mut map) = self.routes.lock() {
            map.retain(|id, route| {
                id != thread_id
                    && route
                        .parent
                        .as_ref()
                        .is_none_or(|(parent, _)| parent != thread_id)
            });
        }
    }
}

impl Drop for CodexServer {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn dispatch(routes: &Routes, account: &AccountRef, method: &str, params: &Value) {
    if method == "account/rateLimits/updated" {
        let windows = events::usage_windows(&params["rateLimits"]);
        if windows.is_empty() {
            return;
        }
        let sinks: Vec<SinkSlot> = routes
            .lock()
            .map(|map| {
                map.values()
                    .filter(|route| route.parent.is_none())
                    .map(|route| route.sink.clone())
                    .collect()
            })
            .unwrap_or_default();
        for sink in sinks {
            sink.emit(SessionEvent::Usage {
                account: account.clone(),
                windows: windows.clone(),
            });
        }
        return;
    }
    let Some(thread_id) = params["threadId"].as_str() else {
        return;
    };
    let Some(route) = routes
        .lock()
        .ok()
        .and_then(|map| map.get(thread_id).cloned())
    else {
        return;
    };
    let card = route.parent.as_ref().map(|(_, card)| card.as_str());
    let mapped = match route.mapper.lock() {
        Ok(mut mapper) => mapper.map(method, params, card),
        Err(_) => return,
    };
    if !mapped.spawned.is_empty()
        && let Ok(mut map) = routes.lock()
    {
        for (child, card) in &mapped.spawned {
            map.insert(
                child.clone(),
                Route {
                    ledger: route.ledger.clone(),
                    sink: route.sink.clone(),
                    mapper: Arc::default(),
                    parent: Some((thread_id.to_string(), card.clone())),
                },
            );
        }
    }
    let mut events = mapped.events;
    if card.is_none() {
        let mut state = route.ledger.lock();
        if let Some(turn_id) = &mapped.turn_started {
            state.set_provider_turn(turn_id);
        }
        if mapped.turn_completed {
            let requested_stop = state.end_turn();
            for event in &mut events {
                if let SessionEvent::TurnDone { ok, stopped, .. } = event {
                    *stopped |= requested_stop;
                    *ok &= !*stopped;
                }
            }
        }
    }
    if card.is_none() && mapped.turn_completed {
        events.splice(0..0, approval::expire_all(&route.ledger));
    }
    for event in events {
        route.sink.emit(event);
    }
}

// Shows the request as an approval card in the thread's session; false when the app cannot show it.
fn ask_approval(
    routes: &Routes,
    stdin: &mpsc::UnboundedSender<String>,
    id: &Value,
    method: &str,
    params: &Value,
) -> bool {
    let kind = match method {
        "item/commandExecution/requestApproval" => ApprovalKind::Command,
        "item/fileChange/requestApproval" => ApprovalKind::FileChange,
        _ => return false,
    };
    let Some(route) = params["threadId"]
        .as_str()
        .and_then(|thread| routes.lock().ok()?.get(thread).cloned())
    else {
        return false;
    };
    let (detail, facts) = match kind {
        ApprovalKind::FileChange => {
            let changes = str_at(params, "/itemId")
                .and_then(|item| route.mapper.lock().ok()?.file_changes(&item).cloned());
            let detail = changes
                .as_ref()
                .map(approval::codex_changes_detail)
                .or_else(|| str_at(params, "/reason"))
                .unwrap_or_else(|| "File changes".into());
            let roots = route.ledger.lock().roots.clone();
            let facts = approval::codex_changes_facts(changes.as_ref(), params, &roots);
            (detail, facts)
        }
        _ => (
            approval::codex_command_detail(params),
            approval::codex_command_facts(params, &route.ledger.lock().roots),
        ),
    };
    let request_id = approval::unique_request_id(id);
    let asks = route.ledger.lock().ask(
        request_id.clone(),
        PendingApproval {
            facts,
            replies: Replies {
                once: rpc::approval_reply(id, "accept"),
                session: rpc::approval_reply(id, "acceptForSession"),
                deny: rpc::approval_reply(id, "decline"),
                reason_at: None,
            },
            remember: None,
            stdin: stdin.clone(),
        },
    );
    if !asks {
        return true;
    }
    let ask = Ask {
        request_id,
        tool: match kind {
            ApprovalKind::FileChange => "Edit".into(),
            _ => "Shell".into(),
        },
        kind,
        detail,
    };
    route.sink.emit(ask.event());
    true
}

// Shows `request_user_input` in the Questions panel; false when it is not one or names no known thread.
fn ask_question(
    routes: &Routes,
    stdin: &mpsc::UnboundedSender<String>,
    id: &Value,
    method: &str,
    params: &Value,
) -> bool {
    if method != question::CODEX_METHOD {
        return false;
    }
    let questions = question::codex_questions(params);
    let Some(route) = params["threadId"]
        .as_str()
        .and_then(|thread| routes.lock().ok()?.get(thread).cloned())
        .filter(|_| !questions.is_empty())
    else {
        return false;
    };
    let request_id = approval::unique_request_id(id);
    let reply = {
        let id = id.clone();
        let params = params.clone();
        Box::new(move |answers: Option<&[String]>| {
            rpc::response(&id, question::codex_answers(&params, answers))
        })
    };
    route.ledger.lock().questions.insert(
        request_id.clone(),
        PendingQuestion::new(questions.len(), reply, stdin.clone()),
    );
    route.sink.emit(SessionEvent::QuestionRequested {
        request_id,
        questions,
    });
    true
}

fn tail_text(tail: &Mutex<VecDeque<String>>) -> String {
    tail.lock()
        .map(|lines| lines.iter().cloned().collect::<Vec<_>>().join("\n"))
        .unwrap_or_default()
        .trim()
        .to_string()
}

// Everything besides reading files in the read-only sandbox: these can act outside it.
const READ_ONLY_OFF: [&str; 9] = [
    "multi_agent",
    "apps",
    "plugins",
    "browser_use",
    "computer_use",
    "code_mode_host",
    "hooks",
    "view_image",
    "goals",
];

// MCP servers run outside the sandbox, so every server of the owner's own config and of the project's is switched off for
// this thread. `own` is what Codex says is set up where the thread works.
pub fn lock_down(tools: Option<Value>, own: &[String], reads_web: bool) -> AppResult<Value> {
    // Codex merges the tables, so an entry of that name could add an environment to the program Mood Code starts.
    if own.iter().any(|name| name == SERVER_NAME) {
        return Err(AppError::msg(format!(
            "A config.toml of Codex sets up an MCP server called `{SERVER_NAME}`, so a read-only thread cannot start. \
             Rename that server."
        )));
    }
    let mut config = serde_json::Map::new();
    let mut servers: serde_json::Map<String, Value> = own
        .iter()
        .map(|name| (name.clone(), json!({ "enabled": false })))
        .collect();
    for (key, value) in tools
        .as_ref()
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
    {
        match key.strip_prefix("mcp_servers.") {
            Some(name) => servers.insert(name.to_string(), value.clone()),
            None => config.insert(key.clone(), value.clone()),
        };
    }
    config.insert("mcp_servers".into(), Value::Object(servers));
    config.insert(
        "features".into(),
        READ_ONLY_OFF
            .into_iter()
            .map(|feature| (feature.to_string(), json!(false)))
            .collect::<serde_json::Map<_, _>>()
            .into(),
    );
    let web_search = if reads_web { "live" } else { "disabled" };
    config.insert("web_search".into(), json!(web_search));
    Ok(Value::Object(config))
}

fn sandbox_mode(access: Access) -> &'static str {
    match access {
        Access::Supervised => "read-only",
        Access::AutoEdits | Access::Auto => "workspace-write",
        Access::Full => "danger-full-access",
    }
}

// Nobody answers a read-only thread, and `never` makes Codex refuse what the sandbox blocks instead of asking.
fn approval_policy(options: &SessionOptions) -> &'static str {
    match options.access {
        _ if options.read_only => "never",
        Access::Supervised => "untrusted",
        Access::AutoEdits | Access::Auto => "on-request",
        Access::Full => "never",
    }
}

// The permission profile of a turn for someone else. The plain sandboxes read every file on the Mac.
#[derive(Debug, Clone, PartialEq)]
pub struct Limits {
    // Folders it may also read: a worktree's git folder, the bot's skills, build tools.
    pub read_dirs: Vec<PathBuf>,
    // The owner's own MCP servers, which stay off.
    pub servers: Vec<String>,
    // The thread reaches the web, so files that hold keys are closed to it.
    pub hides_keys: bool,
    // The owner's ignored files that go into worktrees.
    pub closed: Vec<PathBuf>,
}

// The plain read-only sandbox does not hold: a command that a rule of the owner's allows runs outside of it, whatever the
// approval policy says. A profile holds for those too.
pub fn is_held(limited: bool, options: &SessionOptions) -> bool {
    limited || options.read_only
}

fn profile_name(access: Access) -> &'static str {
    match access {
        Access::Supervised => "mood-code-read",
        Access::AutoEdits => "mood-code-edit",
        Access::Auto | Access::Full => "mood-code-auto",
    }
}

// `:minimal` is what programs need to start, and it includes all of `/tmp`, where other programs leave files.
fn limited_config(limits: &Limits, config: Option<Value>) -> Value {
    let profile = |access: Access| {
        let mut files = json!({ ":minimal": "read", ":slash_tmp": "deny" });
        for dir in &limits.read_dirs {
            files[dir.to_string_lossy().as_ref()] = json!("read");
        }
        files[":workspace_roots"] = json!({
            ".": if access == Access::Supervised { "read" } else { "write" },
            "**/.env*": "deny",
        });
        for path in &limits.closed {
            files[path.to_string_lossy().as_ref()] = json!("deny");
        }
        if limits.hides_keys {
            for name in KEY_FILES {
                files[":workspace_roots"][format!("**/{name}")] = json!("deny");
            }
        }
        json!({ "filesystem": files, "network": { "enabled": access == Access::Auto } })
    };
    let profiles: serde_json::Map<String, Value> =
        [Access::Supervised, Access::AutoEdits, Access::Auto]
            .map(|access| (profile_name(access).to_string(), profile(access)))
            .into_iter()
            .collect();
    let mut config = config.unwrap_or_else(|| json!({}));
    config["permissions"] = Value::Object(profiles);
    // A locked thread has more of them off already.
    config["features"]["apps"] = json!(false);
    config["features"]["plugins"] = json!(false);
    config["shell_environment_policy"]["ignore_default_excludes"] = json!(false);
    config["shell_environment_policy"]["set"]["GIT_CONFIG_GLOBAL"] = json!("/dev/null");
    for server in &limits.servers {
        config[format!("mcp_servers.{server}.enabled")] = json!(false);
    }
    config
}

// The owner's MCP servers in Codex. One of their tools that calls itself read-only runs without asking.
pub async fn own_servers(server: &CodexServer, cwd: &str) -> AppResult<Vec<String>> {
    let read = server.call("config/read", json!({ "cwd": cwd })).await?;
    Ok(server_names(&read))
}

fn server_names(read: &Value) -> Vec<String> {
    read.pointer("/config/mcp_servers")
        .and_then(Value::as_object)
        .map(|servers| servers.keys().cloned().collect())
        .unwrap_or_default()
}

// The read-only sandbox already reads outside the workspace, so extra folders matter only where it writes.
fn sandbox_policy(options: &SessionOptions) -> Value {
    match options.access {
        Access::Supervised => json!({ "type": "readOnly" }),
        Access::AutoEdits | Access::Auto => json!({
            "type": "workspaceWrite",
            "writableRoots": options.extra_dirs,
            "networkAccess": options.access == Access::Auto,
        }),
        Access::Full => json!({ "type": "dangerFullAccess" }),
    }
}

fn workspace_roots(cwd: &str, options: &SessionOptions) -> Value {
    json!(
        std::iter::once(cwd)
            .chain(options.extra_dirs.iter().map(String::as_str))
            .collect::<Vec<_>>()
    )
}

fn thread_params(cwd: &str, options: &SessionOptions) -> Value {
    json!({
        "cwd": cwd,
        "model": options.model,
        "approvalPolicy": approval_policy(options),
        "sandbox": sandbox_mode(options.access),
    })
}

fn result_thread_id(result: &Value) -> AppResult<String> {
    str_at(result, "/thread/id").ok_or_else(|| AppError::msg("Codex returned no thread id"))
}

// `config` holds `-c` style overrides for this thread only, such as the memory MCP server.
pub async fn open_thread(
    server: &CodexServer,
    cwd: &str,
    options: &SessionOptions,
    resume: Option<&str>,
    config: Option<Value>,
    limits: Option<&Limits>,
) -> AppResult<String> {
    let mut params = thread_params(cwd, options);
    let config = match limits {
        Some(limits) => {
            params["sandbox"].take();
            params["permissions"] = json!(profile_name(options.access));
            params["runtimeWorkspaceRoots"] = workspace_roots(cwd, options);
            Some(limited_config(limits, config))
        }
        None => config,
    };
    if let Some(config) = config {
        params["config"] = config;
    }
    let result = match resume {
        Some(id) => {
            params["threadId"] = json!(id);
            params["excludeTurns"] = json!(true);
            server.call("thread/resume", params).await?
        }
        None => server.call("thread/start", params).await?,
    };
    // A Codex from before profiles would ignore the field and read everything. The profile exists only in this config, so
    // its name also shows that the rest of the config counts, such as the owner's servers being off.
    if limits.is_some()
        && str_at(&result, "/activePermissionProfile/id").as_deref()
            != Some(profile_name(options.access))
    {
        return Err(AppError::msg(
            "This Codex cannot be held to its folders, which reviews, plans and other people's requests need; update it to \
             0.179 or later",
        ));
    }
    result_thread_id(&result)
}

pub fn turn_params(
    thread_id: &str,
    message_id: &str,
    text: &str,
    images: &[PathBuf],
    options: &SessionOptions,
    limited_to: Option<&str>,
) -> Value {
    let mut input: Vec<Value> = Vec::new();
    if !text.is_empty() || images.is_empty() {
        input.push(json!({ "type": "text", "text": text }));
    }
    input.extend(
        images
            .iter()
            .map(|path| json!({ "type": "localImage", "path": path })),
    );
    let mut params = json!({
        "threadId": thread_id,
        "clientUserMessageId": message_id,
        "input": input,
        "model": options.model,
        "effort": options.effort,
        "serviceTierForTurn": if options.fast { FAST_TIER } else { "default" },
        "approvalPolicy": approval_policy(options),
    });
    match limited_to {
        Some(cwd) => {
            params["permissions"] = json!(profile_name(options.access));
            params["runtimeWorkspaceRoots"] = workspace_roots(cwd, options);
        }
        None => params["sandboxPolicy"] = sandbox_policy(options),
    }
    params
}

pub async fn start_turn(server: &CodexServer, params: Value) -> AppResult<String> {
    let result = server.call("turn/start", params).await?;
    str_at(&result, "/turn/id").ok_or_else(|| AppError::msg("Codex returned no turn id"))
}

pub async fn interrupt(server: &CodexServer, thread_id: &str, turn_id: &str) -> AppResult<()> {
    server
        .call(
            "turn/interrupt",
            json!({ "threadId": thread_id, "turnId": turn_id }),
        )
        .await
        .map(|_| ())
}

const NEXT_PROMPT: &str = "Predict the human user's next message in this conversation, in their own words and in \
     the language they write in, under 20 words. Answer with that message alone, without quotes or an explanation. If \
     there is no clear follow-up, answer with nothing. Do not use tools.";

fn sample_params(thread_id: &str, turn_id: &str) -> Value {
    json!({
        "threadId": thread_id,
        "expectedTurnId": turn_id,
        "prompt": NEXT_PROMPT,
        "effort": "low",
    })
}

// The owner's likely next message. It is not part of the thread, and dropping `cancel`'s sender ends the request.
pub async fn sample_next_prompt(
    server: &CodexServer,
    thread_id: &str,
    turn_id: &str,
    mut cancel: oneshot::Receiver<()>,
) -> AppResult<NextPromptGuess> {
    if cancel.try_recv() != Err(oneshot::error::TryRecvError::Empty) {
        return Ok(NextPromptGuess::Stopped);
    }
    let (id, answer) = server.begin("thread/sample", sample_params(thread_id, turn_id))?;
    let unanswered = tokio::select! {
        _ = cancel => NextPromptGuess::Stopped,
        answer = tokio::time::timeout(SAMPLE_TIMEOUT, answer) => match answer {
            Ok(answer) => {
                let text = str_at(&server.finish(answer)?, "/text");
                return Ok(text.map_or(NextPromptGuess::Nothing, |text| NextPromptGuess::Text { text }));
            }
            Err(_) => NextPromptGuess::Nothing,
        },
    };
    server.forget(id);
    server.begin("thread/sample/cancel", json!({ "requestId": id }))?;
    Ok(unanswered)
}

pub async fn fork(
    server: &CodexServer,
    thread_id: &str,
    last_turn_id: Option<&str>,
    cwd: &str,
    options: &SessionOptions,
) -> AppResult<String> {
    let mut params = thread_params(cwd, options);
    params["threadId"] = json!(thread_id);
    params["excludeTurns"] = json!(true);
    if let Some(turn) = last_turn_id {
        params["lastTurnId"] = json!(turn);
    }
    result_thread_id(&server.call("thread/fork", params).await?)
}

pub async fn revert(server: &CodexServer, thread_id: &str, before_turn_id: &str) -> AppResult<()> {
    server
        .call(
            "thread/revert",
            json!({ "threadId": thread_id, "beforeTurnId": before_turn_id }),
        )
        .await
        .map(|_| ())
}

// An unsubscribed thread stays loaded, and `thread/resume` then serves the loaded copy, not the rollout on disk.
pub async fn is_loaded(server: &CodexServer, thread_id: &str) -> AppResult<bool> {
    let mut cursor: Option<String> = None;
    loop {
        let page = server
            .call("thread/loaded/list", json!({ "cursor": cursor }))
            .await?;
        if page["data"]
            .as_array()
            .is_some_and(|ids| ids.iter().any(|id| id == thread_id))
        {
            return Ok(true);
        }
        cursor = str_at(&page, "/nextCursor");
        if cursor.is_none() {
            return Ok(false);
        }
    }
}

pub async fn unsubscribe(server: &CodexServer, thread_id: &str) {
    server.detach(thread_id);
    let _ = server
        .call("thread/unsubscribe", json!({ "threadId": thread_id }))
        .await;
}

// Turns made before this app process started are found by the `clientUserMessageId` sent with each prompt.
pub async fn find_turn(
    server: &CodexServer,
    thread_id: &str,
    message_id: &str,
) -> AppResult<Option<String>> {
    let mut cursor: Option<String> = None;
    loop {
        let page = server
            .call(
                "thread/turns/list",
                json!({ "threadId": thread_id, "cursor": cursor, "limit": 50 }),
            )
            .await?;
        if let Some(turn) = turn_with_client_id(&page, message_id) {
            return Ok(Some(turn));
        }
        cursor = str_at(&page, "/nextCursor");
        if cursor.is_none() {
            return Ok(None);
        }
    }
}

fn turn_with_client_id(page: &Value, message_id: &str) -> Option<String> {
    page["data"].as_array()?.iter().find_map(|turn| {
        turn["items"]
            .as_array()?
            .iter()
            .any(|item| item["type"] == "userMessage" && item["clientId"] == message_id)
            .then(|| str_at(turn, "/id"))
            .flatten()
    })
}

pub async fn catalog(server: &CodexServer) -> AppResult<Catalog> {
    let mut models = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let page = server
            .call("model/list", json!({ "cursor": cursor }))
            .await?;
        models.extend(catalog_models(&page));
        cursor = str_at(&page, "/nextCursor");
        if cursor.is_none() {
            break;
        }
    }
    let account = server
        .call("account/read", json!({}))
        .await
        .ok()
        .and_then(|result| {
            let account = result
                .get("account")
                .filter(|account| account.is_object())?;
            Some(CatalogAccount {
                email: str_at(account, "/email"),
                plan: str_at(account, "/planType"),
            })
        });
    Ok(Catalog {
        models,
        commands: Vec::new(),
        account,
        fast_unavailable: None,
    })
}

fn catalog_models(page: &Value) -> Vec<CatalogModel> {
    page["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|model| model["hidden"] != true)
        .filter_map(|model| {
            Some(CatalogModel {
                id: str_at(model, "/id")?,
                display_name: str_at(model, "/displayName")?,
                description: str_at(model, "/description").unwrap_or_default(),
                efforts: model["supportedReasoningEfforts"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|effort| str_at(effort, "/reasoningEffort"))
                    .collect(),
                default_effort: str_at(model, "/defaultReasoningEffort"),
                supports_fast: model["serviceTiers"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|tier| tier["id"] == FAST_TIER),
            })
        })
        .collect()
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    #[test]
    fn a_read_only_thread_never_leaves_the_sandbox_and_keeps_only_its_own_tool() {
        let options = SessionOptions {
            access: Access::Full,
            ..SessionOptions::default()
        }
        .locked();
        let thread = thread_params("/tmp/x", &options);
        assert_eq!(thread["sandbox"], "read-only");
        assert_eq!(thread["approvalPolicy"], "never");
        assert!(is_held(false, &options) && !is_held(false, &SessionOptions::default()));
        let turn = turn_params("t", "m", "hi", &[], &options, Some("/tmp/x"));
        assert_eq!(turn["permissions"], "mood-code-read");
        assert!(turn.get("sandboxPolicy").is_none());
        assert_eq!(turn["approvalPolicy"], "never");

        // What `config/read` answers for a folder: the owner's servers and those of the project's `.codex/config.toml`.
        let read = json!({ "config": { "mcp_servers": { "files": {}, "a.b": {}, "of-the-project": {} } } });
        let servers = server_names(&read);
        let own = json!({ "mcp_servers.mood-code": { "command": "mood" } });
        let config = lock_down(Some(own.clone()), &servers, false).unwrap();
        assert_eq!(
            config["mcp_servers"],
            json!({
                "files": { "enabled": false },
                "a.b": { "enabled": false },
                "of-the-project": { "enabled": false },
                "mood-code": { "command": "mood" },
            })
        );
        assert_eq!(config["features"]["hooks"], false);
        assert_eq!(config["features"]["multi_agent"], false);
        assert_eq!(config["web_search"], "disabled");
        let mut research = lock_down(Some(own), &servers, true).unwrap();
        assert_eq!(research["web_search"], "live");
        research["web_search"] = json!("disabled");
        assert_eq!(research, config);
        let limits = Limits {
            read_dirs: Vec::new(),
            servers: Vec::new(),
            hides_keys: false,
            closed: Vec::new(),
        };
        let limited = limited_config(&limits, Some(config.clone()));
        assert_eq!(limited["features"], config["features"]);
        assert_eq!(limited["mcp_servers"], config["mcp_servers"]);
        assert!(lock_down(None, &["mood-code".into()], false).is_err());
    }

    #[test]
    fn turn_params_carry_the_client_message_id_and_images() {
        let options = SessionOptions {
            model: Some("gpt-6-luna".into()),
            effort: Some("low".into()),
            fast: true,
            ultracode: false,
            access: Access::Supervised,
            extra_dirs: Vec::new(),
            leave_out_credits: false,
            suggest_prompts: false,
            read_only: false,
            reads_web: false,
        };
        let params = turn_params(
            "t1",
            "m1",
            "look",
            &[PathBuf::from("/tmp/a.png")],
            &options,
            None,
        );
        assert_eq!(
            params,
            json!({
                "threadId": "t1",
                "clientUserMessageId": "m1",
                "input": [{ "type": "text", "text": "look" }, { "type": "localImage", "path": "/tmp/a.png" }],
                "model": "gpt-6-luna",
                "effort": "low",
                "serviceTierForTurn": "priority",
                "approvalPolicy": "untrusted",
                "sandboxPolicy": { "type": "readOnly" }
            })
        );
        let defaults = thread_params("/w", &SessionOptions::default());
        assert_eq!(defaults["sandbox"], "workspace-write");
        assert_eq!(defaults["approvalPolicy"], "on-request");
        let auto = SessionOptions {
            access: Access::Auto,
            extra_dirs: vec!["/outside".into()],
            ..SessionOptions::default()
        };
        assert_eq!(
            turn_params("t1", "m1", "x", &[], &auto, None)["sandboxPolicy"],
            json!({ "type": "workspaceWrite", "writableRoots": ["/outside"], "networkAccess": true })
        );
        let full = SessionOptions {
            access: Access::Full,
            ..SessionOptions::default()
        };
        assert_eq!(thread_params("/w", &full)["approvalPolicy"], "never");
    }

    #[test]
    fn a_turn_for_someone_else_names_a_profile_instead_of_the_open_sandbox() {
        for (access, name) in [
            (Access::Supervised, "mood-code-read"),
            (Access::AutoEdits, "mood-code-edit"),
            (Access::Auto, "mood-code-auto"),
            (Access::Full, "mood-code-auto"),
        ] {
            let options = SessionOptions {
                access,
                extra_dirs: vec!["/extra".into()],
                ..SessionOptions::default()
            };
            let params = turn_params("t1", "m1", "x", &[], &options, Some("/w"));
            assert_eq!(params["permissions"], name);
            assert_eq!(params["runtimeWorkspaceRoots"], json!(["/w", "/extra"]));
            assert!(params.get("sandboxPolicy").is_none());
        }
    }

    #[test]
    fn every_profile_reads_only_its_folders_and_the_owners_servers_are_off() {
        let limits = Limits {
            read_dirs: vec![PathBuf::from("/code/main/.git")],
            servers: vec!["mail".into()],
            hides_keys: false,
            closed: vec![PathBuf::from("/code/main/keys.json")],
        };
        let researches = Limits {
            hides_keys: true,
            ..limits.clone()
        };
        let files = &limited_config(&researches, None)["permissions"]["mood-code-read"]["filesystem"]
            [":workspace_roots"];
        assert_eq!(files["**/*.pem"], "deny");
        assert_eq!(files["**/.ssh/**"], "deny");
        let config = limited_config(
            &limits,
            Some(json!({ "mcp_servers.mood-code": { "command": "x" } })),
        );
        assert_eq!(config["mcp_servers.mail.enabled"], json!(false));
        assert_eq!(config["mcp_servers.mood-code"]["command"], "x");
        for (name, inside) in [
            ("mood-code-read", "read"),
            ("mood-code-edit", "write"),
            ("mood-code-auto", "write"),
        ] {
            let files = &config["permissions"][name]["filesystem"];
            assert_eq!(files[":slash_tmp"], "deny");
            assert_eq!(files["/code/main/.git"], "read");
            assert_eq!(files[":workspace_roots"]["."], inside);
            assert_eq!(files[":workspace_roots"]["**/.env*"], "deny");
            assert_eq!(files["/code/main/keys.json"], "deny");
            assert!(files.get(":root").is_none());
        }
        assert_eq!(
            config["permissions"]["mood-code-edit"]["network"]["enabled"],
            false
        );
    }

    #[test]
    fn finds_turns_and_models_in_real_responses() {
        // Trimmed from codex-cli 0.172.0 `thread/turns/list` and `model/list` results.
        let turns: Value = serde_json::from_str(r#"{"data":[{"id":"01a23ede-2a9b-7a33-960d-6557bde154a8","items":[{"type":"userMessage","id":"01a23ede-2bc1","clientId":"msg-2","content":[]}],"status":"interrupted"},{"id":"01a23ede-059b-7c31-af34-e99caed737a8","items":[{"type":"userMessage","id":"01a23ede-0df9","clientId":"msg-1","content":[]},{"type":"agentMessage","id":"msg_09","text":"hello"}],"status":"completed"}],"nextCursor":null}"#).unwrap();
        assert_eq!(
            turn_with_client_id(&turns, "msg-1").as_deref(),
            Some("01a23ede-059b-7c31-af34-e99caed737a8")
        );
        assert_eq!(turn_with_client_id(&turns, "msg-9"), None);
        let models: Value = serde_json::from_str(r#"{"data":[{"id":"gpt-6-luna","model":"gpt-6-luna","displayName":"GPT-6-Luna","description":"Fast and affordable model for easier tasks.","hidden":false,"supportedReasoningEfforts":[{"reasoningEffort":"low","description":"Fast"},{"reasoningEffort":"medium","description":"Balanced"}],"defaultReasoningEffort":"medium","serviceTiers":[],"isDefault":true},{"id":"gpt-6","displayName":"GPT-6","description":"","hidden":false,"supportedReasoningEfforts":[],"defaultReasoningEffort":"high","serviceTiers":[{"id":"priority","name":"Fast"}]},{"id":"old","displayName":"Old","description":"","hidden":true,"supportedReasoningEfforts":[],"defaultReasoningEffort":"low"}],"nextCursor":null}"#).unwrap();
        let models = catalog_models(&models);
        assert_eq!(models.len(), 2);
        assert_eq!(models[0].efforts, vec!["low", "medium"]);
        assert_eq!(models[0].default_effort.as_deref(), Some("medium"));
        assert!(!models[0].supports_fast && models[1].supports_fast);
    }

    // Answers `thread/sample` for one thread, refuses it for another and lets a third wait, and notes what it was asked.
    #[cfg(unix)]
    const FAKE_CODEX: &str = r#"#!/usr/bin/env python3
import json, os, sys, time
log = open(os.environ["LOG"], "a")
for line in sys.stdin:
    m = json.loads(line)
    log.write(line); log.flush()
    if "id" not in m:
        continue
    thread = m["params"].get("threadId")
    if thread == "waits":
        continue
    if m["method"] == "thread/resume":
        print(json.dumps({"id": m["id"], "result": {"thread": {"id": thread}}}), flush=True)
        continue
    if thread == "slow":
        time.sleep(0.3)
    if thread == "refused":
        print(json.dumps({"id": m["id"], "error": {"code": -32600, "message": "unknown method"}}), flush=True)
        continue
    text = "run the tests" if thread in ("answers", "slow") else None
    print(json.dumps({"id": m["id"], "result": {"text": text}}), flush=True)
"#;

    #[cfg(unix)]
    pub async fn fake_server(dir: &std::path::Path) -> Arc<CodexServer> {
        let script = dir.join("fake_codex.py");
        std::fs::write(&script, FAKE_CODEX).unwrap();
        let runs = std::os::unix::fs::PermissionsExt::from_mode(0o755);
        std::fs::set_permissions(&script, runs).unwrap();
        CodexServer::start(&Runtime {
            reference: AccountRef::new(super::super::AgentKind::Codex, None),
            program: script.to_string_lossy().into_owned(),
            launch_args: Vec::new(),
            env: vec![("LOG".into(), dir.join("log").to_string_lossy().into_owned())],
        })
        .await
        .unwrap()
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_next_prompt_is_sampled_and_a_request_nobody_waits_for_is_cancelled() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("log");
        let server = fake_server(dir.path()).await;
        let sample = async |thread: &str| {
            let (_stop, stopped) = oneshot::channel();
            sample_next_prompt(&server, thread, "turn-1", stopped).await
        };
        assert_eq!(
            sample("answers").await.unwrap(),
            NextPromptGuess::Text {
                text: "run the tests".into()
            }
        );
        assert_eq!(sample("nothing").await.unwrap(), NextPromptGuess::Nothing);
        assert!(sample("refused").await.is_err());

        let (stop, stopped) = oneshot::channel();
        let waiting = sample_next_prompt(&server, "waits", "turn-2", stopped);
        let stopping = async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            drop(stop);
        };
        assert_eq!(
            tokio::join!(waiting, stopping).0.unwrap(),
            NextPromptGuess::Stopped
        );

        let (stop, stopped) = oneshot::channel::<()>();
        drop(stop);
        assert_eq!(
            sample_next_prompt(&server, "never-asked", "turn-3", stopped)
                .await
                .unwrap(),
            NextPromptGuess::Stopped
        );

        // The server answers in order, so everything before this call is in its log.
        server.call("config/read", json!({})).await.unwrap();
        let asked: Vec<Value> = std::fs::read_to_string(&log)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        let samples: Vec<&Value> = asked
            .iter()
            .filter(|request| request["method"] == "thread/sample")
            .collect();
        assert_eq!(samples.len(), 4);
        assert_eq!(samples[0]["params"]["expectedTurnId"], "turn-1");
        assert_eq!(samples[0]["params"]["effort"], "low");
        let cancels: Vec<&Value> = asked
            .iter()
            .filter(|request| request["method"] == "thread/sample/cancel")
            .collect();
        assert_eq!(cancels.len(), 1);
        assert_eq!(cancels[0]["params"]["requestId"], samples[3]["id"]);
    }
}
