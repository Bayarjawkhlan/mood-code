use serde::{Deserialize, Serialize};

use crate::views::ModelPick;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AccessLevel {
    Supervised,
    AutoEdits,
    Auto,
    Full,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AccountState {
    Authenticated,
    NotSignedIn,
    NotInstalled,
    Disabled,
    Checking,
}

// `email` is masked by the desktop before it leaves the computer; tokens and keys never do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ProviderAccountView {
    pub id: String,
    pub name: String,
    pub agent: String,
    pub state: AccountState,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub plan: Option<String>,
    pub can_sign_in: bool,
    pub can_sign_out: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SettingToggle {
    pub key: String,
    pub value: bool,
}

// A whole number the desktop lets a phone change, from `min` to `max`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SettingNumber {
    pub key: String,
    pub value: u32,
    pub min: u32,
    pub max: u32,
}

// `value` is one of `options`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SettingPick {
    pub key: String,
    pub value: String,
    pub options: Vec<String>,
}

// `model` null is the account's default model.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FallbackStep {
    pub provider_id: String,
    pub model: Option<String>,
}

// The first account with room is taken. A step whose account is off or gone is skipped. `addable` are the accounts that
// can still be added.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct FallbackChainView {
    pub steps: Vec<FallbackStep>,
    pub addable: Vec<String>,
    pub max: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum SnoozeDay {
    Today,
    Tomorrow,
    Monday,
    Tuesday,
    Wednesday,
    Thursday,
    Friday,
    Saturday,
    Sunday,
}

// `time` is "HH:MM" on the desktop's clock.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SnoozePresetView {
    After { minutes: u32 },
    At { day: SnoozeDay, time: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SnoozePresetsView {
    pub presets: Vec<SnoozePresetView>,
    pub max: u32,
    pub max_minutes: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum HelperRole {
    ThreadTitles,
    CommitMessages,
    JobReviews,
}

// Who does a small job for the desktop. `providerId` null: the thread's own account for titles, the default agent for
// commit messages, the builder for reviews. `model` null: the cheapest one, or the account's usual one for reviews.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct HelperView {
    pub role: HelperRole,
    pub provider_id: Option<String>,
    pub model: Option<String>,
    pub choices: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AgentSettingsView {
    pub numbers: Vec<SettingNumber>,
    pub picks: Vec<SettingPick>,
    pub fallback: FallbackChainView,
    pub snooze: SnoozePresetsView,
    pub helpers: Vec<HelperView>,
}

// In the order of the model menu before favorites go first, hidden ones included.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct AccountModelView {
    pub id: String,
    pub name: String,
    pub favorite: bool,
    pub hidden: bool,
    pub custom: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AccountModelChange {
    Favorite { favorite: bool },
    Hidden { hidden: bool },
    MoveUp,
    MoveDown,
}

// `toggles` lists only the switches the desktop lets a phone change; a client shows the keys it knows. `agents` comes from
// a desktop that lists `agentSettings.v1`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ServerSettingsView {
    pub access: AccessLevel,
    // Null starts new threads on the default agent's first connection with its CLI's default model.
    #[serde(default)]
    pub default_model: Option<ModelPick>,
    pub accounts: Vec<ProviderAccountView>,
    pub toggles: Vec<SettingToggle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts", ts(optional))]
    pub agents: Option<Box<AgentSettingsView>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "setting",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SettingChange {
    Access {
        access: AccessLevel,
    },
    DefaultModel {
        #[serde(default)]
        pick: Option<ModelPick>,
    },
    Toggle {
        key: String,
        value: bool,
    },
    // The rest needs `agentSettings.v1`.
    Number {
        key: String,
        value: u32,
    },
    Pick {
        key: String,
        value: String,
    },
    // The whole chain in its new order; empty is no fallback. `seen` is the chain the client changed: the desktop answers
    // `invalidState` when it has another one by now.
    FallbackChain {
        steps: Vec<FallbackStep>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        seen: Option<Vec<FallbackStep>>,
    },
    // The whole list, at least one; the desktop sorts it soonest first. `seen` as above.
    SnoozePresets {
        presets: Vec<SnoozePresetView>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[cfg_attr(feature = "ts", ts(optional))]
        seen: Option<Vec<SnoozePresetView>>,
    },
    // Another account starts without a model.
    Helper {
        role: HelperRole,
        provider_id: Option<String>,
        model: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum AccountActionKind {
    SignIn,
    SignOut,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum UsageRange {
    #[serde(rename = "24h")]
    Day,
    #[serde(rename = "7d")]
    Week,
    #[serde(rename = "30d")]
    Month,
    #[serde(rename = "90d")]
    Quarter,
}

// `cost` is USD at full API rates and null when none of the tokens has a price.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct UsageAmount {
    #[serde(default)]
    pub cost: Option<f64>,
    pub tokens: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct UsagePoint {
    pub start: u64,
    #[serde(default)]
    pub cost: Option<f64>,
    pub tokens: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct UsageProviderView {
    pub agent: String,
    pub name: String,
    #[serde(default)]
    pub cost: Option<f64>,
    pub tokens: u64,
}

// `series` is hourly for 24h and daily otherwise, oldest first.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct UsageView {
    pub range: UsageRange,
    pub hourly: bool,
    pub total: UsageAmount,
    pub series: Vec<UsagePoint>,
    pub providers: Vec<UsageProviderView>,
    pub scanned_at: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum LimitWindowKind {
    Session,
    Weekly,
    WeeklyModel,
    Other,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct LimitWindowView {
    pub kind: LimitWindowKind,
    #[serde(default)]
    pub label: Option<String>,
    pub used_fraction: f64,
    #[serde(default)]
    pub resets_at: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum LimitsStatus {
    Fresh,
    Stale,
    TokenExpired,
    KeychainDenied,
    NotSignedIn,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct ProviderLimitsView {
    pub id: String,
    pub name: String,
    pub agent: String,
    pub status: LimitsStatus,
    pub windows: Vec<LimitWindowView>,
    #[serde(default)]
    pub fetched_at: Option<u64>,
}
