use serde::{Deserialize, Serialize};

use crate::views::PromptImage;

// `filesOnly`: the agent cannot take its conversation back, so only the files can go back to before a prompt.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum RewindMode {
    Chat,
    FilesOnly,
    None,
}

// What the thread allows whether or not a turn runs; a rewind is also refused while one does.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ThreadActions {
    pub rename: bool,
    pub pin: bool,
    pub fork: bool,
    pub fork_from_prompt: bool,
    pub rewind: RewindMode,
}

// What this prompt allows; the thread's own `ThreadActions` has to allow it too.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct PromptActions {
    pub rewind: bool,
    pub restore_files: bool,
    pub fork: bool,
}

// `imagesOmitted` counts images too large for the reply; they are gone from the chat and not sent back.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct RewoundPrompt {
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub text_truncated: bool,
    pub images: Vec<PromptImage>,
    pub images_omitted: u32,
}
