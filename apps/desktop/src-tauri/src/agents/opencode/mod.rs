mod events;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use reqwest::Method;
use serde_json::{Value, json};
use tokio::io::BufReader;
use tokio::sync::{mpsc, oneshot};

use self::events::{OpenCodeMapper, Out, Permission, session_of};
use super::approval::{self, PendingApproval, Replies};
use super::ledger::{SharedLedger, TurnPhase};
use super::provider::{Capabilities, Profile, Provider, Runtime, shell_quote};
use super::{
    Access, AgentKind, Catalog, CatalogCommand, CatalogModel, ImageInput, SessionEvent,
    SessionOptions, SinkSlot, scratch_cwd, str_at, truncate,
};
use crate::error::{AppError, AppResult};

const START_TIMEOUT: Duration = Duration::from_secs(30);
const CALL_TIMEOUT: Duration = Duration::from_secs(60);
const STDERR_LINES: usize = 40;
const USER: &str = "opencode";
// The app's message id rides on the prompt's text part, so prompts can be found again after forks and restarts.
const MESSAGE_KEY: &str = "moodMessageId";

// Process groups of the servers this app started, killed at exit; each stays anchored by its watchdog while listed.
static GROUPS: Mutex<Vec<u32>> = Mutex::new(Vec::new());

pub fn kill_all_now() {
    let groups = GROUPS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    for pid in groups.iter() {
        crate::system::process::kill_group(Some(*pid));
    }
}

// A shell in the server's process group that waits on a pipe only this app holds. When the app dies, even by
// `kill -9`, the pipe closes and the shell kills the group, so the server never outlives the app.
struct Watchdog {
    pid: u32,
    _child: tokio::process::Child,
}

impl Watchdog {
    fn start(group: u32) -> AppResult<Self> {
        let mut command = tokio::process::Command::new("/bin/sh");
        command
            .args(["-c", "read line; kill -9 0"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(unix)]
        command.process_group(
            i32::try_from(group)
                .map_err(|_| AppError::msg("OpenCode has an invalid process id"))?,
        );
        let child = command.spawn().map_err(|error| {
            AppError::msg(format!("Could not watch the OpenCode server: {error}"))
        })?;
        GROUPS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .push(group);
        Ok(Self {
            pid: group,
            _child: child,
        })
    }
}

impl Drop for Watchdog {
    fn drop(&mut self) {
        GROUPS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .retain(|pid| *pid != self.pid);
    }
}

pub struct Kind;

impl Provider for Kind {
    fn kind(&self) -> AgentKind {
        AgentKind::OpenCode
    }

    fn label(&self) -> &'static str {
        "OpenCode"
    }

    fn program(&self) -> &'static str {
        "opencode"
    }

    fn subcommand(&self) -> &'static [&'static str] {
        &["serve"]
    }

    fn capabilities(&self) -> Capabilities {
        Capabilities {
            fork: true,
            rewind: true,
            side_question: false,
            images: true,
            effort: true,
            fast: false,
            ultracode: false,
            move_session: false,
            usage: false,
            allow_for_session: true,
            limits_reads: false,
        }
    }

    fn install_hint(&self) -> &'static str {
        "npm i -g opencode-ai"
    }

    // A custom folder holds all four XDG roots, so a second instance shares nothing with the first.
    fn default_config_dir(&self, home: &Path) -> PathBuf {
        home.join(".config/opencode")
    }

    fn config_env(&self, dir: &str) -> Vec<(&'static str, String)> {
        vec![
            ("XDG_CONFIG_HOME", format!("{dir}/config")),
            ("XDG_DATA_HOME", format!("{dir}/data")),
            ("XDG_STATE_HOME", format!("{dir}/state")),
            ("XDG_CACHE_HOME", format!("{dir}/cache")),
        ]
    }

    fn sign_in_command(&self, config_dir: Option<&str>) -> String {
        match config_dir {
            None => "opencode auth login".into(),
            Some(dir) => {
                let dir = shell_quote(dir);
                format!(
                    "XDG_CONFIG_HOME={dir}/config XDG_DATA_HOME={dir}/data XDG_STATE_HOME={dir}/state XDG_CACHE_HOME={dir}/cache opencode auth login"
                )
            }
        }
    }

    // OpenCode's own free models need no sign-in, so an installed OpenCode is always usable; the plan names the
    // providers the owner connected.
    fn profile(&self, config_dir: Option<&str>, _env: &[(String, String)]) -> Profile {
        let data = match config_dir {
            Some(dir) => Some(PathBuf::from(dir).join("data")),
            None => std::env::var_os("XDG_DATA_HOME")
                .filter(|dir| !dir.is_empty())
                .map(PathBuf::from)
                .or_else(|| {
                    crate::providers::accounts::home().map(|home| home.join(".local/share"))
                }),
        };
        let connected: Vec<String> = data
            .and_then(|data| {
                crate::providers::accounts::read_json(&data.join("opencode/auth.json"))
            })
            .and_then(|auth| auth.as_object().map(|map| map.keys().cloned().collect()))
            .unwrap_or_default();
        Profile {
            email: None,
            plan: Some(if connected.is_empty() {
                "Free models".into()
            } else {
                connected.join(", ")
            }),
            signed_in: true,
        }
    }
}

struct Route {
    ledger: SharedLedger,
    sink: SinkSlot,
    mapper: OpenCodeMapper,
    directory: String,
    started: Option<Instant>,
}

type Routes = Arc<Mutex<HashMap<String, Route>>>;

#[derive(Clone)]
struct Http {
    client: reqwest::Client,
    base: String,
    password: String,
}

impl Http {
    async fn call(
        &self,
        method: Method,
        path: &str,
        directory: &str,
        body: Option<Value>,
    ) -> AppResult<Value> {
        self.call_within(method, path, directory, body, Some(CALL_TIMEOUT))
            .await
    }

    async fn call_within(
        &self,
        method: Method,
        path: &str,
        directory: &str,
        body: Option<Value>,
        limit: Option<Duration>,
    ) -> AppResult<Value> {
        let url = format!("{}{path}?directory={}", self.base, encode_query(directory));
        let mut request = self
            .client
            .request(method, url)
            .basic_auth(USER, Some(&self.password));
        if let Some(limit) = limit {
            request = request.timeout(limit);
        }
        if let Some(body) = body {
            request = request
                .header(reqwest::header::CONTENT_TYPE, "application/json")
                .body(body.to_string());
        }
        let response = request
            .send()
            .await
            .map_err(|error| AppError::msg(format!("OpenCode did not answer: {error}")))?;
        let status = response.status();
        let text = response
            .text()
            .await
            .map_err(|error| AppError::msg(format!("OpenCode did not answer: {error}")))?;
        if !status.is_success() {
            return Err(AppError::msg(format!(
                "OpenCode: {} {}",
                status.as_u16(),
                truncate(text.trim(), 500)
            )));
        }
        if text.trim().is_empty() {
            return Ok(Value::Null);
        }
        Ok(serde_json::from_str(&text)?)
    }
}

pub struct OpenCodeServer {
    http: Http,
    routes: Routes,
    alive: Arc<AtomicBool>,
    closing: Arc<AtomicBool>,
    kill: Mutex<Option<oneshot::Sender<()>>>,
    last_activity: Mutex<Instant>,
    commands: Mutex<Vec<String>>,
    stderr: Arc<Mutex<VecDeque<String>>>,
    memory: Option<String>,
    watchdog: Watchdog,
}

impl OpenCodeServer {
    // `memory` is the memory server config the runtime carries, kept to tell whether a session needs a restart.
    pub async fn start(runtime: &Runtime, memory: Option<String>) -> AppResult<Arc<Self>> {
        let cwd = scratch_cwd();
        std::fs::create_dir_all(&cwd)?;
        let password = uuid::Uuid::new_v4().to_string();
        let mut command = runtime.command();
        command
            .args(["--hostname", "127.0.0.1", "--port", "0"])
            .env("OPENCODE_SERVER_PASSWORD", &password)
            .current_dir(&cwd)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        crate::system::process::in_own_group(&mut command);
        let mut child = command
            .spawn()
            .map_err(|error| AppError::msg(format!("Could not start OpenCode: {error}")))?;
        let pid = child.id();
        let watchdog = pid
            .ok_or_else(|| AppError::msg("OpenCode exited as it started"))
            .and_then(Watchdog::start);
        let watchdog = match watchdog {
            Ok(watchdog) => watchdog,
            Err(error) => {
                crate::system::process::kill_group(pid);
                return Err(error);
            }
        };
        let (Some(stdout), Some(stderr)) = (child.stdout.take(), child.stderr.take()) else {
            crate::system::process::kill_group(pid);
            return Err(AppError::msg("OpenCode started without its pipes"));
        };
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

        let (url_tx, url_rx) = oneshot::channel::<String>();
        tokio::spawn(async move {
            let mut url_tx = Some(url_tx);
            let mut lines = crate::system::process::lossy_lines(BufReader::new(stdout));
            while let Ok(Some(line)) = lines.next_line().await {
                if let Some(url) = listening_url(&line)
                    && let Some(tx) = url_tx.take()
                {
                    let _ = tx.send(url);
                }
            }
        });

        let alive = Arc::new(AtomicBool::new(true));
        let closing = Arc::new(AtomicBool::new(false));
        let routes = Routes::default();
        let (kill_tx, kill_rx) = oneshot::channel::<()>();
        {
            let alive = alive.clone();
            let closing = closing.clone();
            let routes = routes.clone();
            let tail = stderr_tail.clone();
            tokio::spawn(async move {
                tokio::select! {
                    _ = child.wait() => {}
                    _ = kill_rx => {
                        crate::system::process::kill_group(pid);
                        let _ = child.kill().await;
                    }
                }
                alive.store(false, Ordering::SeqCst);
                if !closing.load(Ordering::SeqCst) {
                    server_exited(&routes, &tail);
                }
            });
        }

        let base = match tokio::time::timeout(START_TIMEOUT, url_rx).await {
            Ok(Ok(url)) => url,
            _ => {
                let _ = kill_tx.send(());
                let tail = tail_text(&stderr_tail);
                return Err(AppError::msg(if tail.is_empty() {
                    "OpenCode did not start its server".to_string()
                } else {
                    format!("OpenCode did not start its server: {tail}")
                }));
            }
        };
        let client = reqwest::Client::builder()
            .no_proxy()
            .build()
            .map_err(|error| AppError::msg(format!("Could not reach OpenCode: {error}")))?;
        let http = Http {
            client,
            base,
            password,
        };
        let (replies_tx, replies_rx) = mpsc::unbounded_channel::<String>();
        let server = Arc::new(Self {
            http: http.clone(),
            routes: routes.clone(),
            alive: alive.clone(),
            closing,
            kill: Mutex::new(Some(kill_tx)),
            last_activity: Mutex::new(Instant::now()),
            commands: Mutex::default(),
            stderr: stderr_tail,
            memory,
            watchdog,
        });
        spawn_replies(http.clone(), routes.clone(), replies_rx);
        spawn_events(http, routes, alive, replies_tx);
        Ok(server)
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }

    pub fn pid(&self) -> u32 {
        self.watchdog.pid
    }

    pub fn memory(&self) -> Option<&str> {
        self.memory.as_deref()
    }

    pub fn idle_for(&self) -> Duration {
        self.last_activity
            .lock()
            .map(|instant| instant.elapsed())
            .unwrap_or_default()
    }

    pub fn has_sessions(&self) -> bool {
        self.routes
            .lock()
            .map(|map| !map.is_empty())
            .unwrap_or(false)
    }

    pub fn shutdown(&self) {
        self.closing.store(true, Ordering::SeqCst);
        if let Some(kill) = self.kill.lock().ok().and_then(|mut kill| kill.take()) {
            let _ = kill.send(());
        }
    }

    fn touch(&self) {
        if let Ok(mut instant) = self.last_activity.lock() {
            *instant = Instant::now();
        }
    }

    async fn call(
        &self,
        method: Method,
        path: &str,
        directory: &str,
        body: Option<Value>,
    ) -> AppResult<Value> {
        self.touch();
        if !self.is_alive() {
            return Err(self.exited_error());
        }
        self.http.call(method, path, directory, body).await
    }

    fn exited_error(&self) -> AppError {
        let tail = tail_text(&self.stderr);
        AppError::msg(if tail.is_empty() {
            "OpenCode exited".to_string()
        } else {
            format!("OpenCode exited: {tail}")
        })
    }

    pub fn attach(&self, session_id: &str, directory: &str, ledger: SharedLedger, sink: SinkSlot) {
        if let Ok(mut map) = self.routes.lock() {
            map.insert(
                session_id.to_string(),
                Route {
                    ledger,
                    sink,
                    mapper: OpenCodeMapper::default(),
                    directory: directory.to_string(),
                    started: None,
                },
            );
        }
    }

    pub fn detach(&self, session_id: &str) {
        if let Ok(mut map) = self.routes.lock() {
            map.remove(session_id);
        }
    }

    pub async fn create_session(
        &self,
        directory: &str,
        options: &SessionOptions,
        hides_memory: bool,
    ) -> AppResult<String> {
        let session = self
            .call(
                Method::POST,
                "/session",
                directory,
                Some(
                    json!({ "permission": permission_rules(options.access, &options.extra_dirs, hides_memory) }),
                ),
            )
            .await?;
        str_at(&session, "/id").ok_or_else(|| AppError::msg("OpenCode did not create a session"))
    }

    pub async fn check_session(&self, session_id: &str, directory: &str) -> AppResult<()> {
        self.call(
            Method::GET,
            &format!("/session/{session_id}"),
            directory,
            None,
        )
        .await
        .map(|_| ())
        .map_err(|error| {
            AppError::msg(format!(
                "OpenCode no longer has this conversation ({error}); start a new thread"
            ))
        })
    }

    pub async fn set_permissions(
        &self,
        session_id: &str,
        directory: &str,
        options: &SessionOptions,
        hides_memory: bool,
    ) -> AppResult<()> {
        self.call(
            Method::PATCH,
            &format!("/session/{session_id}"),
            directory,
            Some(json!({ "permission": permission_rules(options.access, &options.extra_dirs, hides_memory) })),
        )
        .await
        .map(|_| ())
    }

    pub async fn prompt(
        self: &Arc<Self>,
        session_id: &str,
        directory: &str,
        message_id: &str,
        text: &str,
        images: &[ImageInput],
        options: &SessionOptions,
    ) -> AppResult<()> {
        if let Ok(mut map) = self.routes.lock()
            && let Some(route) = map.get_mut(session_id)
        {
            route.started = Some(Instant::now());
        }
        if let Some((command, arguments)) = self.known_command(text) {
            let server = self.clone();
            let session = session_id.to_string();
            let directory = directory.to_string();
            let mut body = json!({ "command": command, "arguments": arguments });
            if let Some(model) = &options.model {
                body["model"] = json!(model);
            }
            if let Some(effort) = &options.effort {
                body["variant"] = json!(effort);
            }
            // The command call returns only when the turn is over, which can take any time; the event stream reports
            // the turn as it goes. An error ends only this turn, never one started after it.
            let message_id = message_id.to_string();
            tokio::spawn(async move {
                let path = format!("/session/{session}/command");
                server.touch();
                let result = if server.is_alive() {
                    server
                        .http
                        .call_within(Method::POST, &path, &directory, Some(body), None)
                        .await
                } else {
                    Err(server.exited_error())
                };
                if let Err(error) = result {
                    server.fail_turn(&session, &message_id, error.to_string());
                }
            });
            return Ok(());
        }
        self.call(
            Method::POST,
            &format!("/session/{session_id}/prompt_async"),
            directory,
            Some(prompt_body(message_id, text, images, options)),
        )
        .await
        .map(|_| ())
    }

    fn known_command(&self, text: &str) -> Option<(String, String)> {
        let rest = text.strip_prefix('/')?;
        let (name, arguments) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
        self.commands
            .lock()
            .ok()?
            .iter()
            .any(|known| known == name)
            .then(|| (name.to_string(), arguments.trim().to_string()))
    }

    fn fail_turn(&self, session_id: &str, message_id: &str, message: String) {
        let route = self.routes.lock().ok().and_then(|map| {
            map.get(session_id)
                .map(|route| (route.ledger.clone(), route.sink.clone()))
        });
        let Some((ledger, sink)) = route else {
            return;
        };
        let was_running = {
            let mut state = ledger.lock();
            let running = matches!(
                &state.turn,
                TurnPhase::Running { message_id: running, .. } if running == message_id
            );
            if running {
                state.end_turn();
            }
            running
        };
        if was_running {
            sink.emit(SessionEvent::Error { message });
            sink.emit(SessionEvent::TurnDone {
                ok: false,
                stopped: false,
                cost_usd: None,
                duration_ms: None,
            });
        }
    }

    pub async fn abort(&self, session_id: &str, directory: &str) -> AppResult<()> {
        self.call(
            Method::POST,
            &format!("/session/{session_id}/abort"),
            directory,
            None,
        )
        .await
        .map(|_| ())
    }

    async fn messages(&self, session_id: &str, directory: &str) -> AppResult<Vec<Value>> {
        let messages = self
            .call(
                Method::GET,
                &format!("/session/{session_id}/message"),
                directory,
                None,
            )
            .await?;
        Ok(messages.as_array().cloned().unwrap_or_default())
    }

    // Copies the conversation, or everything through the answer to `up_to`, into a new OpenCode session.
    pub async fn fork(
        &self,
        session_id: &str,
        directory: &str,
        up_to: Option<&str>,
    ) -> AppResult<String> {
        let body = match up_to {
            None => json!({}),
            Some(message_id) => {
                let messages = self.messages(session_id, directory).await?;
                let index = find_prompt(&messages, message_id).ok_or_else(|| {
                    AppError::msg("Could not find that prompt in the OpenCode session")
                })?;
                match next_prompt_id(&messages, index) {
                    Some(next) => json!({ "messageID": next }),
                    None => json!({}),
                }
            }
        };
        let forked = self
            .call(
                Method::POST,
                &format!("/session/{session_id}/fork"),
                directory,
                Some(body),
            )
            .await?;
        str_at(&forked, "/id").ok_or_else(|| AppError::msg("OpenCode did not fork the session"))
    }

    // Deletes the prompt and everything after it. Unlike OpenCode's revert, this leaves files alone: reverting files
    // is the app's own checkpoint feature.
    pub async fn rewind(&self, session_id: &str, directory: &str, before: &str) -> AppResult<()> {
        let messages = self.messages(session_id, directory).await?;
        let index = find_prompt(&messages, before)
            .ok_or_else(|| AppError::msg("Could not find that prompt in the OpenCode session"))?;
        for message in messages[index..].iter().rev() {
            if let Some(id) = str_at(message, "/info/id") {
                self.call(
                    Method::DELETE,
                    &format!("/session/{session_id}/message/{id}"),
                    directory,
                    None,
                )
                .await?;
            }
        }
        Ok(())
    }

    pub async fn catalog(&self) -> AppResult<Catalog> {
        let directory = scratch_cwd().to_string_lossy().into_owned();
        let providers = self
            .call(Method::GET, "/config/providers", &directory, None)
            .await?;
        let commands = self
            .call(Method::GET, "/command", &directory, None)
            .await
            .unwrap_or(Value::Null);
        let catalog = catalog(&providers, &commands);
        if let Ok(mut known) = self.commands.lock() {
            *known = catalog
                .commands
                .iter()
                .map(|command| command.name.clone())
                .collect();
        }
        Ok(catalog)
    }
}

impl Drop for OpenCodeServer {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn tail_text(tail: &Mutex<VecDeque<String>>) -> String {
    tail.lock()
        .map(|tail| tail.iter().cloned().collect::<Vec<_>>().join("\n"))
        .unwrap_or_default()
}

fn server_exited(routes: &Routes, tail: &Mutex<VecDeque<String>>) {
    let owners: Vec<(SharedLedger, SinkSlot)> = routes
        .lock()
        .map(|map| {
            map.values()
                .map(|route| (route.ledger.clone(), route.sink.clone()))
                .collect()
        })
        .unwrap_or_default();
    let tail = tail_text(tail);
    for (ledger, sink) in owners {
        for event in approval::expire_all(&ledger) {
            sink.emit(event);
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
            sink.emit(SessionEvent::Error {
                message: if tail.is_empty() {
                    "OpenCode exited during the turn".into()
                } else {
                    tail.clone()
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
    }
}

fn spawn_replies(http: Http, routes: Routes, mut replies: mpsc::UnboundedReceiver<String>) {
    tokio::spawn(async move {
        while let Some(line) = replies.recv().await {
            let Ok(reply) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            let (Some(id), Some(answer), Some(directory)) = (
                reply["id"].as_str(),
                reply["reply"].as_str(),
                reply["directory"].as_str(),
            ) else {
                continue;
            };
            let mut sent = Err(AppError::msg("not sent"));
            for attempt in 0..3 {
                if attempt > 0 {
                    tokio::time::sleep(Duration::from_millis(300 * attempt)).await;
                }
                sent = http
                    .call(
                        Method::POST,
                        &format!("/permission/{id}/reply"),
                        directory,
                        Some(json!({ "reply": answer })),
                    )
                    .await;
                if sent.is_ok() {
                    break;
                }
            }
            let Err(error) = sent else {
                continue;
            };
            let sink = reply["session"].as_str().and_then(|session| {
                routes
                    .lock()
                    .ok()?
                    .get(session)
                    .map(|route| route.sink.clone())
            });
            if let Some(sink) = sink {
                sink.emit(SessionEvent::Error {
                    message: format!(
                        "OpenCode did not take the approval answer ({error}); it may still be waiting. Stop the turn to go on."
                    ),
                });
            }
        }
    });
}

fn reply_line(request_id: &str, reply: &str, directory: &str, session_id: &str) -> String {
    json!({ "id": request_id, "reply": reply, "directory": directory, "session": session_id })
        .to_string()
}

// Events sent while the stream was down are lost, so after a reconnect the server is asked where each running turn
// stands. A turn started in the last few seconds may not show as busy yet, so it is left to its own events.
async fn resync(http: &Http, routes: &Routes, replies: &mpsc::UnboundedSender<String>) {
    const SETTLED: Duration = Duration::from_secs(5);
    let running: Vec<(String, String, bool)> = routes
        .lock()
        .map(|map| {
            map.iter()
                .filter(|(_, route)| route.ledger.lock().is_running())
                .map(|(id, route)| {
                    let settled = route
                        .started
                        .is_none_or(|started| started.elapsed() >= SETTLED);
                    (id.clone(), route.directory.clone(), settled)
                })
                .collect()
        })
        .unwrap_or_default();
    let mut directories: Vec<&str> = running.iter().map(|(_, dir, _)| dir.as_str()).collect();
    directories.sort_unstable();
    directories.dedup();
    for directory in directories {
        if let Ok(pending) = http.call(Method::GET, "/permission", directory, None).await {
            for request in pending.as_array().into_iter().flatten() {
                let known = routes.lock().ok().is_some_and(|map| {
                    let session = request["sessionID"].as_str().and_then(|id| map.get(id));
                    let id = request["id"].as_str().unwrap_or_default();
                    session.is_none_or(|route| route.ledger.lock().approvals.contains_key(id))
                });
                if !known {
                    dispatch(
                        routes,
                        replies,
                        &json!({ "type": "permission.asked", "properties": request }),
                    );
                }
            }
        }
        let Ok(statuses) = http
            .call(Method::GET, "/session/status", directory, None)
            .await
        else {
            continue;
        };
        for (session, _, _) in running
            .iter()
            .filter(|(_, dir, settled)| dir == directory && *settled)
        {
            if statuses
                .get(session)
                .is_none_or(|status| status["type"] == "idle")
            {
                dispatch(
                    routes,
                    replies,
                    &json!({ "type": "session.idle", "properties": { "sessionID": session } }),
                );
            }
        }
    }
}

// Only whole lines are decoded: a network chunk can end in the middle of a character.
fn take_lines(buffer: &mut Vec<u8>) -> Vec<String> {
    let mut lines = Vec::new();
    while let Some(end) = buffer.iter().position(|byte| *byte == b'\n') {
        let line: Vec<u8> = buffer.drain(..=end).collect();
        lines.push(String::from_utf8_lossy(&line).into_owned());
    }
    lines
}

// One `/global/event` stream serves every session of the server; events are routed by their session id.
fn spawn_events(
    http: Http,
    routes: Routes,
    alive: Arc<AtomicBool>,
    replies: mpsc::UnboundedSender<String>,
) {
    tokio::spawn(async move {
        let mut reconnecting = false;
        while alive.load(Ordering::SeqCst) {
            let response = http
                .client
                .get(format!("{}/global/event", http.base))
                .basic_auth(USER, Some(&http.password))
                .header(reqwest::header::ACCEPT, "text/event-stream")
                .send()
                .await;
            if let Ok(mut response) = response {
                if reconnecting {
                    resync(&http, &routes, &replies).await;
                }
                reconnecting = true;
                let mut buffer = Vec::new();
                while let Ok(Some(chunk)) = response.chunk().await {
                    buffer.extend_from_slice(&chunk);
                    for line in take_lines(&mut buffer) {
                        if let Some(data) = line.trim_end().strip_prefix("data:")
                            && let Ok(event) = serde_json::from_str::<Value>(data.trim_start())
                        {
                            dispatch(&routes, &replies, &event["payload"]);
                        }
                    }
                }
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    });
}

fn dispatch(routes: &Routes, replies: &mpsc::UnboundedSender<String>, payload: &Value) {
    let Some(session_id) = session_of(payload) else {
        return;
    };
    let (outs, ledger, sink, directory, started) = {
        let Ok(mut map) = routes.lock() else {
            return;
        };
        let Some(route) = map.get_mut(session_id) else {
            return;
        };
        let outs = route.mapper.handle(payload);
        let idle = outs.iter().any(|out| matches!(out, Out::Idle));
        let started = if idle { route.started.take() } else { None };
        let finish = idle.then(|| route.mapper.finish_turn());
        (
            outs.into_iter()
                .map(|out| match out {
                    Out::Idle => (Out::Idle, finish),
                    other => (other, None),
                })
                .collect::<Vec<_>>(),
            route.ledger.clone(),
            route.sink.clone(),
            route.directory.clone(),
            started,
        )
    };
    for (out, finish) in outs {
        match out {
            Out::Event(event) => sink.emit(event),
            Out::Permission(permission) => {
                ask(&ledger, &sink, replies, &directory, session_id, permission)
            }
            Out::PermissionGone(request_id) => {
                if ledger.lock().approvals.remove(&request_id).is_some() {
                    sink.emit(SessionEvent::ApprovalResolved {
                        request_id,
                        decision: None,
                    });
                }
            }
            Out::Idle => {
                let (cost_usd, failed) = finish.unwrap_or((None, false));
                let stopped = {
                    let mut state = ledger.lock();
                    if !state.is_running() {
                        continue;
                    }
                    state.end_turn()
                };
                for event in approval::expire_all(&ledger) {
                    sink.emit(event);
                }
                sink.emit(SessionEvent::TurnDone {
                    ok: !failed && !stopped,
                    stopped,
                    cost_usd,
                    duration_ms: started.map(|started| started.elapsed().as_millis() as u64),
                });
            }
        }
    }
}

fn ask(
    ledger: &SharedLedger,
    sink: &SinkSlot,
    replies: &mpsc::UnboundedSender<String>,
    directory: &str,
    session_id: &str,
    permission: Permission,
) {
    let Permission {
        ask,
        rule_tool,
        mut rule_input,
        remember,
        asked,
    } = permission;
    if let Some(paths) = rule_input["paths"].as_array_mut() {
        for path in paths.iter_mut() {
            if let Some(relative) = path.as_str().filter(|path| !Path::new(path).is_absolute()) {
                *path = Value::String(Path::new(directory).join(relative).to_string_lossy().into());
            }
        }
    }
    let allowed = {
        let state = ledger.lock();
        state
            .allowed
            .iter()
            .any(|rule| rule.allows(&rule_tool, &rule_input, &state.roots))
    };
    if allowed {
        let _ = replies.send(reply_line(&ask.request_id, "once", directory, session_id));
        return;
    }
    let line = |reply: &str| reply_line(&ask.request_id, reply, directory, session_id);
    let mut state = ledger.lock();
    let facts = approval::opencode_facts(&ask, &asked, directory, &state.roots);
    let asks = state.ask(
        ask.request_id.clone(),
        PendingApproval {
            facts,
            replies: Replies {
                once: line("once"),
                session: line("once"),
                deny: line("reject"),
                reason_at: None,
            },
            remember,
            stdin: replies.clone(),
        },
    );
    drop(state);
    if asks {
        sink.emit(ask.event());
    }
}

pub fn listening_url(line: &str) -> Option<String> {
    let start = line.find("http://")?;
    let url = line[start..].split_whitespace().next()?;
    line.contains("listening")
        .then(|| url.trim_end_matches('/').to_string())
}

fn encode_query(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

// Later rules win in OpenCode, so the session's rules override the agent's defaults. `auto` keeps OpenCode's own
// defaults for commands.
pub fn permission_rules(access: Access, extra_dirs: &[String], hides_memory: bool) -> Value {
    let rule = |permission: &str, pattern: &str, action: &str| json!({ "permission": permission, "pattern": pattern, "action": action });
    let mut rules = match access {
        Access::Supervised => vec![rule("edit", "*", "ask"), rule("bash", "*", "ask")],
        Access::AutoEdits => vec![rule("edit", "*", "allow"), rule("bash", "*", "ask")],
        Access::Auto => vec![rule("edit", "*", "allow")],
        Access::Full => vec![rule("*", "*", "allow")],
    };
    // Simulator tools that act ask wherever a shell command does; the ones that only look never ask.
    if matches!(access, Access::Supervised | Access::AutoEdits) {
        let server = crate::memory::mcp::SERVER_NAME;
        rules.push(rule(&format!("{server}_simulator_*"), "*", "ask"));
        rules.extend(
            crate::simulators::agent::READ_ONLY
                .iter()
                .map(|tool| rule(&format!("{server}_{tool}"), "*", "allow")),
        );
    }
    rules.extend(extra_dirs.iter().map(|dir| {
        rule(
            "external_directory",
            &format!("{}/*", dir.trim_end_matches('/')),
            "allow",
        )
    }));
    // Its one tool server cannot tell which session calls, so a session that may not read the notes loses the tools.
    if hides_memory {
        let server = crate::memory::mcp::SERVER_NAME;
        rules.extend(
            ["memory_*", "project_soul_*"]
                .map(|tools| rule(&format!("{server}_{tools}"), "*", "deny")),
        );
    }
    Value::Array(rules)
}

pub fn split_model(model: &str) -> Option<(&str, &str)> {
    model
        .split_once('/')
        .filter(|(provider, model)| !provider.is_empty() && !model.is_empty())
}

pub fn prompt_body(
    message_id: &str,
    text: &str,
    images: &[ImageInput],
    options: &SessionOptions,
) -> Value {
    let mut parts =
        vec![json!({ "type": "text", "text": text, "metadata": { MESSAGE_KEY: message_id } })];
    parts.extend(images.iter().map(|image| {
        json!({
            "type": "file",
            "mime": image.media_type,
            "url": format!("data:{};base64,{}", image.media_type, image.data_base64),
        })
    }));
    let mut body = json!({ "parts": parts });
    if let Some((provider, model)) = options.model.as_deref().and_then(split_model) {
        body["model"] = json!({ "providerID": provider, "modelID": model });
    }
    if let Some(effort) = &options.effort {
        body["variant"] = json!(effort);
    }
    body
}

fn is_prompt(message: &Value) -> bool {
    message.pointer("/info/role").and_then(Value::as_str) == Some("user")
}

pub fn find_prompt(messages: &[Value], message_id: &str) -> Option<usize> {
    messages.iter().position(|message| {
        is_prompt(message)
            && message["parts"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|part| {
                    part.pointer(&format!("/metadata/{MESSAGE_KEY}")) == Some(&json!(message_id))
                })
    })
}

fn next_prompt_id(messages: &[Value], index: usize) -> Option<String> {
    messages[index + 1..]
        .iter()
        .find(|message| is_prompt(message))
        .and_then(|message| str_at(message, "/info/id"))
}

pub fn catalog(providers: &Value, commands: &Value) -> Catalog {
    let mut models = Vec::new();
    for provider in providers["providers"].as_array().into_iter().flatten() {
        let provider_id = provider["id"].as_str().unwrap_or_default();
        let provider_name = provider["name"].as_str().unwrap_or(provider_id);
        let mut own: Vec<CatalogModel> = provider["models"]
            .as_object()
            .into_iter()
            .flatten()
            .filter(|(_, model)| model["status"] != "deprecated")
            .map(|(id, model)| {
                let mut efforts: Vec<String> = model["variants"]
                    .as_object()
                    .map(|variants| variants.keys().cloned().collect())
                    .unwrap_or_default();
                efforts.sort();
                CatalogModel {
                    id: format!("{provider_id}/{id}"),
                    display_name: model["name"].as_str().unwrap_or(id).to_string(),
                    description: provider_name.to_string(),
                    efforts,
                    default_effort: None,
                    supports_fast: false,
                }
            })
            .collect();
        own.sort_by(|a, b| a.display_name.cmp(&b.display_name));
        models.extend(own);
    }
    Catalog {
        models,
        commands: commands
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|command| {
                Some(CatalogCommand {
                    name: command["name"].as_str()?.to_string(),
                    description: truncate(command["description"].as_str().unwrap_or_default(), 300),
                    argument_hint: String::new(),
                })
            })
            .collect(),
        account: None,
        fast_unavailable: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_character_split_across_chunks_is_decoded_whole() {
        let text = "data: {\"text\":\"Сайн уу\"}\ndata: tail";
        let (first, second) = text.as_bytes().split_at(16);
        assert!(std::str::from_utf8(first).is_err());
        let mut buffer = first.to_vec();
        assert!(take_lines(&mut buffer).is_empty());
        buffer.extend_from_slice(second);
        assert_eq!(take_lines(&mut buffer), ["data: {\"text\":\"Сайн уу\"}\n"]);
        assert_eq!(buffer, b"data: tail");
    }

    #[test]
    fn the_watchdog_kills_the_server_group_when_the_app_lets_go() {
        tauri::async_runtime::block_on(async {
            let mut command = tokio::process::Command::new("/bin/sleep");
            command.arg("30").kill_on_drop(true);
            crate::system::process::in_own_group(&mut command);
            let mut server = command.spawn().unwrap();
            let group = server.id().unwrap();
            let watchdog = Watchdog::start(group).unwrap();
            assert!(GROUPS.lock().unwrap().contains(&group));
            drop(watchdog);
            let status = tokio::time::timeout(Duration::from_secs(5), server.wait())
                .await
                .expect("the group outlived its watchdog")
                .unwrap();
            assert!(!status.success());
            assert!(!GROUPS.lock().unwrap().contains(&group));
        });
    }

    // Answers each request by the first route whose path prefix matches.
    fn fake_server(answers: &'static [(&'static str, &'static str)], requests: usize) -> Http {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming().take(requests) {
                let mut stream = stream.unwrap();
                let mut request = [0u8; 4096];
                let read = stream.read(&mut request).unwrap_or(0);
                let head = String::from_utf8_lossy(&request[..read]).into_owned();
                let path = head
                    .split_whitespace()
                    .nth(1)
                    .unwrap_or_default()
                    .to_string();
                let body = answers
                    .iter()
                    .find(|(prefix, _)| path.starts_with(prefix))
                    .map_or("{}", |(_, body)| body);
                let _ = stream.write_all(
                    format!(
                        "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                        body.len()
                    )
                    .as_bytes(),
                );
            }
        });
        Http {
            client: reqwest::Client::builder().no_proxy().build().unwrap(),
            base,
            password: "p".into(),
        }
    }

    #[test]
    fn a_reconnect_finishes_turns_and_reasks_permissions_missed_meanwhile() {
        let http = fake_server(
            &[
                (
                    "/permission",
                    r#"[{"id":"per_1","sessionID":"ses_a","permission":"bash","patterns":["ls"],"metadata":{"command":"ls"},"always":["ls *"]}]"#,
                ),
                ("/session/status", r#"{"ses_a":{"type":"busy"}}"#),
            ],
            2,
        );
        let routes: Routes = Arc::default();
        let events: Arc<Mutex<Vec<SessionEvent>>> = Arc::default();
        let log = events.clone();
        let sink = SinkSlot::new(Arc::new(move |event| log.lock().unwrap().push(event)));
        let route = |ledger: &SharedLedger| Route {
            ledger: ledger.clone(),
            sink: sink.clone(),
            mapper: OpenCodeMapper::default(),
            directory: "/w".into(),
            started: Instant::now().checked_sub(Duration::from_secs(60)),
        };
        let (busy, idle) = (SharedLedger::new(None), SharedLedger::new(None));
        busy.lock().begin_turn("m1");
        idle.lock().begin_turn("m2");
        routes.lock().unwrap().insert("ses_a".into(), route(&busy));
        routes.lock().unwrap().insert("ses_b".into(), route(&idle));
        let (replies, _lines) = mpsc::unbounded_channel();
        tauri::async_runtime::block_on(resync(&http, &routes, &replies));
        assert!(busy.lock().is_running());
        assert!(busy.lock().approvals.contains_key("per_1"));
        assert!(!idle.lock().is_running());
        let events = events.lock().unwrap();
        assert!(events.iter().any(|event| matches!(event, SessionEvent::ApprovalRequested { request_id, .. } if request_id == "per_1")));
        assert!(
            events
                .iter()
                .any(|event| matches!(event, SessionEvent::TurnDone { .. }))
        );
    }

    #[test]
    fn a_command_call_waits_for_a_slow_turn() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        std::thread::spawn(move || {
            for stream in listener.incoming().take(2) {
                let mut stream = stream.unwrap();
                let mut request = [0u8; 4096];
                let _ = stream.read(&mut request);
                std::thread::sleep(Duration::from_millis(800));
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 2\r\nconnection: close\r\n\r\n{}",
                );
            }
        });
        let http = Http {
            client: reqwest::Client::builder().no_proxy().build().unwrap(),
            base,
            password: "p".into(),
        };
        tauri::async_runtime::block_on(async {
            let short = http
                .call_within(
                    Method::POST,
                    "/session/s/command",
                    "/w",
                    Some(json!({})),
                    Some(Duration::from_millis(200)),
                )
                .await;
            assert!(short.is_err());
            let open = http
                .call_within(
                    Method::POST,
                    "/session/s/command",
                    "/w",
                    Some(json!({})),
                    None,
                )
                .await;
            assert_eq!(open.unwrap(), json!({}));
        });
    }

    #[test]
    fn reads_the_listening_line() {
        // opencode 1.19.6 prints a warning first when no password is set.
        assert_eq!(
            listening_url("opencode server listening on http://127.0.0.1:50456"),
            Some("http://127.0.0.1:50456".into())
        );
        assert_eq!(
            listening_url("Warning: OPENCODE_SERVER_PASSWORD is not set; server is unsecured."),
            None
        );
    }

    #[test]
    fn rules_follow_the_access_level() {
        let supervised = permission_rules(Access::Supervised, &[], false);
        assert_eq!(
            supervised[0],
            json!({ "permission": "edit", "pattern": "*", "action": "ask" })
        );
        assert_eq!(supervised[1]["action"], "ask");
        assert_eq!(
            supervised[2],
            json!({ "permission": "mood-code_simulator_*", "pattern": "*", "action": "ask" })
        );
        assert_eq!(
            supervised[3],
            json!({ "permission": "mood-code_simulator_list", "pattern": "*", "action": "allow" })
        );
        assert_eq!(
            permission_rules(Access::AutoEdits, &[], false)[0]["action"],
            "allow"
        );
        assert_eq!(
            permission_rules(Access::Auto, &[], false)
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let full = permission_rules(Access::Full, &["/x/docs/".into()], false);
        let shared = permission_rules(Access::Full, &[], true);
        assert_eq!(
            shared[1],
            json!({ "permission": "mood-code_memory_*", "pattern": "*", "action": "deny" })
        );
        assert_eq!(
            shared[2],
            json!({ "permission": "mood-code_project_soul_*", "pattern": "*", "action": "deny" })
        );
        assert_eq!(full[0]["permission"], "*");
        assert_eq!(
            full[1],
            json!({ "permission": "external_directory", "pattern": "/x/docs/*", "action": "allow" })
        );
    }

    #[test]
    fn prompt_bodies_carry_the_message_id_model_and_images() {
        let body = prompt_body(
            "m-1",
            "hi",
            &[ImageInput {
                media_type: "image/png".into(),
                data_base64: "AAA".into(),
            }],
            &SessionOptions {
                model: Some("opencode/big-pickle".into()),
                effort: Some("high".into()),
                ..SessionOptions::default()
            },
        );
        assert_eq!(body["parts"][0]["metadata"][MESSAGE_KEY], "m-1");
        assert_eq!(body["parts"][1]["url"], "data:image/png;base64,AAA");
        assert_eq!(
            body["model"],
            json!({ "providerID": "opencode", "modelID": "big-pickle" })
        );
        assert_eq!(body["variant"], "high");
        let plain = prompt_body(
            "m",
            "x",
            &[],
            &SessionOptions {
                model: Some("no-provider".into()),
                ..SessionOptions::default()
            },
        );
        assert!(plain.get("model").is_none());
    }

    #[test]
    fn finds_prompts_and_fork_points_in_a_real_message_list() {
        // Shape of `GET /session/{id}/message` from opencode 1.19.6, after a fork that kept part metadata.
        let messages: Vec<Value> = serde_json::from_value(json!([
            { "info": { "id": "msg_1", "role": "user" }, "parts": [{ "type": "text", "text": "a" }] },
            { "info": { "id": "msg_2", "role": "assistant" }, "parts": [] },
            { "info": { "id": "msg_3", "role": "user" }, "parts": [{ "type": "text", "text": "b", "metadata": { "moodMessageId": "abc-123" } }] },
            { "info": { "id": "msg_4", "role": "assistant" }, "parts": [] },
            { "info": { "id": "msg_5", "role": "user" }, "parts": [{ "type": "text", "text": "c", "metadata": { "moodMessageId": "def" } }] }
        ]))
        .unwrap();
        assert_eq!(find_prompt(&messages, "abc-123"), Some(2));
        assert_eq!(next_prompt_id(&messages, 2).as_deref(), Some("msg_5"));
        assert_eq!(next_prompt_id(&messages, 4), None);
        assert_eq!(find_prompt(&messages, "nope"), None);
    }

    #[test]
    fn catalogs_list_provider_models_with_variants_as_efforts() {
        let providers = json!({ "default": { "opencode": "big-pickle" }, "providers": [{ "id": "opencode", "name": "OpenCode", "models": {
            "big-pickle": { "id": "big-pickle", "name": "Big Pickle", "status": "active", "variants": {} },
            "glm-5.3-flash-free": { "id": "glm-5.3-flash-free", "name": "GLM-5.3-Flash Free", "status": "active", "variants": { "high": {}, "low": {} } },
            "old": { "id": "old", "name": "Old", "status": "deprecated" }
        } }] });
        let catalog = catalog(
            &providers,
            &json!([{ "name": "init", "description": "create AGENTS.md", "template": "x" }]),
        );
        let ids: Vec<&str> = catalog
            .models
            .iter()
            .map(|model| model.id.as_str())
            .collect();
        assert_eq!(ids, ["opencode/big-pickle", "opencode/glm-5.3-flash-free"]);
        assert_eq!(catalog.models[1].efforts, ["high", "low"]);
        assert_eq!(catalog.models[0].description, "OpenCode");
        assert_eq!(catalog.commands[0].name, "init");
    }

    #[test]
    fn query_values_are_percent_encoded() {
        assert_eq!(encode_query("/tmp/a b/ü"), "/tmp/a%20b/%C3%BC");
    }
}
