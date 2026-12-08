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

// `toggles` lists only the switches the desktop lets a phone change; a client shows the keys it knows.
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
