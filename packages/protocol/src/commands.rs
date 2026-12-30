use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::actions::RewoundPrompt;
use crate::automations::{
    AutomationBotTrigger, AutomationDetail, AutomationDraft, AutomationProposalView,
    AutomationReview, AutomationTemplateView,
};
use crate::bots::{BotChatKind, BotHomeView, BotView};
use crate::changes::{ChangeScope, ChangesView, ReviewNoteInput};
use crate::composer::{
    ComposerCommandView, ComposerTarget, FileMatch, QueuedPromptView, ThreadChoice,
};
use crate::git::{GitBranchView, GitCommitPlan, GitPushView, GitStatusView};
use crate::inbox::InboxView;
use crate::issues::{
    IssueDetailView, IssueFilter, IssueLabelView, IssueRef, IssueRow, IssueSource, IssueSources,
};
use crate::jobs::{
    JobAct, JobBoardState, JobCard, JobCommit, JobDetail, JobEdit, JobInput, JobKindView, JobLook,
    JobLookAction, JobRecipeView, JobWhen, JobWhenView, JobsMergeLook, ListedJob,
};
use crate::previews::{DatabaseQuery, DatabaseRows, DatabaseTable};
use crate::projects::{
    FolderView, ProjectChange, ProjectDetail, ProjectPicture, ProjectRemovalLook,
};
use crate::pull_requests::{
    PullRequestAction, PullRequestDetail, PullRequestRepo, PullRequestScope,
    PullRequestStateFilter, PullRequestSummary,
};
use crate::push::{PushEvent, PushTarget};
use crate::schedules::{ScheduleRunView, ScheduleView};
use crate::search::{FileSearchHit, FileSearchQuery, SearchPlace, ThreadHit};
use crate::sessions::{SessionPlace, SessionSource, SessionSourceCount, SessionView};
use crate::settings::{
    AccessLevel, AccountActionKind, AccountModelChange, AccountModelView, ProviderLimitsView,
    ServerSettingsView, SettingChange, UsageRange, UsageView,
};
use crate::simulators::{SimulatorInput, SimulatorNote, SimulatorView};
use crate::views::{
    ApprovalView, ChatItemView, EnvironmentChoice, FileEntry, ModelPick, ProjectView, PromptImage,
    ProviderView, QuestionView, SnoozeOption, SubThreadView, TerminalView, ThreadStatus,
    ThreadSummary,
};
use crate::worktrees::{
    RemovedWorktreeView, WorktreeLook, WorktreeMergeLook, WorktreeRef, WorktreeView,
};

pub const DEFAULT_TRANSCRIPT_LIMIT: u32 = 50;
pub const MAX_TRANSCRIPT_LIMIT: u32 = 200;
pub const MAX_FILE_READ_BYTES: u32 = 1024 * 1024;
pub const MAX_FILE_WRITE_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum ApprovalDecision {
    Once,
    Thread,
    Deny,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum Disposition {
    Sent,
    Queued,
}

// What a save expects to find on disk; anything else answers `changed` and writes nothing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum FileExpected {
    Missing,
    Version { version: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum FileTransferMode {
    Copy,
    Move,
}

// Paths relative to the project root; `to` may differ from the source name when the folder already had one.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FileMove {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Command {
    Hello {
        device_id: String,
        protocol_version: u16,
        app_version: String,
        platform: String,
    },
    Ping,
    ListProjects,
    ListThreads {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        project_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        statuses: Option<Vec<ThreadStatus>>,
    },
    GetThread {
        thread_id: String,
    },
    GetTranscript {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        sub_thread_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        before: Option<String>,
        // One of `before`, `after` and `around` at most: older items, newer ones, or the page that has this item in the
        // middle. The last two, and an archived thread, need `search.v1`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        after: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        around: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        limit: Option<u32>,
    },
    WatchThread {
        thread_id: String,
    },
    UnwatchThread {
        thread_id: String,
    },
    // `images` needs `promptImages.v1`: an older desktop ignores the field and sends the text alone.
    SendPrompt {
        thread_id: String,
        text: String,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(feature = "ts", ts(as = "Option<Vec<PromptImage>>", optional))]
        images: Vec<PromptImage>,
    },
    // `projectId` missing starts a thread without a project; that, `choice` and `images` need `newThread.v1`.
    StartThread {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        project_id: Option<String>,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        choice: Option<ModelPick>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(feature = "ts", ts(as = "Option<Vec<PromptImage>>", optional))]
        images: Vec<PromptImage>,
        // Starts the thread in a new git worktree branched from this branch; needs `worktree.v1`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        worktree_base: Option<String>,
    },
    // What the new thread sheet offers for a project, or for no project when `projectId` is missing.
    NewThreadOptions {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        project_id: Option<String>,
    },
    Interrupt {
        thread_id: String,
    },
    AnswerApproval {
        thread_id: String,
        request_id: String,
        decision: ApprovalDecision,
    },
    // One answer per question, in order: the picked labels joined with ", ", or the user's own text.
    AnswerQuestion {
        thread_id: String,
        request_id: String,
        answers: Vec<String>,
    },
    GetSnoozeOptions,
    Snooze {
        thread_id: String,
        until: Option<u64>,
    },
    Settle {
        thread_id: String,
        settled: bool,
    },
    ListArchivedThreads,
    Archive {
        thread_id: String,
        archived: bool,
    },
    // Only sent to a desktop that lists `unread.v1`; an older one answers unknownCommand.
    MarkUnread {
        thread_id: String,
        unread: bool,
    },
    GetServerSettings,
    SetServerSetting {
        change: SettingChange,
    },
    AccountAction {
        provider_id: String,
        action: AccountActionKind,
    },
    GetUsage {
        range: UsageRange,
    },
    GetUsageLimits,
    // `project_ids` narrows the list to those projects' repositories; absent means every project.
    ListPullRequests {
        state: PullRequestStateFilter,
        scope: PullRequestScope,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(feature = "ts", ts(as = "Option<Vec<String>>", optional))]
        labels: Vec<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        author: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        project_ids: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        after: Option<String>,
    },
    // A desktop asks its environments this to list their projects' pull requests with its own `gh`.
    ListPullRequestRepos,
    GetPullRequest {
        repo: String,
        number: u64,
    },
    ActOnPullRequest {
        repo: String,
        number: u64,
        action: PullRequestAction,
    },
    // Git on the thread's folder (its worktree, else its project), behind `git.v1`.
    GitStatus {
        thread_id: String,
    },
    GitDiff {
        thread_id: String,
        path: String,
    },
    GitBranches {
        thread_id: String,
    },
    GitGenerateMessage {
        thread_id: String,
    },
    // An empty `message` is written by the desktop's generator; `paths` missing commits every change.
    GitCommit {
        thread_id: String,
        message: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        paths: Option<Vec<String>>,
        plan: GitCommitPlan,
    },
    // Never forced; sets the upstream when the branch has none.
    GitPush {
        thread_id: String,
        create_pr: bool,
    },
    GitDiscard {
        thread_id: String,
        path: String,
    },
    // Refused on a worktree thread; git itself refuses when uncommitted changes would be overwritten.
    GitSwitchBranch {
        thread_id: String,
        branch: String,
    },
    // Behind `inbox.v1`. Marking a thread read or unread is `markUnread`.
    GetInbox,
    // Behind `schedules.v1`. Creating and editing schedules stays on the desktop.
    ListSchedules,
    GetScheduleHistory {
        schedule_id: String,
    },
    RunSchedule {
        schedule_id: String,
    },
    // `enabled: false` pauses the schedule; resuming counts due times from now, so missed ones don't run.
    SetScheduleEnabled {
        schedule_id: String,
        enabled: bool,
    },
    MarkScheduleRead {
        schedule_id: String,
    },
    // Behind `composer.v1`. A `sendPrompt`, `startThread` or `editQueued` whose text starts with `/` goes through only
    // when its first word is listed here without `inserts`.
    ListComposerCommands {
        target: ComposerTarget,
    },
    ReadComposerCommand {
        target: ComposerTarget,
        name: String,
    },
    SearchFiles {
        target: ComposerTarget,
        query: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        limit: Option<u32>,
    },
    // Asks the agent for its guess too, which comes later as `suggestedPromptsChanged`.
    GetSuggestedPrompts {
        thread_id: String,
    },
    ListQueued {
        thread_id: String,
    },
    EditQueued {
        thread_id: String,
        queued_id: String,
        text: String,
    },
    RemoveQueued {
        thread_id: String,
        queued_id: String,
    },
    // `beforeId` null moves it to the end.
    MoveQueued {
        thread_id: String,
        queued_id: String,
        before_id: Option<String>,
    },
    // Stops the running turn first.
    SendQueuedNow {
        thread_id: String,
        queued_id: String,
    },
    // Behind `threadChoice.v1`.
    GetThreadChoice {
        thread_id: String,
    },
    // At least one of the two. During a turn it takes effect with the next one.
    SetThreadChoice {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        model: Option<ModelPick>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        access: Option<AccessLevel>,
    },
    // Behind `turnChanges.v1`.
    GetChanges {
        thread_id: String,
        scope: ChangeScope,
    },
    // `path` as `getChanges` gave it for the same scope.
    GetChangePatch {
        thread_id: String,
        scope: ChangeScope,
        path: String,
    },
    // Behind `reviewNotes.v1`. All the notes go to the agent as one prompt.
    SendReviewNotes {
        thread_id: String,
        notes: Vec<ReviewNoteInput>,
    },
    // Behind `threadActions.v1`.
    RenameThread {
        thread_id: String,
        title: String,
    },
    PinThread {
        thread_id: String,
        pinned: bool,
    },
    // `itemId` missing forks the whole chat; else up to the end of the turn that item belongs to.
    ForkThread {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        item_id: Option<String>,
    },
    // To before the prompt `itemId`. With `filesOnly` in `ThreadActions`, `restoreFiles` has to be true.
    RewindThread {
        thread_id: String,
        item_id: String,
        restore_files: bool,
    },
    // Behind `bots.v1`. Creating a bot and editing its soul, skills, access and triggers stay on the desktop.
    ListBots,
    // Every bot's chats and looks, which `listThreads` leaves out; workers are in `listThreads`.
    ListBotThreads,
    GetBotHome {
        bot_id: String,
    },
    GetBotPicture {
        bot_id: String,
    },
    // The home chat, made when the bot has none, or a chat nobody has written in yet. `sendPrompt` writes in it.
    OpenBotChat {
        bot_id: String,
        kind: BotChatKind,
    },
    SetBotPaused {
        bot_id: String,
        paused: bool,
    },
    SetBotMuted {
        bot_id: String,
        muted: bool,
    },
    // `unread: false` marks every thread of the bot as read.
    MarkBotUnread {
        bot_id: String,
        unread: bool,
    },
    // Sends nothing: the result is a new chat and the text to put in its message box.
    StartBotSuggestion {
        bot_id: String,
        suggestion_id: String,
    },
    DismissBotSuggestion {
        bot_id: String,
        suggestion_id: String,
    },
    // `interrupt` on the look's thread stops it.
    LookAroundNow {
        bot_id: String,
    },
    // Only for a trigger with `proposedBy`. Turning it down deletes it. Approving needs the `fingerprint` of the
    // `BotTriggerView` the user read.
    AnswerBotTrigger {
        bot_id: String,
        trigger_id: String,
        approve: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        fingerprint: Option<String>,
    },
    SetBotTriggerEnabled {
        bot_id: String,
        trigger_id: String,
        enabled: bool,
    },
    // `done: false` puts a closed item back under Planned.
    SetBotItemDone {
        bot_id: String,
        item_id: String,
        done: bool,
    },
    // Work goes on for whoever asked for the item, with their access.
    HandOverBotItem {
        bot_id: String,
        item_id: String,
    },
    // Behind `jobs.v1`. Recipes, merge rules, the check command and Break down stay on the desktop.
    GetJobBoard,
    // Older finished jobs than the board came with, the newest first.
    ListFinishedJobs {
        offset: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        project_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        limit: Option<u32>,
    },
    // In titles and descriptions, finished jobs too.
    SearchJobs {
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        project_id: Option<String>,
    },
    GetJob {
        job_id: String,
    },
    GetJobReport {
        job_id: String,
    },
    GetJobChanges {
        job_id: String,
    },
    // `path` and `commit` as `getJobChanges` gave them.
    GetJobChangePatch {
        job_id: String,
        commit: String,
        path: String,
    },
    GetJobOptions,
    // Finds the jobs in a pasted list, for the user to look over before `addJobs`.
    ReadJobList {
        text: String,
    },
    // They go to Pending, all or none; nothing starts before `queueJob` or `actOnJob`.
    // `requestId`, here and below: sent again with the same id, a command gets the first answer and does nothing twice.
    AddJobs {
        jobs: Vec<JobInput>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    // The thread itself becomes the job's.
    AddJobFromThread {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    // `picks` are places in `followUps` of the hand-in `at`. Who asked for the job stands behind them too.
    AddJobFollowUps {
        job_id: String,
        at: u64,
        picks: Vec<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    CopyJob {
        job_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    EditJob {
        job_id: String,
        edit: Box<JobEdit>,
    },
    GetJobWhen {
        job_id: String,
    },
    QueueJob {
        job_id: String,
        when: JobWhen,
        // Raises the job's own agent to Auto; refused unless `canRunOnAuto`.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
        runs_on_auto: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    PreviewJob {
        job_id: String,
        action: JobLookAction,
    },
    ActOnJob {
        job_id: String,
        act: JobAct,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    UndoJobMove {
        undo_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    // Every ready job of the project, or the landing branch `branch`.
    PreviewJobsMerge {
        project_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        branch: Option<String>,
    },
    MergeJobs {
        project_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        branch: Option<String>,
        look_id: String,
    },
    // Takes back that a landing branch is to be merged. For one job it is the act `cancelMerge`.
    CancelJobsMerge {
        project_id: String,
        branch: String,
    },
    // `commit` as in the project's `lastMerge`.
    UndoJobsMerge {
        project_id: String,
        commit: String,
    },
    // Ends an undo that was cut off: the merge stays.
    KeepJobsMerge {
        project_id: String,
        commit: String,
    },
    SetJobFactory {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        paused: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        total: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        per_project: Option<u32>,
    },
    DismissJobsAway,
    // Behind `issues.v1`, read with the desktop's own GitHub CLI and Linear connection.
    GetIssueSources,
    ListIssues {
        source: IssueSource,
        filter: IssueFilter,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        after: Option<String>,
    },
    ListIssueLabels {
        project_id: String,
    },
    GetIssue {
        issue: IssueRef,
    },
    // One that is on the board already is left out. Text that is not the user's own stays marked as its author's.
    AddJobsFromIssues {
        issues: Vec<IssueRef>,
        project_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    // What stands in the list is only a part of it (`automations.v1`).
    GetAutomation {
        schedule_id: String,
    },
    ListAutomationTemplates,
    // An empty draft, or one from a template. `projectId` is the project it works in.
    NewAutomationDraft {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        template_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        project_id: Option<String>,
    },
    // Says what keeps a draft from being saved and when it would run; saves nothing.
    ReviewAutomation {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        schedule_id: Option<String>,
        draft: AutomationDraft,
    },
    // `templateId` adds the check command of that template. `paused` makes it paused.
    CreateAutomation {
        draft: AutomationDraft,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        template_id: Option<String>,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
        paused: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    SaveAutomation {
        schedule_id: String,
        version: String,
        draft: AutomationDraft,
    },
    // Runs the draft without saving it. A new one is made first, paused, so the run has a place in its history.
    // `triggerId` names a GitHub trigger to test with its newest event.
    TestAutomation {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        schedule_id: Option<String>,
        draft: AutomationDraft,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        template_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        trigger_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    DuplicateAutomation {
        schedule_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    DeleteAutomation {
        schedule_id: String,
    },
    SetAutomationSuggests {
        schedule_id: String,
        suggests: bool,
    },
    AnswerAutomationImprovement {
        schedule_id: String,
        apply: bool,
        fingerprint: String,
    },
    // Holds every automation back while each keeps its own switch.
    SetSchedulesPaused {
        paused: bool,
    },
    GetAutomationProposal {
        thread_id: String,
        proposal_id: String,
    },
    // A yes needs the `fingerprint` of what was shown.
    AnswerAutomationProposal {
        thread_id: String,
        proposal_id: String,
        approve: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        fingerprint: Option<String>,
    },
    ListBotTriggers,
    GetProject {
        project_id: String,
    },
    GetProjectPicture {
        project_id: String,
    },
    // Folders in the home folder of the desktop, or of an environment. "" is home itself.
    ListFolders {
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        environment_id: Option<String>,
    },
    AddProject {
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        environment_id: Option<String>,
    },
    ChangeProject {
        project_id: String,
        change: ProjectChange,
    },
    PreviewProjectRemoval {
        project_id: String,
    },
    // Removes it and its threads from Mood Code, never from the disk.
    RemoveProject {
        project_id: String,
        look_id: String,
    },
    // `withSize` reads every file, so ask for it after the list is shown.
    ListWorktrees {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        project_id: Option<String>,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
        with_size: bool,
    },
    PreviewWorktreeRemoval {
        worktree: WorktreeRef,
    },
    RemoveWorktree {
        worktree: WorktreeRef,
        look_id: String,
    },
    PreviewWorktreeMerge {
        thread_id: String,
    },
    // Into its base branch. `removeWorktree` and `deleteBranch` are what happens after it.
    MergeWorktree {
        thread_id: String,
        look_id: String,
        squash: bool,
        remove_worktree: bool,
        delete_branch: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        request_id: Option<String>,
    },
    // The files of a sub-thread's worktree become uncommitted changes in the folder of the thread above it.
    MergeIntoParent {
        thread_id: String,
    },
    KeepWorktree {
        worktree: WorktreeRef,
        keep: bool,
    },
    BringBackWorktree {
        thread_id: String,
    },
    // Titles and message text over all threads. A new search stops the one before. A desktop that passes a search on sets
    // `client`, here and below, so that its phones do not stop each other's.
    SearchThreads {
        query: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        cursor: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        limit: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        environment_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        client: Option<String>,
    },
    SearchInFiles {
        project_id: String,
        search_id: u32,
        query: FileSearchQuery,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        client: Option<String>,
    },
    CancelSearchInFiles {
        project_id: String,
        search_id: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        client: Option<String>,
    },
    // Sessions of the agents' own command lines, made outside Mood Code on the desktop itself.
    SearchSessions {
        query: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        source: Option<SessionSource>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        offset: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        limit: Option<u32>,
    },
    // `before` is `nextBefore` of the page before, for older entries.
    GetSession {
        source: SessionSource,
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        before: Option<u32>,
    },
    ImportSession {
        source: SessionSource,
        id: String,
        place: SessionPlace,
        resume: bool,
    },
    // Which models of an account the menus offer, and in which order (`agentSettings.v1`).
    ListAccountModels {
        provider_id: String,
    },
    SetAccountModel {
        provider_id: String,
        model: String,
        change: AccountModelChange,
    },
    // Simulators (`simulators.v1`). A `deviceId` is one that `listSimulators` returned.
    ListSimulators,
    // Boots the device and shows it on the computer. Answers once it can be used, which can take minutes the first time.
    OpenSimulator {
        device_id: String,
    },
    ShutDownSimulator {
        device_id: String,
    },
    // Pictures arrive as `simulatorPicture` until unwatched or the connection closes. A connection watches one device; a
    // new watch ends the one before. `maxSide` is the longer side in pixels.
    WatchSimulator {
        device_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        max_side: Option<u32>,
    },
    UnwatchSimulator,
    // Only for the device this connection watches. The first input on a device can take minutes.
    SendSimulatorInput {
        device_id: String,
        input: SimulatorInput,
    },
    // Push (`push.v1`). The token and the events replace the ones from before; phones only.
    RegisterPush {
        token: String,
        events: Vec<PushEvent>,
    },
    UnregisterPush,
    GetPush,
    // `id` is what the notification carried in its data.
    OpenPush {
        id: String,
    },
    // False before the app goes to the background: from then on the phone counts as away, although it is connected.
    SetAppActive {
        active: bool,
    },
    TerminalList {
        project_id: String,
    },
    TerminalOpen {
        project_id: String,
        cols: u16,
        rows: u16,
    },
    TerminalInput {
        terminal_id: String,
        data: String,
    },
    TerminalResize {
        terminal_id: String,
        cols: u16,
        rows: u16,
    },
    TerminalClose {
        terminal_id: String,
    },
    FileList {
        project_id: String,
        path: String,
    },
    FileRead {
        project_id: String,
        path: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        max_bytes: Option<u32>,
    },
    // `maxBytes` 0 answers with the size and the time of the last change alone.
    FilePiece {
        project_id: String,
        path: String,
        offset: u64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        max_bytes: Option<u32>,
    },
    DatabaseTables {
        project_id: String,
        path: String,
    },
    DatabaseRows {
        project_id: String,
        path: String,
        query: DatabaseQuery,
    },
    // Where the desktop can run a thread's turns (`runsOn.v1`): this computer and its environments.
    ListEnvironments,
    // `environmentId` null runs the thread's next turns on the desktop itself; refused while a turn runs.
    SetRunsOn {
        thread_id: String,
        environment_id: Option<String>,
    },
    // Desktop clients only (`desktop.v1`). The JSON values are the remote desktop's own thread, project and prompt
    // shapes: a client connects only to a remote on its exact app version.
    DesktopSync,
    DesktopThread {
        thread_id: String,
    },
    DesktopSend {
        thread_id: String,
        #[cfg_attr(feature = "ts", ts(type = "unknown"))]
        prompt: Value,
    },
    DesktopStart {
        project_id: String,
        #[cfg_attr(feature = "ts", ts(type = "unknown"))]
        choice: Value,
        #[cfg_attr(feature = "ts", ts(type = "unknown"))]
        prompt: Value,
    },
    DesktopSetChoice {
        thread_id: String,
        #[cfg_attr(feature = "ts", ts(type = "unknown"))]
        choice: Value,
    },
    // `answers` is null when the user dismissed the questions.
    DesktopAnswerQuestion {
        thread_id: String,
        request_id: String,
        answers: Option<Vec<String>>,
    },
    // Replaces the whole file, or creates it in a folder that exists; the result is `fileWrite`.
    FileWrite {
        project_id: String,
        path: String,
        text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        expected: Option<FileExpected>,
        // `text` has \n endings, and every line that did not change keeps the ending it has on disk.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        keep_line_endings: Option<bool>,
    },
    // A shell in the home folder, outside any project.
    DesktopTerminalOpen {
        cols: u16,
        rows: u16,
    },
    FileCreate {
        project_id: String,
        path: String,
        directory: bool,
    },
    FileRename {
        project_id: String,
        path: String,
        name: String,
    },
    // To the other computer's Trash, not deleted.
    FileTrash {
        project_id: String,
        paths: Vec<String>,
    },
    // Find and replace in the project: `call` is JSON between two desktops, with paths relative to the project.
    ProjectSearch {
        project_id: String,
        call: String,
    },
    FileTransfer {
        project_id: String,
        paths: Vec<String>,
        folder: String,
        mode: FileTransferMode,
    },
    // Changes under the project arrive as `filesChanged` until unwatched or the connection closes.
    FileWatch {
        project_id: String,
    },
    FileUnwatch {
        project_id: String,
    },
    // Folders only, relative to the other computer's home folder; "" is home itself.
    DesktopFolderList {
        path: String,
    },
    DesktopProjectAdd {
        path: String,
    },
    // The folder that mirrors a client's project here (`~/.mood-code/mirrors/<projectId>`), added as a project.
    DesktopMirror {
        project_id: String,
        name: String,
    },
    // Free memory and load, shown where a client picks where a thread runs.
    DesktopLoad,
    // Runs the other app's own updater (check, download, install, restart); a client sends it when the versions differ.
    AppUpdate,
    // The sending desktop forgets this computer: its device record is removed, so its key no longer connects.
    DesktopUnpair,
    // Lets the desktop parse the request id of a command it doesn't know and answer `unknownCommand`.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[allow(
    clippy::large_enum_variant,
    reason = "results are built once per reply and serialized at once; boxing would only change the API"
)]
pub enum CommandResult {
    Hello {
        app_version: String,
        machine_name: String,
        protocol_version: u16,
        capabilities: Vec<String>,
        desktop_ready: bool,
        server_time: u64,
    },
    Ping {
        server_time: u64,
    },
    ListProjects {
        projects: Vec<ProjectView>,
    },
    ListThreads {
        threads: Vec<ThreadSummary>,
    },
    GetThread {
        thread: ThreadSummary,
        approvals: Vec<ApprovalView>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(feature = "ts", ts(as = "Option<Vec<QuestionView>>", optional))]
        questions: Vec<QuestionView>,
        queued: u32,
        sub_threads: Vec<SubThreadView>,
    },
    GetTranscript {
        items: Vec<ChatItemView>,
        has_more: bool,
        // There are items after this page; only for `after` and `around`.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
        has_newer: bool,
        epoch: String,
    },
    WatchThread,
    UnwatchThread,
    SendPrompt {
        disposition: Disposition,
    },
    StartThread {
        thread_id: String,
    },
    // `choice` is what the desktop would start with; `branch` is the project's checked-out branch.
    NewThreadOptions {
        providers: Vec<ProviderView>,
        choice: Option<ModelPick>,
        branch: Option<String>,
        // The project starts new threads in a worktree by default.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
        worktree_default: bool,
    },
    Interrupt,
    AnswerApproval,
    AnswerQuestion,
    GetSnoozeOptions {
        options: Vec<SnoozeOption>,
    },
    Snooze,
    Settle,
    ListArchivedThreads {
        threads: Vec<ThreadSummary>,
    },
    Archive,
    MarkUnread,
    GetServerSettings {
        settings: ServerSettingsView,
    },
    SetServerSetting {
        settings: ServerSettingsView,
    },
    AccountAction,
    GetUsage {
        usage: UsageView,
    },
    GetUsageLimits {
        providers: Vec<ProviderLimitsView>,
    },
    // `total` counts every match on GitHub; `next_cursor` is null on the last page.
    ListPullRequests {
        pull_requests: Vec<PullRequestSummary>,
        total: u32,
        #[serde(default)]
        next_cursor: Option<String>,
        viewer: String,
        repos: Vec<PullRequestRepo>,
    },
    ListPullRequestRepos {
        repos: Vec<PullRequestRepo>,
    },
    GetPullRequest {
        pull_request: PullRequestDetail,
    },
    ActOnPullRequest,
    GitStatus {
        status: GitStatusView,
    },
    // `patch` is a unified diff against HEAD, null for a binary file; `truncated` when it was cut short.
    GitDiff {
        path: String,
        #[serde(default)]
        patch: Option<String>,
        binary: bool,
        truncated: bool,
    },
    GitBranches {
        current: Option<String>,
        default_branch: Option<String>,
        branches: Vec<GitBranchView>,
    },
    GitGenerateMessage {
        message: String,
    },
    GitCommit {
        hash: String,
        summary: String,
        #[serde(default)]
        push: Option<GitPushView>,
    },
    GitPush {
        push: GitPushView,
    },
    GitDiscard,
    GitSwitchBranch,
    GetInbox {
        inbox: InboxView,
    },
    ListSchedules {
        schedules: Vec<ScheduleView>,
        // Every automation is held back (`automations.v1`).
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
        all_paused: bool,
    },
    // Newest run first.
    GetScheduleHistory {
        schedule: ScheduleView,
        runs: Vec<ScheduleRunView>,
    },
    // `threadId` is null when the run could not start; its History entry says why.
    RunSchedule {
        thread_id: Option<String>,
    },
    SetScheduleEnabled,
    MarkScheduleRead,
    ListComposerCommands {
        commands: Vec<ComposerCommandView>,
    },
    ReadComposerCommand {
        text: String,
    },
    // Best match first; `hasMore` when the limit cut the list.
    SearchFiles {
        files: Vec<FileMatch>,
        has_more: bool,
    },
    GetSuggestedPrompts {
        prompts: Vec<String>,
    },
    ListQueued {
        queue: Vec<QueuedPromptView>,
    },
    EditQueued,
    RemoveQueued,
    MoveQueued,
    SendQueuedNow,
    // `providers` lists only the accounts this thread can move to, the current one included when it is turned on.
    GetThreadChoice {
        choice: ThreadChoice,
        providers: Vec<ProviderView>,
        can_change_access: bool,
    },
    SetThreadChoice {
        choice: ThreadChoice,
    },
    GetChanges {
        changes: ChangesView,
    },
    // `patch` starts at the first hunk; null for a binary file, empty for a rename without edits.
    GetChangePatch {
        path: String,
        #[serde(default)]
        patch: Option<String>,
        binary: bool,
        truncated: bool,
    },
    SendReviewNotes {
        disposition: Disposition,
    },
    RenameThread {
        title: String,
    },
    PinThread,
    ForkThread {
        thread_id: String,
    },
    // `prompt` goes back in the composer; null when only the files went back, or when it was not the owner's own.
    // `filesProblem` says why the files stayed as they are although the chat was rewound.
    RewindThread {
        #[serde(default)]
        prompt: Option<RewoundPrompt>,
        files_restored: bool,
        #[serde(default)]
        files_problem: Option<String>,
    },
    ListBots {
        bots: Vec<BotView>,
    },
    ListBotThreads {
        threads: Vec<ThreadSummary>,
    },
    GetBotHome {
        home: BotHomeView,
    },
    // A square image of at most 128 px a side.
    GetBotPicture {
        picture_id: String,
        media_type: String,
        data_base64: String,
    },
    OpenBotChat {
        thread_id: String,
    },
    SetBotPaused,
    SetBotMuted,
    MarkBotUnread,
    StartBotSuggestion {
        thread_id: String,
        text: String,
    },
    DismissBotSuggestion,
    LookAroundNow,
    AnswerBotTrigger,
    SetBotTriggerEnabled,
    SetBotItemDone,
    HandOverBotItem {
        thread_id: String,
    },
    // The jobs that are not finished and the newest finished ones. `omitted` counts open jobs left out of a very long
    // board; `searchJobs` finds them.
    GetJobBoard {
        state: JobBoardState,
        cards: Vec<JobCard>,
        omitted: u32,
    },
    ListFinishedJobs {
        cards: Vec<JobCard>,
        has_more: bool,
    },
    SearchJobs {
        cards: Vec<JobCard>,
        has_more: bool,
    },
    GetJob {
        job: JobDetail,
    },
    GetJobReport {
        text: String,
        truncated: bool,
    },
    // `commit` is the state the list shows: `getJobChangePatch` names it.
    GetJobChanges {
        changes: ChangesView,
        commits: Vec<JobCommit>,
        commit: String,
    },
    // Like `getChangePatch`.
    GetJobChangePatch {
        path: String,
        #[serde(default)]
        patch: Option<String>,
        binary: bool,
        truncated: bool,
    },
    // `projectId` is where a new job goes by default. Accounts and models are in `newThreadOptions`.
    GetJobOptions {
        project_id: Option<String>,
        recipes: Vec<JobRecipeView>,
        kinds: Vec<JobKindView>,
    },
    ReadJobList {
        jobs: Vec<ListedJob>,
    },
    AddJobs {
        job_ids: Vec<String>,
    },
    AddJobFromThread {
        job_id: String,
    },
    AddJobFollowUps {
        job_ids: Vec<String>,
    },
    CopyJob {
        job_id: String,
    },
    EditJob,
    GetJobWhen {
        when: JobWhenView,
    },
    QueueJob {
        undo_id: Option<String>,
    },
    PreviewJob {
        look: JobLook,
    },
    // `done: false` means nothing happened: `look` is the question as it stands now. `undoId` is there when the desktop
    // offers Undo too.
    ActOnJob {
        done: bool,
        look: Option<JobLook>,
        undo_id: Option<String>,
    },
    UndoJobMove,
    PreviewJobsMerge {
        look: JobsMergeLook,
    },
    MergeJobs {
        done: bool,
        look: Option<JobsMergeLook>,
    },
    CancelJobsMerge,
    UndoJobsMerge,
    KeepJobsMerge,
    SetJobFactory,
    DismissJobsAway,
    GetIssueSources {
        sources: IssueSources,
    },
    // `leftOut` counts issues Linear gave without what a list needs.
    ListIssues {
        issues: Vec<IssueRow>,
        total: Option<u32>,
        next_cursor: Option<String>,
        left_out: u32,
    },
    ListIssueLabels {
        labels: Vec<IssueLabelView>,
    },
    GetIssue {
        issue: IssueDetailView,
    },
    // `failed` could not be read or added, and `problem` says why.
    AddJobsFromIssues {
        job_ids: Vec<String>,
        already: u32,
        failed: Vec<IssueRef>,
        problem: Option<String>,
    },
    GetAutomation {
        automation: AutomationDetail,
    },
    ListAutomationTemplates {
        templates: Vec<AutomationTemplateView>,
        environments: Vec<EnvironmentChoice>,
        time_zone: String,
    },
    // `check` is the template's own command, added when the draft is created with that `templateId`.
    NewAutomationDraft {
        draft: AutomationDraft,
        check: Option<String>,
    },
    ReviewAutomation {
        review: AutomationReview,
    },
    CreateAutomation {
        schedule_id: String,
    },
    SaveAutomation,
    // The thread of the run comes with `schedulesChanged` and `getScheduleHistory`. `sample`: no event matched, so the test
    // used made-up values.
    TestAutomation {
        schedule_id: String,
        run_id: String,
        sample: bool,
    },
    DuplicateAutomation {
        schedule_id: String,
    },
    DeleteAutomation,
    SetAutomationSuggests,
    AnswerAutomationImprovement,
    SetSchedulesPaused,
    GetAutomationProposal {
        proposal: AutomationProposalView,
    },
    AnswerAutomationProposal {
        schedule_id: Option<String>,
    },
    ListBotTriggers {
        triggers: Vec<AutomationBotTrigger>,
    },
    GetProject {
        project: ProjectDetail,
    },
    GetProjectPicture {
        picture_id: String,
        picture: ProjectPicture,
    },
    ListFolders {
        home: String,
        path: String,
        folders: Vec<FolderView>,
        truncated: bool,
    },
    AddProject {
        project: ProjectView,
        is_new: bool,
    },
    ChangeProject {
        project: ProjectDetail,
    },
    PreviewProjectRemoval {
        look: ProjectRemovalLook,
    },
    // `done` false: something changed since the look, and nothing was done. `look` is the new question.
    RemoveProject {
        done: bool,
        look: Option<ProjectRemovalLook>,
    },
    ListWorktrees {
        worktrees: Vec<WorktreeView>,
        removed: Vec<RemovedWorktreeView>,
    },
    PreviewWorktreeRemoval {
        look: WorktreeLook,
    },
    RemoveWorktree {
        done: bool,
        look: Option<WorktreeLook>,
        branch_deleted: bool,
    },
    PreviewWorktreeMerge {
        look: WorktreeMergeLook,
    },
    // `problem`: it is merged, but the worktree stayed.
    MergeWorktree {
        done: bool,
        look: Option<WorktreeMergeLook>,
        commit: Option<String>,
        removed: bool,
        problem: Option<String>,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
        branch_deleted: bool,
    },
    MergeIntoParent {
        files: u32,
    },
    KeepWorktree,
    // `notice` says what is not as it was, such as another branch name.
    BringBackWorktree {
        notice: Option<String>,
    },
    // Send `nextCursor` back for more; null at the end. `environments` can be searched on their own.
    SearchThreads {
        hits: Vec<ThreadHit>,
        next_cursor: Option<String>,
        environments: Vec<SearchPlace>,
    },
    // `limited`: there are more than these. `stopped`: a newer search or a cancel ended it. `leftOut` counts files that were
    // not read. `problem` says what is wrong with the pattern or a glob.
    SearchInFiles {
        files: Vec<FileSearchHit>,
        matches: u32,
        limited: bool,
        stopped: bool,
        left_out: u32,
        problem: Option<String>,
    },
    CancelSearchInFiles,
    // `indexing`: the desktop still reads new sessions, so ask again a little later.
    SearchSessions {
        sessions: Vec<SessionView>,
        counts: Vec<SessionSourceCount>,
        total: u32,
        has_more: bool,
        indexing: bool,
    },
    // `truncated`: the session is longer than the desktop reads. `canResume`: an import can go on in the same session.
    GetSession {
        session: SessionView,
        items: Vec<ChatItemView>,
        next_before: Option<u32>,
        truncated: bool,
        can_resume: bool,
    },
    ImportSession {
        thread_id: String,
        is_new: bool,
    },
    ListAccountModels {
        models: Vec<AccountModelView>,
    },
    SetAccountModel {
        models: Vec<AccountModelView>,
    },
    // `notes` is what the computer lacks; a platform without devices and without a note simply has none.
    ListSimulators {
        simulators: Vec<SimulatorView>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        #[cfg_attr(feature = "ts", ts(as = "Option<Vec<SimulatorNote>>", optional))]
        notes: Vec<SimulatorNote>,
    },
    OpenSimulator,
    ShutDownSimulator,
    WatchSimulator,
    UnwatchSimulator,
    SendSimulatorInput,
    RegisterPush {
        events: Vec<PushEvent>,
    },
    UnregisterPush,
    // The token itself is never sent back.
    GetPush {
        registered: bool,
        events: Vec<PushEvent>,
    },
    OpenPush {
        target: PushTarget,
    },
    SetAppActive,
    TerminalList {
        terminals: Vec<TerminalView>,
    },
    TerminalOpen {
        terminal_id: String,
    },
    TerminalInput,
    TerminalResize,
    TerminalClose,
    FileList {
        path: String,
        entries: Vec<FileEntry>,
    },
    FileRead {
        path: String,
        #[serde(default)]
        text: Option<String>,
        binary: bool,
        size: u64,
        truncated: bool,
        // Only for a whole text file; an older desktop leaves it out.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        version: Option<String>,
    },
    // A file can change between two pieces: `size` and `modifiedMs` say whether this one belongs to the others.
    FilePiece {
        path: String,
        offset: u64,
        size: u64,
        modified_ms: u64,
        // Base64.
        data: String,
    },
    DatabaseTables {
        tables: Vec<DatabaseTable>,
    },
    DatabaseRows {
        page: DatabaseRows,
    },
    ListEnvironments {
        environments: Vec<EnvironmentChoice>,
    },
    SetRunsOn,
    DesktopSync {
        #[cfg_attr(feature = "ts", ts(type = "Array<unknown>"))]
        projects: Vec<Value>,
        #[cfg_attr(feature = "ts", ts(type = "Array<unknown>"))]
        threads: Vec<Value>,
        pending: Vec<DesktopPending>,
        #[cfg_attr(feature = "ts", ts(type = "unknown"))]
        providers: Value,
    },
    // `omitted` counts the oldest items left out to keep the reply under the frame limit.
    DesktopThread {
        #[cfg_attr(feature = "ts", ts(type = "unknown"))]
        thread: Value,
        omitted: u32,
    },
    DesktopSend {
        disposition: Disposition,
    },
    DesktopStart {
        thread_id: String,
    },
    DesktopSetChoice,
    DesktopAnswerQuestion,
    FileWrite {
        path: String,
        size: u64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        version: Option<String>,
        // The file is not what `expected` says, so nothing was written.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        changed: Option<bool>,
    },
    DesktopTerminalOpen {
        terminal_id: String,
    },
    FileCreate {
        path: String,
    },
    FileRename {
        path: String,
    },
    FileTrash,
    ProjectSearch {
        reply: String,
    },
    FileTransfer {
        moves: Vec<FileMove>,
    },
    FileWatch,
    FileUnwatch,
    DesktopFolderList {
        home: String,
        path: String,
        folders: Vec<String>,
    },
    DesktopProjectAdd {
        #[cfg_attr(feature = "ts", ts(type = "unknown"))]
        project: Value,
    },
    // `path` is absolute on the machine that answers.
    DesktopMirror {
        project_id: String,
        path: String,
    },
    DesktopLoad {
        cpus: u32,
        #[serde(default)]
        load: Option<f64>,
        #[serde(default)]
        free_memory: Option<u64>,
        #[serde(default)]
        total_memory: Option<u64>,
    },
    // `version` is the update being installed; null when the app is already on the latest release.
    AppUpdate {
        version: Option<String>,
    },
    DesktopUnpair,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct DesktopPending {
    pub thread_id: String,
    #[cfg_attr(feature = "ts", ts(type = "Array<unknown>"))]
    pub approvals: Vec<Value>,
    #[cfg_attr(feature = "ts", ts(type = "Array<unknown>"))]
    pub questions: Vec<Value>,
}

impl Command {
    // No wildcard: a new command must be classed here before it compiles, so it is never open to phones by accident.
    pub fn is_desktop_only(&self) -> bool {
        match self {
            Self::DesktopSync
            | Self::DesktopThread { .. }
            | Self::DesktopSend { .. }
            | Self::DesktopStart { .. }
            | Self::DesktopSetChoice { .. }
            | Self::DesktopAnswerQuestion { .. }
            | Self::FileWrite { .. }
            | Self::DesktopTerminalOpen { .. }
            | Self::FileCreate { .. }
            | Self::FileRename { .. }
            | Self::FileTrash { .. }
            | Self::ProjectSearch { .. }
            | Self::FileTransfer { .. }
            | Self::FileWatch { .. }
            | Self::FileUnwatch { .. }
            | Self::DesktopFolderList { .. }
            | Self::DesktopProjectAdd { .. }
            | Self::DesktopMirror { .. }
            | Self::DesktopLoad
            | Self::AppUpdate
            | Self::DesktopUnpair => true,
            Self::Hello { .. }
            | Self::Ping
            | Self::ListProjects
            | Self::ListThreads { .. }
            | Self::GetThread { .. }
            | Self::GetTranscript { .. }
            | Self::WatchThread { .. }
            | Self::UnwatchThread { .. }
            | Self::SendPrompt { .. }
            | Self::StartThread { .. }
            | Self::NewThreadOptions { .. }
            | Self::Interrupt { .. }
            | Self::AnswerApproval { .. }
            | Self::AnswerQuestion { .. }
            | Self::GetSnoozeOptions
            | Self::Snooze { .. }
            | Self::Settle { .. }
            | Self::ListArchivedThreads
            | Self::Archive { .. }
            | Self::MarkUnread { .. }
            | Self::GetServerSettings
            | Self::SetServerSetting { .. }
            | Self::AccountAction { .. }
            | Self::GetUsage { .. }
            | Self::GetUsageLimits
            | Self::ListPullRequests { .. }
            | Self::ListPullRequestRepos
            | Self::GetPullRequest { .. }
            | Self::ActOnPullRequest { .. }
            | Self::GitStatus { .. }
            | Self::GitDiff { .. }
            | Self::GitBranches { .. }
            | Self::GitGenerateMessage { .. }
            | Self::GitCommit { .. }
            | Self::GitPush { .. }
            | Self::GitDiscard { .. }
            | Self::GitSwitchBranch { .. }
            | Self::GetInbox
            | Self::ListSchedules
            | Self::GetScheduleHistory { .. }
            | Self::RunSchedule { .. }
            | Self::SetScheduleEnabled { .. }
            | Self::MarkScheduleRead { .. }
            | Self::ListComposerCommands { .. }
            | Self::ReadComposerCommand { .. }
            | Self::SearchFiles { .. }
            | Self::GetSuggestedPrompts { .. }
            | Self::ListQueued { .. }
            | Self::EditQueued { .. }
            | Self::RemoveQueued { .. }
            | Self::MoveQueued { .. }
            | Self::SendQueuedNow { .. }
            | Self::GetThreadChoice { .. }
            | Self::SetThreadChoice { .. }
            | Self::GetChanges { .. }
            | Self::GetChangePatch { .. }
            | Self::SendReviewNotes { .. }
            | Self::RenameThread { .. }
            | Self::PinThread { .. }
            | Self::ForkThread { .. }
            | Self::RewindThread { .. }
            | Self::ListBots
            | Self::ListBotThreads
            | Self::GetBotHome { .. }
            | Self::GetBotPicture { .. }
            | Self::OpenBotChat { .. }
            | Self::SetBotPaused { .. }
            | Self::SetBotMuted { .. }
            | Self::MarkBotUnread { .. }
            | Self::StartBotSuggestion { .. }
            | Self::DismissBotSuggestion { .. }
            | Self::LookAroundNow { .. }
            | Self::AnswerBotTrigger { .. }
            | Self::SetBotTriggerEnabled { .. }
            | Self::SetBotItemDone { .. }
            | Self::HandOverBotItem { .. }
            | Self::GetJobBoard
            | Self::ListFinishedJobs { .. }
            | Self::SearchJobs { .. }
            | Self::GetJob { .. }
            | Self::GetJobReport { .. }
            | Self::GetJobChanges { .. }
            | Self::GetJobChangePatch { .. }
            | Self::GetJobOptions
            | Self::ReadJobList { .. }
            | Self::AddJobs { .. }
            | Self::AddJobFromThread { .. }
            | Self::AddJobFollowUps { .. }
            | Self::CopyJob { .. }
            | Self::EditJob { .. }
            | Self::GetJobWhen { .. }
            | Self::QueueJob { .. }
            | Self::PreviewJob { .. }
            | Self::ActOnJob { .. }
            | Self::UndoJobMove { .. }
            | Self::PreviewJobsMerge { .. }
            | Self::MergeJobs { .. }
            | Self::CancelJobsMerge { .. }
            | Self::UndoJobsMerge { .. }
            | Self::KeepJobsMerge { .. }
            | Self::SetJobFactory { .. }
            | Self::DismissJobsAway
            | Self::GetIssueSources
            | Self::ListIssues { .. }
            | Self::ListIssueLabels { .. }
            | Self::GetIssue { .. }
            | Self::AddJobsFromIssues { .. }
            | Self::GetAutomation { .. }
            | Self::ListAutomationTemplates
            | Self::NewAutomationDraft { .. }
            | Self::ReviewAutomation { .. }
            | Self::CreateAutomation { .. }
            | Self::SaveAutomation { .. }
            | Self::TestAutomation { .. }
            | Self::DuplicateAutomation { .. }
            | Self::DeleteAutomation { .. }
            | Self::SetAutomationSuggests { .. }
            | Self::AnswerAutomationImprovement { .. }
            | Self::SetSchedulesPaused { .. }
            | Self::GetAutomationProposal { .. }
            | Self::AnswerAutomationProposal { .. }
            | Self::ListBotTriggers
            | Self::GetProject { .. }
            | Self::GetProjectPicture { .. }
            | Self::ListFolders { .. }
            | Self::AddProject { .. }
            | Self::ChangeProject { .. }
            | Self::PreviewProjectRemoval { .. }
            | Self::RemoveProject { .. }
            | Self::ListWorktrees { .. }
            | Self::PreviewWorktreeRemoval { .. }
            | Self::RemoveWorktree { .. }
            | Self::PreviewWorktreeMerge { .. }
            | Self::MergeWorktree { .. }
            | Self::MergeIntoParent { .. }
            | Self::KeepWorktree { .. }
            | Self::BringBackWorktree { .. }
            | Self::SearchThreads { .. }
            | Self::SearchInFiles { .. }
            | Self::CancelSearchInFiles { .. }
            | Self::SearchSessions { .. }
            | Self::GetSession { .. }
            | Self::ImportSession { .. }
            | Self::ListAccountModels { .. }
            | Self::SetAccountModel { .. }
            | Self::ListSimulators
            | Self::OpenSimulator { .. }
            | Self::ShutDownSimulator { .. }
            | Self::WatchSimulator { .. }
            | Self::UnwatchSimulator
            | Self::SendSimulatorInput { .. }
            | Self::RegisterPush { .. }
            | Self::UnregisterPush
            | Self::GetPush
            | Self::OpenPush { .. }
            | Self::SetAppActive { .. }
            | Self::TerminalList { .. }
            | Self::TerminalOpen { .. }
            | Self::TerminalInput { .. }
            | Self::TerminalResize { .. }
            | Self::TerminalClose { .. }
            | Self::FileList { .. }
            | Self::FileRead { .. }
            | Self::FilePiece { .. }
            | Self::DatabaseTables { .. }
            | Self::DatabaseRows { .. }
            | Self::ListEnvironments
            | Self::SetRunsOn { .. }
            | Self::Unknown => false,
        }
    }
}
