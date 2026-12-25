mod acp;
pub mod approval;
pub(crate) mod ask;
pub mod attachments;
mod claude;
mod codex;
mod edits;
mod gemini;
pub mod handoff;
pub mod host;
mod ledger;
mod limits;
mod muse;
mod no_push;
pub mod ollama;
pub mod oneshot;
mod opencode;
pub mod provider;
mod question;
pub mod title;

use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;

pub use crate::providers::usage::UsageWindow;
pub use approval::{ApprovalFacts, UserOnly};
pub use host::SessionHost;
pub use oneshot::RunsState;

pub const IDLE_CLOSE_AFTER: std::time::Duration = std::time::Duration::from_secs(10 * 60);

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum AgentKind {
    Claude,
    Codex,
    OpenCode,
    Gemini,
    Muse,
    Cursor,
    Qwen,
    Minimax,
    Grok,
    Kiro,
    Kimi,
    Cline,
    Pi,
    // Claude Code against a local Ollama server.
    Ollama,
    // Each instance is one agent the user added by its ACP launch command.
    Custom,
}

// Every kind the ACP adapter drives; a pattern, so each `match` on a kind still lists them all.
macro_rules! acp_kinds {
    () => {
        AgentKind::Gemini
            | AgentKind::Muse
            | AgentKind::Cursor
            | AgentKind::Qwen
            | AgentKind::Minimax
            | AgentKind::Grok
            | AgentKind::Kiro
            | AgentKind::Kimi
            | AgentKind::Cline
            | AgentKind::Pi
            | AgentKind::Custom
    };
}
pub(crate) use acp_kinds;

// Every kind that runs the `claude` CLI.
macro_rules! claude_kinds {
    () => {
        AgentKind::Claude | AgentKind::Ollama
    };
}
pub(crate) use claude_kinds;

impl AgentKind {
    // The kinds whose CLI can be started with no way to write at all. The others only promise to ask first.
    pub fn can_be_read_only(self) -> bool {
        matches!(self, claude_kinds!() | Self::Codex)
    }

    pub const ALL: [AgentKind; 15] = [
        AgentKind::Claude,
        AgentKind::Codex,
        AgentKind::OpenCode,
        AgentKind::Gemini,
        AgentKind::Muse,
        AgentKind::Cursor,
        AgentKind::Qwen,
        AgentKind::Minimax,
        AgentKind::Grok,
        AgentKind::Kiro,
        AgentKind::Kimi,
        AgentKind::Cline,
        AgentKind::Pi,
        AgentKind::Ollama,
        AgentKind::Custom,
    ];

    pub fn id(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
            Self::OpenCode => "opencode",
            Self::Gemini => "gemini",
            Self::Muse => "muse",
            Self::Cursor => "cursor",
            Self::Qwen => "qwen",
            Self::Minimax => "minimax",
            Self::Grok => "grok",
            Self::Kiro => "kiro",
            Self::Kimi => "kimi",
            Self::Cline => "cline",
            Self::Pi => "pi",
            Self::Ollama => "ollama",
            Self::Custom => "custom",
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum Access {
    #[serde(alias = "readOnly")]
    Supervised,
    #[default]
    #[serde(alias = "edit")]
    AutoEdits,
    Auto,
    Full,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ApprovalKind {
    Command,
    FileChange,
    Tool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ApprovalDecision {
    Once,
    Session,
    Deny,
}

// Refs saved before provider instances existed have no `instanceId`; they resolve to the instance with the same kind
// and config folder (see `providers::Registry::find`).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct InstanceRef {
    pub provider: AgentKind,
    pub config_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instance_id: Option<String>,
}

pub type AccountRef = InstanceRef;

impl InstanceRef {
    pub fn new(provider: AgentKind, config_dir: Option<String>) -> Self {
        Self {
            provider,
            config_dir,
            instance_id: None,
        }
    }

    fn config_root(&self) -> crate::error::AppResult<PathBuf> {
        crate::providers::accounts::config_path(self.provider, self.config_dir.as_deref())
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SessionOptions {
    pub model: Option<String>,
    pub effort: Option<String>,
    #[serde(default)]
    pub fast: bool,
    #[serde(default)]
    pub ultracode: bool,
    #[serde(default)]
    pub access: Access,
    // Folders outside the working folder the agent may read: Claude `--add-dir`, Codex writable roots.
    #[serde(default)]
    pub extra_dirs: Vec<String>,
    // Commits and pull requests the agent makes leave out the line that credits it, where the CLI has a setting for it.
    #[serde(default)]
    pub leave_out_credits: bool,
    // The page asks for suggested prompts; the host has the last word on which threads get them.
    #[serde(default)]
    pub suggest_prompts: bool,
    // Set by the app when it opens a job's reviewer or planner. Never read from the page, which could switch it off.
    #[serde(skip)]
    pub read_only: bool,
    // A read-only session that may still search and read the web. Set by the app too.
    #[serde(skip)]
    pub reads_web: bool,
}

impl SessionOptions {
    pub fn locked(self) -> Self {
        Self {
            access: Access::Supervised,
            ultracode: false,
            suggest_prompts: false,
            read_only: true,
            ..self
        }
    }
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ImageInput {
    pub media_type: String,
    pub data_base64: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub provider_session_id: Option<String>,
    pub running: bool,
    pub pending_start: Option<claude::Start>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum NextPromptGuess {
    Text { text: String },
    Nothing,
    // Nobody waits for it any more, or its session was closed meanwhile: it says nothing about the turn.
    Stopped,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SubagentStatus {
    Running,
    Done,
    Failed,
    Stopped,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SessionEvent {
    Started {
        provider_session_id: String,
    },
    TextDelta {
        text: String,
        parent_tool_use_id: Option<String>,
    },
    Text {
        text: String,
        parent_tool_use_id: Option<String>,
    },
    Tool {
        id: String,
        name: String,
        detail: String,
        parent_tool_use_id: Option<String>,
    },
    ToolResult {
        id: String,
        output: String,
        is_error: bool,
    },
    // What an edit tool changed, sent after its `Tool` (or with its result when the CLI reports it late).
    ToolEdits {
        id: String,
        edits: Vec<edits::ToolEdit>,
    },
    Thinking {
        text: String,
        parent_tool_use_id: Option<String>,
    },
    Subagent {
        id: String,
        name: String,
        description: String,
        status: SubagentStatus,
    },
    // Tokens the running turn used since the last such event; the page adds them up.
    TurnTokens {
        tokens: u64,
    },
    TurnDone {
        ok: bool,
        stopped: bool,
        cost_usd: Option<f64>,
        duration_ms: Option<u64>,
    },
    // The agent's guess of the owner's next message, which comes after the turn's `TurnDone`.
    PromptSuggestion {
        text: String,
    },
    Usage {
        account: AccountRef,
        windows: Vec<UsageWindow>,
    },
    // The account hit its usage limit; `resets_at` (Unix ms) is null when the CLI did not say when it resets.
    LimitReached {
        resets_at: Option<i64>,
    },
    Notice {
        message: String,
    },
    // The CLI had to start again for the thread's new options, and this many background tasks went with it.
    BackgroundEnded {
        count: usize,
    },
    Error {
        message: String,
    },
    ApprovalRequested {
        request_id: String,
        kind: ApprovalKind,
        tool: String,
        detail: String,
    },
    // `decision` is null when the request went away unanswered: the turn ended or the CLI withdrew it.
    ApprovalResolved {
        request_id: String,
        decision: Option<ApprovalDecision>,
    },
    QuestionRequested {
        request_id: String,
        questions: Vec<question::QuestionPrompt>,
    },
    // `answers` is null when the request went away unanswered: declined, the turn ended or the CLI withdrew it.
    QuestionResolved {
        request_id: String,
        answers: Option<Vec<String>>,
    },
    // A note the agent saved with the memory tool, shown like a curator change with its Undo.
    Memory {
        change: crate::memory::Applied,
    },
    Exited {},
}

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub models: Vec<CatalogModel>,
    pub commands: Vec<CatalogCommand>,
    pub account: Option<CatalogAccount>,
    pub fast_unavailable: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogModel {
    pub id: String,
    pub display_name: String,
    pub description: String,
    pub efforts: Vec<String>,
    pub default_effort: Option<String>,
    pub supports_fast: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogCommand {
    pub name: String,
    pub description: String,
    pub argument_hint: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CatalogAccount {
    pub email: Option<String>,
    pub plan: Option<String>,
}

pub type EventSink = Arc<dyn Fn(SessionEvent) + Send + Sync>;

#[derive(Default)]
struct MemoryWatch {
    vault: Option<PathBuf>,
    thread_id: Option<String>,
    reported: std::collections::HashSet<String>,
}

#[derive(Clone)]
pub struct SinkSlot {
    sink: Arc<RwLock<EventSink>>,
    memory: Arc<std::sync::Mutex<MemoryWatch>>,
}

impl SinkSlot {
    fn new(sink: EventSink) -> Self {
        Self {
            sink: Arc::new(RwLock::new(sink)),
            memory: Arc::default(),
        }
    }

    fn replace(&self, sink: EventSink) {
        if let Ok(mut slot) = self.sink.write() {
            *slot = sink;
        }
    }

    fn watch_memory(&self, vault: Option<PathBuf>, thread_id: Option<&str>) {
        if let Ok(mut memory) = self.memory.lock() {
            memory.vault = vault;
            if let Some(thread_id) = thread_id {
                memory.thread_id = Some(thread_id.to_string());
            }
        }
    }

    fn thread_id(&self) -> String {
        self.memory
            .lock()
            .ok()
            .and_then(|memory| memory.thread_id.clone())
            .unwrap_or_default()
    }

    fn emit(&self, event: SessionEvent) {
        let sink = match self.sink.read() {
            Ok(slot) => slot.clone(),
            Err(_) => return,
        };
        let saved = match &event {
            SessionEvent::ToolResult {
                output,
                is_error: false,
                ..
            } => self.saved_note(output),
            _ => None,
        };
        sink(event);
        if let Some(change) = saved {
            sink(SessionEvent::Memory { change });
        }
    }

    fn saved_note(&self, output: &str) -> Option<crate::memory::Applied> {
        let mut memory = self.memory.lock().ok()?;
        let vault = memory.vault.clone()?;
        let change = crate::memory::saved_by_tool(&vault, output)?;
        let reported = format!(
            "{}\n{}",
            change.path,
            change.undo.previous.as_deref().unwrap_or_default()
        );
        if !memory.reported.insert(reported) {
            return None;
        }
        crate::memory::record_changes(
            &vault,
            std::slice::from_ref(&change),
            memory.thread_id.as_deref(),
        );
        Some(change)
    }
}

// Ids end up in file paths and CLI arguments, so only the characters of UUIDs and similar ids pass.
pub(crate) fn is_safe_id(id: &str) -> bool {
    !id.is_empty()
        && !id.starts_with('-')
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub(crate) fn truncate(text: &str, max_chars: usize) -> String {
    match text.char_indices().nth(max_chars) {
        Some((index, _)) => format!("{}…", &text[..index]),
        None => text.to_string(),
    }
}

fn str_at(value: &Value, pointer: &str) -> Option<String> {
    value
        .pointer(pointer)
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn tool_detail(input: &Value) -> String {
    for key in [
        "command",
        "file_path",
        "path",
        "pattern",
        "url",
        "query",
        "description",
    ] {
        if let Some(text) = input[key].as_str() {
            return truncate(text, 300);
        }
    }
    truncate(&input.to_string(), 300)
}

fn scratch_cwd() -> PathBuf {
    std::env::temp_dir().join("mood-code-catalog")
}
