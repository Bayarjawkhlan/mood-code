mod events;
pub mod kinds;

use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::{Value, json};
use tokio::io::{AsyncWriteExt, BufReader};
use tokio::sync::{mpsc, oneshot, watch};

pub use self::events::{AcpMapper, pick_mode};
use super::approval::{self, PendingApproval};
use super::codex::rpc::{self, Incoming};
use super::ledger::SharedLedger;
use super::provider::Runtime;
use super::{
    Access, AgentKind, Catalog, ImageInput, SessionEvent, SessionOptions, SinkSlot, scratch_cwd,
};
use crate::error::{AppError, AppResult};

const CALL_TIMEOUT: Duration = Duration::from_secs(120);
const STDERR_LINES: usize = 40;

type Pending = Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>;

struct Conn {
    label: &'static str,
    stdin: mpsc::UnboundedSender<String>,
    pending: Pending,
    next_id: AtomicU64,
    alive: AtomicBool,
    stderr: Mutex<VecDeque<String>>,
}

impl Conn {
    fn request(
        &self,
        method: &str,
        params: Value,
    ) -> AppResult<oneshot::Receiver<Result<Value, String>>> {
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = oneshot::channel();
        self.pending
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?
            .insert(id, tx);
        if self.stdin.send(rpc::request(id, method, params)).is_err() {
            return Err(self.exited_error());
        }
        Ok(rx)
    }

    async fn call(&self, method: &str, params: Value) -> AppResult<Value> {
        let rx = self.request(method, params)?;
        match tokio::time::timeout(CALL_TIMEOUT, rx).await {
            Ok(Ok(Ok(value))) => Ok(value),
            Ok(Ok(Err(message))) => Err(self.call_error(&message)),
            Ok(Err(_)) => Err(self.exited_error()),
            Err(_) => Err(AppError::msg(format!(
                "{} did not answer `{method}` in time",
                self.label
            ))),
        }
    }

    fn call_error(&self, message: &str) -> AppError {
        if events::is_auth_error(message) {
            AppError::msg(format!(
                "{} is not signed in: {message}. Sign in from Settings → Providers.",
                self.label
            ))
        } else {
            AppError::msg(format!("{}: {message}", self.label))
        }
    }

    fn notify(&self, method: &str, params: Value) {
        let line = json!({ "jsonrpc": "2.0", "method": method, "params": params }).to_string();
        let _ = self.stdin.send(line);
    }

    fn exited_error(&self) -> AppError {
        let tail = self.tail();
        AppError::msg(if tail.is_empty() {
            format!("{} exited", self.label)
        } else {
            format!("{} exited: {tail}", self.label)
        })
    }

    fn tail(&self) -> String {
        self.stderr
            .lock()
            .map(|tail| tail.iter().cloned().collect::<Vec<_>>().join("\n"))
            .unwrap_or_default()
    }
}

#[derive(Default)]
struct Shared {
    mapper: Mutex<AcpMapper>,
    // `session/load` replays the whole conversation as updates; the app already shows it.
    replaying: AtomicBool,
    modes: Mutex<(Vec<String>, Option<String>)>,
    commands: Mutex<Vec<Value>>,
    turn_started: Mutex<Option<Instant>>,
}

pub struct AcpProcess {
    pid: Option<u32>,
    kind: AgentKind,
    conn: Arc<Conn>,
    shared: Arc<Shared>,
    closing: Arc<AtomicBool>,
    kill: Option<oneshot::Sender<()>>,
    exited: watch::Receiver<bool>,
    session_id: String,
    session: Value,
    flags: Vec<String>,
    extra_dirs: Vec<String>,
    // The model picked through the session (`session_model`); None when it is a launch flag or the agent's default.
    model: Option<String>,
    access: Access,
}

pub struct Interrupter {
    conn: Arc<Conn>,
    session_id: String,
}

impl Interrupter {
    pub fn interrupt(&self) {
        self.conn
            .notify("session/cancel", json!({ "sessionId": self.session_id }));
    }
}

pub struct AcpLaunch<'a> {
    pub runtime: &'a Runtime,
    pub cwd: &'a Path,
    pub resume: Option<&'a str>,
    pub options: &'a SessionOptions,
    pub mcp_servers: Vec<Value>,
}

// Flags that only a new process can change (model, effort, sandbox posture); a change restarts the process and
// resumes the session.
fn option_flags(kind: AgentKind, options: &SessionOptions) -> Vec<String> {
    match kind {
        AgentKind::Gemini => super::gemini::option_flags(options),
        AgentKind::Muse => super::muse::launch_flags(options),
        _ => Vec::new(),
    }
}

async fn base_flags(runtime: &Runtime) -> Vec<String> {
    match runtime.kind() {
        AgentKind::Gemini => super::gemini::base_flags(runtime).await,
        _ => Vec::new(),
    }
}

fn mode_preferences(kind: AgentKind, access: Access) -> &'static [&'static str] {
    match kind {
        AgentKind::Gemini => super::gemini::modes(access),
        AgentKind::Muse => super::muse::modes(access),
        _ => kinds::modes(access),
    }
}

// Gemini and Muse take the model as a launch flag; the other agents pick it in the session.
fn session_model(kind: AgentKind, options: &SessionOptions) -> Option<String> {
    match kind {
        AgentKind::Gemini | AgentKind::Muse => None,
        _ => options.model.clone(),
    }
}

impl AcpProcess {
    pub async fn spawn(
        launch: AcpLaunch<'_>,
        ledger: SharedLedger,
        sink: SinkSlot,
    ) -> AppResult<Self> {
        let runtime = launch.runtime;
        let label = runtime.label();
        let flags = option_flags(runtime.kind(), launch.options);
        let mut command = runtime.command();
        command
            .args(base_flags(runtime).await)
            .args(&flags)
            .current_dir(launch.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        // Its own group, so a stop also ends the commands the agent started.
        crate::system::process::in_own_group(&mut command);
        let mut child = command
            .spawn()
            .map_err(|error| AppError::msg(format!("Could not start {label}: {error}")))?;
        let pid = child.id();
        let (Some(mut stdin), Some(stdout), Some(stderr)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            return Err(AppError::msg(format!("{label} started without its pipes")));
        };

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
        let conn = Arc::new(Conn {
            label,
            stdin: stdin_tx,
            pending: Pending::default(),
            next_id: AtomicU64::new(1),
            alive: AtomicBool::new(true),
            stderr: Mutex::default(),
        });
        let tail = conn.clone();
        tokio::spawn(async move {
            let mut lines = crate::system::process::lossy_lines(BufReader::new(stderr));
            while let Ok(Some(line)) = lines.next_line().await {
                if let Ok(mut tail) = tail.stderr.lock() {
                    if tail.len() == STDERR_LINES {
                        tail.pop_front();
                    }
                    tail.push_back(line);
                }
            }
        });
        let (kill_tx, kill_rx) = oneshot::channel::<()>();
        let (exited_tx, exited) = watch::channel(false);
        tokio::spawn(async move {
            tokio::select! {
                _ = child.wait() => {}
                _ = kill_rx => {
                    crate::system::process::kill_group(pid);
                    let _ = child.kill().await;
                }
            }
            let _ = exited_tx.send(true);
        });

        let shared = Arc::new(Shared::default());
        let closing = Arc::new(AtomicBool::new(false));
        read_stdout(
            stdout,
            conn.clone(),
            shared.clone(),
            closing.clone(),
            ledger,
            sink,
        );
        let mut process = Self {
            pid,
            kind: runtime.kind(),
            conn,
            shared,
            closing,
            kill: Some(kill_tx),
            exited,
            session_id: String::new(),
            session: Value::Null,
            flags,
            extra_dirs: launch.options.extra_dirs.clone(),
            model: session_model(runtime.kind(), launch.options),
            access: launch.options.access,
        };
        let opened = process.open(&launch).await;
        if let Err(error) = opened {
            process.shutdown().await;
            return Err(error);
        }
        Ok(process)
    }

    async fn open(&mut self, launch: &AcpLaunch<'_>) -> AppResult<()> {
        let initialize = self
            .conn
            .call(
                "initialize",
                json!({
                    "protocolVersion": 1,
                    "clientCapabilities": { "fs": { "readTextFile": false, "writeTextFile": false }, "terminal": false },
                    "clientInfo": { "name": "mood-code", "version": env!("CARGO_PKG_VERSION") }
                }),
            )
            .await?;
        let capabilities = &initialize["agentCapabilities"];
        let cwd = launch.cwd.to_string_lossy();
        let mut params = json!({ "cwd": cwd, "mcpServers": launch.mcp_servers });
        if capabilities
            .pointer("/sessionCapabilities/additionalDirectories")
            .is_some()
            && !launch.options.extra_dirs.is_empty()
        {
            params["additionalDirectories"] = json!(launch.options.extra_dirs);
        }
        let result = match launch.resume {
            None => self.conn.call("session/new", params).await?,
            Some(id) => {
                params["sessionId"] = json!(id);
                if capabilities
                    .pointer("/sessionCapabilities/resume")
                    .is_some()
                {
                    self.conn.call("session/resume", params).await?
                } else if capabilities["loadSession"] == true {
                    self.shared.replaying.store(true, Ordering::SeqCst);
                    let loaded = self.conn.call("session/load", params).await;
                    self.shared.replaying.store(false, Ordering::SeqCst);
                    loaded?
                } else {
                    return Err(AppError::msg(format!(
                        "{} cannot resume this conversation; start a new session",
                        self.conn.label
                    )));
                }
            }
        };
        self.session_id = match launch.resume {
            Some(id) => id.to_string(),
            None => result["sessionId"]
                .as_str()
                .ok_or_else(|| {
                    AppError::msg(format!("{} did not open a session", self.conn.label))
                })?
                .to_string(),
        };
        if let Ok(mut modes) = self.shared.modes.lock() {
            *modes = events::modes(&result);
        }
        self.session = result;
        self.apply_model().await;
        self.apply_access(launch.options.access).await
    }

    // Through the session's model option, or the older `session/set_model`. An agent that refuses keeps its default.
    async fn apply_model(&self) {
        let Some(model) = &self.model else {
            return;
        };
        let call = match events::model_option_id(&self.session) {
            Some(config_id) => self.conn.call(
                "session/set_config_option",
                json!({ "sessionId": self.session_id, "configId": config_id, "value": model }),
            ),
            None if self.session.get("models").is_some() => self.conn.call(
                "session/set_model",
                json!({ "sessionId": self.session_id, "modelId": model }),
            ),
            None => return,
        };
        if let Err(error) = call.await {
            eprintln!("{} did not switch to {model}: {error}", self.conn.label);
        }
    }

    pub fn session_id(&self) -> &str {
        &self.session_id
    }

    pub fn is_alive(&self) -> bool {
        self.conn.alive.load(Ordering::SeqCst)
    }

    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    pub fn needs_restart(&self, options: &SessionOptions) -> bool {
        self.flags != option_flags(self.kind, options)
            || self.extra_dirs != options.extra_dirs
            || self.model != session_model(self.kind, options)
    }

    pub async fn apply_access(&mut self, access: Access) -> AppResult<()> {
        let wanted = {
            let modes = self
                .shared
                .modes
                .lock()
                .map_err(|error| AppError::msg(error.to_string()))?;
            pick_mode(&modes.0, mode_preferences(self.kind, access))
                .filter(|mode| modes.1.as_ref() != Some(mode))
        };
        if let Some(mode) = wanted {
            self.conn
                .call(
                    "session/set_mode",
                    json!({ "sessionId": self.session_id, "modeId": mode }),
                )
                .await?;
            if let Ok(mut modes) = self.shared.modes.lock() {
                modes.1 = Some(mode);
            }
        }
        self.access = access;
        Ok(())
    }

    pub fn access(&self) -> Access {
        self.access
    }

    pub fn prompt(
        &self,
        text: &str,
        images: &[ImageInput],
        ledger: SharedLedger,
        sink: SinkSlot,
    ) -> AppResult<()> {
        let mut blocks = vec![json!({ "type": "text", "text": text })];
        blocks.extend(images.iter().map(|image| {
            json!({ "type": "image", "mimeType": image.media_type, "data": image.data_base64 })
        }));
        if let Ok(mut started) = self.shared.turn_started.lock() {
            *started = Some(Instant::now());
        }
        let rx = self.conn.request(
            "session/prompt",
            json!({ "sessionId": self.session_id, "prompt": blocks }),
        )?;
        let shared = self.shared.clone();
        let conn = self.conn.clone();
        tokio::spawn(async move {
            let result = match rx.await {
                Ok(result) => result,
                // The reader ends the turn itself when the process exits.
                Err(_) => return,
            };
            finish_turn(&conn, &shared, &ledger, &sink, result);
        });
        Ok(())
    }

    pub fn interrupter(&self) -> Interrupter {
        Interrupter {
            conn: self.conn.clone(),
            session_id: self.session_id.clone(),
        }
    }

    pub async fn shutdown(&mut self) {
        self.closing.store(true, Ordering::SeqCst);
        if let Some(kill) = self.kill.take() {
            let _ = kill.send(());
        }
        // Agents lock a session while a process holds it, so the next process must wait for this one to go.
        let _ =
            tokio::time::timeout(Duration::from_secs(5), self.exited.wait_for(|done| *done)).await;
    }

    pub async fn catalog(&self) -> Catalog {
        let wait_until = Instant::now() + Duration::from_millis(1500);
        while Instant::now() < wait_until {
            if self
                .shared
                .commands
                .lock()
                .is_ok_and(|commands| !commands.is_empty())
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let commands = self
            .shared
            .commands
            .lock()
            .map(|commands| commands.clone())
            .unwrap_or_default();
        events::catalog(&self.session, &commands)
    }
}

impl Drop for AcpProcess {
    fn drop(&mut self) {
        self.closing.store(true, Ordering::SeqCst);
        if let Some(kill) = self.kill.take() {
            let _ = kill.send(());
        }
    }
}

fn finish_turn(
    conn: &Conn,
    shared: &Shared,
    ledger: &SharedLedger,
    sink: &SinkSlot,
    result: Result<Value, String>,
) {
    let stopped = {
        let mut state = ledger.lock();
        if !state.is_running() {
            return;
        }
        state.end_turn()
    };
    let flushed = shared
        .mapper
        .lock()
        .map(|mut mapper| mapper.flush())
        .unwrap_or_default();
    for event in flushed {
        sink.emit(event);
    }
    for event in approval::expire_all(ledger) {
        sink.emit(event);
    }
    let duration_ms = shared
        .turn_started
        .lock()
        .ok()
        .and_then(|mut started| started.take())
        .map(|started| started.elapsed().as_millis() as u64);
    let (ok, stopped) = match &result {
        Ok(value) => {
            let reason = value["stopReason"].as_str().unwrap_or("end_turn");
            if reason == "refusal" {
                sink.emit(SessionEvent::Error {
                    message: format!("{} refused to continue", conn.label),
                });
            }
            (reason != "refusal", stopped || reason == "cancelled")
        }
        Err(message) => {
            sink.emit(SessionEvent::Error {
                message: conn.call_error(message).to_string(),
            });
            (false, stopped)
        }
    };
    sink.emit(SessionEvent::TurnDone {
        ok: ok && !stopped,
        stopped,
        cost_usd: None,
        duration_ms,
    });
}

fn read_stdout(
    stdout: tokio::process::ChildStdout,
    conn: Arc<Conn>,
    shared: Arc<Shared>,
    closing: Arc<AtomicBool>,
    ledger: SharedLedger,
    sink: SinkSlot,
) {
    tokio::spawn(async move {
        let mut lines = crate::system::process::lossy_lines(BufReader::new(stdout));
        while let Ok(Some(line)) = lines.next_line().await {
            match rpc::parse(&line) {
                Some(Incoming::Response { id, result }) => {
                    let waiter = conn.pending.lock().ok().and_then(|mut map| map.remove(&id));
                    if let Some(waiter) = waiter {
                        let _ = waiter.send(result);
                    }
                }
                Some(Incoming::Request { id, method, params }) => {
                    if method == "session/request_permission" {
                        ask_permission(&conn, &ledger, &sink, &id, &params);
                    } else {
                        let _ = conn.stdin.send(rpc::error_response(
                            &id,
                            &format!("Mood Code does not handle `{method}`"),
                        ));
                    }
                }
                Some(Incoming::Notification { method, params }) if method == "session/update" => {
                    on_update(&shared, &sink, &params["update"]);
                }
                _ => {}
            }
        }

        conn.alive.store(false, Ordering::SeqCst);
        if let Ok(mut map) = conn.pending.lock() {
            map.clear();
        }
        for event in approval::expire_all(&ledger) {
            sink.emit(event);
        }
        if closing.load(Ordering::SeqCst) {
            return;
        }
        let was_running = {
            let mut state = ledger.lock();
            let running = state.is_running();
            if running {
                state.end_turn();
            }
            running
        };
        if was_running {
            tokio::time::sleep(Duration::from_millis(150)).await;
            let tail = conn.tail();
            sink.emit(SessionEvent::Error {
                message: if tail.is_empty() {
                    format!("{} exited during the turn", conn.label)
                } else {
                    tail
                },
            });
            sink.emit(SessionEvent::TurnDone {
                ok: false,
                stopped: false,
                cost_usd: None,
                duration_ms: None,
            });
        }
        sink.emit(SessionEvent::Exited {});
    });
}

fn on_update(shared: &Shared, sink: &SinkSlot, update: &Value) {
    match update["sessionUpdate"].as_str().unwrap_or_default() {
        "current_mode_update" => {
            if let Ok(mut modes) = shared.modes.lock() {
                modes.1 = update["currentModeId"].as_str().map(str::to_string);
            }
        }
        "available_commands_update" => {
            if let Ok(mut commands) = shared.commands.lock() {
                *commands = update["availableCommands"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
            }
        }
        _ if shared.replaying.load(Ordering::SeqCst) => {}
        _ => {
            let events = shared
                .mapper
                .lock()
                .map(|mut mapper| mapper.update(update))
                .unwrap_or_default();
            for event in events {
                sink.emit(event);
            }
        }
    }
}

fn ask_permission(conn: &Conn, ledger: &SharedLedger, sink: &SinkSlot, id: &Value, params: &Value) {
    let request_id = match id {
        Value::String(text) => format!("acp-{text}"),
        other => format!("acp-{other}"),
    };
    // A request outside a turn has nobody to answer it.
    if !ledger.lock().is_running() {
        let _ = conn.stdin.send(events::cancelled_permission(id));
        return;
    }
    let (ask, replies) = events::permission(&request_id, id, params);
    let mut state = ledger.lock();
    let facts = approval::acp_facts(
        &ask,
        &params["toolCall"],
        events::allows_once(params),
        &state.roots,
    );
    state.approvals.insert(
        request_id,
        PendingApproval {
            facts,
            replies,
            remember: None,
            stdin: conn.stdin.clone(),
        },
    );
    drop(state);
    sink.emit(ask.event());
}

// Opens a throwaway session in a scratch folder to read the models and commands the agent offers.
pub async fn catalog(runtime: &Runtime) -> AppResult<Catalog> {
    let cwd = scratch_cwd();
    std::fs::create_dir_all(&cwd)?;
    let options = SessionOptions::default();
    let mut process = AcpProcess::spawn(
        AcpLaunch {
            runtime,
            cwd: &cwd,
            resume: None,
            options: &options,
            mcp_servers: Vec::new(),
        },
        SharedLedger::new(None),
        SinkSlot::new(Arc::new(|_| {})),
    )
    .await?;
    let mut catalog = process.catalog().await;
    process.shutdown().await;
    if catalog.models.is_empty() && runtime.kind() == AgentKind::Muse {
        catalog.models = super::muse::listed_models(runtime).await;
    }
    Ok(catalog)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::InstanceRef;
    use crate::agents::ledger::TurnPhase;

    type Log = Arc<Mutex<Vec<SessionEvent>>>;

    fn logging_sink() -> (Log, SinkSlot) {
        let events: Log = Arc::default();
        let log = events.clone();
        (
            events,
            SinkSlot::new(Arc::new(move |event| log.lock().unwrap().push(event))),
        )
    }

    async fn wait_for(events: &Log, matches: impl Fn(&SessionEvent) -> bool) -> SessionEvent {
        for _ in 0..200 {
            if let Some(event) = events.lock().unwrap().iter().find(|event| matches(event)) {
                return event.clone();
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        panic!("timed out; events: {:?}", events.lock().unwrap());
    }

    // A fake ACP agent in Python: it answers initialize, session/new|load|resume, set_mode, and a prompt that
    // streams a chunk, asks for permission, then reports the outcome as text. `session/cancel` ends the turn.
    const FAKE_AGENT: &str = r#"
import json, sys
def send(o):
    sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()
def update(sid, u):
    send({"jsonrpc": "2.0", "method": "session/update", "params": {"sessionId": sid, "update": u}})
modes = {"currentModeId": "default", "availableModes": [{"id": "default"}, {"id": "autoEdit"}, {"id": "yolo"}]}
prompt_id = None
for line in sys.stdin:
    m = json.loads(line)
    method, mid, p = m.get("method"), m.get("id"), m.get("params", {})
    if method == "initialize":
        send({"jsonrpc": "2.0", "id": mid, "result": {"protocolVersion": 1, "agentCapabilities": {"loadSession": True}}})
    elif method == "session/new":
        send({"jsonrpc": "2.0", "id": mid, "result": {"sessionId": "fake-1", "modes": modes,
            "configOptions": [{"id": "model", "category": "model", "type": "select", "currentValue": "m1",
                "options": [{"value": "m1", "name": "Model One"}]}]}})
        update("fake-1", {"sessionUpdate": "available_commands_update", "availableCommands": [{"name": "init", "description": "Set up"}]})
    elif method == "session/load":
        update(p["sessionId"], {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "old reply"}})
        send({"jsonrpc": "2.0", "id": mid, "result": {"modes": modes}})
    elif method == "session/set_mode":
        modes["currentModeId"] = p["modeId"]
        send({"jsonrpc": "2.0", "id": mid, "result": {}})
        sys.stderr.write("mode " + p["modeId"] + "\n"); sys.stderr.flush()
    elif method == "session/prompt":
        prompt_id = mid
        text = p["prompt"][0]["text"]
        update(p["sessionId"], {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Hi. "}})
        if text == "wait":
            continue
        update(p["sessionId"], {"sessionUpdate": "tool_call", "toolCallId": "t1", "title": "touch a", "kind": "execute", "status": "pending"})
        send({"jsonrpc": "2.0", "id": 900, "method": "session/request_permission", "params": {"sessionId": p["sessionId"],
            "toolCall": {"toolCallId": "t1", "title": "touch a", "kind": "execute", "rawInput": {"command": "touch a"}},
            "options": [{"optionId": "y", "kind": "allow_once"}, {"optionId": "n", "kind": "reject_once"}]}})
    elif method is None and mid == 900:
        outcome = m["result"]["outcome"]
        picked = outcome.get("optionId", "cancelled")
        update("fake-1", {"sessionUpdate": "tool_call_update", "toolCallId": "t1", "status": "completed" if picked == "y" else "failed",
            "content": [{"type": "content", "content": {"type": "text", "text": picked}}]})
        update("fake-1", {"sessionUpdate": "agent_message_chunk", "content": {"type": "text", "text": "Done " + picked}})
        send({"jsonrpc": "2.0", "id": prompt_id, "result": {"stopReason": "end_turn"}})
    elif method == "session/cancel":
        send({"jsonrpc": "2.0", "id": prompt_id, "result": {"stopReason": "cancelled"}})
    elif mid is not None and method is not None:
        send({"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "nope"}})
"#;

    fn fake_runtime(dir: &Path) -> Runtime {
        let script = dir.join("fake_acp.py");
        std::fs::write(&script, FAKE_AGENT).unwrap();
        Runtime {
            reference: InstanceRef::new(AgentKind::Gemini, None),
            program: "python3".into(),
            launch_args: vec!["-I".into(), script.to_string_lossy().into_owned()],
            env: Vec::new(),
        }
    }

    fn begin(ledger: &SharedLedger) {
        ledger.lock().begin_turn("m1");
    }

    #[tokio::test]
    async fn drives_a_fake_acp_agent_through_a_turn_with_an_approval() {
        let dir = tempfile::tempdir().unwrap();
        let runtime = fake_runtime(dir.path());
        let (events, sink) = logging_sink();
        let ledger = SharedLedger::new(None);
        let options = SessionOptions {
            access: Access::AutoEdits,
            ..SessionOptions::default()
        };
        let mut process = AcpProcess::spawn(
            AcpLaunch {
                runtime: &runtime,
                cwd: dir.path(),
                resume: None,
                options: &options,
                mcp_servers: Vec::new(),
            },
            ledger.clone(),
            sink.clone(),
        )
        .await
        .unwrap();
        assert_eq!(process.session_id(), "fake-1");
        assert_eq!(
            process.shared.modes.lock().unwrap().1.as_deref(),
            Some("autoEdit")
        );
        let catalog = process.catalog().await;
        assert_eq!(catalog.models[0].id, "m1");
        assert_eq!(catalog.commands[0].name, "init");

        begin(&ledger);
        process
            .prompt("go", &[], ledger.clone(), sink.clone())
            .unwrap();
        let SessionEvent::ApprovalRequested {
            request_id, detail, ..
        } = wait_for(&events, |event| {
            matches!(event, SessionEvent::ApprovalRequested { .. })
        })
        .await
        else {
            unreachable!()
        };
        assert_eq!(detail, "touch a");
        let pending = ledger.lock().approvals.remove(&request_id).unwrap();
        pending
            .answer(crate::agents::ApprovalDecision::Once, None)
            .unwrap();
        wait_for(&events, |event| {
            matches!(event, SessionEvent::TurnDone { .. })
        })
        .await;
        let log = events.lock().unwrap().clone();
        assert!(log.contains(&SessionEvent::Text {
            text: "Hi. ".into(),
            parent_tool_use_id: None
        }));
        assert!(log.contains(&SessionEvent::ToolResult {
            id: "t1".into(),
            output: "y".into(),
            is_error: false
        }));
        assert!(log.contains(&SessionEvent::Text {
            text: "Done y".into(),
            parent_tool_use_id: None
        }));
        assert!(matches!(
            log.last(),
            Some(SessionEvent::TurnDone {
                ok: true,
                stopped: false,
                ..
            })
        ));
        assert_eq!(ledger.lock().turn, TurnPhase::Idle);

        events.lock().unwrap().clear();
        begin(&ledger);
        process
            .prompt("wait", &[], ledger.clone(), sink.clone())
            .unwrap();
        wait_for(&events, |event| {
            matches!(event, SessionEvent::TextDelta { .. })
        })
        .await;
        ledger.lock().request_interrupt();
        process.interrupter().interrupt();
        let done = wait_for(&events, |event| {
            matches!(event, SessionEvent::TurnDone { .. })
        })
        .await;
        assert_eq!(
            done,
            SessionEvent::TurnDone {
                ok: false,
                stopped: true,
                cost_usd: None,
                duration_ms: match done {
                    SessionEvent::TurnDone { duration_ms, .. } => duration_ms,
                    _ => None,
                },
            }
        );
        process.shutdown().await;
        assert!(!process.is_alive() || process.closing.load(Ordering::SeqCst));
    }

    #[tokio::test]
    async fn loading_a_session_hides_the_replayed_history() {
        let dir = tempfile::tempdir().unwrap();
        let runtime = fake_runtime(dir.path());
        let (events, sink) = logging_sink();
        let mut process = AcpProcess::spawn(
            AcpLaunch {
                runtime: &runtime,
                cwd: dir.path(),
                resume: Some("fake-1"),
                options: &SessionOptions {
                    access: Access::Full,
                    ..SessionOptions::default()
                },
                mcp_servers: Vec::new(),
            },
            SharedLedger::new(Some("fake-1".into())),
            sink,
        )
        .await
        .unwrap();
        assert_eq!(process.session_id(), "fake-1");
        assert_eq!(
            process.shared.modes.lock().unwrap().1.as_deref(),
            Some("yolo")
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            events.lock().unwrap().is_empty(),
            "{:?}",
            events.lock().unwrap()
        );
        process.shutdown().await;
    }

    #[tokio::test]
    async fn a_missing_program_is_a_clear_error() {
        let runtime = Runtime {
            program: "/nonexistent/gemini".into(),
            ..Runtime::bare(&InstanceRef::new(AgentKind::Gemini, None))
        };
        let error = AcpProcess::spawn(
            AcpLaunch {
                runtime: &runtime,
                cwd: &std::env::temp_dir(),
                resume: None,
                options: &SessionOptions::default(),
                mcp_servers: Vec::new(),
            },
            SharedLedger::new(None),
            SinkSlot::new(Arc::new(|_| {})),
        )
        .await
        .err()
        .unwrap();
        assert!(
            error.to_string().starts_with("Could not start Gemini"),
            "{error}"
        );
    }
}
