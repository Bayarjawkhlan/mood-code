use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum PullRequestState {
    Open,
    Draft,
    Merged,
    Closed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum PullRequestStateFilter {
    Open,
    Closed,
    Merged,
    All,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum PullRequestScope {
    All,
    Mine,
    ReviewRequested,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum ChecksSummary {
    Passing,
    Failing,
    Pending,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum ReviewDecision {
    Approved,
    ChangesRequested,
    Required,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct PullRequestLabel {
    pub name: String,
    // Hex without the `#`, as GitHub sends it.
    pub color: String,
}

// A GitHub repository one of the desktop's projects pushes to; `project_id` is the id the phone knows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct PullRequestRepo {
    pub repo: String,
    pub project_id: String,
    pub project_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub environment_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct PullRequestSummary {
    pub repo: String,
    pub number: u64,
    pub title: String,
    pub state: PullRequestState,
    pub url: String,
    #[serde(default)]
    pub author: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub head_ref: String,
    pub base_ref: String,
    pub comments: u32,
    pub labels: Vec<PullRequestLabel>,
    #[serde(default)]
    pub checks: Option<ChecksSummary>,
    #[serde(default)]
    pub review: Option<ReviewDecision>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum CheckState {
    Pending,
    Passed,
    Failed,
    Skipped,
    Neutral,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct PullRequestCheck {
    pub name: String,
    #[serde(default)]
    pub workflow: Option<String>,
    pub state: CheckState,
    #[serde(default)]
    pub url: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum ReviewState {
    Requested,
    Approved,
    ChangesRequested,
    Commented,
    Dismissed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct PullRequestReviewer {
    pub login: String,
    pub state: ReviewState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum PullRequestFileStatus {
    Added,
    Removed,
    Modified,
    Renamed,
}

// `patch` is GitHub's unified diff of the file; null for binary files and ones too large to send.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct PullRequestFile {
    pub path: String,
    #[serde(default)]
    pub previous_path: Option<String>,
    pub status: PullRequestFileStatus,
    pub additions: u32,
    pub deletions: u32,
    #[serde(default)]
    pub patch: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PullRequestActivity {
    Opened {
        at: u64,
        author: Option<String>,
    },
    Commit {
        at: u64,
        oid: String,
        headline: String,
        author: Option<String>,
    },
    Comment {
        at: u64,
        author: Option<String>,
        body: String,
    },
    Review {
        at: u64,
        author: Option<String>,
        state: ReviewState,
        body: String,
    },
    Merged {
        at: u64,
        author: Option<String>,
    },
    Closed {
        at: u64,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum MergeMethod {
    Squash,
    Merge,
    Rebase,
}

// `methods` are the ones the repository allows; `can_merge` is false without write access.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct PullRequestMergeOptions {
    pub methods: Vec<MergeMethod>,
    pub delete_branch: bool,
    pub can_merge: bool,
}

// `files` is null when GitHub could not list them; the rest of the pull request still shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct PullRequestDetail {
    pub repo: String,
    pub number: u64,
    pub title: String,
    pub state: PullRequestState,
    pub url: String,
    #[serde(default)]
    pub author: Option<String>,
    pub created_at: u64,
    pub updated_at: u64,
    pub base_ref: String,
    pub head_ref: String,
    pub additions: u32,
    pub deletions: u32,
    pub changed_files: u32,
    pub body: String,
    pub labels: Vec<PullRequestLabel>,
    pub reviewers: Vec<PullRequestReviewer>,
    pub checks: Vec<PullRequestCheck>,
    #[serde(default)]
    pub review: Option<ReviewDecision>,
    pub activity: Vec<PullRequestActivity>,
    #[serde(default)]
    pub files: Option<Vec<PullRequestFile>>,
    pub merge: PullRequestMergeOptions,
    pub viewer: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PullRequestAction {
    Merge {
        method: MergeMethod,
        delete_branch: bool,
    },
    Approve {
        body: String,
    },
    RequestChanges {
        body: String,
    },
    Comment {
        body: String,
    },
}
