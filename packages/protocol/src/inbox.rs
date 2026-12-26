use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum InboxReason {
    Approval,
    Question,
    Failed,
    Running,
    Done,
}

// The thread itself comes through `listThreads`, `listBotThreads` and their events; a client joins them by id. `jobId` is
// the job that needs the user when the thread is there for it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct InboxEntryView {
    pub thread_id: String,
    pub reason: InboxReason,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub job_id: Option<String>,
}

// Each group newest first. `jobs` need the user and have no thread that could stand for them, so none of them is in a group.
// `count` is what the desktop shows as the Inbox's badge: needs you, unread and `jobs`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct InboxView {
    pub needs_you: Vec<InboxEntryView>,
    pub working: Vec<InboxEntryView>,
    pub unread: Vec<InboxEntryView>,
    pub count: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<String>>", optional))]
    pub jobs: Vec<String>,
}
