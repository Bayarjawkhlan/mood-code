use serde::{Deserialize, Serialize};

use crate::changes::ReviewNoteInput;
use crate::settings::AccessLevel;
use crate::views::{ModelPick, PromptImage};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobColumn {
    Pending,
    Waiting,
    Implementing,
    Done,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobGroup {
    NeedsYou,
    Wave,
    Planned,
    Paused,
    ToReview,
    Finished,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobKind {
    Research,
    Small,
    Code,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobStage {
    Plan,
    Build,
    Check,
    Review,
    Fix,
}

// `stuck` is the stage a job that needs the user stands at. `skipped`: the project has no check command.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobStageState {
    Ahead,
    Now,
    Stuck,
    Done,
    Skipped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobStageView {
    pub stage: JobStage,
    pub label: String,
    pub state: JobStageState,
}

// Why the job stands where it does, in the desktop's words. `kind` is the desktop's own name for it, and new ones come.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobReasonView {
    pub kind: String,
    pub text: String,
    pub warn: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobTagKind {
    Report,
    Check,
    Review,
    CheckInputs,
    NotAlone,
    OnBase,
    Overlap,
    AskedBy,
    TextBy,
    AddedBy,
    MayAsk,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobTag {
    pub kind: JobTagKind,
    pub text: String,
    pub warn: bool,
}

// What the job offers now. `answer` is done in its thread, `ship` with `gitCommit` and `gitPush` on its thread,
// `queue` and `when` with `queueJob`, `pickProject` with `editJob`; the others are a `JobAct` of the same name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobActionKind {
    Answer,
    PickProject,
    Start,
    Queue,
    When,
    Unqueue,
    GoOnWithout,
    Pause,
    Stop,
    HandIn,
    StopForReview,
    AnswerPlan,
    AllowCheck,
    CheckAgain,
    TakeAsIs,
    AskChanges,
    Merge,
    LetAgentMerge,
    CancelMerge,
    Finish,
    Close,
    ThrowAway,
    Ship,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobMainAction {
    pub action: JobActionKind,
    pub label: String,
}

// `sort` orders the cards of one group: compare its numbers one after the other, lowest first, then the ids. `open`: an
// agent of the job is in a turn, even one that waits for an answer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobCard {
    pub id: String,
    pub title: String,
    pub project_id: Option<String>,
    pub column: JobColumn,
    pub group: Option<JobGroup>,
    pub wave: Option<u32>,
    pub sort: [i64; 3],
    pub kind: JobKind,
    pub kind_label: String,
    pub stages: Vec<JobStageView>,
    pub reason: Option<JobReasonView>,
    // What its agent says it does now.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub note: Option<String>,
    pub tags: Vec<JobTag>,
    pub agent: Option<String>,
    pub model: Option<String>,
    pub worked_ms: u64,
    pub cost_usd: Option<f64>,
    pub added: u64,
    pub removed: u64,
    pub sub_threads: u32,
    pub thread_id: Option<String>,
    pub open: bool,
    pub read_only: bool,
    pub main: Option<JobMainAction>,
    pub actions: Vec<JobActionKind>,
    // Somebody else, as in `JobDetail`: the job runs with their access.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub asked_by: Option<JobAsker>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobFactoryState {
    Paused,
    Empty,
    Full,
    Starting,
    Planned,
    Held,
}

// `text` says what starts next, or why nothing does. `limitMax` is the most `total` may be; `perProject` is never above
// `total`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobFactoryView {
    pub paused: bool,
    pub state: JobFactoryState,
    pub text: String,
    pub running: u32,
    pub total: u32,
    pub per_project: u32,
    pub limit_max: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobCounts {
    pub pending: u32,
    pub waiting: u32,
    pub implementing: u32,
    pub needs_you: u32,
    pub to_review: u32,
    pub finished: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobRef {
    pub job_id: String,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobLine {
    pub job_id: String,
    pub title: String,
    pub text: String,
}

// How a project's finished jobs land: `ask` leaves every merge to the user, `collect` puts them on a landing branch,
// `lowRisk` merges some by itself. Set on the desktop.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobLandMode {
    Ask,
    Collect,
    LowRisk,
}

// A landing branch with finished jobs on it. `problem` says why its merge stopped.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobLandingBranch {
    pub branch: String,
    pub base: String,
    pub jobs: u32,
    pub merging: bool,
    pub problem: Option<String>,
}

// The last merge in a project while it can be taken back. `problem` is set when the undo was cut off: undo it again or
// keep it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobMergeRecord {
    pub commit: String,
    pub target: String,
    pub at: u64,
    pub jobs: Vec<JobRef>,
    pub undoing: bool,
    pub problem: Option<String>,
}

// Only projects a job can be in: this computer's own, not those of an environment. `ready` counts the finished jobs that
// wait to be merged. `review` is the project's last choice for new jobs. `sharesFolder`: without Git the jobs work in the
// project's folder, one at a time.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobProject {
    pub project_id: String,
    pub mode: JobLandMode,
    pub mode_label: String,
    pub has_check: bool,
    pub review: bool,
    pub shares_folder: bool,
    pub ready: u32,
    pub can_merge_all: bool,
    pub merging: Option<JobRef>,
    pub landing_branches: Vec<JobLandingBranch>,
    pub last_merge: Option<JobMergeRecord>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum JobAwayNext {
    Job { job_id: String, title: String },
    LandingBranch { project_id: String, branch: String },
}

// The lists hold at most 20 jobs each; the lines count all of them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobsAway {
    pub from: u64,
    pub ready_text: String,
    pub needs_you_text: String,
    pub spent_text: String,
    pub ready: Vec<JobLine>,
    pub needs_you: Vec<JobLine>,
    pub merged: Vec<JobLine>,
    pub added: u32,
    pub next: Option<JobAwayNext>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobBoardState {
    pub factory: JobFactoryView,
    pub counts: JobCounts,
    pub projects: Vec<JobProject>,
    pub away: Option<JobsAway>,
}

// `old`: files changed or the job was handed in again after this result, so it says nothing about them.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobResultState {
    Passed,
    Failed,
    Missing,
    Old,
}

// Null while nobody has answered this point.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobPoint {
    pub id: String,
    pub text: String,
    pub agent: Option<JobPointAnswer>,
    pub reviewer: Option<JobPointAnswer>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobPointAnswer {
    pub met: bool,
    pub proof: String,
}

// Text somebody else wrote, for example an issue: show it as theirs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobQuoteView {
    pub label: String,
    pub url: Option<String>,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobAsker {
    pub name: String,
    pub access: AccessLevel,
    pub url: Option<String>,
}

// `outdated`: the last hand-in from before the work went on. `at` names it in `addJobFollowUps`, and `addedFollowUps` are
// the places in `followUps` that were made into jobs already.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobHandIn {
    pub at: u64,
    pub summary: String,
    pub follow_ups: Vec<String>,
    // Why the job is done although no file changed.
    pub no_change: Option<String>,
    pub outdated: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<u32>>", optional))]
    pub added_follow_ups: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobPlanView {
    pub at: u64,
    pub text: String,
    pub approved: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobCheckInput {
    pub path: String,
    pub text: String,
    pub detail: Option<String>,
}

// Set on `asksFor` while the check of a job someone else asked for waits for the user's yes; `allowCheck` sends `tree`
// and `at` back. `at` is when the desktop looked at the files: without Git there is no tree, and only it tells them apart.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobCheckAsk {
    pub by: String,
    pub tree: Option<String>,
    pub at: u64,
}

// `command` is the one the user confirmed on the desktop, null when the project has none. `output` is the end of a long
// one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobCheckView {
    pub state: JobResultState,
    pub command: Option<String>,
    pub at: Option<u64>,
    pub code: Option<i32>,
    pub timed_out: bool,
    pub duration_ms: u64,
    pub output: String,
    pub output_truncated: bool,
    // Files the check depends on and this job changed, so a pass says less.
    pub inputs: Vec<JobCheckInput>,
    pub asks_for: Option<JobCheckAsk>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobFinding {
    pub serious: bool,
    pub file: Option<String>,
    pub line: Option<u32>,
    pub text: String,
}

// `running`: the reviewer still reads. `threadId` is null once its thread is gone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobReviewView {
    pub state: JobResultState,
    pub running: bool,
    pub by: String,
    pub summary: String,
    pub findings: Vec<JobFinding>,
    pub thread_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobReportView {
    pub at: u64,
    pub chars: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobOverlap {
    pub file: String,
    pub jobs: Vec<JobRef>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobTimelineEntry {
    pub at: u64,
    pub text: String,
}

// Where the job came from: another job, a thread, or an issue with its link.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum JobOrigin {
    Thread { thread_id: String, title: String },
    Agent { thread_id: String, title: String },
    Job { job_id: String, title: String },
    Issue { key: String, url: String },
}

// `reasonText` is the whole reason; the card's may be shorter. `choice` null follows the project's choice for new
// threads. `hasChanges`: `getJobChanges` has something to read.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobDetail {
    pub card: JobCard,
    pub reason_text: Option<String>,
    pub description: String,
    pub description_truncated: bool,
    pub quote: Option<JobQuoteView>,
    pub image_count: u32,
    pub file_names: Vec<String>,
    pub points: Vec<JobPoint>,
    pub recipe: String,
    pub recipe_label: String,
    pub review_wanted: bool,
    pub choice: Option<ModelPick>,
    pub origin: Option<JobOrigin>,
    pub asked_by: Option<JobAsker>,
    pub text_by: Option<String>,
    pub after: Vec<JobRef>,
    pub start_at: Option<u64>,
    pub branch: Option<String>,
    pub base: Option<String>,
    pub plan: Option<JobPlanView>,
    pub hand_in: Option<JobHandIn>,
    pub report: Option<JobReportView>,
    pub has_changes: bool,
    pub check: Option<JobCheckView>,
    pub review: Option<JobReviewView>,
    // Output of the hook that kept the work from being committed or merged, or the files that conflict.
    pub problem_output: Option<String>,
    pub overlaps: Vec<JobOverlap>,
    pub timeline: Vec<JobTimelineEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobCommit {
    pub commit: String,
    pub summary: String,
    pub author: String,
    pub at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobRecipeView {
    pub id: String,
    pub label: String,
    pub hint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobKindView {
    pub kind: JobKind,
    pub label: String,
    pub hint: String,
}

// What is missing follows the desktop: the project picked last, the recipe Auto, a kind guessed from the title, the
// project's last choice about a review, and its choice for new threads.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobInput {
    pub title: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<String>", optional))]
    pub description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub project_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub recipe: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub kind: Option<JobKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub review: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub choice: Option<ModelPick>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<String>>", optional))]
    pub done_when: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<PromptImage>>", optional))]
    pub images: Vec<PromptImage>,
}

// A point with the id it has keeps the agent's answer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobPointInput {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub id: Option<String>,
    pub text: String,
}

// What is missing stays. `usualChoice` goes back to the project's choice for new threads.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobEdit {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub project_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub recipe: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub kind: Option<JobKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub review: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub choice: Option<ModelPick>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub usual_choice: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub points: Option<Vec<JobPointInput>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ListedJob {
    pub title: String,
    pub description: String,
    pub done_when: Vec<String>,
}

// `after` takes every job that is not in the group `finished`, this one left out. `at` is at most a year ahead.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum JobWhen {
    Room,
    Wave { wave: u32 },
    After { job_ids: Vec<String> },
    At { at: u64 },
}

// `ahead` counts the jobs of earlier waves that hold this one back.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobWave {
    pub wave: u32,
    pub jobs: u32,
    pub ahead: u32,
    pub new: bool,
}

// `wave` is where `room` puts the job. `wavesNeedMerge`: a wave ends only once the user has merged or closed its jobs.
// `mayAsk`: its agent may stop for an approval; `canRunOnAuto` offers `runsOnAuto` against that, never for a job somebody
// else asked for or wrote.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobWhenView {
    pub wave: u32,
    pub next_wave: Option<u32>,
    pub waves: Vec<JobWave>,
    pub waves_need_merge: bool,
    pub after: Vec<String>,
    pub start_at: Option<u64>,
    pub evening: u64,
    pub morning: u64,
    pub may_ask: bool,
    pub can_run_on_auto: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobLookAction {
    Start,
    Stop,
    TakeAsIs,
    Finish,
    ThrowAway,
    Merge,
    Delete,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobLookLine {
    pub text: String,
    pub warn: bool,
}

// What throwing the work away takes. `commits` names those that are only on `branch`, the newest first, at most 50 of
// `commitCount`. Nothing can be thrown away while one of `sharers` works in the same worktree. `ignoredAtLeast`: there
// are more ignored files than were counted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobLoss {
    pub branch: String,
    pub uncommitted: u32,
    pub ignored: u32,
    pub ignored_at_least: bool,
    pub commits: Vec<JobCommit>,
    pub commit_count: u32,
    pub sharers: Vec<String>,
}

// `commit` is where the job stands: its branch in a merge look, else the commit the results are about. It is null without
// Git and while files it changed are in no commit.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobProof {
    pub commit: Option<String>,
    pub check: JobResultState,
    pub check_text: String,
    pub review: JobResultState,
    pub review_text: String,
    pub files: u32,
    pub added: u64,
    pub removed: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum JobLookFacts {
    // With `askedBy` the job starts for them, with at most `access`. `canStartAsMine` offers `startAsMine`.
    Start {
        can_start: bool,
        can_start_as_mine: bool,
        asked_by: Option<JobAsker>,
        text_by: Option<String>,
    },
    // `loss` null: it has no worktree of its own, so there is nothing to throw away. The two texts say what the choices
    // `worktree` and `worktreeAndBranch` take; one is null when that is not offered.
    Stop {
        loss: Option<JobLoss>,
        worktree_text: Option<String>,
        branch_text: Option<String>,
    },
    TakeAsIs {
        proof: JobProof,
    },
    // `merged` false with commits in `loss`: they stay on their branch only. `deleteWorkText` says what `deleteWork`
    // takes, null when that is not offered.
    Finish {
        proof: JobProof,
        merged: bool,
        loss: Option<JobLoss>,
        delete_work_text: Option<String>,
    },
    ThrowAway {
        loss: Option<JobLoss>,
        can_throw_away: bool,
    },
    // `asIs`: nothing vouches for this work, and merging it is the user's decision alone. `canLetAgentMerge` offers
    // `letAgentMerge` for a conflict. `behind` counts commits of the target that are taken in and checked first.
    Merge {
        proof: JobProof,
        target: String,
        target_commit: Option<String>,
        as_is: bool,
        can_merge: bool,
        can_let_agent_merge: bool,
        commits: u32,
        behind: u32,
        uncommitted: u32,
        conflicts: Vec<String>,
    },
    Delete {
        report_chars: Option<u32>,
        waiting: Vec<JobRef>,
    },
}

// The desktop's question before an action, with its own words. Show every line, and send `id` with the action: it goes
// through only while nothing of what the look says has changed. A look is good for 15 minutes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobLook {
    pub id: String,
    pub job_id: String,
    pub title: String,
    pub lines: Vec<JobLookLine>,
    pub facts: JobLookFacts,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobLoses {
    Nothing,
    Worktree,
    WorktreeAndBranch,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum JobCloseHow {
    AnotherWay,
    NotNeeded,
}

// `lookId` is the look the user confirmed. It may be missing on `start` and `delete`, which then go through only when the
// desktop has nothing to ask.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum JobAct {
    // Also goes on with a job that was paused, stopped or failed. A job somebody else asked for runs with their access.
    Start {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        look_id: Option<String>,
    },
    // From here on it is the user's own job, with their access.
    StartAsMine {
        look_id: String,
    },
    Unqueue,
    GoOnWithout,
    Pause,
    Stop {
        look_id: String,
        loses: JobLoses,
    },
    // Its agent finishes the turn and hands in.
    HandIn,
    StopForReview,
    // `at` is the plan's. `text` says what to change and is needed when `approve` is false.
    AnswerPlan {
        at: u64,
        approve: bool,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        #[cfg_attr(feature = "ts", ts(as = "Option<String>", optional))]
        text: String,
    },
    AllowCheck {
        tree: Option<String>,
        at: u64,
    },
    CheckAgain,
    TakeAsIs {
        look_id: String,
    },
    // A text, notes on lines, or both.
    AskChanges {
        #[serde(default, skip_serializing_if = "String::is_empty")]
        #[cfg_attr(feature = "ts", ts(as = "Option<String>", optional))]
        text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(feature = "ts", ts(as = "Option<Vec<ReviewNoteInput>>", optional))]
        notes: Vec<ReviewNoteInput>,
    },
    // `commit`, `target` and `asIs` as the look gave them. It is only asked for here: the card says how it went.
    Merge {
        look_id: String,
        commit: String,
        target: String,
        as_is: bool,
    },
    LetAgentMerge {
        look_id: String,
    },
    CancelMerge,
    Finish {
        look_id: String,
        delete_work: bool,
    },
    Close {
        how: JobCloseHow,
    },
    ThrowAway {
        look_id: String,
    },
    Delete {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        look_id: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobMergeLine {
    pub job_id: String,
    pub title: String,
    pub commit: Option<String>,
    // What its results do not say, or why it is left out.
    pub text: Option<String>,
}

// Before merging every ready job of a project, or a landing branch when `branch` is set. `left` stay for a merge of their
// own. `asIs`: the check failed on the whole branch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct JobsMergeLook {
    pub id: String,
    pub project_id: String,
    pub branch: Option<String>,
    pub title: String,
    pub lines: Vec<JobLookLine>,
    pub going: Vec<JobMergeLine>,
    pub left: Vec<JobMergeLine>,
    pub as_is: bool,
    pub can_merge: bool,
}
