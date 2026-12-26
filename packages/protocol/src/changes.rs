use serde::{Deserialize, Serialize};

use crate::git::GitChangeKind;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct TurnChanges {
    pub turn: u32,
    pub files: u32,
    pub added: u64,
    pub removed: u64,
}

// `turn` is the number in `TurnChanges`, never a count of the prompts on screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ChangeScope {
    Turn { turn: u32 },
    Thread,
    Uncommitted,
}

// Paths are relative to the thread's folder; `added` and `removed` are null for a binary file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ChangedFileView {
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub old_path: Option<String>,
    pub change: GitChangeKind,
    pub added: Option<u64>,
    pub removed: Option<u64>,
    pub binary: bool,
}

// `total`, `added` and `removed` count every file, the `omitted` ones too. `tooLarge` counts new files left out of the
// comparison. `live`: compared with the folder as it is now, so asking again can answer differently.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ChangesView {
    pub files: Vec<ChangedFileView>,
    pub total: u32,
    pub added: u64,
    pub removed: u64,
    pub omitted: u32,
    pub too_large: u32,
    pub live: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum NoteSide {
    Old,
    New,
}

// `from` and `to` are 1-based and inclusive lines of that side; `quote` holds exactly those lines.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ReviewNoteInput {
    pub path: String,
    pub side: NoteSide,
    pub from: u32,
    pub to: u32,
    pub quote: Vec<String>,
    pub text: String,
}
