use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use mood_protocol::capability;
use mood_protocol::{Command, CommandResult, ErrorCode, Event, Outcome};
use serde::{Deserialize, Serialize};
use tauri::Manager;
use tauri::ipc::Channel;

use super::hub::{ConnId, MAX_WATCHED};
use super::relay::{FIRST_RELAYED, RelayTarget};
use super::server::Session;
use super::simulators::SimulatorWatches;
use super::{Remote, files, now_millis, push};
use crate::environments::Environments;
use crate::error::blocking;
use crate::terminal::Terminals;

const DISPATCH_TIMEOUT: Duration = Duration::from_secs(10);
// A phone's commit can write its message, commit, push and open a pull request in one reply, each under git's own limit.
// A merged worktree runs the project's hooks.
const GIT_DISPATCH_TIMEOUT: Duration = Duration::from_secs(7 * 60);
// Rewinding, forking and changing the account may start the CLI first, and a comparison reads the whole folder.
// The questions before a job's action ask Git, and issues come over the network. So do worktrees, searches and sessions,
// and what goes to an environment can wait for it.
const SLOW_DISPATCH_TIMEOUT: Duration = Duration::from_secs(60);
// The first boot of a simulator moves its data over, which has five minutes.
const BOOT_DISPATCH_TIMEOUT: Duration = Duration::from_secs(6 * 60);
const MAX_THREAD_ID_BYTES: usize = 128;
const DESKTOP_ONLY: &str = "Only a paired desktop can do that.";
const PHONE_ONLY: &str = "Only a phone can do that.";

#[derive(Debug, Clone, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum BridgeMessage {
    Command {
        dispatch_id: u64,
        device_id: String,
        command: Box<Command>,
    },
    WatchSet {
        thread_ids: Vec<String>,
    },
    Connections {
        count: usize,
        desktops: usize,
    },
    DeviceGone {
        device_id: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DispatchKind {
    Plain,
    TerminalOpen,
}

struct Dispatch {
    conn: ConnId,
    request_id: String,
    kind: DispatchKind,
    in_flight: Arc<AtomicUsize>,
}

impl Dispatch {
    fn done(self) -> Self {
        self.in_flight.fetch_sub(1, Ordering::AcqRel);
        self
    }
}

#[derive(Default)]
pub struct Bridge {
    channel: Mutex<Option<Channel<BridgeMessage>>>,
    next: AtomicU64,
    pending: Mutex<HashMap<u64, Dispatch>>,
}

impl Bridge {
    pub fn attached(&self) -> bool {
        self.channel.lock().is_ok_and(|channel| channel.is_some())
    }

    pub fn attach(&self, channel: Channel<BridgeMessage>) {
        if let Ok(mut current) = self.channel.lock() {
            *current = Some(channel);
        }
    }

    pub fn detach(&self) -> bool {
        self.channel
            .lock()
            .ok()
            .and_then(|mut channel| channel.take())
            .is_some()
    }

    pub fn send(&self, message: BridgeMessage) -> bool {
        let Ok(mut channel) = self.channel.lock() else {
            return false;
        };
        let Some(current) = channel.as_ref() else {
            return false;
        };
        if current.send(message).is_ok() {
            return true;
        }
        *channel = None;
        false
    }

    fn begin(&self, dispatch: Dispatch) -> Option<u64> {
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        dispatch.in_flight.fetch_add(1, Ordering::AcqRel);
        self.pending.lock().ok()?.insert(id, dispatch);
        Some(id)
    }

    fn finish(&self, id: u64) -> Option<Dispatch> {
        self.pending.lock().ok()?.remove(&id).map(Dispatch::done)
    }

    pub fn forget_conn(&self, conn: ConnId) {
        if let Ok(mut pending) = self.pending.lock() {
            pending.retain(|_, dispatch| {
                let keep = dispatch.conn != conn;
                if !keep {
                    dispatch.in_flight.fetch_sub(1, Ordering::AcqRel);
                }
                keep
            });
        }
    }
}

fn not_ready(session: &Session, id: String) {
    session.reply_error(
        id,
        ErrorCode::DesktopNotReady,
        "Mood Code on the computer is still loading.",
    );
}

pub async fn handle_request(session: &Session, id: String, command: Command) {
    let remote = &session.remote;
    match command {
        Command::Hello { .. } => session.reply_ok(id, remote.hello_result(session.version)),
        Command::Ping => session.reply_ok(
            id,
            CommandResult::Ping {
                server_time: now_millis(),
            },
        ),
        Command::WatchThread { thread_id } => {
            if thread_id.len() > MAX_THREAD_ID_BYTES {
                return session.reply_error(
                    id,
                    ErrorCode::BadRequest,
                    "That thread id is too long.",
                );
            }
            match remote.0.hub.watch(session.conn, &thread_id) {
                None => session.reply_error(
                    id,
                    ErrorCode::BadRequest,
                    format!("A phone can watch at most {MAX_WATCHED} threads at once."),
                ),
                Some(changed) => {
                    if changed {
                        remote.send_watch_set();
                    }
                    session.reply_ok(id, CommandResult::WatchThread);
                }
            }
        }
        Command::UnwatchThread { thread_id } => {
            if remote.0.hub.unwatch(session.conn, &thread_id) {
                remote.send_watch_set();
            }
            session.reply_ok(id, CommandResult::UnwatchThread);
        }
        Command::TerminalInput { terminal_id, data } => {
            if let Some((relayed, target)) = relayed(session, &terminal_id) {
                let command = Command::TerminalInput {
                    terminal_id: target.terminal_id.clone(),
                    data,
                };
                return forward_relayed(session, id, relayed, target, command).await;
            }
            let Some(terminal) = live_terminal(session, &id, &terminal_id) else {
                return;
            };
            remote
                .0
                .mirror
                .subscribe(&remote.0.hub, session.conn, terminal);
            match terminals(remote) {
                Some(terminals) if terminals.write(terminal, data).await.is_ok() => {
                    session.reply_ok(id, CommandResult::TerminalInput);
                }
                _ => gone(session, id),
            }
        }
        Command::TerminalResize {
            terminal_id,
            cols,
            rows,
        } => {
            if let Some((relayed, target)) = relayed(session, &terminal_id) {
                let command = Command::TerminalResize {
                    terminal_id: target.terminal_id.clone(),
                    cols,
                    rows,
                };
                return forward_relayed(session, id, relayed, target, command).await;
            }
            let Some(terminal) = live_terminal(session, &id, &terminal_id) else {
                return;
            };
            remote
                .0
                .mirror
                .subscribe(&remote.0.hub, session.conn, terminal);
            match terminals(remote).map(|terminals| terminals.resize_to(terminal, cols, rows)) {
                Some(Ok(())) => session.reply_ok(id, CommandResult::TerminalResize),
                _ => gone(session, id),
            }
        }
        Command::Unknown => session.reply_error(
            id,
            ErrorCode::UnknownCommand,
            "This computer does not know that command; update Mood Code.",
        ),
        command if command.is_desktop_only() && !session.desktop => {
            session.reply_error(id, ErrorCode::BadRequest, DESKTOP_ONLY);
        }
        Command::TerminalClose { terminal_id } => match relayed(session, &terminal_id) {
            Some((relayed, target)) => {
                let command = Command::TerminalClose {
                    terminal_id: target.terminal_id.clone(),
                };
                forward_relayed(session, id, relayed, target, command).await;
            }
            None => dispatch(session, id, Command::TerminalClose { terminal_id }),
        },
        Command::WatchSimulator {
            device_id,
            max_side,
        } => watch_simulator(session, id, device_id, max_side),
        Command::UnwatchSimulator => {
            remote.0.simulators.unwatch(session.conn);
            session.reply_ok(id, CommandResult::UnwatchSimulator);
        }
        Command::SendSimulatorInput { device_id, input } => {
            match remote.0.simulators.input(session.conn, &device_id, input) {
                Ok(work) => {
                    let answer = session.later(id);
                    tokio::spawn(async move {
                        answer.send(work.await.map(|()| CommandResult::SendSimulatorInput));
                    });
                }
                Err((code, message)) => session.reply_error(id, code, message),
            }
        }
        Command::RegisterPush { token, events } => {
            if session.desktop {
                return session.reply_error(id, ErrorCode::BadRequest, PHONE_ONLY);
            }
            if !push::is_token(&token) {
                let message = "That is not an Expo push token.";
                return session.reply_error(id, ErrorCode::BadRequest, message);
            }
            let (saving, device_id) = (remote.clone(), session.device_id.clone());
            match blocking(move || saving.register_push(&device_id, token, events)).await {
                Ok(events) => session.reply_ok(id, CommandResult::RegisterPush { events }),
                Err(error) => session.reply_error(id, ErrorCode::Internal, error.to_string()),
            }
        }
        Command::UnregisterPush => {
            let (saving, device_id) = (remote.clone(), session.device_id.clone());
            match blocking(move || saving.0.push.forget(&device_id)).await {
                Ok(()) => session.reply_ok(id, CommandResult::UnregisterPush),
                Err(error) => session.reply_error(id, ErrorCode::Internal, error.to_string()),
            }
        }
        Command::GetPush => {
            let events = remote.0.push.registration(&session.device_id);
            session.reply_ok(
                id,
                CommandResult::GetPush {
                    registered: events.is_some(),
                    events: events.unwrap_or_default(),
                },
            );
        }
        Command::OpenPush { id: pushed } => match remote.0.push.target(&session.device_id, &pushed)
        {
            Some(target) => session.reply_ok(id, CommandResult::OpenPush { target }),
            None => {
                let message = "That notification is too old.";
                session.reply_error(id, ErrorCode::NotFound, message);
            }
        },
        Command::SetAppActive { active } => {
            if session.desktop {
                return session.reply_error(id, ErrorCode::BadRequest, PHONE_ONLY);
            }
            remote.0.hub.set_away(session.conn, !active);
            session.reply_ok(id, CommandResult::SetAppActive);
        }
        Command::DesktopFolderList { path } => list_folders(session, id, path).await,
        Command::DesktopLoad => match blocking(|| Ok(crate::system::load::read())).await {
            Ok(load) => session.reply_ok(
                id,
                CommandResult::DesktopLoad {
                    cpus: load.cpus,
                    load: load.load,
                    free_memory: load.free_memory,
                    total_memory: load.total_memory,
                },
            ),
            Err(error) => session.reply_error(id, ErrorCode::Internal, error.to_string()),
        },
        Command::AppUpdate => update(session, id).await,
        Command::DesktopUnpair => match session.remote.forget_device(&session.device_id) {
            Ok(()) => {
                // Queued before the close, so the client hears that it went through.
                session.reply_ok(id, CommandResult::DesktopUnpair);
                session.remote.disconnect_device(&session.device_id);
            }
            Err(error) => session.reply_error(id, ErrorCode::Internal, error.to_string()),
        },
        command => dispatch(session, id, command),
    }
}

fn relayed(session: &Session, terminal_id: &str) -> Option<(u32, RelayTarget)> {
    let id = terminal_id
        .parse::<u32>()
        .ok()
        .filter(|id| *id >= FIRST_RELAYED)?;
    session
        .remote
        .0
        .relays
        .target(id)
        .map(|target| (id, target))
}

// A phone's keys and size for a shell on an environment go there with that machine's terminal id; its output
// comes back through `Remote::relay_output`.
async fn forward_relayed(
    session: &Session,
    id: String,
    relayed: u32,
    target: RelayTarget,
    command: Command,
) {
    let remote = &session.remote;
    remote
        .0
        .mirror
        .subscribe(&remote.0.hub, session.conn, relayed);
    let Some(app) = remote.0.app.get() else {
        return not_ready(session, id);
    };
    let environments = app.state::<Environments>().inner().clone();
    let outcome = environments.request(&target.environment_id, command).await;
    session.reply(id, outcome);
}

fn watch_simulator(session: &Session, id: String, device_id: String, max_side: Option<u32>) {
    let side = match SimulatorWatches::side(max_side) {
        Ok(side) => side,
        Err((code, message)) => return session.reply_error(id, code, message),
    };
    let remote = session.remote.clone();
    let conn = session.conn;
    let turn = remote.0.simulators.begin(conn);
    let answer = session.later(id);
    tokio::spawn(async move {
        let watched = async {
            let screen = SimulatorWatches::open(&device_id).await?;
            let gone = || {
                (
                    ErrorCode::InvalidState,
                    "That device is not connected.".to_owned(),
                )
            };
            let pictures = remote.0.hub.pictures(conn).ok_or_else(gone)?;
            let data_dir = remote.data_dir().map_err(|_| gone())?;
            remote
                .0
                .simulators
                .watch((conn, turn), screen, side, data_dir, pictures)?;
            Ok(CommandResult::WatchSimulator)
        };
        answer.send(watched.await);
    });
}

async fn list_folders(session: &Session, id: String, path: String) {
    let Some(home) = crate::providers::accounts::home() else {
        return session.reply_error(id, ErrorCode::NotFound, "This computer has no home folder.");
    };
    match blocking(move || Ok(files::folders(&home, &path))).await {
        Ok(Ok(result)) => session.reply_ok(id, result),
        Ok(Err(error)) => session.reply(id, Outcome::Error { error }),
        Err(error) => session.reply_error(id, ErrorCode::Internal, error.to_string()),
    }
}

async fn update(session: &Session, id: String) {
    let Some(app) = session.remote.0.app.get().cloned() else {
        return not_ready(session, id);
    };
    match crate::app::updates::update_in_background(app).await {
        Ok(version) => session.reply_ok(id, CommandResult::AppUpdate { version }),
        Err(error) => session.reply_error(id, ErrorCode::InvalidState, error.to_string()),
    }
}

fn terminals(remote: &Remote) -> Option<tauri::State<'_, Terminals>> {
    remote.0.app.get().map(|app| app.state::<Terminals>())
}

fn gone(session: &Session, id: String) {
    session.reply_error(
        id,
        ErrorCode::NotFound,
        "That terminal is no longer running.",
    );
}

// Typing into or resizing a terminal also attaches the phone to its output, so it can join one the desktop opened.
fn live_terminal(session: &Session, id: &str, terminal_id: &str) -> Option<u32> {
    let terminal = terminal_id.parse::<u32>().ok().filter(|terminal| {
        terminals(&session.remote).is_some_and(|terminals| terminals.is_open(*terminal))
    });
    if terminal.is_none() {
        gone(session, id.to_owned());
    }
    terminal
}

fn dispatch(session: &Session, id: String, command: Command) {
    let remote = &session.remote;
    let bridge = &remote.0.bridge;
    if !bridge.attached() {
        return not_ready(session, id);
    }
    let kind = match command {
        Command::TerminalOpen { .. } | Command::DesktopTerminalOpen { .. } => {
            DispatchKind::TerminalOpen
        }
        _ => DispatchKind::Plain,
    };
    let timeout = match command {
        Command::GitGenerateMessage { .. }
        | Command::GitCommit { .. }
        | Command::GitPush { .. }
        | Command::MergeWorktree { .. } => GIT_DISPATCH_TIMEOUT,
        Command::SetThreadChoice { .. }
        | Command::ForkThread { .. }
        | Command::RewindThread { .. }
        | Command::GetChanges { .. }
        | Command::GetChangePatch { .. }
        | Command::GetJob { .. }
        | Command::GetJobChanges { .. }
        | Command::GetJobChangePatch { .. }
        | Command::PreviewJob { .. }
        | Command::ActOnJob { .. }
        | Command::PreviewJobsMerge { .. }
        | Command::MergeJobs { .. }
        | Command::UndoJobsMerge { .. }
        | Command::GetIssueSources
        | Command::ListIssues { .. }
        | Command::ListIssueLabels { .. }
        | Command::GetIssue { .. }
        | Command::AddJobsFromIssues { .. }
        | Command::GetAutomation { .. }
        | Command::NewAutomationDraft { .. }
        | Command::ReviewAutomation { .. }
        | Command::CreateAutomation { .. }
        | Command::SaveAutomation { .. }
        | Command::TestAutomation { .. }
        | Command::AnswerAutomationProposal { .. }
        | Command::ListFolders { .. }
        | Command::AddProject { .. }
        | Command::ListWorktrees { .. }
        | Command::PreviewWorktreeRemoval { .. }
        | Command::RemoveWorktree { .. }
        | Command::PreviewWorktreeMerge { .. }
        | Command::MergeIntoParent { .. }
        | Command::BringBackWorktree { .. }
        | Command::SearchThreads { .. }
        | Command::SearchInFiles { .. }
        | Command::SearchSessions { .. }
        | Command::GetSession { .. }
        | Command::ImportSession { .. }
        | Command::ListSimulators
        | Command::ShutDownSimulator { .. } => SLOW_DISPATCH_TIMEOUT,
        Command::OpenSimulator { .. } => BOOT_DISPATCH_TIMEOUT,
        _ => DISPATCH_TIMEOUT,
    };
    let Some(dispatch_id) = bridge.begin(Dispatch {
        conn: session.conn,
        request_id: id.clone(),
        kind,
        in_flight: Arc::clone(&session.in_flight),
    }) else {
        return not_ready(session, id);
    };
    let message = BridgeMessage::Command {
        dispatch_id,
        device_id: session.device_id.clone(),
        command: Box::new(command),
    };
    if !bridge.send(message) {
        bridge.finish(dispatch_id);
        remote
            .0
            .hub
            .broadcast(&Event::DesktopStatus { ready: false });
        return not_ready(session, id);
    }
    let remote = remote.clone();
    tokio::spawn(async move {
        tokio::time::sleep(timeout).await;
        if let Some(dispatch) = remote.0.bridge.finish(dispatch_id) {
            let outcome = Outcome::Error {
                error: mood_protocol::ProtocolError::new(
                    ErrorCode::Timeout,
                    "The computer did not answer in time.",
                ),
            };
            remote.0.hub.send(
                dispatch.conn,
                mood_protocol::Envelope::reply(dispatch.request_id, outcome),
            );
        }
    });
}

pub fn reply(remote: &Remote, dispatch_id: u64, outcome: Outcome) {
    let Some(dispatch) = remote.0.bridge.finish(dispatch_id) else {
        return;
    };
    if dispatch.kind == DispatchKind::TerminalOpen
        && let Outcome::Ok { result } = &outcome
        && let CommandResult::TerminalOpen { terminal_id }
        | CommandResult::DesktopTerminalOpen { terminal_id } = result.as_ref()
        && let Ok(terminal) = terminal_id.parse::<u32>()
    {
        remote
            .0
            .mirror
            .subscribe(&remote.0.hub, dispatch.conn, terminal);
    }
    let is_piece = matches!(&outcome, Outcome::Ok { result }
        if matches!(result.as_ref(), CommandResult::FilePiece { .. }));
    let envelope = mood_protocol::Envelope::reply(dispatch.request_id, outcome);
    if is_piece {
        remote.0.hub.send_later(dispatch.conn, envelope);
    } else {
        remote.0.hub.send(dispatch.conn, envelope);
    }
}

// An event that would be broadcast, but is about a thread only its watchers have.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WatcherEvent {
    thread_id: String,
    event: Event,
}

pub fn publish(remote: &Remote, events: Vec<Event>, for_watchers: Vec<WatcherEvent>) {
    let hub = &remote.0.hub;
    for event in events {
        match &event {
            Event::ChatItemAppended { thread_id, .. }
            | Event::ChatItemUpdated { thread_id, .. }
            | Event::ChatItemStreaming { thread_id, .. }
            | Event::TranscriptReset { thread_id, .. }
            | Event::QueueChanged { thread_id, .. }
            | Event::ThreadChoiceChanged { thread_id, .. }
            | Event::SuggestedPromptsChanged { thread_id, .. }
            | Event::DesktopItems { thread_id, .. } => hub.send_to_watchers(thread_id, &event),
            Event::TerminalOutput { .. }
            | Event::TerminalExited { .. }
            | Event::DeviceRevoked { .. }
            | Event::SimulatorPicture { .. }
            | Event::SimulatorUnchanged { .. }
            | Event::SimulatorWatchEnded { .. }
            | Event::Unknown => {}
            _ => hub.broadcast(&event),
        }
    }
    for WatcherEvent { thread_id, event } in &for_watchers {
        hub.send_to_watchers(thread_id, event);
    }
}

pub fn capabilities() -> Vec<String> {
    [
        capability::THREADS,
        capability::TERMINAL,
        capability::FILES,
        capability::QUESTIONS,
        capability::DESKTOP,
        capability::NEW_THREAD,
        capability::PROMPT_IMAGES,
        capability::ARCHIVE,
        capability::RUNS_ON,
        capability::UNREAD,
        capability::SERVER_SETTINGS,
        capability::USAGE,
        capability::WORKTREE,
        capability::PULL_REQUESTS,
        capability::GIT,
        capability::INBOX,
        capability::SCHEDULES,
        capability::COMPOSER,
        capability::THREAD_CHOICE,
        capability::TURN_CHANGES,
        capability::REVIEW_NOTES,
        capability::THREAD_ACTIONS,
        capability::BOTS,
        capability::JOBS,
        capability::ISSUES,
        capability::AUTOMATIONS,
        capability::PROJECTS,
        capability::WORKTREES,
        capability::SEARCH,
        capability::SESSIONS,
        capability::SIMULATORS,
        capability::AGENT_SETTINGS,
        capability::PUSH,
        capability::FILE_PIECES,
    ]
    .into_iter()
    .map(String::from)
    .collect()
}
