use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum SimulatorPlatform {
    Ios,
    Android,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum SimulatorState {
    Shutdown,
    Booting,
    Booted,
    ShuttingDown,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum SimulatorKind {
    Phone,
    Tablet,
    Watch,
    Tv,
    Headset,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SimulatorUser {
    pub thread_id: String,
    pub name: String,
}

// `runtime` is such as "iOS 27.0" or "API 35". `takesInput` is false for a watch, a TV and a headset, which can only be
// watched. `usedBy` are agents whose running turn used the device; a client says so and does not block.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SimulatorView {
    pub id: String,
    pub platform: SimulatorPlatform,
    pub name: String,
    pub runtime: Option<String>,
    pub state: SimulatorState,
    pub kind: SimulatorKind,
    pub takes_input: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[cfg_attr(feature = "ts", ts(as = "Option<Vec<SimulatorUser>>", optional))]
    pub used_by: Vec<SimulatorUser>,
}

// What the computer lacks for a platform, in the words of its own Settings → Simulators.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub struct SimulatorNote {
    pub platform: SimulatorPlatform,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum SimulatorKey {
    Home,
    Back,
    Enter,
    Lock,
    Unlock,
}

// Places are fractions of the picture as it was sent, 0 to 1 from its top left corner, so size and rotation do not matter.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SimulatorInput {
    Tap {
        x: f64,
        y: f64,
    },
    Swipe {
        from_x: f64,
        from_y: f64,
        to_x: f64,
        to_y: f64,
    },
    // Goes into the focused field.
    Text {
        text: String,
    },
    Key {
        key: SimulatorKey,
    },
    // http, https or an app's own `scheme://…`.
    OpenUrl {
        url: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
#[serde(rename_all = "camelCase")]
pub enum SimulatorWatchEnd {
    ShutDown,
    Failed,
}
