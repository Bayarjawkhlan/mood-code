use serde::{Deserialize, Serialize};

use crate::settings::AccessLevel;
use crate::views::{ModelPick, ProjectView};

// `shortName` is the owner's own, null when it comes from the name. A null `model` follows the last pick on the desktop.
// `access` is what a new thread starts with either way.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ProjectDetail {
    pub project: ProjectView,
    pub short_name: Option<String>,
    pub model: Option<ModelPick>,
    pub access: AccessLevel,
    pub worktree_default: bool,
    pub threads: u32,
}

// Null takes the short name from the project's name again, and removes the icon or picture.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ProjectChange {
    Name { name: String },
    ShortName { short_name: Option<String> },
    Color { color: String },
    Icon { icon: Option<String> },
    Pinned { pinned: bool },
    Hidden { hidden: bool },
    Archived { archived: bool },
    Model { model: ModelPick },
    Access { access: AccessLevel },
    // Model and access follow the last pick and the settings again.
    FollowLast,
    WorktreeDefault { on: bool },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ProjectPicture {
    pub media_type: String,
    pub data_base64: String,
}

// `projectId`: this folder is a project already.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FolderView {
    pub name: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    #[cfg_attr(feature = "ts", ts(as = "Option<bool>", optional))]
    pub git: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub project_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ProjectRemovalLook {
    pub id: String,
    pub title: String,
    pub text: String,
    pub threads: u32,
    pub running: u32,
}
