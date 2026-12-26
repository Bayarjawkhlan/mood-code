use serde::{Deserialize, Serialize};

use crate::bots::BotTriggerView;
use crate::schedules::ScheduleView;
use crate::settings::AccessLevel;
use crate::views::ModelPick;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationWorkspace {
    None,
    Checkout,
    Worktree,
}

// Times are in the desktop's time zone. `minutes` is 5 to 1440, `weekdays` 0 (Sunday) to 6, `cron` has five parts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AutomationRepeat {
    Minutes {
        every: u32,
    },
    Hourly {
        minute: u32,
    },
    Daily {
        hour: u32,
        minute: u32,
    },
    Weekdays {
        hour: u32,
        minute: u32,
    },
    Weekly {
        weekdays: Vec<u32>,
        hour: u32,
        minute: u32,
    },
    Monthly {
        day: u32,
        hour: u32,
        minute: u32,
    },
    Custom {
        cron: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationGithubEvent {
    CiFailed,
    CiPassed,
    PullRequestOpened,
    PullRequestReady,
    PullRequestMerged,
    PullRequestClosed,
    ReviewRequested,
    IssueOpened,
    IssueLabeled,
    ReleasePublished,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationFilterField {
    Author,
    Title,
    BaseBranch,
    HeadBranch,
    Label,
    Draft,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationFilterOp {
    Is,
    IsNot,
    Contains,
    StartsWith,
}

// All filters of a trigger must match. `draft` takes the value `true` or `false` with `is`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationFilter {
    pub field: AutomationFilterField,
    pub op: AutomationFilterOp,
    pub value: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationOutcome {
    Finished,
    Succeeded,
    Failed,
}

// `repos` are `owner/name`. A web call needs a token that only the desktop can make.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AutomationWhen {
    Schedule {
        repeat: AutomationRepeat,
    },
    Once {
        at: u64,
    },
    Github {
        event: AutomationGithubEvent,
        repos: Vec<String>,
        filters: Vec<AutomationFilter>,
    },
    WebCall,
    After {
        schedule_id: String,
        outcome: AutomationOutcome,
    },
}

// Send the `id` back when a trigger is edited, so that one that did not change keeps its place in time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationTrigger {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub id: Option<String>,
    pub when: AutomationWhen,
}

// `folder` is one that is no project on the desktop. It can be sent back, but not picked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AutomationPlace {
    NoFolder,
    Project { project_id: String },
    Folder { path: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AutomationMissed {
    Run,
    Within { hours: u32 },
    Skip,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationOverlap {
    Skip,
    Wait,
    Parallel,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationSession {
    Fresh,
    Continue,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationIfAsked {
    Wait,
    Refuse,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationTell {
    Every,
    Problems,
    Never,
}

// What the editor holds. `workspace` is `none` exactly when `place` is `noFolder`. `runsOn` is an environment, null this
// computer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationDraft {
    pub name: String,
    pub description: String,
    pub instructions: String,
    pub place: AutomationPlace,
    pub workspace: AutomationWorkspace,
    pub runs_on: Option<String>,
    pub choice: ModelPick,
    pub access: AccessLevel,
    pub triggers: Vec<AutomationTrigger>,
    pub missed: AutomationMissed,
    pub overlap: AutomationOverlap,
    pub retries: u32,
    pub time_limit_minutes: Option<u32>,
    pub session: AutomationSession,
    pub if_asked: AutomationIfAsked,
    pub tell: AutomationTell,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationDiffKind {
    Same,
    Added,
    Removed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationDiffLine {
    pub kind: AutomationDiffKind,
    pub text: String,
}

// New instructions the agent wrote after a run, as a diff against the ones it has.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationImprovement {
    pub lines: Vec<AutomationDiffLine>,
    pub fingerprint: String,
}

// `version` names what `draft` was read from; a save sends it back. `hasCheck`: a command on the desktop runs before the
// agent. `allowedRules` counts what its runs may always do. Neither is sent: they hold commands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationDetail {
    pub schedule: ScheduleView,
    pub draft: AutomationDraft,
    pub version: String,
    pub sentence: String,
    pub next_times: Vec<u64>,
    pub completed: bool,
    pub problem: Option<String>,
    pub has_check: bool,
    pub allowed_rules: u32,
    // Set when a web call starts it.
    pub web_call_token: Option<bool>,
    // The environment it should run on is gone, so it runs on the desktop.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub environment_gone: bool,
    pub suggests_improvements: bool,
    pub improvement: Option<AutomationImprovement>,
    // What to ask before `deleteAutomation`.
    pub delete_text: String,
}

// What the desktop says about a draft that is not saved. `problem` keeps it from being saved. `losesRules` counts what
// was always allowed and goes with the save, because it was for another folder, agent or access level. `repos` are the
// GitHub repositories of its project, to offer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationReview {
    pub problem: Option<String>,
    pub sentence: String,
    pub next_times: Vec<u64>,
    pub loses_rules: u32,
    pub repos: Vec<String>,
}

// `check` is a command the template runs on the desktop before the agent; show it whole.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationTemplateView {
    pub id: String,
    pub group: String,
    pub group_label: String,
    pub name: String,
    pub description: String,
    pub when: String,
    pub works_in: String,
    pub needs_project: bool,
    pub check: Option<String>,
    pub plugin: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationProposalAction {
    Create,
    Update,
    Delete,
    Run,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AutomationProposalStatus {
    Asking,
    Allowed,
    Declined,
    Expired,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationProposalRef {
    pub id: String,
    pub status: AutomationProposalStatus,
}

// `risky`: what can happen unwatched. `exact`: a command or instructions, to be shown letter by letter. `long`: scrolls.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationProposalDetail {
    pub label: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub risky: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub exact: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub long: bool,
}

// Whole, because a yes counts for all of it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationProposalView {
    pub id: String,
    pub action: AutomationProposalAction,
    pub status: AutomationProposalStatus,
    pub name: String,
    pub sentence: String,
    pub details: Vec<AutomationProposalDetail>,
    pub schedule_id: Option<String>,
    pub fingerprint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AutomationBotTrigger {
    pub bot_id: String,
    pub bot_name: String,
    pub trigger: BotTriggerView,
}
