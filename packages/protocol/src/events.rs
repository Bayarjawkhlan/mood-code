use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::bots::BotView;
use crate::commands::DesktopPending;
use crate::composer::{QueuedPromptView, ThreadChoice};
use crate::errors::ProtocolError;
use crate::inbox::InboxView;
use crate::jobs::{JobBoardState, JobCard};
use crate::schedules::ScheduleView;
use crate::settings::ServerSettingsView;
use crate::simulators::SimulatorWatchEnd;
use crate::views::{ApprovalView, ChatItemView, ProjectView, QuestionView, ThreadSummary};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum TurnStatus {
    Done,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    ThreadCreated {
        thread: Box<ThreadSummary>,
    },
    ThreadUpdated {
        thread: Box<ThreadSummary>,
    },
    ThreadRemoved {
        thread_id: String,
    },
    ChatItemAppended {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        sub_thread_id: Option<String>,
        item: ChatItemView,
    },
    ChatItemUpdated {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        sub_thread_id: Option<String>,
        item: ChatItemView,
    },
    ChatItemStreaming {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        sub_thread_id: Option<String>,
        item_id: String,
        append: String,
    },
    TranscriptReset {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        sub_thread_id: Option<String>,
        epoch: String,
    },
    PermissionRequested {
        thread_id: String,
        approval: ApprovalView,
    },
    PermissionResolved {
        thread_id: String,
        request_id: String,
    },
    QuestionRequested {
        thread_id: String,
        question: QuestionView,
    },
    QuestionResolved {
        thread_id: String,
        request_id: String,
    },
    TurnEnded {
        thread_id: String,
        status: TurnStatus,
        #[serde(default)]
        duration_ms: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        cost_usd: Option<f64>,
    },
    DesktopStatus {
        ready: bool,
    },
    Error {
        error: ProtocolError,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        thread_id: Option<String>,
    },
    TerminalOutput {
        terminal_id: String,
        data: String,
    },
    TerminalExited {
        terminal_id: String,
        #[serde(default)]
        code: Option<i32>,
    },
    DeviceRevoked {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        reason: Option<String>,
    },
    // Sent only to paired desktops. A thread without its transcript: `items` and each sub-thread's `items` are empty.
    DesktopThreadChanged {
        #[cfg_attr(feature = "ts", ts(type = "unknown"))]
        thread: Value,
    },
    DesktopThreadRemoved {
        thread_id: String,
    },
    // Sent only to desktops watching the thread. `items` are upserts in order, new ids last; `reset` means the list
    // changed some other way and the client fetches the thread again.
    DesktopItems {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        sub_thread_id: Option<String>,
        #[cfg_attr(feature = "ts", ts(type = "Array<unknown>"))]
        items: Vec<Value>,
        removed: Vec<String>,
        reset: bool,
    },
    DesktopPending {
        pending: DesktopPending,
    },
    DesktopProjects {
        #[cfg_attr(feature = "ts", ts(type = "Array<unknown>"))]
        projects: Vec<Value>,
    },
    DesktopProviders {
        #[cfg_attr(feature = "ts", ts(type = "unknown"))]
        providers: Value,
    },
    // Sent when a setting in `ServerSettingsView` changes, on the desktop or from any phone.
    ServerSettingsChanged {
        settings: ServerSettingsView,
    },
    // Sent when the Inbox's groups or count change (`inbox.v1`).
    InboxChanged {
        inbox: InboxView,
    },
    // The whole list, sent when any schedule or its runs change (`schedules.v1`); a shown History fetches again.
    SchedulesChanged {
        schedules: Vec<ScheduleView>,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
        all_paused: bool,
    },
    // The whole list, sent when a project is added, removed or changed (`projects.v1`).
    ProjectsChanged {
        projects: Vec<ProjectView>,
    },
    // The whole list in the rail's order, sent when any row changes (`bots.v1`).
    BotsChanged {
        bots: Vec<BotView>,
    },
    // Sent once after a `getBotHome` when its answer is out of date. A client still showing it asks again, which arms
    // the next one.
    BotHomeChanged {
        bot_id: String,
    },
    // `cards` replace or add to the client's by id, and `removed` are deleted jobs (`jobs.v1`). `state` is the whole new
    // value, null when it did not change. A long change comes in several events.
    JobsChanged {
        cards: Vec<JobCard>,
        removed: Vec<String>,
        state: Option<Box<JobBoardState>>,
    },
    // Sent once after a `getJob` when its answer is out of date, like `botHomeChanged`.
    JobChanged {
        job_id: String,
    },
    // The next three go only to clients watching the thread, and carry the whole new value.
    QueueChanged {
        thread_id: String,
        queue: Vec<QueuedPromptView>,
    },
    ThreadChoiceChanged {
        thread_id: String,
        choice: ThreadChoice,
    },
    // The agent's own guess arrived for the turn that ended last.
    SuggestedPromptsChanged {
        thread_id: String,
        prompts: Vec<String>,
    },
    // Paths relative to the project root, at most a few hundred per event; a client refreshes what it shows of them.
    FilesChanged {
        project_id: String,
        paths: Vec<String>,
    },
    // The next three go only to the client that watches the device (`simulators.v1`). `picture` is a JPEG in base64, never
    // equal to the one before; `at` is when it was taken.
    SimulatorPicture {
        device_id: String,
        at: u64,
        width: u32,
        height: u32,
        picture: String,
    },
    // The screen still looked like the last picture at `at`. Without this or a picture for 5 seconds, the picture is old.
    SimulatorUnchanged {
        device_id: String,
        at: u64,
    },
    SimulatorWatchEnded {
        device_id: String,
        reason: SimulatorWatchEnd,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        message: Option<String>,
    },
    // Clients ignore events from a newer desktop instead of failing the whole frame.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

impl Event {
    // No wildcard: a new event must be classed here before it compiles, so it never reaches a phone by accident.
    pub fn is_desktop_only(&self) -> bool {
        match self {
            Self::DesktopThreadChanged { .. }
            | Self::DesktopThreadRemoved { .. }
            | Self::DesktopItems { .. }
            | Self::DesktopPending { .. }
            | Self::DesktopProjects { .. }
            | Self::DesktopProviders { .. }
            | Self::FilesChanged { .. } => true,
            Self::ThreadCreated { .. }
            | Self::ThreadUpdated { .. }
            | Self::ThreadRemoved { .. }
            | Self::ChatItemAppended { .. }
            | Self::ChatItemUpdated { .. }
            | Self::ChatItemStreaming { .. }
            | Self::TranscriptReset { .. }
            | Self::PermissionRequested { .. }
            | Self::PermissionResolved { .. }
            | Self::QuestionRequested { .. }
            | Self::QuestionResolved { .. }
            | Self::TurnEnded { .. }
            | Self::DesktopStatus { .. }
            | Self::Error { .. }
            | Self::TerminalOutput { .. }
            | Self::TerminalExited { .. }
            | Self::DeviceRevoked { .. }
            | Self::ServerSettingsChanged { .. }
            | Self::InboxChanged { .. }
            | Self::SchedulesChanged { .. }
            | Self::ProjectsChanged { .. }
            | Self::BotsChanged { .. }
            | Self::BotHomeChanged { .. }
            | Self::JobsChanged { .. }
            | Self::JobChanged { .. }
            | Self::QueueChanged { .. }
            | Self::ThreadChoiceChanged { .. }
            | Self::SuggestedPromptsChanged { .. }
            | Self::SimulatorPicture { .. }
            | Self::SimulatorUnchanged { .. }
            | Self::SimulatorWatchEnded { .. }
            | Self::Unknown => false,
        }
    }

    pub fn thread_id(&self) -> Option<&str> {
        match self {
            Self::ThreadCreated { thread } | Self::ThreadUpdated { thread } => Some(&thread.id),
            Self::ThreadRemoved { thread_id }
            | Self::ChatItemAppended { thread_id, .. }
            | Self::ChatItemUpdated { thread_id, .. }
            | Self::ChatItemStreaming { thread_id, .. }
            | Self::TranscriptReset { thread_id, .. }
            | Self::PermissionRequested { thread_id, .. }
            | Self::PermissionResolved { thread_id, .. }
            | Self::QuestionRequested { thread_id, .. }
            | Self::QuestionResolved { thread_id, .. }
            | Self::TurnEnded { thread_id, .. }
            | Self::QueueChanged { thread_id, .. }
            | Self::ThreadChoiceChanged { thread_id, .. }
            | Self::SuggestedPromptsChanged { thread_id, .. }
            | Self::DesktopItems { thread_id, .. }
            | Self::DesktopThreadRemoved { thread_id } => Some(thread_id),
            Self::DesktopPending { pending } => Some(&pending.thread_id),
            Self::Error { thread_id, .. } => thread_id.as_deref(),
            Self::DesktopStatus { .. }
            | Self::TerminalOutput { .. }
            | Self::TerminalExited { .. }
            | Self::DeviceRevoked { .. }
            | Self::DesktopThreadChanged { .. }
            | Self::DesktopProjects { .. }
            | Self::DesktopProviders { .. }
            | Self::FilesChanged { .. }
            | Self::ServerSettingsChanged { .. }
            | Self::InboxChanged { .. }
            | Self::SchedulesChanged { .. }
            | Self::ProjectsChanged { .. }
            | Self::BotsChanged { .. }
            | Self::BotHomeChanged { .. }
            | Self::JobsChanged { .. }
            | Self::JobChanged { .. }
            | Self::SimulatorPicture { .. }
            | Self::SimulatorUnchanged { .. }
            | Self::SimulatorWatchEnded { .. }
            | Self::Unknown => None,
        }
    }
}
