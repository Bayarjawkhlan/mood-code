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

// The thread itself comes through `listThreads`, `listBotThreads` and their events; a client joins them by id.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct InboxEntryView {
    pub thread_id: String,
    pub reason: InboxReason,
}

// Each group newest first. `count` is what the desktop shows as the Inbox's badge: needs you plus unread.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct InboxView {
    pub needs_you: Vec<InboxEntryView>,
    pub working: Vec<InboxEntryView>,
    pub unread: Vec<InboxEntryView>,
    pub count: u32,
}
