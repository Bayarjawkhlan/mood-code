use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum IssueSource {
    Github { project_id: String },
    Linear { team_id: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum IssueRef {
    Github { project_id: String, number: u64 },
    Linear { id: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct IssueRepo {
    pub project_id: String,
    pub repo: String,
}

// `projectId` is the project whose jobs the team's issues became last.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct IssueTeam {
    pub id: String,
    pub key: String,
    pub name: String,
    pub project_id: Option<String>,
}

// Each is fixed on the desktop, in Settings. `off`: the user turned GitHub off or connected no Linear.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum IssueSourceProblem {
    Off,
    CliMissing,
    SignedOut,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct IssueSources {
    pub repos: Vec<IssueRepo>,
    pub github_problem: Option<IssueSourceProblem>,
    pub teams: Vec<IssueTeam>,
    pub linear_problem: Option<IssueSourceProblem>,
}

// `backlog` is Linear's only.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum IssueStatusFilter {
    Open,
    Backlog,
    Closed,
    All,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum IssueSortBy {
    Newest,
    Oldest,
    Updated,
    Comments,
}

// `sort` and `labels` are GitHub's only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct IssueFilter {
    pub status: IssueStatusFilter,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<String>", optional))]
    pub search: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub assigned_to_me: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub created_by_me: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub sort: Option<IssueSortBy>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<String>>", optional))]
    pub labels: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum IssueStateView {
    Open,
    Completed,
    NotPlanned,
}

// `color` is a hex code without the leading #.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct IssueLabelView {
    pub name: String,
    pub color: String,
}

// `key` is `#12` or `ENG-4`. `stateName` is the Linear team's own name for the state. `jobId` is the job made from this
// issue that is still on the board.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct IssueRow {
    #[serde(rename = "ref")]
    pub issue_ref: IssueRef,
    pub key: String,
    pub title: String,
    pub state: IssueStateView,
    pub state_name: Option<String>,
    pub url: String,
    pub updated_at: u64,
    pub author: Option<String>,
    pub comments: u32,
    pub labels: Vec<IssueLabelView>,
    pub job_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct IssueCommentView {
    pub author: Option<String>,
    pub body: String,
    pub at: u64,
}

// `own`: the user wrote it. `prompt` is what the desktop writes in a new thread's message box for this issue, with the
// issue's text marked as somebody else's: put it in the box unchanged and send it with `startThread`. The newest comments
// come last, at most 30 of them; Linear's are not read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct IssueDetailView {
    pub issue: IssueRow,
    pub own: bool,
    pub assignees: Vec<String>,
    pub body: String,
    pub body_truncated: bool,
    pub comments: Vec<IssueCommentView>,
    pub prompt: String,
}
