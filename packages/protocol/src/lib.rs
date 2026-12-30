pub mod actions;
pub mod automations;
pub mod bots;
pub mod changes;
pub mod commands;
pub mod composer;
pub mod envelope;
pub mod errors;
pub mod events;
pub mod git;
pub mod inbox;
pub mod issues;
pub mod jobs;
pub mod previews;
pub mod projects;
pub mod pull_requests;
pub mod push;
pub mod schedules;
pub mod search;
pub mod sessions;
pub mod settings;
pub mod simulators;
pub mod views;
pub mod worktrees;

#[cfg(feature = "crypto")]
pub mod cipher;
#[cfg(feature = "crypto")]
pub mod handshake;

#[cfg(test)]
mod fixtures;
#[cfg(all(test, feature = "crypto"))]
mod vectors;

pub use commands::{
    ApprovalDecision, Command, CommandResult, DesktopPending, Disposition, FileExpected, FileMove,
    FileTransferMode,
};
pub use envelope::{Body, Envelope, HandshakeFrame, Outcome};
pub use errors::{ErrorCode, ProtocolError};
pub use events::{Event, TurnStatus};

pub const PROTOCOL_VERSION: u16 = 1;
pub const MIN_PROTOCOL_VERSION: u16 = 1;

pub mod capability {
    pub const THREADS: &str = "threads.v1";
    pub const TERMINAL: &str = "terminal.v1";
    pub const FILES: &str = "files.v1";
    pub const QUESTIONS: &str = "questions.v1";
    pub const DESKTOP: &str = "desktop.v1";
    pub const NEW_THREAD: &str = "newThread.v1";
    pub const PROMPT_IMAGES: &str = "promptImages.v1";
    pub const ARCHIVE: &str = "archive.v1";
    pub const RUNS_ON: &str = "runsOn.v1";
    pub const UNREAD: &str = "unread.v1";
    pub const SERVER_SETTINGS: &str = "serverSettings.v1";
    pub const USAGE: &str = "usage.v1";
    pub const WORKTREE: &str = "worktree.v1";
    pub const PULL_REQUESTS: &str = "pullRequests.v1";
    pub const GIT: &str = "git.v1";
    pub const INBOX: &str = "inbox.v1";
    pub const SCHEDULES: &str = "schedules.v1";
    pub const COMPOSER: &str = "composer.v1";
    pub const THREAD_CHOICE: &str = "threadChoice.v1";
    pub const TURN_CHANGES: &str = "turnChanges.v1";
    pub const REVIEW_NOTES: &str = "reviewNotes.v1";
    pub const THREAD_ACTIONS: &str = "threadActions.v1";
    pub const BOTS: &str = "bots.v1";
    pub const JOBS: &str = "jobs.v1";
    pub const ISSUES: &str = "issues.v1";
    pub const AUTOMATIONS: &str = "automations.v1";
    pub const PROJECTS: &str = "projects.v1";
    pub const WORKTREES: &str = "worktrees.v1";
    pub const SEARCH: &str = "search.v1";
    pub const SESSIONS: &str = "sessions.v1";
    pub const SIMULATORS: &str = "simulators.v1";
    pub const AGENT_SETTINGS: &str = "agentSettings.v1";
    pub const PUSH: &str = "push.v1";
    pub const FILE_PIECES: &str = "filePieces.v1";
}
