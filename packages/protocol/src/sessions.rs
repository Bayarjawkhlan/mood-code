use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum SessionSource {
    Claude,
    Codex,
    Opencode,
    Cursor,
    Gemini,
    Antigravity,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SessionTextPart {
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub is_match: bool,
}

// `folder` starts with `~` inside the home folder. `projectId` is the project the folder is in, and `threadId` the thread
// it was already imported as.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub source: SessionSource,
    pub id: String,
    pub agent: String,
    pub title: String,
    pub first_prompt: String,
    pub folder: Option<String>,
    pub folder_exists: bool,
    pub branch: Option<String>,
    pub model: Option<String>,
    pub turns: u32,
    pub started_at: Option<u64>,
    pub updated_at: u64,
    pub can_import: bool,
    // Where the query was found; empty without one.
    pub snippet: Vec<SessionTextPart>,
    pub project_id: Option<String>,
    pub thread_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SessionSourceCount {
    pub source: SessionSource,
    pub label: String,
    pub count: u32,
}

// `folder`: the project the session ran in, or no project when it ran in none.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SessionPlace {
    Folder,
    NoProject,
    Project { project_id: String },
}
