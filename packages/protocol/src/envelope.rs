use serde::{Deserialize, Serialize};

use crate::PROTOCOL_VERSION;
use crate::commands::{Command, CommandResult};
use crate::errors::{ErrorCode, ProtocolError};
use crate::events::Event;

pub const MAX_HANDSHAKE_FRAME_BYTES: usize = 4 * 1024;
pub const MAX_FRAME_BYTES: usize = 4 * 1024 * 1024;

pub mod close_code {
    pub const GOING_AWAY: u16 = 1001;
    pub const BAD_FRAME: u16 = 4400;
    pub const REVOKED: u16 = 4403;
    pub const TOO_SLOW: u16 = 4408;
    pub const REPLACED: u16 = 4409;
    pub const UNSUPPORTED_VERSION: u16 = 4426;
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Envelope {
    pub protocol_version: u16,
    #[serde(flatten)]
    pub body: Body,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Body {
    Request { id: String, command: Command },
    Reply { id: String, outcome: Outcome },
    Event { event: Event },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Outcome {
    Ok { result: Box<CommandResult> },
    Error { error: ProtocolError },
}

impl Envelope {
    pub fn request(id: impl Into<String>, command: Command) -> Self {
        Self::new(Body::Request {
            id: id.into(),
            command,
        })
    }

    pub fn reply(id: impl Into<String>, outcome: Outcome) -> Self {
        Self::new(Body::Reply {
            id: id.into(),
            outcome,
        })
    }

    pub fn event(event: Event) -> Self {
        Self::new(Body::Event { event })
    }

    fn new(body: Body) -> Self {
        Self {
            protocol_version: PROTOCOL_VERSION,
            body,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum HandshakeMode {
    Connect,
    Pair,
}

// Field order matches ts/client/crypto.ts so the MCR1 test vectors compare byte for byte.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum HandshakeFrame {
    Hs1(Hs1),
    Hs2(Hs2),
    HsError(HsError),
    // Pairing a desktop by code: the client asks for the remote's static key in plaintext, then closes.
    KeyRequest(KeyRequest),
    DesktopKey(DesktopKey),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct KeyRequest {
    pub protocol_version: u16,
}

// Unauthenticated: the client shows the key's fingerprint, the remote shows its own, and the user compares them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct DesktopKey {
    pub k: String,
    pub n: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Hs1 {
    pub protocol_version: u16,
    pub mode: HandshakeMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub token_id: Option<String>,
    pub e: String,
    #[serde(rename = "box")]
    pub sealed: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct Hs2 {
    pub e: String,
    #[serde(rename = "box")]
    pub sealed: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct HsError {
    pub code: ErrorCode,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub min: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub max: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ConnectPayload {
    pub device_id: String,
    pub device_pk: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct PairPayload {
    pub device_pk: String,
    pub device_name: String,
    pub platform: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AcceptPayload {
    pub device_id: String,
}
