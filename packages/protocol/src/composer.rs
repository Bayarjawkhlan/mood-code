use serde::{Deserialize, Serialize};

use crate::settings::AccessLevel;
use crate::views::FileKind;

// `newThread` without a project is a thread with no project; without an account it is the one a new thread starts with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ComposerTarget {
    Thread {
        thread_id: String,
    },
    NewThread {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        project_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        provider_id: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum ComposerCommandKind {
    Command,
    Skill,
}

// `name` has no leading slash. `inserts`: picking it puts the text of `readComposerCommand` in the message, and
// sending `/name` is refused.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ComposerCommandView {
    pub name: String,
    pub description: String,
    pub kind: ComposerCommandKind,
    #[serde(default)]
    pub argument_hint: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub inserts: bool,
}

// `path` is relative to the searched folder; `mention` is what goes in the message, quoted when the path needs it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FileMatch {
    pub path: String,
    pub kind: FileKind,
    pub mention: String,
}

// A truncated text cannot be edited without losing its end.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct QueuedPromptView {
    pub id: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub text_truncated: bool,
    pub image_count: u32,
}

// A null model or effort means the agent's own default.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ThreadChoice {
    pub provider_id: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub access: AccessLevel,
}
