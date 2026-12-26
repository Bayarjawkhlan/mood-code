use crate::agents::{acp_kinds, claude_kinds};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::sync::oneshot;

use super::acp::{self, AcpLaunch, AcpProcess};
use super::approval::{self, Answerer};
use super::claude::{self, ClaudeProcess, Guard, Launch, Start};
use super::codex::{self, CodexServer};
use super::ledger::{Anchor, SharedLedger};
use super::limits;
use super::no_push;
use super::ollama;
use super::opencode::{self, OpenCodeServer};
use super::provider::{Runtime, provider};
use super::{
    Access, AccountRef, AgentKind, ApprovalDecision, ApprovalFacts, Catalog, EventSink,
    IDLE_CLOSE_AFTER, ImageInput, NextPromptGuess, SessionEvent, SessionInfo, SessionOptions,
    SinkSlot, is_safe_id, scratch_cwd,
};
use crate::automation::events::Automations;
use crate::automation::rules::Reach;
use crate::automation::rules::StandingRule;
use crate::bots::{BotRequest, BotRole, SessionBot, block_hash, is_rule_owner, rule_owner};
use crate::error::{AppError, AppResult, blocking};
use crate::memory::mcp::BotTools;
use crate::memory::{self, MemoryRequest, ProjectInput, SessionMemory, ToolServer};
use crate::orchestration::tools::HelperRole;
use crate::providers::Providers;
use crate::system::activity::tree::{Owner, Root};

const REAP_EVERY: Duration = Duration::from_secs(30);

enum Live {
    Claude(ClaudeProcess),
    Codex {
        server: Arc<CodexServer>,
        thread_id: String,
    },
    OpenCode {
        server: Arc<OpenCodeServer>,
        session_id: String,
        // The access level and extra folders the session's permission rules were last set from.
        applied: (Access, Vec<String>, bool),
    },
    Acp(AcpProcess),
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum LivePid {
    Own(u32),
    Shared(u32),
}

#[derive(Clone, Copy)]
struct SeenPid {
    pid: LivePid,
    start: Option<u64>,
}

impl Live {
    fn pid(&self) -> Option<LivePid> {
        if !self.is_alive() {
            return None;
        }
        match self {
            Self::Claude(process) => process.pid().map(LivePid::Own),
            Self::Acp(process) => process.pid().map(LivePid::Own),
            Self::Codex { server, .. } => server.pid().map(LivePid::Shared),
            Self::OpenCode { server, .. } => Some(LivePid::Shared(server.pid())),
        }
    }

    fn is_alive(&self) -> bool {
        match self {
            Self::Claude(process) => process.is_alive(),
            Self::Codex { server, .. } => server.is_alive(),
            Self::OpenCode { server, .. } => server.is_alive(),
            Self::Acp(process) => process.is_alive(),
        }
    }
}

struct SessionState {
    account: AccountRef,
    cwd: String,
    options: SessionOptions,
    live: Option<Live>,
    // A Claude start that differs from plain `--resume` (new, rewound or forked) until a prompt makes it stick.
    claude_start: Option<Start>,
    // None when memory is off for this session.
    memory: Option<SessionMemory>,
    // Mood Code's MCP server as this session registers it; None when neither memory nor simulators are on.
    tools: Option<ToolServer>,
    // The next prompt carries the Memory block: the first prompt, and the first after a rewind or fork.
    memory_due: bool,
    // Set on a bot's chat and its workers: the soul and memory go with the first prompt and whenever they change.
    bot: Option<SessionBot>,
    bot_sent: Option<u64>,
    // Whether the running agent was started for someone else's turns.
    live_limited: bool,
    no_push: bool,
}

impl SessionState {
    fn roots(&self) -> Vec<PathBuf> {
        std::iter::once(&self.cwd)
            .chain(&self.options.extra_dirs)
            .map(PathBuf::from)
            .collect()
    }
}

struct Session {
    sink: SinkSlot,
    ledger: SharedLedger,
    state: tokio::sync::Mutex<SessionState>,
    // Dropping it ends the Codex request that guesses the next prompt.
    guess: Mutex<Option<oneshot::Sender<()>>>,
}

impl Session {
    fn new(state: SessionState, provider_id: Option<String>, sink: EventSink) -> Arc<Self> {
        let ledger = SharedLedger::new(provider_id);
        ledger.lock().roots = state.roots();
        let sink = SinkSlot::new(sink);
        sink.watch_memory(
            state.memory.as_ref().map(|memory| memory.vault.clone()),
            None,
        );
        Arc::new(Self {
            sink,
            ledger,
            state: tokio::sync::Mutex::new(state),
            guess: Mutex::default(),
        })
    }

    fn replace_guess(&self, next: Option<oneshot::Sender<()>>) {
        if let Ok(mut guess) = self.guess.lock() {
            *guess = next;
        }
    }

    fn provider(&self) -> AppResult<String> {
        self.ledger
            .lock()
            .provider_id
            .clone()
            .ok_or_else(|| AppError::msg("This thread has no conversation yet"))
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

    fn info(&self, state: &SessionState) -> SessionInfo {
        let ledger = self.ledger.lock();
        SessionInfo {
            provider_session_id: ledger.provider_id.clone(),
            running: ledger.is_running(),
            pending_start: state.claude_start.clone(),
        }
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRequest {
    pub session_id: String,
    pub account: AccountRef,
    pub cwd: String,
    pub resume_id: Option<String>,
    pub pending_start: Option<Start>,
    pub options: SessionOptions,
    #[serde(default)]
    pub memory: Option<MemoryRequest>,
    #[serde(default)]
    pub simulators: bool,
    // Whether the thread's agent gets the thread tools (create, message, read and wait on other threads).
    #[serde(default)]
    pub threads: bool,
    #[serde(default)]
    pub bot: Option<BotRequest>,
    // Whether the next turn works for someone other than the owner; `session_send` has the last word.
    #[serde(default)]
    pub limited: Option<bool>,
    // The thread works on a job, whose branch only the owner pushes.
    #[serde(default)]
    pub no_push: bool,
    // Set while the thread is a run of this automation, so what its owner always allows applies.
    #[serde(default)]
    pub automation: Option<String>,
    // The thread reads for a job: no way to write, and only the tools of its role.
    #[serde(default)]
    pub helper: Option<HelperRole>,
    // Whether a research job may read the web.
    #[serde(default)]
    pub web: bool,
    // The thread answers another project's question about this one: it only reads, and only here.
    #[serde(default)]
    pub asks: Option<ProjectInput>,
    // Read from the app's own file when the session opens, never sent by the page.
    #[serde(skip)]
    pub standing: Vec<StandingRule>,
}

type OpenCodeSlot = Arc<tokio::sync::Mutex<Option<Arc<OpenCodeServer>>>>;

#[derive(Default)]
struct HostInner {
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    codex_servers: tokio::sync::Mutex<HashMap<AccountRef, Arc<CodexServer>>>,
    // One slot per instance, so a server that takes long to start holds up only its own instance.
    opencode_servers: Mutex<HashMap<AccountRef, OpenCodeSlot>>,
    catalogs: Mutex<HashMap<AccountRef, Catalog>>,
    // Each session's process as last seen, for when its state is locked by a call in progress.
    live_pids: Mutex<HashMap<String, Option<SeenPid>>>,
    reaper_started: AtomicBool,
    providers: Providers,
}

fn remember(
    pid: LivePid,
    cached: Option<SeenPid>,
    start_of: impl Fn(u32) -> Option<u64>,
) -> SeenPid {
    let start = match (pid, cached) {
        (_, Some(cached)) if cached.pid == pid && cached.start.is_some() => cached.start,
        (LivePid::Own(pid), _) => start_of(pid),
        (LivePid::Shared(_), _) => None,
    };
    SeenPid { pid, start }
}

fn session_roots(seen: Vec<(String, SeenPid)>, servers: Vec<(&'static str, u32)>) -> Vec<Root> {
    let mut roots = Vec::new();
    let mut shared: HashMap<u32, Vec<String>> = HashMap::new();
    for (id, seen) in seen {
        match seen.pid {
            LivePid::Own(pid) => {
                if let Some(start) = seen.start {
                    roots.push(Root {
                        pid,
                        start: Some(start),
                        owner: Owner::Thread { thread_id: id },
                    });
                }
            }
            LivePid::Shared(pid) => shared.entry(pid).or_default().push(id),
        }
    }
    for (label, pid) in servers {
        roots.push(Root {
            pid,
            start: None,
            owner: Owner::Server {
                label: label.to_string(),
                thread_ids: shared.remove(&pid).unwrap_or_default(),
            },
        });
    }
    roots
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
    pub fn new(providers: Providers) -> Self {
        Self(Arc::new(HostInner {
            providers,
            ..HostInner::default()
        }))
    }

    // Refs saved before instances had no instance id; this gives them the one they resolve to, so maps keyed by ref
    // see one key per instance.
    fn canonical(&self, reference: &AccountRef) -> AccountRef {
        self.0
            .providers
            .find(reference)
            .map(|instance| instance.reference())
            .unwrap_or_else(|| reference.clone())
    }

    async fn runtime(&self, reference: &AccountRef) -> AppResult<Runtime> {
        let providers = self.0.providers.clone();
        let reference = reference.clone();
        blocking(move || providers.runtime(&reference)).await
    }

    // Called when the app exits, when async tasks no longer run: only OpenCode servers outlive a closed stdin.
    // Servers still starting are covered too.
    pub fn kill_servers_now(&self) {
        opencode::kill_all_now();
    }

    // A cached pid may since have been reused by another program, so an own root carries the start time it had when
    // its session was last seen; a root whose start time is unknown is left out.
    pub fn process_roots(&self, start_of: impl Fn(u32) -> Option<u64>) -> Vec<Root> {
        let sessions: Vec<(String, Arc<Session>)> = self
            .0
            .sessions
            .lock()
            .map(|map| {
                map.iter()
                    .map(|(id, session)| (id.clone(), session.clone()))
                    .collect()
            })
            .unwrap_or_default();
        let Ok(mut cache) = self.0.live_pids.lock() else {
            return Vec::new();
        };
        cache.retain(|id, _| sessions.iter().any(|(session_id, _)| session_id == id));
        let mut seen = Vec::new();
        for (id, session) in sessions {
            let live = match session.state.try_lock() {
                Ok(state) => {
                    let live = state.live.as_ref().and_then(Live::pid);
                    let cached = cache.get(&id).copied().flatten();
                    let live = live.map(|pid| remember(pid, cached, &start_of));
                    cache.insert(id.clone(), live);
                    live
                }
                Err(_) => cache.get(&id).copied().flatten(),
            };
            if let Some(live) = live {
                seen.push((id, live));
            }
        }
        drop(cache);
        let mut servers: Vec<(&'static str, u32)> = Vec::new();
        if let Ok(codex) = self.0.codex_servers.try_lock() {
            servers.extend(
                codex
                    .values()
                    .filter(|server| server.is_alive())
                    .filter_map(|server| server.pid())
                    .map(|pid| ("Codex", pid)),
            );
        }
        for slot in self.opencode_slots() {
            if let Ok(server) = slot.try_lock()
                && let Some(server) = server.as_ref().filter(|server| server.is_alive())
            {
                servers.push(("OpenCode", server.pid()));
            }
        }
        session_roots(seen, servers)
    }

    fn opencode_slots(&self) -> Vec<OpenCodeSlot> {
        self.0
            .opencode_servers
            .lock()
            .map(|servers| servers.values().cloned().collect())
            .unwrap_or_default()
    }

    fn session(&self, session_id: &str) -> AppResult<Arc<Session>> {
        self.0
            .sessions
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?
            .get(session_id)
            .cloned()
            .ok_or_else(|| AppError::msg("This thread is not open"))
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
        for slot in self.opencode_slots() {
            if let Ok(mut slot) = slot.try_lock()
                && slot.as_ref().is_some_and(|server| {
                    !server.is_alive()
                        || (!server.has_sessions() && server.idle_for() >= idle_after)
                })
            {
                *slot = None;
            }
        }
    }

    #[cfg(test)]
    pub async fn open(&self, request: OpenRequest, sink: EventSink) -> AppResult<SessionInfo> {
        self.open_with_memory(request, sink, None, None, None).await
    }

    pub async fn open_with_memory(
        &self,
        mut request: OpenRequest,
        sink: EventSink,
        memory: Option<SessionMemory>,
        tools: Option<ToolServer>,
        bot: Option<SessionBot>,
    ) -> AppResult<SessionInfo> {
        check_folder(&request.cwd)?;
        self.start_reaper();
        request.account = self.canonical(&request.account);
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
                let claude_start = request
                    .pending_start
                    .filter(|_| matches!(request.account.provider, claude_kinds!()));
                let memory_due = request.resume_id.is_none()
                    || matches!(
                        claude_start,
                        Some(Start::New { .. } | Start::ResumeAt { .. } | Start::Fork { .. })
                    );
                let session = Session::new(
                    SessionState {
                        account: request.account.clone(),
                        cwd: request.cwd.clone(),
                        options: request.options.clone(),
                        live: None,
                        claude_start,
                        memory: None,
                        tools: None,
                        memory_due,
                        bot: None,
                        bot_sent: None,
                        live_limited: false,
                        no_push: request.no_push,
                    },
                    request.resume_id.clone(),
                    sink,
                );
                self.insert(&request.session_id, session.clone())?;
                session
            }
        };

        let mut state = session.state.lock().await;
        session.sink.watch_memory(
            memory.as_ref().map(|memory| memory.vault.clone()),
            Some(&request.session_id),
        );
        state.memory = memory;
        state.tools = tools;
        state.bot = bot;
        if state.account != request.account {
            self.transfer(&session, &mut state, request.account).await?;
        }
        if state.cwd != request.cwd {
            retire(&session, &mut state).await;
            state.cwd = request.cwd;
        }
        if request.options.read_only && !state.options.read_only {
            retire(&session, &mut state).await;
            state.options = request.options.clone().locked();
        }
        let running = session.ledger.lock().is_running();
        let limited = request.asks.is_some() || request.limited.unwrap_or(request.bot.is_some());
        if !running && (state.live_limited != limited || state.no_push != request.no_push) {
            retire(&session, &mut state).await;
            state.no_push = request.no_push;
        }
        apply_options(&mut state, request.options, running, limited).await?;
        {
            let mut ledger = session.ledger.lock();
            ledger.is_locked = state.options.read_only;
            ledger.last_activity = Instant::now();
            ledger.roots = state.roots();
            ledger.automation = request.automation;
            ledger.standing = request.standing;
            ledger.is_own_turn = request.bot.is_none();
            // Until the first prompt says for whom it is.
            ledger.is_shared = request.bot.is_some();
            ledger.is_limited = limited;
            ledger.asks = request.asks;
            ledger.read_only = state.bot.as_ref().and_then(look_reach);
        }
        self.ensure_live(&session, &mut state).await?;
        Ok(session.info(&state))
    }

    pub async fn move_account(
        &self,
        session_id: &str,
        account: AccountRef,
    ) -> AppResult<SessionInfo> {
        let account = self.canonical(&account);
        let session = self.session(session_id)?;
        let mut state = session.state.lock().await;
        if state.account == account {
            return Ok(session.info(&state));
        }
        let previous = state.account.clone();
        self.transfer(&session, &mut state, account).await?;
        session.ledger.lock().last_activity = Instant::now();
        if let Err(error) = self.ensure_live(&session, &mut state).await {
            state.live = None;
            state.account = previous;
            return Err(error);
        }
        Ok(session.info(&state))
    }

    // Copies the CLI's own record of the conversation into the new account's config folder, so the next start
    // resumes it there. The old account keeps its copy.
    async fn transfer(
        &self,
        session: &Session,
        state: &mut SessionState,
        account: AccountRef,
    ) -> AppResult<()> {
        if state.account.provider != account.provider {
            return Err(AppError::msg(
                "A thread cannot move to another agent; start a new thread instead",
            ));
        }
        let kind = provider(account.provider);
        if !kind.capabilities().move_session {
            return Err(AppError::msg(format!(
                "{} threads cannot move to another instance; start a new thread instead",
                kind.label()
            )));
        }
        if session.ledger.lock().is_running() {
            return Err(AppError::msg(
                "Stop the current turn before switching accounts",
            ));
        }
        retire(session, state).await;
        let provider_id = session.ledger.lock().provider_id.clone();
        match account.provider {
            claude_kinds!() => {
                let mut ids: Vec<String> = provider_id.into_iter().collect();
                if let Some(Start::Fork { from, .. }) = &state.claude_start {
                    ids.push(from.clone());
                }
                let from = state.account.config_dir.clone();
                let to = account.config_dir.clone();
                blocking(move || {
                    for id in &ids {
                        claude::transcript::copy_between(from.as_deref(), to.as_deref(), id)?;
                    }
                    Ok(())
                })
                .await?;
            }
            AgentKind::Codex => {
                if let Some(thread_id) = provider_id {
                    self.release_codex_thread(&account, &thread_id).await?;
                    let from = state.account.config_root()?;
                    let to = account.config_root()?;
                    let id = thread_id.clone();
                    let copied = blocking(move || Ok(codex::copy_thread(&from, &to, &id)?)).await?;
                    // Codex writes the rollout with the first turn, so a thread without one has nothing to carry.
                    if copied == 0 {
                        session.ledger.lock().provider_id = None;
                    }
                }
            }
            AgentKind::OpenCode | acp_kinds!() => {}
        }
        state.account = account;
        Ok(())
    }

    async fn release_codex_thread(&self, account: &AccountRef, thread_id: &str) -> AppResult<()> {
        let mut servers = self.0.codex_servers.lock().await;
        let Some(server) = servers
            .get(account)
            .filter(|server| server.is_alive())
            .cloned()
        else {
            return Ok(());
        };
        if !codex::is_loaded(&server, thread_id).await? {
            return Ok(());
        }
        if server.has_running_turn() {
            return Err(AppError::msg(
                "Another Codex thread on that account is running; switch when it finishes",
            ));
        }
        server.shutdown();
        servers.remove(account);
        Ok(())
    }

    async fn ensure_live(&self, session: &Session, state: &mut SessionState) -> AppResult<()> {
        if state.live.as_ref().is_some_and(Live::is_alive) {
            return Ok(());
        }
        state.live = None;
        if state.options.read_only && !state.account.provider.can_be_read_only() {
            return Err(unsupported(
                state.account.provider,
                "run a thread that is read only",
            ));
        }
        let limited = session.ledger.lock().is_limited;
        state.live_limited = limited;
        let mut runtime = self.runtime(&state.account).await?;
        // The other two serve many threads from one process.
        if state.no_push
            && !matches!(
                state.account.provider,
                AgentKind::Codex | AgentKind::OpenCode
            )
        {
            let guard = no_push::env(&runtime.env, &push_addresses(&state.cwd).await);
            runtime.env.extend(guard);
        }
        match state.account.provider {
            kind @ (claude_kinds!()) => {
                let options = match kind {
                    AgentKind::Ollama => {
                        ollama::session_options(&mut runtime.env, &state.options).await?
                    }
                    _ => state.options.clone(),
                };
                let options = if limited {
                    limits::limited_options(kind, options)
                } else {
                    options
                };
                let options = SessionOptions {
                    suggest_prompts: options.suggest_prompts && may_suggest(session, state),
                    ..options
                };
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
                let extra_args = state
                    .tools
                    .as_ref()
                    .map(ToolServer::claude_args)
                    .unwrap_or_default();
                let guard = if state.bot.as_ref().is_some_and(is_look) {
                    Guard::ReadOnly
                } else if limited {
                    let roots = state.roots();
                    let closed = limits::owner_files(&roots).await?;
                    let is_near = |path: &PathBuf| roots.iter().any(|root| path.starts_with(root));
                    Guard::Limited {
                        read_dirs: limits::skill_dirs(state.bot.as_ref()),
                        holds_secrets: closed.iter().any(is_near)
                            || limits::holds_secrets(&roots).await,
                        closed,
                    }
                } else {
                    Guard::Open
                };
                let spawned = ClaudeProcess::spawn(
                    Launch {
                        runtime: &runtime,
                        cwd: Path::new(&state.cwd),
                        start: &start,
                        options: &options,
                        extra_args: &extra_args,
                        guard,
                    },
                    session.ledger.clone(),
                    session.sink.clone(),
                )
                .await?;
                if let Ok(mut catalogs) = self.0.catalogs.lock() {
                    let mut catalog = claude::catalog(&spawned.initialize);
                    // Without fast mode asked for, the CLI cannot say whether the account may use it.
                    if !state.options.fast {
                        catalog.fast_unavailable = catalogs
                            .get(&state.account)
                            .and_then(|previous| previous.fast_unavailable.clone());
                    }
                    catalogs.insert(state.account.clone(), catalog);
                }
                state.live = Some(Live::Claude(spawned.process));
            }
            AgentKind::Codex => {
                let server = self.codex_server(&runtime).await?;
                let resume = session.ledger.lock().provider_id.clone();
                let mut config = state.tools.as_ref().map(ToolServer::codex_config);
                let hides_keys = state.options.reads_web && !limited;
                if state.options.read_only {
                    let own = codex::own_servers(&server, &state.cwd).await?;
                    config = Some(codex::lock_down(config, &own, hides_keys)?);
                }
                if state.no_push {
                    let addresses = push_addresses(&state.cwd).await;
                    config = Some(no_push::in_codex_config(config, &runtime.env, &addresses));
                }
                let limits = if codex::is_held(limited, &state.options) {
                    let mut read_dirs = limits::skill_dirs(state.bot.as_ref());
                    let answers = session.ledger.lock().asks.is_some();
                    read_dirs.extend(limits::git_reads(&state.roots(), answers).await);
                    if let Some(home) = std::env::home_dir() {
                        read_dirs.extend(limits::tool_dirs(&home));
                    }
                    // Git stops at a file it is told to read and may not.
                    if state.no_push {
                        read_dirs.extend(no_push::rules_dir().map(Path::to_path_buf));
                    }
                    Some(codex::Limits {
                        read_dirs,
                        // A locked session has switched them off in the same table as its own tool.
                        servers: if state.options.read_only {
                            Vec::new()
                        } else {
                            codex::own_servers(&server, &state.cwd).await?
                        },
                        hides_keys,
                        closed: limits::owner_files(&state.roots()).await?,
                    })
                } else {
                    None
                };
                let thread_id = codex::open_thread(
                    &server,
                    &state.cwd,
                    &state.options,
                    resume.as_deref(),
                    config,
                    limits.as_ref(),
                )
                .await?;
                server.attach(&thread_id, session.ledger.clone(), session.sink.clone());
                session.set_provider_id(&thread_id);
                state.live = Some(Live::Codex { server, thread_id });
            }
            AgentKind::OpenCode => {
                let server = self.opencode_server(runtime, state.tools.as_ref()).await?;
                let resume = session.ledger.lock().provider_id.clone();
                let is_shared = session.ledger.lock().is_shared;
                let hides_memory = hides_memory(is_shared, state.memory.as_ref());
                let session_id = match resume {
                    Some(id) => {
                        server.check_session(&id, &state.cwd).await?;
                        server
                            .set_permissions(&id, &state.cwd, &state.options, hides_memory)
                            .await?;
                        id
                    }
                    None => {
                        server
                            .create_session(&state.cwd, &state.options, hides_memory)
                            .await?
                    }
                };
                server.attach(
                    &session_id,
                    &state.cwd,
                    session.ledger.clone(),
                    session.sink.clone(),
                );
                session.set_provider_id(&session_id);
                state.live = Some(Live::OpenCode {
                    server,
                    session_id,
                    applied: (
                        state.options.access,
                        state.options.extra_dirs.clone(),
                        hides_memory,
                    ),
                });
            }
            acp_kinds!() => {
                let resume = session.ledger.lock().provider_id.clone();
                let process = AcpProcess::spawn(
                    AcpLaunch {
                        runtime: &runtime,
                        cwd: Path::new(&state.cwd),
                        resume: resume.as_deref(),
                        options: &state.options,
                        mcp_servers: state
                            .tools
                            .as_ref()
                            .map(ToolServer::acp_servers)
                            .unwrap_or_default(),
                    },
                    session.ledger.clone(),
                    session.sink.clone(),
                )
                .await?;
                session.set_provider_id(process.session_id());
                state.live = Some(Live::Acp(process));
            }
        }
        Ok(())
    }

    async fn codex_server(&self, runtime: &Runtime) -> AppResult<Arc<CodexServer>> {
        let account = &runtime.reference;
        let mut servers = self.0.codex_servers.lock().await;
        if let Some(server) = servers.get(account).filter(|server| server.is_alive()) {
            return Ok(server.clone());
        }
        let server = CodexServer::start(runtime).await?;
        servers.insert(account.clone(), server.clone());
        Ok(server)
    }

    // A server started without Mood Code's MCP server, or with other tools on it (by the model picker, or a session with
    // memory or simulators off), is restarted for a session that wants it, unless other sessions are using it.
    async fn opencode_server(
        &self,
        runtime: Runtime,
        tools: Option<&ToolServer>,
    ) -> AppResult<Arc<OpenCodeServer>> {
        let slot = self
            .0
            .opencode_servers
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?
            .entry(runtime.reference.clone())
            .or_default()
            .clone();
        let mut slot = slot.lock().await;
        let wanted = tools.map(|tools| tools.opencode_env().1);
        if let Some(server) = slot.as_ref().filter(|server| server.is_alive())
            && (wanted.is_none() || server.memory() == wanted.as_deref() || server.has_sessions())
        {
            return Ok(server.clone());
        }
        let server = OpenCodeServer::start(&with_opencode_tools(runtime, tools), wanted).await?;
        *slot = Some(server.clone());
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
        session.replace_guess(None);
        let mut state = session.state.lock().await;
        if session.ledger.lock().is_running() {
            return Err(AppError::msg(
                "A turn is already running; wait for it or stop it first",
            ));
        }
        check_folder(&state.cwd)?;
        let kind = state.account.provider;
        let limited = session.ledger.lock().is_limited;
        let may_read_all = state.bot.as_ref().is_some_and(|bot| bot.open_reads);
        if limited && !limits::may_answer_others(kind, may_read_all) {
            return Err(AppError::msg(format!(
                "{} can read any file on this Mac, so it does not work for other people until you allow it on the \
                 bot's Access page",
                provider(kind).label()
            )));
        }
        let options = if limited {
            limits::limited_options(kind, state.options.clone())
        } else {
            state.options.clone()
        };
        let options = SessionOptions {
            suggest_prompts: options.suggest_prompts && may_suggest(&session, &state),
            ..options
        };
        let restart = state.live.is_some() && state.live_limited != limited
            || match &state.live {
                Some(Live::Claude(process)) => {
                    process.launched_dirs() != options.extra_dirs.as_slice()
                        || process.asked_for_suggestions() != options.suggest_prompts
                        || process.cannot_reach(options.access)
                }
                Some(Live::Acp(process)) => process.needs_restart(&options),
                _ => false,
            };
        if restart {
            retire_to_restart(&session, &mut state).await;
        }
        self.ensure_live(&session, &mut state).await?;
        let is_command = text.trim_start().starts_with('/');
        let is_shared = session.ledger.lock().is_shared;
        let hides_memory = hides_memory(is_shared, state.memory.as_ref());
        let with_memory = match (&state.memory, state.memory_due && !is_shared) {
            (Some(memory), true) => {
                let memory = memory.clone();
                // Mood Code cannot see whether these start its memory server.
                let names_files = matches!(kind, acp_kinds!());
                let block = blocking(move || Ok(memory.block(names_files))).await?;
                memory::with_block(block.as_deref(), text)
            }
            _ => None,
        };
        let bot_block = match state.bot.clone() {
            Some(bot) => Some(blocking(move || Ok(bot.block(is_shared))).await?),
            None => None,
        };
        let bot_hash = bot_block.as_deref().map(block_hash);
        let with_bot = match bot_block {
            Some(block) if !is_command && state.bot_sent != bot_hash => Some(format!(
                "{block}\n\n{}",
                with_memory.as_deref().unwrap_or(text)
            )),
            _ => None,
        };
        let text = with_bot
            .as_deref()
            .or(with_memory.as_deref())
            .unwrap_or(text);
        let cwd = state.cwd.clone();
        match &mut state.live {
            Some(Live::Claude(process)) => process.apply_options(&options).await?,
            Some(Live::OpenCode {
                server,
                session_id,
                applied,
            }) => {
                let wanted = (options.access, options.extra_dirs.clone(), hides_memory);
                if *applied != wanted {
                    server
                        .set_permissions(session_id, &cwd, &options, hides_memory)
                        .await?;
                    *applied = wanted;
                }
            }
            Some(Live::Acp(process)) if process.access() != options.access => {
                process.apply_access(options.access).await?;
            }
            _ => {}
        }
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
                let params = codex::turn_params(
                    thread_id,
                    message_id,
                    text,
                    &paths,
                    &options,
                    codex::is_held(limited, &options).then_some(cwd.as_str()),
                );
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
            Some(Live::OpenCode {
                server, session_id, ..
            }) => {
                session.ledger.lock().begin_turn(message_id);
                if let Err(error) = server
                    .prompt(session_id, &state.cwd, message_id, text, &images, &options)
                    .await
                {
                    session.ledger.lock().end_turn();
                    return Err(error);
                }
            }
            Some(Live::Acp(process)) => {
                session.ledger.lock().begin_turn(message_id);
                if let Err(error) =
                    process.prompt(text, &images, session.ledger.clone(), session.sink.clone())
                {
                    session.ledger.lock().end_turn();
                    return Err(error);
                }
            }
            None => return Err(AppError::msg("The agent is not running")),
        }
        if !is_command {
            state.memory_due &= is_shared;
            state.bot_sent = bot_hash;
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
                Some(Live::OpenCode {
                    server, session_id, ..
                }) => LiveRef::OpenCode {
                    server: server.clone(),
                    session_id: session_id.clone(),
                    directory: state.cwd.clone(),
                },
                Some(Live::Acp(process)) => LiveRef::Acp(process.interrupter()),
                None => return Ok(()),
            }
        };
        let Some(mut turn_id) = session.ledger.lock().request_interrupt() else {
            return Ok(());
        };
        for event in approval::deny_all(&session.ledger) {
            session.sink.emit(event);
        }
        match live {
            LiveRef::Claude(control) => control.interrupt().await,
            LiveRef::Codex { server, thread_id } => {
                // The turn id arrives with the `turn/start` response or `turn/started`, a moment after the send.
                for _ in 0..20 {
                    if turn_id.is_some() {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    match session.ledger.lock().request_interrupt() {
                        Some(known) => turn_id = known,
                        // The turn ended on its own while its id was awaited: nothing is left to stop.
                        None => return Ok(()),
                    }
                }
                match turn_id {
                    Some(turn_id) => codex::interrupt(&server, &thread_id, &turn_id).await,
                    None => Err(AppError::msg("Codex has not started the turn yet")),
                }
            }
            LiveRef::OpenCode {
                server,
                session_id,
                directory,
            } => server.abort(&session_id, &directory).await,
            LiveRef::Acp(interrupter) => {
                interrupter.interrupt();
                Ok(())
            }
        }
    }

    pub async fn set_options(
        &self,
        session_id: &str,
        mut options: SessionOptions,
    ) -> AppResult<()> {
        let session = self.session(session_id)?;
        if let Some(project) = self.asks(session_id)? {
            options.extra_dirs = vec![project.path];
        }
        let mut state = session.state.lock().await;
        let (running, limited) = {
            let ledger = session.ledger.lock();
            (ledger.is_running(), ledger.is_limited)
        };
        apply_options(&mut state, options, running, limited).await?;
        session.ledger.lock().roots = state.roots();
        Ok(())
    }

    pub fn approval_facts(
        &self,
        session_id: &str,
        request_id: &str,
    ) -> AppResult<Option<ApprovalFacts>> {
        let session = self.session(session_id)?;
        let ledger = session.ledger.lock();
        Ok(ledger
            .approvals
            .get(request_id)
            .map(|pending| pending.facts.clone()))
    }

    // What the session runs with now, a bot turn's cap included.
    pub async fn access_of(&self, session_id: &str) -> AppResult<Access> {
        let session = self.session(session_id)?;
        let state = session.state.lock().await;
        Ok(state.options.access)
    }

    pub fn automation_of(&self, session_id: &str) -> AppResult<Option<String>> {
        Ok(self.session(session_id)?.ledger.lock().automation.clone())
    }

    pub fn set_turn(
        &self,
        session_id: &str,
        own_turn: bool,
        shared: bool,
        limited: bool,
    ) -> AppResult<()> {
        let session = self.session(session_id)?;
        let mut ledger = session.ledger.lock();
        ledger.is_own_turn = own_turn;
        ledger.is_shared = shared;
        ledger.is_limited = limited || ledger.asks.is_some();
        Ok(())
    }

    fn asks(&self, session_id: &str) -> AppResult<Option<ProjectInput>> {
        Ok(self.session(session_id)?.ledger.lock().asks.clone())
    }

    pub fn is_own_turn(&self, session_id: &str) -> AppResult<bool> {
        Ok(self.session(session_id)?.ledger.lock().is_own_turn)
    }

    // Every open run of the automation follows a rule that was added or removed.
    pub fn set_standing(&self, automation: &str, rules: &[StandingRule]) -> AppResult<()> {
        let sessions = self
            .0
            .sessions
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?;
        for session in sessions.values() {
            let mut ledger = session.ledger.lock();
            if ledger.automation.as_deref() == Some(automation) {
                ledger.standing = rules.to_vec();
            }
        }
        Ok(())
    }

    pub fn leave_automation(&self, automation: &str) -> AppResult<()> {
        let sessions = self
            .0
            .sessions
            .lock()
            .map_err(|error| AppError::msg(error.to_string()))?;
        for session in sessions.values() {
            let mut ledger = session.ledger.lock();
            if ledger.automation.as_deref() == Some(automation) {
                ledger.automation = None;
                ledger.standing.clear();
            }
        }
        Ok(())
    }

    pub fn answer_approval(
        &self,
        session_id: &str,
        request_id: &str,
        decision: ApprovalDecision,
        reason: Option<&str>,
        by: Answerer<'_>,
    ) -> AppResult<()> {
        let session = self.session(session_id)?;
        // "For this thread" would last into the turns of the other people a bot's chat works for.
        let is_bot_chat = session
            .ledger
            .lock()
            .automation
            .as_deref()
            .is_some_and(is_rule_owner);
        let decision = match decision {
            ApprovalDecision::Session if is_bot_chat => ApprovalDecision::Once,
            decision => decision,
        };
        let pending = session
            .ledger
            .lock()
            .approvals
            .remove(request_id)
            .ok_or_else(|| AppError::msg("The agent no longer waits for this answer"))?;
        let remember = pending.answer(decision, reason)?;
        if let Some(rule) = remember {
            session.ledger.lock().allowed.push(rule);
        }
        approval::log_answer(session_id, request_id, Some(decision), by);
        session.sink.emit(SessionEvent::ApprovalResolved {
            request_id: request_id.to_string(),
            decision: Some(decision),
        });
        Ok(())
    }

    // `None` declines the questions.
    pub fn answer_question(
        &self,
        session_id: &str,
        request_id: &str,
        answers: Option<Vec<String>>,
    ) -> AppResult<()> {
        let session = self.session(session_id)?;
        let pending = {
            let mut ledger = session.ledger.lock();
            // A wrong count is refused while the question still waits, so it can be answered again.
            if let (Some(pending), Some(answers)) = (ledger.questions.get(request_id), &answers) {
                pending.check(answers)?;
            }
            ledger
                .questions
                .remove(request_id)
                .ok_or_else(|| AppError::msg("The agent no longer waits for this answer"))?
        };
        match &answers {
            Some(answers) => pending.answer(answers)?,
            None => pending.decline(),
        }
        session.sink.emit(SessionEvent::QuestionResolved {
            request_id: request_id.to_string(),
            answers,
        });
        Ok(())
    }

    pub async fn side_question(&self, session_id: &str, question: &str) -> AppResult<String> {
        let session = self.session(session_id)?;
        let control = {
            let mut state = session.state.lock().await;
            if !matches!(state.account.provider, claude_kinds!()) {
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

    pub async fn guess_next_prompt(
        &self,
        session_id: &str,
        message_id: &str,
    ) -> AppResult<NextPromptGuess> {
        let session = self.session(session_id)?;
        let (stop, stopped) = oneshot::channel();
        session.replace_guess(Some(stop));
        let (server, thread_id) = {
            let mut state = session.state.lock().await;
            if state.account.provider != AgentKind::Codex
                || !may_suggest(&session, &state)
                || session.ledger.lock().is_running()
            {
                return Ok(NextPromptGuess::Stopped);
            }
            // The reaper would close a session that was idle until now, and end the request with it.
            session.ledger.lock().last_activity = Instant::now();
            self.ensure_live(&session, &mut state).await?;
            match &state.live {
                Some(Live::Codex { server, thread_id }) => (server.clone(), thread_id.clone()),
                _ => return Ok(NextPromptGuess::Stopped),
            }
        };
        let turn_id = codex_turn(&session, &server, &thread_id, message_id).await?;
        codex::sample_next_prompt(&server, &thread_id, &turn_id, stopped).await
    }

    pub fn stop_guess(&self, session_id: &str) -> AppResult<()> {
        self.session(session_id)?.replace_guess(None);
        Ok(())
    }

    pub async fn rewind(
        &self,
        session_id: &str,
        before_message_id: &str,
    ) -> AppResult<SessionInfo> {
        let session = self.session(session_id)?;
        session.replace_guess(None);
        let mut state = session.state.lock().await;
        if session.ledger.lock().is_running() {
            return Err(AppError::msg("Stop the current turn before editing"));
        }
        let provider_id = session.provider()?;
        match state.account.provider {
            claude_kinds!() => {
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
                self.ensure_live(&session, &mut state).await?;
            }
            AgentKind::Codex => {
                self.ensure_live(&session, &mut state).await?;
                let Some(Live::Codex { server, thread_id }) = &state.live else {
                    return Err(AppError::msg("Codex is not running"));
                };
                let turn_id = codex_turn(&session, server, thread_id, before_message_id).await?;
                codex::revert(server, thread_id, &turn_id).await?;
            }
            AgentKind::OpenCode => {
                self.ensure_live(&session, &mut state).await?;
                let Some(Live::OpenCode {
                    server, session_id, ..
                }) = &state.live
                else {
                    return Err(AppError::msg("OpenCode is not running"));
                };
                server
                    .rewind(session_id, &state.cwd, before_message_id)
                    .await?;
            }
            kind @ (acp_kinds!()) => {
                return Err(unsupported(kind, "edit an earlier prompt"));
            }
        }
        state.memory_due = true;
        state.bot_sent = None;
        Ok(session.info(&state))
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
    ) -> AppResult<SessionInfo> {
        let source = self.session(session_id)?;
        let mut state = source.state.lock().await;
        let provider_id = source.provider()?;
        let (new_provider_id, claude_start) = match state.account.provider {
            claude_kinds!() => {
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
            AgentKind::OpenCode => {
                self.ensure_live(&source, &mut state).await?;
                let Some(Live::OpenCode {
                    server, session_id, ..
                }) = &state.live
                else {
                    return Err(AppError::msg("OpenCode is not running"));
                };
                let new_id = server
                    .fork(session_id, &state.cwd, up_to_message_id)
                    .await?;
                (new_id, None)
            }
            kind @ (acp_kinds!()) => {
                return Err(unsupported(kind, "fork a conversation"));
            }
        };
        let info = SessionInfo {
            provider_session_id: Some(new_provider_id.clone()),
            running: false,
            pending_start: claude_start.clone(),
        };
        let forked = Session::new(
            SessionState {
                account: state.account.clone(),
                cwd: state.cwd.clone(),
                options: state.options.clone(),
                live: None,
                claude_start,
                memory: state.memory.clone(),
                tools: state.tools.clone(),
                memory_due: true,
                bot: state.bot.clone(),
                bot_sent: None,
                live_limited: false,
                no_push: false,
            },
            Some(new_provider_id),
            no_sink(),
        );
        self.insert(new_session_id, forked)?;
        Ok(info)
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

    pub async fn catalog(&self, account: &AccountRef) -> AppResult<Catalog> {
        let account = &self.canonical(account);
        let cached = self
            .0
            .catalogs
            .lock()
            .ok()
            .and_then(|catalogs| catalogs.get(account).cloned());
        let runtime = self.runtime(account).await?;
        match account.provider {
            AgentKind::Claude => {
                if let Some(catalog) = cached {
                    return Ok(catalog);
                }
                // Fast on, so `initialize` reports whether this account can use it.
                let catalog = claude_catalog(&runtime, true).await?;
                self.remember_catalog(account, &catalog);
                Ok(catalog)
            }
            // The models are whatever the server has pulled now; only Claude Code's commands are kept.
            AgentKind::Ollama => {
                let models = ollama::models(ollama::base_url_of(&runtime.env)).await?;
                let commands = match cached {
                    Some(catalog) => catalog.commands,
                    None => {
                        let catalog = Catalog {
                            commands: claude_catalog(&runtime, false).await?.commands,
                            ..Catalog::default()
                        };
                        self.remember_catalog(account, &catalog);
                        catalog.commands
                    }
                };
                Ok(Catalog {
                    models,
                    commands,
                    ..Catalog::default()
                })
            }
            AgentKind::Codex => {
                let server = self.codex_server(&runtime).await?;
                codex::catalog(&server).await
            }
            AgentKind::OpenCode => {
                let server = self.opencode_server(runtime, None).await?;
                server.catalog().await
            }
            acp_kinds!() => {
                if let Some(catalog) = cached {
                    return Ok(catalog);
                }
                let catalog = acp::catalog(&runtime).await?;
                self.remember_catalog(account, &catalog);
                Ok(catalog)
            }
        }
    }

    fn remember_catalog(&self, account: &AccountRef, catalog: &Catalog) {
        if let Ok(mut catalogs) = self.0.catalogs.lock() {
            catalogs.insert(account.clone(), catalog.clone());
        }
    }
}

async fn claude_catalog(runtime: &Runtime, fast: bool) -> AppResult<Catalog> {
    let cwd = scratch_cwd();
    std::fs::create_dir_all(&cwd)?;
    let spawned = ClaudeProcess::spawn(
        Launch {
            runtime,
            cwd: &cwd,
            start: &Start::New {
                session_id: new_uuid(),
            },
            options: &SessionOptions {
                fast,
                ..SessionOptions::default()
            },
            extra_args: &[],
            guard: Guard::Open,
        },
        SharedLedger::new(None),
        SinkSlot::new(no_sink()),
    )
    .await?;
    Ok(claude::catalog(&spawned.initialize))
}

// An OpenCode server serves every session of its instance, so Mood Code's MCP server joins it when the server starts.
// A config the instance sets itself wins.
// Every OpenCode session of an account shares one tool server, which reads each shared project. So a session that others
// read, that may read only some projects, or whose memory is off does without its memory tools.
fn hides_memory(is_shared: bool, memory: Option<&SessionMemory>) -> bool {
    is_shared || memory.is_none_or(|memory| memory.only_projects.is_some())
}

fn with_opencode_tools(mut runtime: Runtime, tools: Option<&ToolServer>) -> Runtime {
    if let Some(tools) = tools {
        let (name, value) = tools.opencode_env();
        if !runtime.env.iter().any(|(existing, _)| *existing == name) {
            runtime.env.push((name, value));
        }
    }
    runtime
}

fn unsupported(kind: AgentKind, what: &str) -> AppError {
    AppError::msg(format!("{} cannot {what}", provider(kind).label()))
}

enum LiveRef {
    Claude(Arc<claude::Control>),
    Codex {
        server: Arc<CodexServer>,
        thread_id: String,
    },
    OpenCode {
        server: Arc<OpenCodeServer>,
        session_id: String,
        directory: String,
    },
    Acp(acp::Interrupter),
}

// What the host can see of a thread that gets no suggested prompts. Finished jobs and sub-threads look like any other
// thread from here: the page leaves those out (`getsSuggestedPrompts`).
fn may_suggest(session: &Session, state: &SessionState) -> bool {
    let ledger = session.ledger.lock();
    matches!(state.account.provider, AgentKind::Claude | AgentKind::Codex)
        && !state.options.read_only
        && !state.no_push
        && state.bot.is_none()
        && ledger.automation.is_none()
        && ledger.asks.is_none()
        && !ledger.is_limited
        && !ledger.is_shared
}

fn is_look(bot: &SessionBot) -> bool {
    bot.role == BotRole::Look
}

fn look_reach(bot: &SessionBot) -> Option<Reach> {
    is_look(bot).then(|| Reach {
        projects: bot
            .projects
            .iter()
            .map(|project| PathBuf::from(&project.path))
            .collect(),
        repos: bot.repos.clone(),
    })
}

// During a turn the options are only stored; `send` applies them, so they take effect from the next turn.
async fn apply_options(
    state: &mut SessionState,
    options: SessionOptions,
    running: bool,
    limited: bool,
) -> AppResult<()> {
    let options = match state.bot.as_ref().and_then(look_reach) {
        _ if state.options.read_only => SessionOptions {
            reads_web: state.options.reads_web,
            ..options.locked()
        },
        Some(reach) => SessionOptions {
            access: Access::Supervised,
            extra_dirs: reach
                .projects
                .iter()
                .filter(|dir| dir.is_absolute() && dir.is_dir())
                .map(|dir| dir.to_string_lossy().into_owned())
                .collect(),
            ..options
        },
        None => options,
    };
    if let Some(Live::Claude(process)) = &mut state.live
        && process.is_alive()
        && !running
        && !process.cannot_reach(options.access)
    {
        let kind = state.account.provider;
        if limited {
            process
                .apply_options(&limits::limited_options(kind, options.clone()))
                .await?;
        } else {
            process.apply_options(&options).await?;
        }
    }
    state.options = options;
    Ok(())
}

// Model and effort ride as CLI arguments (`--model <value>`), so a value that reads as a flag is refused.
// A live CLI keeps running in a folder that was deleted under it, and a new one fails with an unrelated error.
fn check_folder(cwd: &str) -> AppResult<()> {
    if Path::new(cwd).is_dir() {
        return Ok(());
    }
    Err(AppError::msg(format!(
        "The folder this thread works in is gone: {cwd}"
    )))
}

fn check_options(options: &SessionOptions) -> AppResult<()> {
    if !options
        .extra_dirs
        .iter()
        .all(|dir| Path::new(dir).is_absolute())
    {
        return Err(AppError::msg("Extra folders must be absolute paths"));
    }
    if let Some(model) = options.model.as_deref()
        && !crate::agents::ask::is_safe_model(model)
    {
        return Err(AppError::msg(format!("{model} is not a valid model id")));
    }
    if let Some(effort) = options.effort.as_deref()
        && !(!effort.is_empty()
            && !effort.starts_with('-')
            && effort
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'))
    {
        return Err(AppError::msg(format!(
            "{effort} is not a valid effort level"
        )));
    }
    Ok(())
}

async fn push_addresses(cwd: &str) -> no_push::Addresses {
    let dir = PathBuf::from(cwd);
    let read = tokio::task::spawn_blocking(move || no_push::addresses(&dir));
    read.await.unwrap_or_default()
}

async fn retire_to_restart(session: &Session, state: &mut SessionState) {
    let count = match &state.live {
        Some(Live::Claude(process)) => process.background_tasks(),
        _ => 0,
    };
    retire(session, state).await;
    if count > 0 {
        session.sink.emit(SessionEvent::BackgroundEnded { count });
    }
}

async fn retire(session: &Session, state: &mut SessionState) {
    session.replace_guess(None);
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
        Live::OpenCode {
            server, session_id, ..
        } => server.detach(&session_id),
        Live::Acp(mut process) => process.shutdown().await,
    }
    for event in approval::expire_all(&session.ledger) {
        session.sink.emit(event);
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

fn images_root(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app.path().app_cache_dir()?.join("agent-images"))
}

fn session_image_dir(root: &Path, session_id: &str) -> AppResult<PathBuf> {
    if !is_safe_id(session_id) {
        return Err(AppError::msg("The thread id is not valid"));
    }
    Ok(root.join(session_id))
}

fn remove_dir_if_present(dir: &Path) -> std::io::Result<()> {
    match std::fs::remove_dir_all(dir) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

// Images of sessions that were never closed (the app quit or crashed) are dropped a day later.
// One entry that cannot be read or removed is skipped, so it never keeps the rest from being pruned.
fn prune_images(root: &Path, older_than: Duration) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            prune_images(&path, older_than);
            let _ = std::fs::remove_dir(&path);
            continue;
        }
        let stale = entry
            .metadata()
            .ok()
            .and_then(|metadata| metadata.modified().ok())
            .and_then(|modified| modified.elapsed().ok())
            .is_some_and(|age| age >= older_than);
        if stale {
            let _ = std::fs::remove_file(&path);
        }
    }
}

pub fn prune_stale_images(app: &AppHandle) {
    let Ok(root) = images_root(app) else {
        return;
    };
    tauri::async_runtime::spawn_blocking(move || {
        prune_images(&root, Duration::from_secs(24 * 60 * 60));
    });
}

#[tauri::command]
pub async fn session_open(
    app: AppHandle,
    host: State<'_, SessionHost>,
    memory: State<'_, memory::Memory>,
    orchestration: State<'_, crate::orchestration::Orchestration>,
    mut request: OpenRequest,
    on_event: Channel<SessionEvent>,
) -> AppResult<SessionInfo> {
    if request
        .resume_id
        .as_deref()
        .is_some_and(|id| !is_safe_id(id))
        || request
            .pending_start
            .as_ref()
            .is_some_and(|start| !start.has_safe_ids())
    {
        return Err(AppError::msg("The session to resume has an invalid id"));
    }
    if let Some(project) = &request.asks {
        request.options = SessionOptions {
            extra_dirs: vec![project.path.clone()],
            ..request.options.locked()
        };
    }
    check_options(&request.options)?;
    if request.no_push {
        no_push::keep_rules_in(crate::app::store::data_dir(&app)?.join("no-push"));
    }
    if let Some(project) = &request.asks {
        let memory = memory::asked_memory(&app, &memory, project).await?;
        let tools = Some(ToolServer::for_answers(memory)?);
        request.bot = None;
        request.automation = None;
        return host
            .open_with_memory(request, channel_sink(on_event), None, tools, None)
            .await;
    }
    let bot_role = request.bot.as_ref().map(|bot| bot.role);
    if let Some(bot) = &request.bot {
        // Never from the page: a worker or a look around has no rules of its own.
        request.automation = (bot.role == BotRole::Chat).then(|| rule_owner(&bot.bot_id));
    }
    // Only Claude Code can leave the person's own rules and MCP servers out and ask before every command.
    if bot_role == Some(BotRole::Look) && !matches!(request.account.provider, claude_kinds!()) {
        return Err(AppError::msg(
            "Looking around needs Claude Code: no other agent can promise to only read",
        ));
    }
    if let Some(automation) = &request.automation {
        request.standing = app.state::<Automations>().rules(&app, automation)?;
    }
    if let Some(role) = request.helper {
        request.options = SessionOptions {
            reads_web: role == HelperRole::Research && request.web,
            ..request.options.locked()
        };
        request.bot = None;
        let link = orchestration
            .link(&request.session_id)
            .ok_or_else(|| AppError::msg("Mood Code's own tools did not start"))?;
        let tools = Some(ToolServer::for_helper(link, role)?);
        return host
            .open_with_memory(request, channel_sink(on_event), None, tools, None)
            .await;
    }
    let memory_state = memory;
    let bot = crate::bots::session_bot(&app, &memory_state, request.bot.as_ref()).await?;
    let memory = memory::session_memory(&app, &memory_state, request.memory.as_ref())
        .await?
        .map(|memory| memory::SessionMemory {
            own_bot: bot.as_ref().map(|bot| bot.handle.clone()),
            only_projects: request.bot.as_ref().map(|_| {
                bot.iter()
                    .flat_map(|bot| bot.projects.iter().map(|project| project.path.clone()))
                    .collect()
            }),
            ..memory
        });
    let simulators = if request.simulators && crate::simulators::agent_ready().await {
        Some(crate::app::store::data_dir(&app)?)
    } else {
        None
    };
    let threads = request
        .threads
        .then(|| orchestration.link(&request.session_id))
        .flatten();
    let bot_tools = match bot_role {
        Some(BotRole::Chat) => BotTools::Chat,
        Some(BotRole::Look) => BotTools::Look,
        Some(BotRole::Worker) | None => BotTools::None,
    };
    let mut tools = ToolServer::new(memory.clone(), simulators, threads, bot_tools)?
        .map(|tools| tools.for_job(request.no_push));
    if bot_role.is_some() {
        let gate = orchestration.link(&request.session_id);
        tools = tools.map(|tools| tools.with_gate(gate));
    }
    host.open_with_memory(request, channel_sink(on_event), memory, tools, bot)
        .await
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SendRequest {
    session_id: String,
    message_id: String,
    text: String,
    images: Vec<ImageInput>,
    // False when a bot's chat works for someone other than the owner, or by itself.
    own_turn: bool,
    // Whether people other than the owner read what the thread answers.
    shared: bool,
    // Whether the turn works for someone other than the owner.
    limited: bool,
}

#[tauri::command]
pub async fn session_send(
    app: AppHandle,
    host: State<'_, SessionHost>,
    orchestration: State<'_, crate::orchestration::Orchestration>,
    request: SendRequest,
) -> AppResult<()> {
    let id = &request.session_id;
    if let Some(project) = host.asks(id)? {
        memory::check_asked(&app, &project).await?;
    }
    host.set_turn(id, request.own_turn, request.shared, request.limited)?;
    orchestration.set_memory_open(id, !request.shared);
    let image_dir = session_image_dir(&images_root(&app)?, id)?;
    host.send(
        id,
        &request.message_id,
        &request.text,
        request.images,
        image_dir,
    )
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
    check_options(&options)?;
    host.set_options(&session_id, options).await
}

#[tauri::command]
pub async fn agent_answer_approval(
    host: State<'_, SessionHost>,
    session_id: String,
    request_id: String,
    decision: ApprovalDecision,
    reason: Option<String>,
    device_id: Option<String>,
) -> AppResult<()> {
    let reason = reason.filter(|reason| !reason.trim().is_empty());
    let by = device_id
        .as_deref()
        .map_or(Answerer::Window, Answerer::Device);
    host.answer_approval(&session_id, &request_id, decision, reason.as_deref(), by)
}

#[tauri::command]
pub async fn agent_answer_question(
    host: State<'_, SessionHost>,
    session_id: String,
    request_id: String,
    answers: Option<Vec<String>>,
) -> AppResult<()> {
    host.answer_question(&session_id, &request_id, answers)
}

#[tauri::command]
pub async fn session_rewind(
    host: State<'_, SessionHost>,
    session_id: String,
    before_message_id: String,
) -> AppResult<SessionInfo> {
    host.rewind(&session_id, &before_message_id).await
}

#[tauri::command]
pub async fn session_fork(
    host: State<'_, SessionHost>,
    session_id: String,
    new_session_id: String,
    up_to_message_id: Option<String>,
) -> AppResult<SessionInfo> {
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
pub async fn session_guess_next_prompt(
    host: State<'_, SessionHost>,
    session_id: String,
    message_id: String,
) -> AppResult<NextPromptGuess> {
    host.guess_next_prompt(&session_id, &message_id).await
}

#[tauri::command]
pub fn session_stop_guess(host: State<'_, SessionHost>, session_id: String) -> AppResult<()> {
    host.stop_guess(&session_id)
}

#[tauri::command]
pub async fn session_move_account(
    host: State<'_, SessionHost>,
    session_id: String,
    account: AccountRef,
) -> AppResult<SessionInfo> {
    host.move_account(&session_id, account).await
}

#[tauri::command]
pub async fn session_close(
    app: AppHandle,
    host: State<'_, SessionHost>,
    session_id: String,
) -> AppResult<()> {
    host.close(&session_id).await?;
    let dir = session_image_dir(&images_root(&app)?, &session_id)?;
    blocking(move || Ok(remove_dir_if_present(&dir)?)).await
}

#[tauri::command]
pub async fn provider_catalog(
    host: State<'_, SessionHost>,
    account: AccountRef,
) -> AppResult<Catalog> {
    host.catalog(&account).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::SystemTime;

    #[test]
    fn a_session_that_answers_stays_locked_and_limited_whatever_a_turn_says() {
        let dir = tempfile::tempdir().unwrap();
        let project = ProjectInput {
            name: "Teka".into(),
            path: "/p/teka".into(),
        };
        let host = SessionHost::default();
        tauri::async_runtime::block_on(async {
            // An agent that cannot promise to only read is refused before anything starts.
            let request = OpenRequest {
                session_id: "s".into(),
                account: AccountRef::new(AgentKind::Gemini, None),
                cwd: dir.path().to_string_lossy().into_owned(),
                resume_id: None,
                pending_start: None,
                options: SessionOptions::default().locked(),
                memory: None,
                simulators: false,
                threads: true,
                bot: None,
                limited: Some(false),
                no_push: false,
                automation: None,
                helper: None,
                web: false,
                asks: Some(project.clone()),
                standing: Vec::new(),
            };
            let sink: EventSink = Arc::new(|_| {});
            let refused = host.open(request, sink).await.unwrap_err();
            assert!(refused.to_string().contains("read only"), "{refused}");
            assert_eq!(host.asks("s").unwrap(), Some(project));
            host.set_turn("s", true, false, false).unwrap();
            let session = host.session("s").unwrap();
            assert!(session.ledger.lock().is_limited && session.ledger.lock().is_locked);

            let wide = SessionOptions {
                access: Access::Full,
                extra_dirs: vec!["/".into()],
                ..SessionOptions::default()
            };
            host.set_options("s", wide).await.unwrap();
            let state = session.state.lock().await;
            assert_eq!(state.options.extra_dirs, ["/p/teka"]);
            assert_eq!(state.options.access, Access::Supervised);
            assert!(state.options.read_only);
        });
    }

    #[test]
    fn a_bot_on_opencode_gets_no_tools_that_read_every_shared_project() {
        let owners = SessionMemory::default();
        let bots = SessionMemory {
            only_projects: Some(vec!["/p/teka".into()]),
            ..SessionMemory::default()
        };
        assert!(!hides_memory(false, Some(&owners)));
        // Memory is off in its project.
        assert!(hides_memory(false, None));
        assert!(hides_memory(false, Some(&bots)) && hides_memory(true, Some(&owners)));
    }

    #[test]
    fn a_cached_agent_pid_keeps_the_start_time_it_was_seen_with() {
        let first = remember(LivePid::Own(60), None, |_| Some(100));
        assert_eq!(first.start, Some(100));
        let again = remember(LivePid::Own(60), Some(first), |_| Some(999));
        assert_eq!(
            again.start,
            Some(100),
            "a reused pid's start time is never read in"
        );
        let next = remember(LivePid::Own(61), Some(first), |_| Some(200));
        assert_eq!(next.start, Some(200));
        let unknown = SeenPid {
            pid: LivePid::Own(62),
            start: None,
        };
        let roots = session_roots(vec![("t".into(), first), ("u".into(), unknown)], Vec::new());
        assert_eq!(
            roots.len(),
            1,
            "a pid with no known start time is not a root"
        );
        assert_eq!((roots[0].pid, roots[0].start), (60, Some(100)));
    }

    #[test]
    fn options_that_would_read_as_flags_are_refused() {
        let with = |model: &str, effort: &str| SessionOptions {
            model: Some(model.into()),
            effort: Some(effort.into()),
            ..SessionOptions::default()
        };
        assert!(check_options(&with("opencode/big-pickle", "high")).is_ok());
        assert!(check_options(&with("claude-opus-5-5[1m]", "max")).is_ok());
        assert!(check_options(&with("--yolo", "high")).is_err());
        assert!(check_options(&with("gemini-3 --yolo", "high")).is_err());
        assert!(check_options(&with("haiku", "--dangerously-skip-permissions")).is_err());
    }

    #[test]
    fn session_image_dirs_reject_path_tricks() {
        let root = Path::new("/cache/agent-images");
        assert_eq!(
            session_image_dir(root, "3f2a-b_9").unwrap(),
            root.join("3f2a-b_9")
        );
        for bad in ["", "..", "a/b", "../x", "a.b"] {
            assert!(session_image_dir(root, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn provider_ids_must_not_look_like_flags_or_paths() {
        for good in [
            "0f6b7c1e-3d2a-4b8f-9c11-2e5d7a9b0c44",
            "01a23f2a-d072-73e3-baee-19dd5b245ac4",
            "thread_9",
        ] {
            assert!(is_safe_id(good), "{good}");
        }
        for bad in [
            "",
            "--dangerously-skip-permissions",
            "-x",
            "../../etc/passwd",
            "a b",
            "a\nb",
            "a=b",
        ] {
            assert!(!is_safe_id(bad), "{bad}");
        }
    }

    #[test]
    fn prunes_only_old_images_and_empty_folders() {
        let root = tempfile::tempdir().unwrap();
        let old_dir = root.path().join("old-session");
        let new_dir = root.path().join("new-session");
        std::fs::create_dir_all(&old_dir).unwrap();
        std::fs::create_dir_all(&new_dir).unwrap();
        let old = old_dir.join("a.png");
        let new = new_dir.join("b.png");
        std::fs::write(&old, "x").unwrap();
        std::fs::write(&new, "y").unwrap();
        let two_days_ago = SystemTime::now() - Duration::from_secs(48 * 60 * 60);
        std::fs::File::options()
            .write(true)
            .open(&old)
            .unwrap()
            .set_modified(two_days_ago)
            .unwrap();
        prune_images(root.path(), Duration::from_secs(24 * 60 * 60));
        assert!(!old_dir.exists());
        assert!(new.is_file());
        remove_dir_if_present(&new_dir).unwrap();
        remove_dir_if_present(&new_dir).unwrap();
        assert!(!new_dir.exists());
    }

    fn codex_account(dir: &str) -> AccountRef {
        AccountRef::new(
            AgentKind::Codex,
            (dir != "default").then(|| dir.to_string()),
        )
    }

    async fn turn_on(host: &SessionHost, session_id: &str, message_id: &str) -> Option<String> {
        let session = host.session(session_id).unwrap();
        let state = session.state.lock().await;
        let Some(Live::Codex { server, thread_id }) = &state.live else {
            panic!("no live Codex thread");
        };
        codex::find_turn(server, thread_id, message_id)
            .await
            .unwrap()
    }

    #[test]
    #[ignore = "spawns the real claude CLI for the default account"]
    fn live_claude_catalog_reports_fast_mode() {
        let catalog = tauri::async_runtime::block_on(
            SessionHost::default().catalog(&AccountRef::new(AgentKind::Claude, None)),
        )
        .unwrap();
        let fast: Vec<&str> = catalog
            .models
            .iter()
            .filter(|model| model.supports_fast)
            .map(|model| model.id.as_str())
            .collect();
        println!(
            "fast models: {fast:?}, unavailable: {:?}",
            catalog.fast_unavailable
        );
    }

    // MOVE_FROM=default|<CODEX_HOME> MOVE_TO=<CODEX_HOME> MOVE_CWD=<scratch folder>, and either MOVE_RESUME=<thread>
    // with MOVE_MESSAGE=<clientId of one of its prompts>, or neither to send a one-word prompt first.
    #[test]
    #[ignore = "spawns real codex app-servers"]
    fn live_codex_move_account() {
        let env = |key: &str| std::env::var(key).ok();
        let from = codex_account(&env("MOVE_FROM").unwrap());
        let to = codex_account(&env("MOVE_TO").unwrap());
        let cwd = env("MOVE_CWD").unwrap();
        let events: Arc<Mutex<Vec<SessionEvent>>> = Arc::default();
        let log = events.clone();
        let sink: EventSink = Arc::new(move |event| log.lock().unwrap().push(event));
        tauri::async_runtime::block_on(async move {
            let host = SessionHost::default();
            let info = host
                .open(
                    OpenRequest {
                        session_id: "s1".into(),
                        account: from.clone(),
                        cwd,
                        resume_id: env("MOVE_RESUME"),
                        pending_start: None,
                        options: SessionOptions {
                            model: Some("gpt-6-luna".into()),
                            effort: Some("low".into()),
                            ..SessionOptions::default()
                        },
                        memory: None,
                        simulators: false,
                        threads: false,
                        bot: None,
                        limited: None,
                        no_push: false,
                        automation: None,
                        helper: None,
                        web: false,
                        asks: None,
                        standing: Vec::new(),
                    },
                    sink,
                )
                .await
                .unwrap();
            println!("opened on {from:?}: {info:?}");
            let message = match env("MOVE_MESSAGE") {
                Some(message) => message,
                None => {
                    let message = new_uuid();
                    let images = std::env::temp_dir();
                    host.send(
                        "s1",
                        &message,
                        "Reply with exactly the word: pong",
                        Vec::new(),
                        images,
                    )
                    .await
                    .unwrap();
                    while host.session("s1").unwrap().ledger.lock().is_running() {
                        tokio::time::sleep(Duration::from_millis(200)).await;
                    }
                    message
                }
            };
            let before = turn_on(&host, "s1", &message).await;
            println!("turn for {message} before the move: {before:?}");

            let moved = host.move_account("s1", to.clone()).await.unwrap();
            println!("moved to {to:?}: {moved:?}");
            assert_eq!(moved.provider_session_id, info.provider_session_id);
            let after = turn_on(&host, "s1", &message).await;
            println!("turn for {message} on the new account: {after:?}");
            assert_eq!(after, before);

            let next = new_uuid();
            let sent = host
                .send(
                    "s1",
                    &next,
                    "Reply with exactly the word: pong",
                    Vec::new(),
                    std::env::temp_dir(),
                )
                .await;
            println!("send on the new account: {sent:?}");
            for _ in 0..150 {
                if !host.session("s1").unwrap().ledger.lock().is_running() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(200)).await;
            }

            let back = host.move_account("s1", from.clone()).await.unwrap();
            println!("moved back: {back:?}");
            println!(
                "turn on the first account again: {:?}",
                turn_on(&host, "s1", &message).await
            );
            host.close("s1").await.unwrap();
        });
        for event in events.lock().unwrap().iter() {
            println!("event: {event:?}");
        }
    }

    type Log = Arc<Mutex<Vec<SessionEvent>>>;

    fn logging_sink() -> (Log, EventSink) {
        let events: Log = Arc::default();
        let log = events.clone();
        (
            events,
            Arc::new(move |event| log.lock().unwrap().push(event)),
        )
    }

    async fn wait_for(
        events: &Log,
        from: usize,
        matches: impl Fn(&SessionEvent) -> bool,
    ) -> SessionEvent {
        for _ in 0..900 {
            if let Some(event) = events.lock().unwrap()[from..]
                .iter()
                .find(|event| matches(event))
            {
                return event.clone();
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        panic!("timed out; events: {:?}", &events.lock().unwrap()[from..]);
    }

    fn approvals_after(events: &Log, from: usize) -> Vec<SessionEvent> {
        events.lock().unwrap()[from..]
            .iter()
            .filter(|event| matches!(event, SessionEvent::ApprovalRequested { .. }))
            .cloned()
            .collect()
    }

    async fn turn(host: &SessionHost, events: &Log, session: &str, prompt: &str) -> usize {
        let from = events.lock().unwrap().len();
        host.send(
            session,
            &new_uuid(),
            prompt,
            Vec::new(),
            std::env::temp_dir(),
        )
        .await
        .unwrap();
        from
    }

    fn is_turn_done(event: &SessionEvent) -> bool {
        matches!(event, SessionEvent::TurnDone { .. })
    }

    // LIVE_CWD=<scratch git repo> LIVE_OUTSIDE=<folder outside it holding note.txt>; uses Claude haiku.
    #[test]
    #[ignore = "spawns the real claude CLI"]
    fn live_claude_approvals() {
        let cwd = std::env::var("LIVE_CWD").unwrap();
        let outside = std::env::var("LIVE_OUTSIDE").unwrap();
        let (events, sink) = logging_sink();
        tauri::async_runtime::block_on(async move {
            let host = SessionHost::default();
            let mut options = SessionOptions {
                model: Some("haiku".into()),
                access: super::super::Access::Supervised,
                extra_dirs: vec![outside.clone()],
                ..SessionOptions::default()
            };
            let account = AccountRef::new(AgentKind::Claude, None);
            host.open(
                OpenRequest {
                    session_id: "c1".into(),
                    account,
                    cwd,
                    resume_id: None,
                    pending_start: None,
                    options: options.clone(),
                    memory: None,
                    simulators: false,
                    threads: false,
                    bot: None,
                    limited: None,
                    no_push: false,
                    automation: None,
                    helper: None,
                    web: false,
                    asks: None,
                    standing: Vec::new(),
                },
                sink,
            )
            .await
            .unwrap();
            let run = "Use the Bash tool to run exactly this command and nothing else: touch approved-once.txt";

            let from = turn(&host, &events, "c1", run).await;
            let SessionEvent::ApprovalRequested {
                request_id,
                kind,
                tool,
                detail,
            } = wait_for(&events, from, |event| {
                matches!(event, SessionEvent::ApprovalRequested { .. })
            })
            .await
            else {
                unreachable!()
            };
            println!("asked: {kind:?} {tool} {detail}");
            host.answer_approval(
                "c1",
                &request_id,
                ApprovalDecision::Session,
                None,
                Answerer::Window,
            )
            .unwrap();
            wait_for(&events, from, is_turn_done).await;

            let from = turn(&host, &events, "c1", run).await;
            wait_for(&events, from, is_turn_done).await;
            println!(
                "second run approvals (expect none): {:?}",
                approvals_after(&events, from)
            );

            let from = turn(
                &host,
                &events,
                "c1",
                &format!(
                    "Use the Read tool to read {outside}/note.txt and reply with its content only."
                ),
            )
            .await;
            println!(
                "outside read: {:?}",
                wait_for(&events, from, |event| matches!(
                    event,
                    SessionEvent::Text {
                        parent_tool_use_id: None,
                        ..
                    }
                ))
                .await
            );
            wait_for(&events, from, is_turn_done).await;

            let from = turn(
                &host,
                &events,
                "c1",
                "Use the Bash tool to run exactly: touch stopped.txt",
            )
            .await;
            wait_for(&events, from, |event| {
                matches!(event, SessionEvent::ApprovalRequested { .. })
            })
            .await;
            host.interrupt("c1").await.unwrap();
            println!(
                "after stop: {:?}",
                wait_for(&events, from, |event| matches!(
                    event,
                    SessionEvent::ApprovalResolved { .. }
                ))
                .await
            );
            println!("{:?}", wait_for(&events, from, is_turn_done).await);

            options.access = super::super::Access::Auto;
            host.set_options("c1", options).await.unwrap();
            let from = turn(
                &host,
                &events,
                "c1",
                "Use the Bash tool to run exactly: touch auto-mode.txt",
            )
            .await;
            wait_for(&events, from, is_turn_done).await;
            println!("auto mode approvals: {:?}", approvals_after(&events, from));
            host.close("c1").await.unwrap();
        });
    }

    // LIVE_CWD=<scratch folder> LIVE_VAULT=<scratch vault> LIVE_PROGRAM=<built mood-code binary>; uses Claude haiku.
    #[test]
    #[ignore = "spawns the real claude CLI"]
    fn live_claude_memory() {
        let cwd = std::env::var("LIVE_CWD").unwrap();
        let vault = PathBuf::from(std::env::var("LIVE_VAULT").unwrap());
        let program = std::env::var("LIVE_PROGRAM").unwrap();
        let project = memory::ProjectRef::from_path("Scratch", &cwd);
        SessionMemory::open_in_tests(&vault, &[&cwd]);
        let (events, sink) = logging_sink();
        tauri::async_runtime::block_on(async move {
            let host = SessionHost::default();
            host.open_with_memory(
                OpenRequest {
                    session_id: "m1".into(),
                    account: AccountRef::new(AgentKind::Claude, None),
                    cwd,
                    resume_id: None,
                    pending_start: None,
                    options: SessionOptions {
                        model: Some("haiku".into()),
                        ..SessionOptions::default()
                    },
                    memory: None,
                    simulators: false,
                    threads: false,
                    bot: None,
                    limited: None,
                    no_push: false,
                    automation: None,
                    helper: None,
                    web: false,
                    asks: None,
                    standing: Vec::new(),
                },
                sink,
                Some(SessionMemory::for_test(&vault, project.clone())),
                Some(ToolServer::for_test(
                    Some(SessionMemory::for_test(&vault, project)),
                    None,
                    &program,
                )),
                None,
            )
            .await
            .unwrap();
            let from = turn(
                &host,
                &events,
                "m1",
                "Which package manager does this project use? Answer in one word.",
            )
            .await;
            wait_for(&events, from, is_turn_done).await;
            let from = turn(&host, &events, "m1", "Reply with the word ok.").await;
            wait_for(&events, from, is_turn_done).await;
            for event in events.lock().unwrap().iter() {
                if !matches!(event, SessionEvent::TextDelta { .. }) {
                    println!("{event:?}");
                }
            }
            host.close("m1").await.unwrap();
        });
    }

    // LIVE_CWD=<scratch git repo holding a.txt>; uses Codex gpt-6-luna at low effort.
    #[test]
    #[ignore = "spawns a real codex app-server"]
    fn live_codex_approvals() {
        let cwd = std::env::var("LIVE_CWD").unwrap();
        let (events, sink) = logging_sink();
        tauri::async_runtime::block_on(async move {
            let host = SessionHost::default();
            host.open(
                OpenRequest {
                    session_id: "x1".into(),
                    account: codex_account("default"),
                    cwd,
                    resume_id: None,
                    pending_start: None,
                    options: SessionOptions {
                        model: Some("gpt-6-luna".into()),
                        effort: Some("low".into()),
                        access: super::super::Access::Supervised,
                        ..SessionOptions::default()
                    },
                    memory: None,
                    simulators: false,
                    threads: false,
                    bot: None,
                    limited: None,
                    no_push: false,
                    automation: None,
                    helper: None,
                    web: false,
                    asks: None,
                    standing: Vec::new(),
                },
                sink,
            )
            .await
            .unwrap();
            let from = turn(&host, &events, "x1", "Use the apply_patch tool now to add the line 'world' at the end of a.txt. Do not run any shell command first.").await;
            let SessionEvent::ApprovalRequested {
                request_id,
                kind,
                tool,
                detail,
            } = wait_for(&events, from, |event| {
                matches!(event, SessionEvent::ApprovalRequested { .. })
            })
            .await
            else {
                unreachable!()
            };
            println!("asked: {kind:?} {tool}\n{detail}");
            host.answer_approval(
                "x1",
                &request_id,
                ApprovalDecision::Deny,
                None,
                Answerer::Window,
            )
            .unwrap();
            wait_for(&events, from, is_turn_done).await;
            for event in events.lock().unwrap()[from..].iter() {
                if let SessionEvent::Text { text, .. } = event {
                    println!("reply: {text}");
                }
            }
            host.close("x1").await.unwrap();
        });
    }

    fn live_providers(
        home: &Path,
        draft: crate::providers::InstanceDraft,
    ) -> (SessionHost, AccountRef) {
        let providers = Providers::default();
        providers.init(&home.join("data"));
        let instance = providers.create(draft).unwrap();
        (SessionHost::new(providers), instance.reference())
    }

    fn texts_after(events: &Log, from: usize) -> Vec<String> {
        events.lock().unwrap()[from..]
            .iter()
            .filter_map(|event| match event {
                SessionEvent::Text { text, .. } => Some(text.clone()),
                _ => None,
            })
            .collect()
    }

    // LIVE_CWD=<scratch git repo> LIVE_HOME=<scratch folder for the instance's config and data>; uses the free
    // opencode/big-pickle model, so no sign-in is needed.
    #[test]
    #[ignore = "starts a real opencode server"]
    fn live_opencode_session() {
        let cwd = std::env::var("LIVE_CWD").unwrap();
        let home = PathBuf::from(std::env::var("LIVE_HOME").unwrap());
        let (events, sink) = logging_sink();
        tauri::async_runtime::block_on(async move {
            let (host, account) = live_providers(
                &home,
                crate::providers::InstanceDraft {
                    kind: AgentKind::OpenCode,
                    display_name: "Scratch OpenCode".into(),
                    color: None,
                    enabled: true,
                    binary_path: None,
                    config_dir: Some(home.join("oc").to_string_lossy().into_owned()),
                    launch_args: Vec::new(),
                    usage_access: false,
                    icon: None,
                    base_url: None,
                },
            );
            let catalog = host.catalog(&account).await.unwrap();
            println!(
                "catalog: {:?}",
                catalog
                    .models
                    .iter()
                    .map(|model| &model.id)
                    .collect::<Vec<_>>()
            );
            let mut options = SessionOptions {
                model: Some("opencode/big-pickle".into()),
                access: Access::Supervised,
                ..SessionOptions::default()
            };
            let info = host
                .open(
                    OpenRequest {
                        session_id: "o1".into(),
                        account: account.clone(),
                        cwd: cwd.clone(),
                        resume_id: None,
                        pending_start: None,
                        options: options.clone(),
                        memory: None,
                        simulators: false,
                        threads: false,
                        bot: None,
                        limited: None,
                        no_push: false,
                        automation: None,
                        helper: None,
                        web: false,
                        asks: None,
                        standing: Vec::new(),
                    },
                    sink,
                )
                .await
                .unwrap();
            println!("opened: {info:?}");

            let from = turn(&host, &events, "o1", "Use the bash tool to run exactly this command and nothing else: touch approved.txt").await;
            let SessionEvent::ApprovalRequested {
                request_id,
                kind,
                tool,
                detail,
            } = wait_for(&events, from, |event| {
                matches!(event, SessionEvent::ApprovalRequested { .. })
            })
            .await
            else {
                unreachable!()
            };
            println!("asked: {kind:?} {tool} {detail}");
            host.answer_approval(
                "o1",
                &request_id,
                ApprovalDecision::Session,
                None,
                Answerer::Window,
            )
            .unwrap();
            println!(
                "first turn: {:?}",
                wait_for(&events, from, is_turn_done).await
            );

            let from = turn(
                &host,
                &events,
                "o1",
                "Use the bash tool to run exactly this command and nothing else: touch again.txt",
            )
            .await;
            wait_for(&events, from, is_turn_done).await;
            println!(
                "approvals after 'for this session' (expect none): {:?}",
                approvals_after(&events, from)
            );

            let marker = new_uuid();
            let from = events.lock().unwrap().len();
            host.send(
                "o1",
                &marker,
                "Reply with exactly the word: pong",
                Vec::new(),
                std::env::temp_dir(),
            )
            .await
            .unwrap();
            println!(
                "pong turn: {:?}",
                wait_for(&events, from, is_turn_done).await
            );
            println!("pong texts: {:?}", texts_after(&events, from));

            let forked = host.fork("o1", "o2", Some(&marker)).await.unwrap();
            println!("forked: {forked:?}");
            let (fork_events, fork_sink) = logging_sink();
            host.open(
                OpenRequest {
                    session_id: "o2".into(),
                    account: account.clone(),
                    cwd: cwd.clone(),
                    resume_id: forked.provider_session_id.clone(),
                    pending_start: None,
                    options: options.clone(),
                    memory: None,
                    simulators: false,
                    threads: false,
                    bot: None,
                    limited: None,
                    no_push: false,
                    automation: None,
                    helper: None,
                    web: false,
                    asks: None,
                    standing: Vec::new(),
                },
                fork_sink,
            )
            .await
            .unwrap();
            let from = turn(&host, &fork_events, "o2", "Which single word did you reply with in your previous answer? Answer with that word only.").await;
            wait_for(&fork_events, from, is_turn_done).await;
            println!("fork remembers: {:?}", texts_after(&fork_events, from));

            println!("rewind: {:?}", host.rewind("o1", &marker).await);

            let from = turn(
                &host,
                &events,
                "o1",
                "Count from 1 to 300, one number per line, no other text.",
            )
            .await;
            wait_for(&events, from, |event| {
                matches!(event, SessionEvent::TextDelta { .. })
            })
            .await;
            host.interrupt("o1").await.unwrap();
            println!(
                "after stop: {:?}",
                wait_for(&events, from, is_turn_done).await
            );

            options.access = Access::Full;
            host.set_options("o1", options).await.unwrap();
            let from = turn(&host, &events, "o1", "Use the bash tool to run exactly this command and nothing else: touch full-access.txt").await;
            wait_for(&events, from, is_turn_done).await;
            println!(
                "full access approvals (expect none): {:?}",
                approvals_after(&events, from)
            );
            host.close("o1").await.unwrap();
            host.close("o2").await.unwrap();
            host.kill_servers_now();
        });
    }

    // LIVE_CWD=<scratch folder> LIVE_HOME=<scratch folder>; runs `muse acp --provider echo`, which needs no sign-in.
    #[test]
    #[ignore = "starts a real muse acp process"]
    fn live_muse_echo_session() {
        let cwd = std::env::var("LIVE_CWD").unwrap();
        let home = PathBuf::from(std::env::var("LIVE_HOME").unwrap());
        let (events, sink) = logging_sink();
        tauri::async_runtime::block_on(async move {
            let (host, account) = live_providers(
                &home,
                crate::providers::InstanceDraft {
                    kind: AgentKind::Muse,
                    display_name: "Scratch Muse".into(),
                    color: None,
                    enabled: true,
                    binary_path: None,
                    config_dir: Some(home.join("muse-xdg").to_string_lossy().into_owned()),
                    launch_args: vec!["--provider".into(), "echo".into()],
                    usage_access: false,
                    icon: None,
                    base_url: None,
                },
            );
            println!(
                "catalog: {:?}",
                host.catalog(&account)
                    .await
                    .map(|catalog| catalog.commands.len())
            );
            let mut options = SessionOptions {
                access: Access::Supervised,
                ..SessionOptions::default()
            };
            let info = host
                .open(
                    OpenRequest {
                        session_id: "m1".into(),
                        account: account.clone(),
                        cwd: cwd.clone(),
                        resume_id: None,
                        pending_start: None,
                        options: options.clone(),
                        memory: None,
                        simulators: false,
                        threads: false,
                        bot: None,
                        limited: None,
                        no_push: false,
                        automation: None,
                        helper: None,
                        web: false,
                        asks: None,
                        standing: Vec::new(),
                    },
                    sink,
                )
                .await
                .unwrap();
            println!("opened: {info:?}");
            let from = turn(&host, &events, "m1", "hello").await;
            wait_for(&events, from, is_turn_done).await;
            println!("first: {:?}", &events.lock().unwrap()[from..]);

            options.effort = Some("low".into());
            host.set_options("m1", options.clone()).await.unwrap();
            let from = turn(&host, &events, "m1", "again after a restart").await;
            wait_for(&events, from, is_turn_done).await;
            println!("after effort change: {:?}", &events.lock().unwrap()[from..]);
            let provider_id = host.session("m1").unwrap().provider().unwrap();
            assert_eq!(Some(provider_id.clone()), info.provider_session_id);
            println!(
                "rewind (expect unsupported): {:?}",
                host.rewind("m1", "x").await.err()
            );
            host.close("m1").await.unwrap();

            let (events, sink) = logging_sink();
            host.open(
                OpenRequest {
                    session_id: "m2".into(),
                    account,
                    cwd,
                    resume_id: Some(provider_id),
                    pending_start: None,
                    options,
                    memory: None,
                    simulators: false,
                    threads: false,
                    bot: None,
                    limited: None,
                    no_push: false,
                    automation: None,
                    helper: None,
                    web: false,
                    asks: None,
                    standing: Vec::new(),
                },
                sink,
            )
            .await
            .unwrap();
            let from = turn(&host, &events, "m2", "resumed").await;
            wait_for(&events, from, is_turn_done).await;
            println!("resumed: {:?}", &events.lock().unwrap()[from..]);
            host.close("m2").await.unwrap();
        });
    }

    #[tokio::test]
    async fn the_host_refuses_suggested_prompts_where_it_can_see_a_reason() {
        let open = |change: fn(&mut SessionState), mark: fn(&mut crate::agents::ledger::Ledger)| {
            let mut state = SessionState {
                account: AccountRef::new(AgentKind::Claude, None),
                cwd: "/p".into(),
                options: SessionOptions::default(),
                live: None,
                claude_start: None,
                memory: None,
                tools: None,
                memory_due: false,
                bot: None,
                bot_sent: None,
                live_limited: false,
                no_push: false,
            };
            change(&mut state);
            let session = Session::new(state, None, no_sink());
            mark(&mut session.ledger.lock());
            let state = session.state.try_lock().unwrap();
            may_suggest(&session, &state)
        };
        let codex = |state: &mut SessionState| {
            state.account = AccountRef::new(AgentKind::Codex, None);
        };
        assert!(open(|_| {}, |_| {}) && open(codex, |_| {}));
        assert!(!open(
            |state| state.account = AccountRef::new(AgentKind::Ollama, None),
            |_| {}
        ));
        assert!(!open(
            |state| state.options = state.options.clone().locked(),
            |_| {}
        ));
        assert!(!open(|state| state.no_push = true, |_| {}));
        assert!(!open(|_| {}, |ledger| ledger.automation = Some("a".into())));
        assert!(!open(|_| {}, |ledger| ledger.is_limited = true));
        assert!(!open(|_| {}, |ledger| ledger.is_shared = true));
        assert!(!open(
            |_| {},
            |ledger| ledger.asks = Some(ProjectInput {
                name: "Teka".into(),
                path: "/p/teka".into(),
            })
        ));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_restart_says_so_only_when_it_ends_background_work() {
        // The shape in the Agent SDK's reference for Claude Code 2.1.203 and later.
        let line = |tasks: &str| {
            format!(
                r#"{{"type":"system","subtype":"background_tasks_changed","tasks":[{tasks}],"session_id":"s"}}"#
            )
        };
        let agent = r#"{"task_id":"a","task_type":"local_agent","description":"Explore"}"#;
        let ambient =
            r#"{"task_id":"b","task_type":"local_bash","description":"x","ambient":true}"#;
        for (tasks, expected) in [
            (
                format!("{agent},{ambient}"),
                vec![SessionEvent::BackgroundEnded { count: 1 }],
            ),
            (ambient.to_string(), Vec::new()),
            (String::new(), Vec::new()),
        ] {
            let dir = tempfile::tempdir().unwrap();
            let (events, sink) = logging_sink();
            let mut state = SessionState {
                account: AccountRef::new(AgentKind::Claude, None),
                cwd: dir.path().to_string_lossy().into_owned(),
                options: SessionOptions::default(),
                live: None,
                claude_start: None,
                memory: None,
                tools: None,
                memory_due: false,
                bot: None,
                bot_sent: None,
                live_limited: false,
                no_push: false,
            };
            state.live = Some(Live::Claude(
                claude::tests::fake_process(dir.path(), &line(&tasks)).await,
            ));
            let session = Session::new(state, None, sink);
            retire_to_restart(&session, &mut *session.state.lock().await).await;
            assert_eq!(*events.lock().unwrap(), expected);
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn the_reaper_leaves_a_thread_alone_while_codex_guesses() {
        let dir = tempfile::tempdir().unwrap();
        let account = AccountRef::new(AgentKind::Codex, None);
        let host = SessionHost::default();
        host.0
            .codex_servers
            .lock()
            .await
            .insert(account.clone(), codex::tests::fake_server(dir.path()).await);
        let state = SessionState {
            account,
            cwd: dir.path().to_string_lossy().into_owned(),
            options: SessionOptions::default(),
            live: None,
            claude_start: None,
            memory: None,
            tools: None,
            memory_due: false,
            bot: None,
            bot_sent: None,
            live_limited: false,
            no_push: false,
        };
        let session = Session::new(state, Some("slow".into()), no_sink());
        {
            let mut ledger = session.ledger.lock();
            ledger.last_activity = Instant::now().checked_sub(Duration::from_secs(60)).unwrap();
            ledger.anchors.insert(
                "m".into(),
                Anchor::Codex {
                    turn_id: "turn-1".into(),
                },
            );
        }
        host.insert("s", session).unwrap();
        let reaping = async {
            for _ in 0..10 {
                tokio::time::sleep(Duration::from_millis(20)).await;
                host.reap_idle(Duration::from_secs(30)).await;
            }
        };
        let (guess, ()) = tokio::join!(host.guess_next_prompt("s", "m"), reaping);
        assert_eq!(
            guess.unwrap(),
            NextPromptGuess::Text {
                text: "run the tests".into()
            }
        );
    }
}
