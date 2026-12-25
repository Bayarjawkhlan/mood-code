use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct WorktreeThreadView {
    pub thread_id: String,
    pub title: String,
    pub settled: bool,
    pub running: bool,
}

// `complete` false: the desktop stopped counting, so there may be more.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct WorktreeIgnored {
    pub count: u32,
    pub complete: bool,
}

// `unpushed` counts commits that exist only here. `state` says the same in the desktop's words, empty when there is
// nothing to lose. `size` is null unless it was asked for. `blocked` says why it cannot be removed now. `kept`: no
// cleanup takes it. `mergeThreadId` is the thread to merge it into its base by.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct WorktreeView {
    pub id: String,
    pub project_id: String,
    pub branch: Option<String>,
    pub base: Option<String>,
    pub folder: String,
    pub missing: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub unreadable: bool,
    pub merged: bool,
    pub uncommitted: u32,
    pub unpushed: u32,
    pub ignored: WorktreeIgnored,
    pub size: Option<u64>,
    pub threads: Vec<WorktreeThreadView>,
    pub kept: bool,
    pub state: Vec<String>,
    pub blocked: Option<String>,
    pub merge_thread_id: Option<String>,
}

// A worktree that was removed and can come back; any of its threads brings it back for all of them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct RemovedWorktreeView {
    pub project_id: String,
    pub branch: String,
    pub base: String,
    pub threads: Vec<WorktreeThreadView>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum WorktreeRef {
    Thread {
        thread_id: String,
    },
    Listed {
        project_id: String,
        worktree_id: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct WorktreeCommit {
    pub commit: String,
    pub summary: String,
}

// Commits on no branch. `named` has the newest of them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct WorktreeLooseCommits {
    pub count: u32,
    pub named: Vec<WorktreeCommit>,
}

// `lines` is the desktop's question. `losesWork`: files or `loose` commits are deleted that are nowhere else, or commits
// stay on a branch that is not merged. `unmergedUnknown`: Git could not compare the branch with its base, and `unmerged`
// says nothing. `confirm` is a second question the desktop asks when work is lost or another branch is checked out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct WorktreeLook {
    pub id: String,
    pub title: String,
    pub lines: Vec<String>,
    pub loses_work: bool,
    pub uncommitted: u32,
    pub unmerged: u32,
    pub ignored: Option<WorktreeIgnored>,
    pub confirm: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub unmerged_unknown: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub loose: Option<WorktreeLooseCommits>,
}

// `commits` is null when the desktop could not count them. `squashTitle` names the one commit of a squash. `afterwards`
// says what happens to the threads and `ignoredText` what is lost when the worktree goes too. `removeBlocked` says why the
// worktree has to stay; a merge that is to remove it is then refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct WorktreeMergeLook {
    pub id: String,
    pub title: String,
    pub text: String,
    pub branch: String,
    pub base: String,
    pub commits: Option<u32>,
    pub squash_title: String,
    pub afterwards: String,
    pub ignored_text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub remove_blocked: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum ThreadWorktreeState {
    Planned,
    Here,
    Removed,
}

// `planned` is made with the first prompt. `intoParent`: `mergeIntoParent` can bring its files to the thread above it, and
// `unmergedFiles` counts those that are not there yet.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ThreadWorktreeView {
    pub branch: String,
    pub base: String,
    pub state: ThreadWorktreeState,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub into_parent: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub unmerged_files: Option<u32>,
}
