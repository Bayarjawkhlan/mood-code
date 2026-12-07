use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum ErrorCode {
    BadRequest,
    UnsupportedVersion,
    UnknownCommand,
    NotFound,
    InvalidState,
    DesktopNotReady,
    Timeout,
    RateLimited,
    TooLarge,
    StaleCursor,
    ForbiddenPath,
    Internal,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ProtocolError {
    pub code: ErrorCode,
    pub message: String,
    pub retryable: bool,
}

impl ProtocolError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        let retryable = matches!(
            code,
            ErrorCode::DesktopNotReady | ErrorCode::Timeout | ErrorCode::RateLimited
        );
        Self {
            code,
            message: message.into(),
            retryable,
        }
    }
}
