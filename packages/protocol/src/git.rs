use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum GitChangeKind {
    Modified,
    Added,
    Deleted,
    Renamed,
    Untracked,
    Conflicted,
}

// What the desktop does after the commit, as its Git tab does: nothing, a push, or a push and a pull request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum GitCommitPlan {
    Commit,
    CommitPush,
    CreatePr,
}

// Paths are relative to the thread's folder; `added` and `removed` are null for binary files.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct GitFileView {
    pub path: String,
    pub change: GitChangeKind,
    pub staged: bool,
    pub added: Option<u64>,
    pub removed: Option<u64>,
}

// `worktree` is set when the thread works in its own git worktree, whose branch stays fixed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct GitStatusView {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub remote: Option<String>,
    pub default_branch: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub worktree: bool,
    pub files: Vec<GitFileView>,
    // Changed files left out to keep the reply small.
    pub omitted: u32,
}

// `committed_at` is milliseconds since the epoch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct GitBranchView {
    pub name: String,
    pub is_remote: bool,
    pub is_current: bool,
    pub ahead: u32,
    pub behind: u32,
    pub committed_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct GitPushView {
    pub remote: String,
    pub branch: String,
    pub set_upstream: bool,
    #[serde(default)]
    pub pull_request_url: Option<String>,
}
