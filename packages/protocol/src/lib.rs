pub mod commands;
pub mod envelope;
pub mod errors;
pub mod events;
pub mod views;

#[cfg(test)]
mod fixtures;

pub use commands::{ApprovalDecision, Command, CommandResult, Disposition};
pub use envelope::{Body, Envelope, HandshakeFrame, Outcome};
pub use errors::{ErrorCode, ProtocolError};
pub use events::{Event, TurnStatus};

pub const PROTOCOL_VERSION: u16 = 1;
pub const MIN_PROTOCOL_VERSION: u16 = 1;

pub mod capability {
    pub const THREADS: &str = "threads.v1";
    pub const TERMINAL: &str = "terminal.v1";
    pub const FILES: &str = "files.v1";
}
