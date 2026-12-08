use serde::{Deserialize, Serialize};

use crate::errors::ProtocolError;
use crate::views::{ApprovalView, ChatItemView, QuestionView, ThreadSummary};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum TurnStatus {
    Done,
    Failed,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Event {
    ThreadCreated {
        thread: ThreadSummary,
    },
    ThreadUpdated {
        thread: ThreadSummary,
    },
    ThreadRemoved {
        thread_id: String,
    },
    ChatItemAppended {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        sub_thread_id: Option<String>,
        item: ChatItemView,
    },
    ChatItemUpdated {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        sub_thread_id: Option<String>,
        item: ChatItemView,
    },
    ChatItemStreaming {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        sub_thread_id: Option<String>,
        item_id: String,
        append: String,
    },
    TranscriptReset {
        thread_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        sub_thread_id: Option<String>,
        epoch: String,
    },
    PermissionRequested {
        thread_id: String,
        approval: ApprovalView,
    },
    PermissionResolved {
        thread_id: String,
        request_id: String,
    },
    QuestionRequested {
        thread_id: String,
        question: QuestionView,
    },
    QuestionResolved {
        thread_id: String,
        request_id: String,
    },
    TurnEnded {
        thread_id: String,
        status: TurnStatus,
        #[serde(default)]
        duration_ms: Option<u64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        cost_usd: Option<f64>,
    },
    DesktopStatus {
        ready: bool,
    },
    Error {
        error: ProtocolError,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        thread_id: Option<String>,
    },
    TerminalOutput {
        terminal_id: String,
        data: String,
    },
    TerminalExited {
        terminal_id: String,
        #[serde(default)]
        code: Option<i32>,
    },
    DeviceRevoked {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        reason: Option<String>,
    },
    // Clients ignore events from a newer desktop instead of failing the whole frame.
    #[serde(other)]
    #[cfg_attr(feature = "ts", ts(skip))]
    Unknown,
}

impl Event {
    pub fn thread_id(&self) -> Option<&str> {
        match self {
            Self::ThreadCreated { thread } | Self::ThreadUpdated { thread } => Some(&thread.id),
            Self::ThreadRemoved { thread_id }
            | Self::ChatItemAppended { thread_id, .. }
            | Self::ChatItemUpdated { thread_id, .. }
            | Self::ChatItemStreaming { thread_id, .. }
            | Self::TranscriptReset { thread_id, .. }
            | Self::PermissionRequested { thread_id, .. }
            | Self::PermissionResolved { thread_id, .. }
            | Self::QuestionRequested { thread_id, .. }
            | Self::QuestionResolved { thread_id, .. }
            | Self::TurnEnded { thread_id, .. } => Some(thread_id),
            Self::Error { thread_id, .. } => thread_id.as_deref(),
            Self::DesktopStatus { .. }
            | Self::TerminalOutput { .. }
            | Self::TerminalExited { .. }
            | Self::DeviceRevoked { .. }
            | Self::Unknown => None,
        }
    }
}
