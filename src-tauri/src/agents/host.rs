use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};

use super::claude::{self, ClaudeProcess, Launch, Start};
use super::codex::{self, CodexServer};
use super::ledger::{Anchor, SharedLedger};
use super::{
    Account, AgentKind, Catalog, EventSink, IDLE_CLOSE_AFTER, ImageInput, SessionEvent,
    SessionInfo, SessionOptions, SinkSlot, scratch_cwd,
};
use crate::error::{AppError, AppResult, blocking};

const REAP_EVERY: Duration = Duration::from_secs(30);

enum Live {
    Claude(ClaudeProcess),
    Codex {
        server: Arc<CodexServer>,
        thread_id: String,
    },
}

impl Live {
    fn is_alive(&self) -> bool {
        match self {
            Self::Claude(process) => process.is_alive(),
            Self::Codex { server, .. } => server.is_alive(),
        }
    }
}

struct SessionState {
    account: Account,
    cwd: String,
    options: SessionOptions,
    live: Option<Live>,
    // A Claude start that differs from plain `--resume` (new, rewound or forked) until a prompt makes it stick.
    claude_start: Option<Start>,
}

struct Session {
    sink: SinkSlot,
    ledger: SharedLedger,
    state: tokio::sync::Mutex<SessionState>,
}

impl Session {
    fn new(state: SessionState, provider_id: Option<String>, sink: EventSink) -> Arc<Self> {
        Arc::new(Self {
            sink: SinkSlot::new(sink),
            ledger: SharedLedger::new(provider_id),
            state: tokio::sync::Mutex::new(state),
        })
    }

    fn provider(&self) -> AppResult<String> {
        self.ledger
            .lock()
            .provider_id
            .clone()
            .ok_or_else(|| AppError::msg("This session has no conversation yet"))
    }

    fn set_provider_id(&self, id: &str) {
        let changed = {
            let mut ledger = self.ledger.lock();
            let changed = ledger.provider_id.as_deref() != Some(id);
            ledger.provider_id = Some(id.to_string());
            changed
        };
        if changed {
            self.sink.emit(SessionEvent::Started {
                provider_session_id: id.to_string(),
            });
        }
    }

    fn info(&self) -> SessionInfo {
        let ledger = self.ledger.lock();
        SessionInfo {
            provider_session_id: ledger.provider_id.clone(),
            running: ledger.is_running(),
        }
    }
}

pub struct OpenRequest {
    pub session_id: String,
    pub account: Account,
    pub cwd: String,
    pub resume_id: Option<String>,
    pub options: SessionOptions,
}

#[derive(Default)]
struct HostInner {
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    codex_servers: tokio::sync::Mutex<HashMap<Account, Arc<CodexServer>>>,
    catalogs: Mutex<HashMap<Account, Catalog>>,
    reaper_started: AtomicBool,
}

#[derive(Default, Clone)]
pub struct SessionHost(Arc<HostInner>);

fn no_sink() -> EventSink {
    Arc::new(|_| {})
}

fn new_uuid() -> String {
    uuid::Uuid::new_v4().to_string()
}

impl SessionHost {
    fn session(&self, session_id: &str) -> AppResult<Arc<Session>> {
        self.0
            .sessions
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?
            .get(session_id)
            .cloned()
            .ok_or_else(|| AppError::msg("This session is not open"))
    }

    fn insert(&self, session_id: &str, session: Arc<Session>) -> AppResult<()> {
        self.0
            .sessions
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?
            .insert(session_id.to_string(), session);
        Ok(())
    }

    fn start_reaper(&self) {
        if self.0.reaper_started.swap(true, Ordering::SeqCst) {
            return;
        }
        let host = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(REAP_EVERY).await;
                host.reap_idle(IDLE_CLOSE_AFTER).await;
            }
        });
    }

    pub async fn reap_idle(&self, idle_after: Duration) {
        let sessions: Vec<Arc<Session>> = self
            .0
            .sessions
            .lock()
            .map(|map| map.values().cloned().collect())
            .unwrap_or_default();
        for session in sessions {
            let Ok(mut state) = session.state.try_lock() else {
                continue;
            };
            let idle = {
                let ledger = session.ledger.lock();
                !ledger.is_running() && ledger.last_activity.elapsed() >= idle_after
            };
            if idle && state.live.is_some() {
                retire(&session, &mut state).await;
            }
        }
        self.0.codex_servers.lock().await.retain(|_, server| {
            server.is_alive() && (server.has_threads() || server.idle_for() < idle_after)
        });
    }

    pub async fn open(&self, request: OpenRequest, sink: EventSink) -> AppResult<SessionInfo> {
        self.start_reaper();
        let existing = self
            .0
            .sessions
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?
            .get(&request.session_id)
            .cloned();
        let session = match existing {
            Some(session) => {
                session.sink.replace(sink);
                session
            }
            None => {
                let session = Session::new(
                    SessionState {
                        account: request.account.clone(),
                        cwd: request.cwd.clone(),
                        options: request.options.clone(),
                        live: None,
                        claude_start: None,
                    },
                    request.resume_id.clone(),
                    sink,
                );
                self.insert(&request.session_id, session.clone())?;
                session
            }
        };

        let mut state = session.state.lock().await;
        if state.account.provider != request.account.provider {
            return Err(AppError::msg(
                "A session cannot move to another agent; start a new session instead",
            ));
        }
        if state.account != request.account || state.cwd != request.cwd {
            retire(&session, &mut state).await;
            let provider_id = session.ledger.lock().provider_id.clone();
            if let (AgentKind::Claude, Some(id)) = (request.account.provider, provider_id) {
                let from = state.account.config_dir.clone();
                let to = request.account.config_dir.clone();
                blocking(move || {
                    claude::transcript::copy_between(from.as_deref(), to.as_deref(), &id)
                        .map_err(AppError::from)
                })
                .await?;
            }
            state.account = request.account;
            state.cwd = request.cwd;
        }
        apply_options(&mut state, request.options).await?;
        session.ledger.lock().last_activity = Instant::now();
        self.ensure_live(&session, &mut state).await?;
        Ok(session.info())
    }

    async fn ensure_live(&self, session: &Session, state: &mut SessionState) -> AppResult<()> {
        if state.live.as_ref().is_some_and(Live::is_alive) {
            return Ok(());
        }
        state.live = None;
        match state.account.provider {
            AgentKind::Claude => {
                let provider_id = session.ledger.lock().provider_id.clone();
                let start = match (&state.claude_start, provider_id) {
                    (Some(start), _) => start.clone(),
                    (None, Some(id)) => Start::Resume { session_id: id },
                    (None, None) => Start::New {
                        session_id: new_uuid(),
                    },
                };
                if matches!(start, Start::New { .. }) {
                    state.claude_start = Some(start.clone());
                }
                {
                    let mut ledger = session.ledger.lock();
                    match &start {
                        Start::New { .. } => ledger.head = None,
                        Start::ResumeAt { at, .. } | Start::Fork { at: Some(at), .. } => {
                            ledger.head = Some(at.clone());
                        }
                        Start::Resume { .. } | Start::Fork { at: None, .. } => {}
                    }
                }
                session.set_provider_id(start.session_id());
                let spawned = ClaudeProcess::spawn(
                    Launch {
                        account: &state.account,
                        cwd: Path::new(&state.cwd),
                        start: &start,
                        options: &state.options,
                    },
                    session.ledger.clone(),
                    session.sink.clone(),
                )
                .await?;
                if let Ok(mut catalogs) = self.0.catalogs.lock() {
                    catalogs.insert(state.account.clone(), claude::catalog(&spawned.initialize));
                }
                state.live = Some(Live::Claude(spawned.process));
            }
            AgentKind::Codex => {
                let server = self.codex_server(&state.account).await?;
                let resume = session.ledger.lock().provider_id.clone();
                let thread_id =
                    codex::open_thread(&server, &state.cwd, &state.options, resume.as_deref())
                        .await?;
                server.attach(&thread_id, session.ledger.clone(), session.sink.clone());
                session.set_provider_id(&thread_id);
                state.live = Some(Live::Codex { server, thread_id });
            }
        }
        Ok(())
    }

    async fn codex_server(&self, account: &Account) -> AppResult<Arc<CodexServer>> {
        let mut servers = self.0.codex_servers.lock().await;
        if let Some(server) = servers.get(account).filter(|server| server.is_alive()) {
            return Ok(server.clone());
        }
        let server = CodexServer::start(account).await?;
        servers.insert(account.clone(), server.clone());
        Ok(server)
    }

    pub async fn send(
        &self,
        session_id: &str,
        message_id: &str,
        text: &str,
        images: Vec<ImageInput>,
        image_dir: PathBuf,
    ) -> AppResult<()> {
        let session = self.session(session_id)?;
        let mut state = session.state.lock().await;
        if session.ledger.lock().is_running() {
            return Err(AppError::msg(
                "A turn is already running; wait for it or stop it first",
            ));
        }
        self.ensure_live(&session, &mut state).await?;
        let options = state.options.clone();
        match &state.live {
            Some(Live::Claude(process)) => {
                {
                    let mut ledger = session.ledger.lock();
                    let before = ledger.head.clone();
                    ledger.anchors.insert(
                        message_id.to_string(),
                        Anchor::Claude {
                            before,
                            after: None,
                        },
                    );
                    ledger.begin_turn(message_id);
                }
                if let Err(error) = process.control().send_user(message_id, text, &images) {
                    session.ledger.lock().end_turn();
                    return Err(error);
                }
                state.claude_start = None;
            }
            Some(Live::Codex { server, thread_id }) => {
                let paths = blocking(move || write_images(&image_dir, &images)).await?;
                session.ledger.lock().begin_turn(message_id);
                let params = codex::turn_params(thread_id, message_id, text, &paths, &options);
                match codex::start_turn(server, params).await {
                    Ok(turn_id) => {
                        let mut ledger = session.ledger.lock();
                        ledger.anchors.insert(
                            message_id.to_string(),
                            Anchor::Codex {
                                turn_id: turn_id.clone(),
                            },
                        );
                        ledger.set_provider_turn(&turn_id);
                    }
                    Err(error) => {
                        session.ledger.lock().end_turn();
                        return Err(error);
                    }
                }
            }
            None => return Err(AppError::msg("The agent is not running")),
        }
        Ok(())
    }

    pub async fn interrupt(&self, session_id: &str) -> AppResult<()> {
        let session = self.session(session_id)?;
        let live = {
            let state = session.state.lock().await;
            match &state.live {
                Some(Live::Claude(process)) => LiveRef::Claude(process.control()),
                Some(Live::Codex { server, thread_id }) => LiveRef::Codex {
                    server: server.clone(),
                    thread_id: thread_id.clone(),
                },
                None => return Ok(()),
            }
        };
        let Some(mut turn_id) = session.ledger.lock().request_interrupt() else {
            return Ok(());
        };
        match live {
            LiveRef::Claude(control) => control.interrupt().await,
            LiveRef::Codex { server, thread_id } => {
                // The turn id arrives with the `turn/start` response or `turn/started`, a moment after the send.
                for _ in 0..20 {
                    if turn_id.is_some() {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    turn_id = session.ledger.lock().request_interrupt().flatten();
                }
                match turn_id {
                    Some(turn_id) => codex::interrupt(&server, &thread_id, &turn_id).await,
                    None => Err(AppError::msg("Codex has not started the turn yet")),
                }
            }
        }
    }

    pub async fn set_options(&self, session_id: &str, options: SessionOptions) -> AppResult<()> {
        let session = self.session(session_id)?;
        let mut state = session.state.lock().await;
        apply_options(&mut state, options).await
    }

    pub async fn side_question(&self, session_id: &str, question: &str) -> AppResult<String> {
        let session = self.session(session_id)?;
        let control = {
            let mut state = session.state.lock().await;
            if state.account.provider != AgentKind::Claude {
                return Err(AppError::msg("Side questions need Claude Code"));
            }
            self.ensure_live(&session, &mut state).await?;
            match &state.live {
                Some(Live::Claude(process)) => process.control(),
                _ => return Err(AppError::msg("Claude Code is not running")),
            }
        };
        control.side_question(question).await
    }

    pub async fn rewind(&self, session_id: &str, before_message_id: &str) -> AppResult<()> {
        let session = self.session(session_id)?;
        let mut state = session.state.lock().await;
        if session.ledger.lock().is_running() {
            return Err(AppError::msg("Stop the current turn before editing"));
        }
        let provider_id = session.provider()?;
        match state.account.provider {
            AgentKind::Claude => {
                let anchor = self
                    .claude_anchor(&session, &state, &provider_id, before_message_id)
                    .await?;
                let Anchor::Claude { before, .. } = anchor else {
                    return Err(AppError::msg("That prompt belongs to another agent"));
                };
                retire(&session, &mut state).await;
                state.claude_start = Some(match before {
                    Some(at) => Start::ResumeAt {
                        session_id: provider_id,
                        at,
                    },
                    None => Start::New {
                        session_id: new_uuid(),
                    },
                });
                self.ensure_live(&session, &mut state).await
            }
            AgentKind::Codex => {
                self.ensure_live(&session, &mut state).await?;
                let Some(Live::Codex { server, thread_id }) = &state.live else {
                    return Err(AppError::msg("Codex is not running"));
                };
                let turn_id = codex_turn(&session, server, thread_id, before_message_id).await?;
                codex::revert(server, thread_id, &turn_id).await
            }
        }
    }

    async fn claude_anchor(
        &self,
        session: &Session,
        state: &SessionState,
        provider_id: &str,
        message_id: &str,
    ) -> AppResult<Anchor> {
        if let Some(anchor) = session.ledger.lock().anchors.get(message_id).cloned() {
            return Ok(anchor);
        }
        let config_dir = state.account.config_dir.clone();
        let provider_id = provider_id.to_string();
        let message_id = message_id.to_string();
        blocking(move || {
            claude::transcript::anchor(config_dir.as_deref(), &provider_id, &message_id)
                .ok_or_else(|| AppError::msg("Could not find that prompt in the Claude transcript"))
        })
        .await
    }

    pub async fn fork(
        &self,
        session_id: &str,
        new_session_id: &str,
        up_to_message_id: Option<&str>,
    ) -> AppResult<String> {
        let source = self.session(session_id)?;
        let mut state = source.state.lock().await;
        let provider_id = source.provider()?;
        let (new_provider_id, claude_start) = match state.account.provider {
            AgentKind::Claude => {
                let at = match up_to_message_id {
                    Some(message_id) => {
                        let anchor = self
                            .claude_anchor(&source, &state, &provider_id, message_id)
                            .await?;
                        match anchor {
                            Anchor::Claude {
                                after: Some(after), ..
                            } => Some(after),
                            _ => {
                                return Err(AppError::msg(
                                    "That prompt has no answer yet to fork from",
                                ));
                            }
                        }
                    }
                    None => match &state.claude_start {
                        Some(Start::ResumeAt { at, .. }) => Some(at.clone()),
                        _ => None,
                    },
                };
                let new_id = new_uuid();
                let start = Start::Fork {
                    from: provider_id,
                    at,
                    session_id: new_id.clone(),
                };
                (new_id, Some(start))
            }
            AgentKind::Codex => {
                self.ensure_live(&source, &mut state).await?;
                let Some(Live::Codex { server, thread_id }) = &state.live else {
                    return Err(AppError::msg("Codex is not running"));
                };
                let last_turn = match up_to_message_id {
                    Some(message_id) => {
                        Some(codex_turn(&source, server, thread_id, message_id).await?)
                    }
                    None => None,
                };
                let new_id = codex::fork(
                    server,
                    thread_id,
                    last_turn.as_deref(),
                    &state.cwd,
                    &state.options,
                )
                .await?;
                (new_id, None)
            }
        };
        let forked = Session::new(
            SessionState {
                account: state.account.clone(),
                cwd: state.cwd.clone(),
                options: state.options.clone(),
                live: None,
                claude_start,
            },
            Some(new_provider_id.clone()),
            no_sink(),
        );
        self.insert(new_session_id, forked)?;
        Ok(new_provider_id)
    }

    pub async fn close(&self, session_id: &str) -> AppResult<()> {
        let session = self
            .0
            .sessions
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?
            .remove(session_id);
        if let Some(session) = session {
            let mut state = session.state.lock().await;
            retire(&session, &mut state).await;
        }
        Ok(())
    }

    pub async fn catalog(&self, account: &Account) -> AppResult<Catalog> {
        match account.provider {
            AgentKind::Claude => {
                if let Some(catalog) = self
                    .0
                    .catalogs
                    .lock()
                    .ok()
                    .and_then(|catalogs| catalogs.get(account).cloned())
                {
                    return Ok(catalog);
                }
                let cwd = scratch_cwd();
                std::fs::create_dir_all(&cwd)?;
                let spawned = ClaudeProcess::spawn(
                    Launch {
                        account,
                        cwd: &cwd,
                        start: &Start::New {
                            session_id: new_uuid(),
                        },
                        options: &SessionOptions::default(),
                    },
                    SharedLedger::new(None),
                    SinkSlot::new(no_sink()),
                )
                .await?;
                let catalog = claude::catalog(&spawned.initialize);
                if let Ok(mut catalogs) = self.0.catalogs.lock() {
                    catalogs.insert(account.clone(), catalog.clone());
                }
                Ok(catalog)
            }
            AgentKind::Codex => {
                let server = self.codex_server(account).await?;
                codex::catalog(&server).await
            }
        }
    }
}

enum LiveRef {
    Claude(Arc<claude::Control>),
    Codex {
        server: Arc<CodexServer>,
        thread_id: String,
    },
}

async fn apply_options(state: &mut SessionState, options: SessionOptions) -> AppResult<()> {
    if let Some(Live::Claude(process)) = &mut state.live
        && process.is_alive()
    {
        process.apply_options(&options).await?;
    }
    state.options = options;
    Ok(())
}

async fn retire(session: &Session, state: &mut SessionState) {
    let Some(live) = state.live.take() else {
        return;
    };
    let was_running = {
        let mut ledger = session.ledger.lock();
        let running = ledger.is_running();
        if running {
            ledger.end_turn();
        }
        running
    };
    match live {
        Live::Claude(process) => drop(process),
        Live::Codex { server, thread_id } => codex::unsubscribe(&server, &thread_id).await,
    }
    if was_running {
        session.sink.emit(SessionEvent::TurnDone {
            ok: false,
            stopped: true,
            cost_usd: None,
            duration_ms: None,
        });
    }
}

async fn codex_turn(
    session: &Session,
    server: &CodexServer,
    thread_id: &str,
    message_id: &str,
) -> AppResult<String> {
    if let Some(Anchor::Codex { turn_id }) = session.ledger.lock().anchors.get(message_id) {
        return Ok(turn_id.clone());
    }
    codex::find_turn(server, thread_id, message_id)
        .await?
        .ok_or_else(|| AppError::msg("Could not find that prompt in the Codex thread"))
}

fn image_extension(media_type: &str) -> &'static str {
    match media_type {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/gif" => "gif",
        "image/webp" => "webp",
        _ => "png",
    }
}

fn write_images(dir: &Path, images: &[ImageInput]) -> AppResult<Vec<PathBuf>> {
    if images.is_empty() {
        return Ok(Vec::new());
    }
    std::fs::create_dir_all(dir)?;
    images
        .iter()
        .map(|image| {
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(image.data_base64.as_bytes())
                .map_err(|error| {
                    AppError::msg(format!("The image is not valid base64: {error}"))
                })?;
            let path = dir.join(format!(
                "{}.{}",
                new_uuid(),
                image_extension(&image.media_type)
            ));
            std::fs::write(&path, bytes)?;
            Ok(path)
        })
        .collect()
}

fn channel_sink(channel: Channel<SessionEvent>) -> EventSink {
    Arc::new(move |event| {
        let _ = channel.send(event);
    })
}

fn image_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app.path().app_cache_dir()?.join("agent-images"))
}

#[tauri::command]
pub async fn session_open(
    host: State<'_, SessionHost>,
    session_id: String,
    account: Account,
    cwd: String,
    resume_id: Option<String>,
    options: SessionOptions,
    on_event: Channel<SessionEvent>,
) -> AppResult<SessionInfo> {
    host.open(
        OpenRequest {
            session_id,
            account,
            cwd,
            resume_id,
            options,
        },
        channel_sink(on_event),
    )
    .await
}

#[tauri::command]
pub async fn session_send(
    app: AppHandle,
    host: State<'_, SessionHost>,
    session_id: String,
    message_id: String,
    text: String,
    images: Vec<ImageInput>,
) -> AppResult<()> {
    host.send(&session_id, &message_id, &text, images, image_dir(&app)?)
        .await
}

#[tauri::command]
pub async fn session_interrupt(host: State<'_, SessionHost>, session_id: String) -> AppResult<()> {
    host.interrupt(&session_id).await
}

#[tauri::command]
pub async fn session_set_options(
    host: State<'_, SessionHost>,
    session_id: String,
    options: SessionOptions,
) -> AppResult<()> {
    host.set_options(&session_id, options).await
}

#[tauri::command]
pub async fn session_rewind(
    host: State<'_, SessionHost>,
    session_id: String,
    before_message_id: String,
) -> AppResult<()> {
    host.rewind(&session_id, &before_message_id).await
}

#[tauri::command]
pub async fn session_fork(
    host: State<'_, SessionHost>,
    session_id: String,
    new_session_id: String,
    up_to_message_id: Option<String>,
) -> AppResult<String> {
    host.fork(&session_id, &new_session_id, up_to_message_id.as_deref())
        .await
}

#[tauri::command]
pub async fn session_side_question(
    host: State<'_, SessionHost>,
    session_id: String,
    question: String,
) -> AppResult<String> {
    host.side_question(&session_id, &question).await
}

#[tauri::command]
pub async fn session_close(host: State<'_, SessionHost>, session_id: String) -> AppResult<()> {
    host.close(&session_id).await
}

#[tauri::command]
pub async fn provider_catalog(
    host: State<'_, SessionHost>,
    account: Account,
) -> AppResult<Catalog> {
    host.catalog(&account).await
}
