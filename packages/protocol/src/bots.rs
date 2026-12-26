use serde::{Deserialize, Serialize};

use crate::schedules::ScheduleRunStatus;
use crate::settings::AccessLevel;
use crate::views::{ApprovalView, QuestionView};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum FaceCharacter {
    Calm,
    Cheery,
    Sleepy,
    Curious,
    Grumpy,
    Startled,
    Focused,
    Shy,
    Sly,
    Proud,
    Frazzled,
    Cool,
    Dreamy,
    Chatty,
    Picky,
    Winky,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum FaceColor {
    Red,
    Orange,
    Yellow,
    Green,
    Cyan,
    Blue,
    Purple,
    Gray,
}

// `drawn` is drawn from `@mood-code/protocol/faces`. `pictureId` changes with the picture, which `getBotPicture` returns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum BotFaceView {
    Drawn {
        character: FaceCharacter,
        color: FaceColor,
    },
    Picture {
        picture_id: String,
    },
}

// `snoozed` is a paused bot with nothing going on.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum BotRing {
    NeedsYou,
    Working,
    Snoozed,
    Idle,
}

// One row of the rail, in the rail's order. `activityAt` is null for a bot nobody has used. The bot still works without
// its folder (no soul, memory or skills) or without its agent (another account answers), so a client only says so.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BotView {
    pub id: String,
    pub handle: String,
    pub name: String,
    pub face: BotFaceView,
    pub paused: bool,
    pub muted: bool,
    pub unread: bool,
    pub ring: BotRing,
    pub activity: String,
    #[serde(default)]
    pub activity_at: Option<u64>,
    pub needs_you: u32,
    pub workers_running: u32,
    pub new_suggestions: u32,
    pub folder_gone: bool,
    pub agent_missing: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum BotSource {
    Chat,
    Github,
    Slack,
    Linear,
    Trigger,
}

// Which bot a thread belongs to. A chat and a look are in `listBotThreads`, not in `listThreads`; a worker is a thread
// of its project like any other. `requester` null: the worker works for the owner.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "role",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ThreadBotView {
    Chat {
        bot_id: String,
        is_home: bool,
        // The issue, pull request or repository a GitHub request's chat is about.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        link: Option<String>,
    },
    Look {
        bot_id: String,
    },
    Worker {
        bot_id: String,
        source: BotSource,
        #[serde(default)]
        requester: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum BotAsker {
    Owner,
    OwnEvent,
    Asker,
}

// Who a prompt works for when that is not what the owner typed. `text` is the person's own words, to show instead of
// the prompt around them. `asker` null with a `requester`: not on the bot's Who can ask list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct PromptRequestView {
    pub source: BotSource,
    #[serde(default)]
    pub requester: Option<String>,
    #[serde(default)]
    pub trigger: Option<String>,
    #[serde(default)]
    pub reference: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub asker: Option<BotAsker>,
    pub access: AccessLevel,
}

// A thread of the bot that waits for an answer: `answerApproval` and `answerQuestion` take its id. `request` is null
// when the owner asked for the work; `access` is what the turn runs with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BotWaitingView {
    pub thread_id: String,
    pub title: String,
    #[serde(default)]
    pub request: Option<PromptRequestView>,
    pub access: AccessLevel,
    pub approvals: Vec<ApprovalView>,
    pub questions: Vec<QuestionView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BotSuggestionView {
    pub id: String,
    pub title: String,
    pub why: String,
    #[serde(default)]
    pub link: Option<String>,
    pub at: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum BotLookStatus {
    Running,
    Done,
    Skipped,
    Failed,
    Stopped,
}

// `outcome` says what came of it and what it cost, without the time. `threadId` is null for a skipped look and once
// its thread is gone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BotLookView {
    pub at: u64,
    pub status: BotLookStatus,
    pub outcome: String,
    #[serde(default)]
    pub thread_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum BotBoardColumn {
    NeedsYou,
    Working,
    Waiting,
    Planned,
    Done,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BotCommentView {
    pub by_owner: bool,
    pub text: String,
    pub at: u64,
}

// `askedBy` is who other than the owner asked for it: handing it over keeps their access. `canHandOver` is false for a
// closed item and while its worker works.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BotItemView {
    pub id: String,
    pub column: BotBoardColumn,
    pub title: String,
    pub note: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub note_truncated: bool,
    #[serde(default)]
    pub link: Option<String>,
    #[serde(default)]
    pub asked_by: Option<String>,
    #[serde(default)]
    pub thread_id: Option<String>,
    pub stale: bool,
    pub can_hand_over: bool,
    // The latest ones, oldest first; `commentCount` counts them all.
    pub comments: Vec<BotCommentView>,
    pub comment_count: u32,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum BotChannelState {
    Off,
    Paused,
    Listening,
    SignedOut,
    RateLimited,
    Error,
}

// The chat is always on, so only the channels that can be off are listed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BotChannelView {
    pub source: BotSource,
    pub state: BotChannelState,
    pub repos: Vec<String>,
    #[serde(default)]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum BotTriggerKind {
    Schedule,
    Github,
    Linear,
    Slack,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum BotWorkPlace {
    Chat,
    // A new worktree of the project.
    Worktree { project_name: String },
    // The project's own folder.
    Checkout { project_name: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BotTriggerRunView {
    pub at: u64,
    pub status: ScheduleRunStatus,
    #[serde(default)]
    pub thread_id: Option<String>,
}

// `when` and `prompt` are texts to show. `access` is the most a run gets, with the bot's own limit applied; events of
// other people get `accessOthers` of the bot at most. `proposedBy`: someone else asked for it, and it never fires before
// `answerBotTrigger`; such a trigger's `prompt` is whole, and its `fingerprint` names this version of it. `nextRunAt` is null for a GitHub trigger and for one that does not fire now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BotTriggerView {
    pub id: String,
    pub name: String,
    pub kind: BotTriggerKind,
    pub when: String,
    pub prompt: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub prompt_truncated: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub fingerprint: Option<String>,
    pub works_in: BotWorkPlace,
    // The `owner/name` that gets a draft pull request after a run that changed files.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub pull_requests_in: Option<String>,
    pub access: AccessLevel,
    pub enabled: bool,
    #[serde(default)]
    pub proposed_by: Option<String>,
    #[serde(default)]
    pub next_run_at: Option<u64>,
    #[serde(default)]
    pub last_run: Option<BotTriggerRunView>,
}

// What the bot's own page adds to its `BotView` and its threads. `board` is in the desktop's order, column by column.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct BotHomeView {
    pub bot_id: String,
    #[serde(default)]
    pub purpose: Option<String>,
    pub agent: String,
    #[serde(default)]
    pub model: Option<String>,
    pub access_owner: AccessLevel,
    pub access_others: AccessLevel,
    pub projects: Vec<String>,
    pub waiting: Vec<BotWaitingView>,
    pub suggestions: Vec<BotSuggestionView>,
    // Null while Look around is off.
    #[serde(default)]
    pub looks_every_hours: Option<u32>,
    #[serde(default)]
    pub last_look: Option<BotLookView>,
    pub board: Vec<BotItemView>,
    // Older closed items that `board` leaves out.
    pub done_omitted: u32,
    pub channels: Vec<BotChannelView>,
    pub triggers: Vec<BotTriggerView>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum BotChatKind {
    Home,
    New,
}
