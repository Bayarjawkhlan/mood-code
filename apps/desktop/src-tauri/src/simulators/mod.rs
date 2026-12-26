pub mod agent;
pub mod control;
pub mod engine;
pub mod screen;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::process::Command;

use crate::error::{AppError, AppResult, blocking};
use crate::formatter::builtin::{is_executable, system_dirs};
use crate::git::output;
use crate::providers::parse_version;
use crate::system::process::in_own_group;

const PROBE_TIMEOUT: Duration = Duration::from_secs(15);
const LIST_TIMEOUT: Duration = Duration::from_secs(30);
// A first boot migrates the simulator's data and can take minutes on a slow disk.
const BOOT_TIMEOUT: Duration = Duration::from_secs(300);
const ANDROID_BOOT_TIMEOUT: Duration = Duration::from_secs(240);
// An emulator that cannot start (unknown AVD, missing system image) exits within a second or two.
const EMULATOR_START_GRACE: Duration = Duration::from_secs(3);
const ANDROID_STUDIO_CASK: &str = "brew install --cask android-studio";
const IOS_UNAVAILABLE: &str = "Xcode's simulators are not available. See Settings → Simulators.";
const ANDROID_UNAVAILABLE: &str = "The Android emulator was not found. See Settings → Simulators.";

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Platform {
    Ios,
    Android,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum DeviceState {
    Shutdown,
    Booting,
    Booted,
    ShuttingDown,
    Unknown,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum DeviceKind {
    Phone,
    Tablet,
    Watch,
    Tv,
    Headset,
}

impl DeviceKind {
    // agent-device can tap and type on these only.
    pub(crate) const fn takes_input(self) -> bool {
        matches!(self, Self::Phone | Self::Tablet)
    }
}

#[derive(Serialize, Clone, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SimDevice {
    platform: Platform,
    id: String,
    name: String,
    runtime: Option<String>,
    state: DeviceState,
    kind: DeviceKind,
    takes_input: bool,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum IosMissing {
    NoDeveloperTools,
    CommandLineToolsOnly,
    Broken,
}

#[derive(Serialize, PartialEq, Eq, Debug)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum IosTool {
    Ready {
        xcode: Option<String>,
        developer_dir: String,
    },
    Missing {
        reason: IosMissing,
        detail: Option<String>,
    },
    Unsupported,
}

#[derive(Serialize, PartialEq, Eq, Debug)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AndroidTool {
    Ready {
        sdk: Option<String>,
        emulator_version: Option<String>,
        adb: bool,
        adb_version: Option<String>,
    },
    // A shell command for a terminal tab; None when there is no Homebrew to run it with.
    Missing {
        install: Option<String>,
    },
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SimulatorTools {
    ios: IosTool,
    android: AndroidTool,
    homebrew: bool,
}

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum OpenOutcome {
    Opened,
    // Xcode 27 replaced Simulator.app with Device Hub, which has no documented way to show a given device.
    OpenedInDeviceHub,
    AlreadyRunning,
}

enum SimulatorApp {
    Simulator(String),
    DeviceHub(String),
}

// Xcode 26 and earlier: Contents/Developer/Applications/Simulator.app. Xcode 27: Contents/Applications/DeviceHub.app.
fn simulator_app(developer_dir: &Path) -> SimulatorApp {
    let simulator = developer_dir.join("Applications/Simulator.app");
    let hub = developer_dir.join("../Applications/DeviceHub.app");
    if simulator.is_dir() {
        SimulatorApp::Simulator(simulator.to_string_lossy().into_owned())
    } else if hub.is_dir() {
        SimulatorApp::DeviceHub(hub.to_string_lossy().into_owned())
    } else {
        SimulatorApp::Simulator("Simulator".to_string())
    }
}

struct Tools {
    xcode_select: Option<PathBuf>,
    xcrun: Option<PathBuf>,
    open: Option<PathBuf>,
    sdk: Option<PathBuf>,
    emulator: Option<PathBuf>,
    adb: Option<PathBuf>,
    avd_home: Option<PathBuf>,
    homebrew: bool,
}

fn exe(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

fn executable(path: PathBuf) -> Option<PathBuf> {
    is_executable(&path).then_some(path)
}

fn find_on_path(program: &str) -> Option<PathBuf> {
    system_dirs()
        .into_iter()
        .map(|dir| dir.join(program))
        .find(|candidate| is_executable(candidate))
}

fn env_dir(name: &str) -> Option<PathBuf> {
    std::env::var_os(name)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

fn home() -> Option<PathBuf> {
    env_dir("HOME").or_else(|| env_dir("USERPROFILE"))
}

fn default_sdk() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        home().map(|home| home.join("Library/Android/sdk"))
    } else if cfg!(windows) {
        env_dir("LOCALAPPDATA").map(|dir| dir.join("Android").join("Sdk"))
    } else {
        home().map(|home| home.join("Android/Sdk"))
    }
}

fn android_sdk() -> Option<PathBuf> {
    [
        env_dir("ANDROID_HOME"),
        env_dir("ANDROID_SDK_ROOT"),
        default_sdk(),
    ]
    .into_iter()
    .flatten()
    .find(|dir| dir.is_dir())
}

fn avd_home() -> Option<PathBuf> {
    env_dir("ANDROID_AVD_HOME")
        .or_else(|| env_dir("ANDROID_USER_HOME").map(|dir| dir.join("avd")))
        .or_else(|| home().map(|home| home.join(".android").join("avd")))
}

impl Tools {
    fn system() -> Self {
        if cfg!(debug_assertions)
            && let Some(dir) = env_dir("MOOD_CODE_FAKE_SIM_DIR")
        {
            return Self::in_dir(&dir);
        }
        let sdk = android_sdk();
        let in_sdk = |folder: &str, program: &str| {
            sdk.as_ref()
                .and_then(|sdk| executable(sdk.join(folder).join(exe(program))))
        };
        let mac = |path: &str| {
            cfg!(target_os = "macos")
                .then(|| executable(PathBuf::from(path)))
                .flatten()
        };
        Self {
            xcode_select: mac("/usr/bin/xcode-select"),
            xcrun: mac("/usr/bin/xcrun"),
            open: mac("/usr/bin/open"),
            emulator: in_sdk("emulator", "emulator").or_else(|| find_on_path(&exe("emulator"))),
            adb: in_sdk("platform-tools", "adb").or_else(|| find_on_path(&exe("adb"))),
            sdk,
            avd_home: avd_home(),
            homebrew: find_on_path("brew").is_some(),
        }
    }

    fn in_dir(dir: &Path) -> Self {
        let tool = |name: &str| executable(dir.join(name));
        Self {
            xcode_select: tool("xcode-select"),
            xcrun: tool("xcrun"),
            open: tool("open"),
            sdk: Some(dir.to_path_buf()),
            emulator: tool("emulator"),
            adb: tool("adb"),
            avd_home: Some(dir.join("avd")),
            homebrew: false,
        }
    }
}

async fn run(program: &Path, args: &[&str], limit: Duration) -> AppResult<Output> {
    let mut command = Command::new(program);
    command.args(args).kill_on_drop(true);
    output(command, None, limit).await
}

fn stdout_of(result: &Output) -> String {
    String::from_utf8_lossy(&result.stdout).into_owned()
}

fn first_line(text: &str) -> Option<String> {
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(str::to_string)
}

// simctl puts "An error was encountered processing the command (domain=…)" first and the reason last.
fn reason_of(result: &Output) -> String {
    let last = |bytes: &[u8]| {
        String::from_utf8_lossy(bytes)
            .lines()
            .map(str::trim)
            .rfind(|line| !line.is_empty())
            .map(str::to_string)
    };
    last(&result.stderr)
        .or_else(|| last(&result.stdout))
        .unwrap_or_else(|| format!("exited with {}", result.status))
}

fn succeeded(result: Output, action: &str) -> AppResult<Output> {
    if result.status.success() {
        Ok(result)
    } else {
        Err(AppError::msg(format!("{action}: {}", reason_of(&result))))
    }
}

fn is_udid(id: &str) -> bool {
    let groups: Vec<&str> = id.split('-').collect();
    groups.iter().map(|group| group.len()).eq([8, 4, 4, 4, 12])
        && groups
            .iter()
            .all(|group| group.chars().all(|c| c.is_ascii_hexdigit()))
}

fn is_avd_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn require_udid(id: &str) -> AppResult<()> {
    if is_udid(id) {
        Ok(())
    } else {
        Err(AppError::msg(format!("Not a simulator id: {id}")))
    }
}

fn require_avd_name(name: &str) -> AppResult<()> {
    if is_avd_name(name) {
        Ok(())
    } else {
        Err(AppError::msg(format!(
            "Not an Android virtual device name: {name}"
        )))
    }
}

// Running xcrun with no developer folder makes macOS offer to install the Command Line Tools, so this goes first.
async fn developer_dir(tools: &Tools) -> Option<String> {
    let result = run(tools.xcode_select.as_ref()?, &["-p"], PROBE_TIMEOUT)
        .await
        .ok()?;
    let dir = stdout_of(&result).trim().to_string();
    (result.status.success() && !dir.is_empty() && Path::new(&dir).is_dir()).then_some(dir)
}

fn xcode_version(text: &str) -> Option<String> {
    first_line(text)?
        .strip_prefix("Xcode ")
        .map(|version| version.trim().to_string())
}

fn adb_version(text: &str) -> Option<String> {
    let line = text
        .lines()
        .map(str::trim)
        .find_map(|line| line.strip_prefix("Version "))?;
    let version = parse_version(line)?;
    Some(version.split('-').next().unwrap_or(&version).to_string())
}

async fn probe_ios(tools: &Tools) -> IosTool {
    if !cfg!(target_os = "macos") {
        return IosTool::Unsupported;
    }
    let missing = |reason, detail| IosTool::Missing { reason, detail };
    let (Some(dir), Some(xcrun)) = (developer_dir(tools).await, tools.xcrun.as_ref()) else {
        return missing(IosMissing::NoDeveloperTools, None);
    };
    match run(xcrun, &["--find", "simctl"], PROBE_TIMEOUT).await {
        Ok(result) if result.status.success() => {}
        Ok(_) if dir.contains("CommandLineTools") => {
            return missing(IosMissing::CommandLineToolsOnly, None);
        }
        Ok(result) => return missing(IosMissing::Broken, Some(reason_of(&result))),
        Err(error) => return missing(IosMissing::Broken, Some(error.to_string())),
    }
    let xcode = match run(xcrun, &["xcodebuild", "-version"], PROBE_TIMEOUT).await {
        Ok(result) if result.status.success() => xcode_version(&stdout_of(&result)),
        _ => None,
    };
    IosTool::Ready {
        xcode,
        developer_dir: dir,
    }
}

async fn probe_android(tools: &Tools) -> AndroidTool {
    let Some(emulator) = &tools.emulator else {
        return AndroidTool::Missing {
            install: (tools.homebrew && cfg!(target_os = "macos"))
                .then(|| ANDROID_STUDIO_CASK.to_string()),
        };
    };
    let adb_probe = async {
        match &tools.adb {
            Some(adb) => run(adb, &["version"], PROBE_TIMEOUT).await.ok(),
            None => None,
        }
    };
    let (emulator_result, adb_result) =
        tokio::join!(run(emulator, &["-version"], PROBE_TIMEOUT), adb_probe);
    AndroidTool::Ready {
        sdk: tools
            .sdk
            .as_ref()
            .map(|sdk| sdk.to_string_lossy().into_owned()),
        emulator_version: emulator_result
            .ok()
            .and_then(|result| first_line(&stdout_of(&result)))
            .and_then(|line| parse_version(&line)),
        adb: tools.adb.is_some(),
        adb_version: adb_result.and_then(|result| adb_version(&stdout_of(&result))),
    }
}

async fn tools_status(tools: &Tools) -> SimulatorTools {
    let (ios, android) = tokio::join!(probe_ios(tools), probe_android(tools));
    SimulatorTools {
        ios,
        android,
        homebrew: tools.homebrew,
    }
}

#[derive(Deserialize)]
struct SimctlList {
    devices: HashMap<String, Vec<SimctlDevice>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SimctlDevice {
    udid: String,
    name: String,
    state: String,
    is_available: Option<bool>,
    device_type_identifier: Option<String>,
}

// "com.apple.CoreSimulator.SimRuntime.iOS-18-3" → "iOS 18.3" and its version for sorting.
fn runtime_name(key: &str) -> (String, Vec<u32>) {
    let short = key.rsplit('.').next().unwrap_or(key);
    let mut parts = short.split('-');
    let os = match parts.next().unwrap_or(short) {
        "xrOS" => "visionOS",
        os => os,
    };
    let version: Vec<u32> = parts.map_while(|part| part.parse().ok()).collect();
    if version.is_empty() {
        return (short.to_string(), version);
    }
    let dotted: Vec<String> = version.iter().map(u32::to_string).collect();
    (format!("{os} {}", dotted.join(".")), version)
}

fn ios_state(state: &str) -> DeviceState {
    match state {
        "Booted" => DeviceState::Booted,
        "Booting" => DeviceState::Booting,
        "Shutdown" => DeviceState::Shutdown,
        "Shutting Down" => DeviceState::ShuttingDown,
        _ => DeviceState::Unknown,
    }
}

fn ios_kind(device_type: &str) -> DeviceKind {
    if device_type.contains("iPad") {
        DeviceKind::Tablet
    } else if device_type.contains("Watch") {
        DeviceKind::Watch
    } else if device_type.contains("Apple-TV") {
        DeviceKind::Tv
    } else if device_type.contains("Vision") {
        DeviceKind::Headset
    } else {
        DeviceKind::Phone
    }
}

fn parse_simctl(json: &str) -> AppResult<Vec<SimDevice>> {
    let list: SimctlList = serde_json::from_str(json)?;
    let mut runtimes: Vec<(String, Vec<u32>, Vec<SimctlDevice>)> = list
        .devices
        .into_iter()
        .map(|(key, devices)| {
            let (name, version) = runtime_name(&key);
            (name, version, devices)
        })
        .collect();
    runtimes.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    Ok(runtimes
        .into_iter()
        .flat_map(|(runtime, _, devices)| {
            devices
                .into_iter()
                .filter(|device| device.is_available != Some(false) && is_udid(&device.udid))
                .map(move |device| {
                    let kind = ios_kind(device.device_type_identifier.as_deref().unwrap_or(""));
                    SimDevice {
                        platform: Platform::Ios,
                        kind,
                        takes_input: kind.takes_input(),
                        state: ios_state(&device.state),
                        id: device.udid,
                        name: device.name,
                        runtime: Some(runtime.clone()),
                    }
                })
        })
        .collect())
}

async fn ios_devices(tools: &Tools) -> AppResult<Vec<SimDevice>> {
    if !cfg!(target_os = "macos") {
        return Ok(Vec::new());
    }
    let xcrun = ios_ready(tools).await?;
    let result = run(
        &xcrun,
        &["simctl", "list", "--json", "devices"],
        LIST_TIMEOUT,
    )
    .await?;
    parse_simctl(&stdout_of(&succeeded(
        result,
        "Could not list the simulators",
    )?))
}

async fn ios_ready(tools: &Tools) -> AppResult<PathBuf> {
    match (developer_dir(tools).await, &tools.xcrun) {
        (Some(_), Some(xcrun)) => Ok(xcrun.clone()),
        _ => Err(AppError::msg(IOS_UNAVAILABLE)),
    }
}

fn parse_avd_names(text: &str) -> Vec<String> {
    text.lines()
        .map(str::trim)
        .filter(|line| is_avd_name(line))
        .map(str::to_string)
        .collect()
}

fn ini_values(text: &str) -> HashMap<String, String> {
    text.lines()
        .filter_map(|line| line.split_once('='))
        .map(|(key, value)| (key.trim().to_string(), value.trim().to_string()))
        .collect()
}

struct AvdInfo {
    name: String,
    api: Option<u32>,
    kind: DeviceKind,
}

// image.sysdir.1=system-images/android-35/google_apis_playstore/arm64-v8a/
fn api_level(sysdir: &str) -> Option<u32> {
    sysdir
        .split('/')
        .find_map(|part| part.strip_prefix("android-"))
        .and_then(|level| level.parse().ok())
}

fn avd_info(name: &str, config: &HashMap<String, String>) -> AvdInfo {
    let value = |key: &str| config.get(key).map(String::as_str).unwrap_or("");
    let tag = value("tag.id");
    let kind = if tag.contains("tv") {
        DeviceKind::Tv
    } else if tag.contains("wear") {
        DeviceKind::Watch
    } else if value("hw.device.name").contains("tablet") {
        DeviceKind::Tablet
    } else {
        DeviceKind::Phone
    };
    let display = value("avd.ini.displayname");
    AvdInfo {
        name: if display.is_empty() {
            name.replace('_', " ")
        } else {
            display.to_string()
        },
        api: api_level(value("image.sysdir.1")),
        kind,
    }
}

fn read_avd_config(home: Option<&Path>, name: &str) -> HashMap<String, String> {
    let Some(home) = home else {
        return HashMap::new();
    };
    let read = |path: PathBuf| std::fs::read_to_string(path).ok();
    let folder = read(home.join(format!("{name}.ini")))
        .and_then(|text| ini_values(&text).remove("path"))
        .map(PathBuf::from)
        .filter(|path| path.is_dir())
        .unwrap_or_else(|| home.join(format!("{name}.avd")));
    read(folder.join("config.ini"))
        .map(|text| ini_values(&text))
        .unwrap_or_default()
}

// `adb devices`: "emulator-5554\tdevice"; an emulator still starting is "offline".
fn parse_adb_devices(text: &str) -> Vec<(String, DeviceState)> {
    text.lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let serial = fields.next()?;
            let state = match fields.next()? {
                "device" => DeviceState::Booted,
                "offline" => DeviceState::Booting,
                _ => DeviceState::Unknown,
            };
            serial
                .starts_with("emulator-")
                .then(|| (serial.to_string(), state))
        })
        .collect()
}

async fn running_avds(adb: &Path) -> HashMap<String, (String, DeviceState)> {
    let Ok(result) = run(adb, &["devices"], PROBE_TIMEOUT).await else {
        return HashMap::new();
    };
    let mut lookups = tokio::task::JoinSet::new();
    for (serial, state) in parse_adb_devices(&stdout_of(&result)) {
        let adb = adb.to_path_buf();
        lookups.spawn(async move {
            let named = run(&adb, &["-s", &serial, "emu", "avd", "name"], PROBE_TIMEOUT)
                .await
                .ok()?;
            let name = first_line(&stdout_of(&named)).filter(|name| is_avd_name(name))?;
            Some((name, (serial, state)))
        });
    }
    lookups.join_all().await.into_iter().flatten().collect()
}

async fn android_devices(tools: &Tools) -> AppResult<Vec<SimDevice>> {
    let emulator = tools
        .emulator
        .as_ref()
        .ok_or_else(|| AppError::msg(ANDROID_UNAVAILABLE))?;
    let listing = async {
        let result = run(emulator, &["-list-avds"], LIST_TIMEOUT).await?;
        Ok::<_, AppError>(parse_avd_names(&stdout_of(&succeeded(
            result,
            "Could not list the Android virtual devices",
        )?)))
    };
    let running = async {
        match &tools.adb {
            Some(adb) => Some(running_avds(adb).await),
            None => None,
        }
    };
    let (names, running) = tokio::join!(listing, running);
    let names = names?;
    let home = tools.avd_home.clone();
    let infos = blocking(move || {
        Ok(names
            .into_iter()
            .map(|name| {
                let info = avd_info(&name, &read_avd_config(home.as_deref(), &name));
                (name, info)
            })
            .collect::<Vec<_>>())
    })
    .await?;
    let mut devices: Vec<SimDevice> = infos
        .into_iter()
        .map(|(id, info)| SimDevice {
            platform: Platform::Android,
            state: match &running {
                Some(running) => running
                    .get(&id)
                    .map_or(DeviceState::Shutdown, |(_, state)| *state),
                None => DeviceState::Unknown,
            },
            id,
            name: info.name,
            runtime: info.api.map(|api| format!("API {api}")),
            kind: info.kind,
            takes_input: info.kind.takes_input(),
        })
        .collect();
    devices.sort_by_key(|device| device.name.to_lowercase());
    Ok(devices)
}

fn is_already(result: &Output, state: &str) -> bool {
    String::from_utf8_lossy(&result.stderr).contains(&format!("current state: {state}"))
}

async fn open_ios(tools: &Tools, udid: &str) -> AppResult<OpenOutcome> {
    require_udid(udid)?;
    let (Some(dir), Some(xcrun), Some(open)) =
        (developer_dir(tools).await, &tools.xcrun, &tools.open)
    else {
        return Err(AppError::msg(IOS_UNAVAILABLE));
    };
    let boot = run(xcrun, &["simctl", "boot", udid], BOOT_TIMEOUT).await?;
    if !boot.status.success() && !is_already(&boot, "Booted") && !is_already(&boot, "Booting") {
        return Err(AppError::msg(format!(
            "Could not boot the simulator: {}",
            reason_of(&boot)
        )));
    }
    let (args, outcome, name) = match simulator_app(Path::new(&dir)) {
        SimulatorApp::Simulator(app) => (
            vec![
                "-a".to_string(),
                app,
                "--args".into(),
                "-CurrentDeviceUDID".into(),
                udid.to_string(),
            ],
            OpenOutcome::Opened,
            "Simulator",
        ),
        SimulatorApp::DeviceHub(app) => (
            vec!["-a".to_string(), app],
            OpenOutcome::OpenedInDeviceHub,
            "Device Hub",
        ),
    };
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let shown = run(open, &args, PROBE_TIMEOUT).await?;
    succeeded(shown, &format!("Could not open {name}"))?;
    Ok(outcome)
}

// `simctl boot` returns while the home screen is still loading; `bootstatus` waits until the device can be used.
async fn wait_for_ios(tools: &Tools, udid: &str) -> AppResult<()> {
    require_udid(udid)?;
    let xcrun = ios_ready(tools).await?;
    let result = run(&xcrun, &["simctl", "bootstatus", udid], BOOT_TIMEOUT).await?;
    succeeded(result, "The simulator did not finish booting").map(|_| ())
}

async fn wait_for_android(tools: &Tools, name: &str) -> AppResult<()> {
    require_avd_name(name)?;
    let Some(adb) = &tools.adb else {
        return Ok(());
    };
    let started = std::time::Instant::now();
    while started.elapsed() < ANDROID_BOOT_TIMEOUT {
        if running_avds(adb)
            .await
            .get(name)
            .is_some_and(|(_, state)| *state == DeviceState::Booted)
        {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_secs(2)).await;
    }
    Err(AppError::msg("The emulator is still starting."))
}

async fn all_devices(tools: &Tools, platform: Option<Platform>) -> AppResult<Vec<SimDevice>> {
    let mut devices = Vec::new();
    let mut errors = Vec::new();
    if platform != Some(Platform::Android) && cfg!(target_os = "macos") {
        match ios_devices(tools).await {
            Ok(found) => devices.extend(found),
            Err(error) => errors.push(error.to_string()),
        }
    }
    if platform != Some(Platform::Ios) {
        match android_devices(tools).await {
            Ok(found) => devices.extend(found),
            Err(error) => errors.push(error.to_string()),
        }
    }
    if devices.is_empty() && !errors.is_empty() {
        return Err(AppError::msg(errors.join(" ")));
    }
    Ok(devices)
}

fn log_excerpt(text: &str) -> String {
    let errors: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| line.contains("ERROR") || line.contains("PANIC"))
        .take(2)
        .collect();
    let lines = if errors.is_empty() {
        let all: Vec<&str> = text
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect();
        all[all.len().saturating_sub(2)..].to_vec()
    } else {
        errors
    };
    lines
        .iter()
        .map(|line| match line.split_once('|') {
            Some((_, message)) => message.trim(),
            None => line,
        })
        .collect::<Vec<_>>()
        .join(" ")
}

async fn open_android(tools: &Tools, name: &str, cold_boot: bool) -> AppResult<OpenOutcome> {
    require_avd_name(name)?;
    let emulator = tools
        .emulator
        .as_ref()
        .ok_or_else(|| AppError::msg(ANDROID_UNAVAILABLE))?;
    if let Some(adb) = &tools.adb
        && running_avds(adb).await.contains_key(name)
    {
        return Ok(OpenOutcome::AlreadyRunning);
    }
    // A fresh, unguessable file: a fixed name in a shared temp folder could be a planted symlink.
    let log_file = blocking(|| {
        Ok(tempfile::Builder::new()
            .prefix("mood-code-emulator-")
            .suffix(".log")
            .tempfile()?)
    })
    .await?;
    let log_path = log_file.path().to_path_buf();
    let log = log_file.as_file().try_clone()?;
    let mut command = Command::new(emulator);
    command.args(["-avd", name]);
    if cold_boot {
        command.arg("-no-snapshot-load");
    }
    command
        .stdin(Stdio::null())
        .stdout(log.try_clone()?)
        .stderr(log);
    // Its own process group, and no kill on drop: the emulator is the user's and outlives Mood Code.
    in_own_group(&mut command);
    let mut child = command
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not start the emulator: {error}")))?;
    match tokio::time::timeout(EMULATOR_START_GRACE, child.wait()).await {
        Ok(status) => {
            let status = status?;
            let text = tokio::fs::read_to_string(&log_path)
                .await
                .unwrap_or_default();
            let excerpt = log_excerpt(&text);
            Err(AppError::msg(if excerpt.is_empty() {
                format!("The emulator quit as it started ({status}).")
            } else {
                format!("The emulator quit as it started: {excerpt}")
            }))
        }
        Err(_) => {
            tauri::async_runtime::spawn(async move {
                let _ = child.wait().await;
            });
            Ok(OpenOutcome::Opened)
        }
    }
}

async fn shutdown(tools: &Tools, platform: Platform, id: &str) -> AppResult<()> {
    match platform {
        Platform::Ios => {
            require_udid(id)?;
            let xcrun = ios_ready(tools).await?;
            let result = run(&xcrun, &["simctl", "shutdown", id], BOOT_TIMEOUT).await?;
            if result.status.success()
                || is_already(&result, "Shutdown")
                || is_already(&result, "Shutting Down")
            {
                Ok(())
            } else {
                Err(AppError::msg(format!(
                    "Could not shut down the simulator: {}",
                    reason_of(&result)
                )))
            }
        }
        Platform::Android => {
            require_avd_name(id)?;
            let adb = tools.adb.as_ref().ok_or_else(|| {
                AppError::msg("adb was not found, so Mood Code cannot shut down the emulator.")
            })?;
            let running = running_avds(adb).await;
            let (serial, _) = running
                .get(id)
                .ok_or_else(|| AppError::msg(format!("{id} is not running.")))?;
            let result = run(adb, &["-s", serial, "emu", "kill"], PROBE_TIMEOUT).await?;
            succeeded(result, "Could not shut down the emulator").map(|_| ())
        }
    }
}

async fn erase(tools: &Tools, udid: &str) -> AppResult<()> {
    require_udid(udid)?;
    let xcrun = ios_ready(tools).await?;
    let result = run(&xcrun, &["simctl", "erase", udid], BOOT_TIMEOUT).await?;
    succeeded(result, "Could not erase the simulator").map(|_| ())
}

// Whether a new session gets the simulator tools: Xcode's simulators or an Android emulator is there to drive.
pub async fn agent_ready() -> bool {
    let tools = Tools::system();
    tools.emulator.is_some()
        || (cfg!(target_os = "macos")
            && tools.xcrun.is_some()
            && developer_dir(&tools).await.is_some())
}

#[tauri::command]
pub async fn simulator_tools() -> SimulatorTools {
    tools_status(&Tools::system()).await
}

#[tauri::command]
pub async fn simulator_devices(platform: Platform) -> AppResult<Vec<SimDevice>> {
    let tools = Tools::system();
    match platform {
        Platform::Ios => ios_devices(&tools).await,
        Platform::Android => android_devices(&tools).await,
    }
}

#[tauri::command]
pub async fn simulator_open(
    platform: Platform,
    id: String,
    cold_boot: bool,
) -> AppResult<OpenOutcome> {
    let tools = Tools::system();
    match platform {
        Platform::Ios => open_ios(&tools, &id).await,
        Platform::Android => open_android(&tools, &id, cold_boot).await,
    }
}

#[tauri::command]
pub async fn simulator_wait_booted(platform: Platform, id: String) -> AppResult<()> {
    let tools = Tools::system();
    match platform {
        Platform::Ios => wait_for_ios(&tools, &id).await,
        Platform::Android => wait_for_android(&tools, &id).await,
    }
}

#[tauri::command]
pub async fn simulator_shutdown(platform: Platform, id: String) -> AppResult<()> {
    shutdown(&Tools::system(), platform, &id).await
}

#[tauri::command]
pub async fn simulator_erase(id: String) -> AppResult<()> {
    erase(&Tools::system(), &id).await
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    const SIMCTL: &str = r#"{
  "devices" : {
    "com.apple.CoreSimulator.SimRuntime.iOS-18-3" : [
      {
        "dataPath" : "\/Users\/me\/Library\/Developer\/CoreSimulator\/Devices\/BB7C1390-F198-474D-9C57-74103155A507\/data",
        "udid" : "BB7C1390-F198-474D-9C57-74103155A507",
        "isAvailable" : true,
        "deviceTypeIdentifier" : "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro",
        "state" : "Shutdown",
        "name" : "iPhone 16 Pro"
      },
      {
        "udid" : "A770ED4C-C8F1-4C90-85A2-E81A4411C855",
        "isAvailable" : true,
        "deviceTypeIdentifier" : "com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M4-8GB",
        "state" : "Booted",
        "name" : "iPad Pro 11-inch (M4)"
      },
      {
        "udid" : "11111111-2222-3333-4444-555555555555",
        "isAvailable" : false,
        "availabilityError" : "runtime profile not found",
        "deviceTypeIdentifier" : "com.apple.CoreSimulator.SimDeviceType.iPhone-16",
        "state" : "Shutdown",
        "name" : "iPhone 16"
      }
    ],
    "com.apple.CoreSimulator.SimRuntime.tvOS-27-0" : [
      {
        "udid" : "0F0E0D0C-0B0A-0908-0706-050403020100",
        "isAvailable" : true,
        "deviceTypeIdentifier" : "com.apple.CoreSimulator.SimDeviceType.Apple-TV-4K-3rd-generation-4K",
        "state" : "Shutting Down",
        "name" : "Apple TV 4K (3rd generation)"
      }
    ],
    "com.apple.CoreSimulator.SimRuntime.iOS-27-0" : [
      {
        "udid" : "DE1344BE-7D1D-48A6-A183-9DD1C9238C4E",
        "isAvailable" : true,
        "deviceTypeIdentifier" : "com.apple.CoreSimulator.SimDeviceType.iPhone-16e",
        "state" : "Booting",
        "name" : "iPhone 16e"
      }
    ],
    "com.apple.CoreSimulator.SimRuntime.iOS-18-1" : []
  }
}"#;

    fn sh(command: &str) {
        let status = std::process::Command::new("/bin/sh")
            .args(["-c", command])
            .status()
            .unwrap();
        assert!(status.success(), "{command}");
    }

    pub(crate) fn script(dir: &Path, name: &str, body: &str) {
        let path = dir.join(name);
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        sh(&format!("chmod +x '{}'", path.display()));
    }

    #[test]
    fn simctl_devices_by_runtime_newest_first() {
        let devices = parse_simctl(SIMCTL).unwrap();
        let rows: Vec<(&str, Option<&str>, DeviceState, DeviceKind)> = devices
            .iter()
            .map(|device| {
                (
                    device.name.as_str(),
                    device.runtime.as_deref(),
                    device.state,
                    device.kind,
                )
            })
            .collect();
        assert_eq!(
            rows,
            vec![
                (
                    "iPhone 16e",
                    Some("iOS 27.0"),
                    DeviceState::Booting,
                    DeviceKind::Phone
                ),
                (
                    "Apple TV 4K (3rd generation)",
                    Some("tvOS 27.0"),
                    DeviceState::ShuttingDown,
                    DeviceKind::Tv
                ),
                (
                    "iPhone 16 Pro",
                    Some("iOS 18.3"),
                    DeviceState::Shutdown,
                    DeviceKind::Phone
                ),
                (
                    "iPad Pro 11-inch (M4)",
                    Some("iOS 18.3"),
                    DeviceState::Booted,
                    DeviceKind::Tablet
                ),
            ]
        );
        assert!(
            devices
                .iter()
                .all(|device| device.platform == Platform::Ios)
        );
        assert_eq!(devices[0].id, "DE1344BE-7D1D-48A6-A183-9DD1C9238C4E");
    }

    #[test]
    fn runtime_names() {
        assert_eq!(
            runtime_name("com.apple.CoreSimulator.SimRuntime.xrOS-2-0"),
            ("visionOS 2.0".to_string(), vec![2, 0])
        );
        assert_eq!(
            runtime_name("com.apple.CoreSimulator.SimRuntime.watchOS-11-2"),
            ("watchOS 11.2".to_string(), vec![11, 2])
        );
        assert_eq!(runtime_name("odd"), ("odd".to_string(), vec![]));
    }

    #[test]
    fn tool_versions() {
        assert_eq!(
            xcode_version("Xcode 27.2\nBuild version 27B52\n").as_deref(),
            Some("27.2")
        );
        assert_eq!(
            adb_version(
                "Android Debug Bridge version 1.0.41\nVersion 35.0.2-12147458\nInstalled as /x/adb\n"
            )
            .as_deref(),
            Some("35.0.2")
        );
        let emulator = "Android emulator version 37.3.9.0 (build_id 16863232) (CL:N/A)\nCopyright (C) 2006-2024";
        assert_eq!(
            first_line(emulator)
                .and_then(|line| parse_version(&line))
                .as_deref(),
            Some("37.3.9.0")
        );
    }

    #[test]
    fn ids_are_validated() {
        assert!(is_udid("DE1344BE-7D1D-48A6-A183-9DD1C9238C4E"));
        assert!(!is_udid("--erase-all-the-things-and-more-12345"));
        assert!(!is_udid("DE1344BE-7D1D-48A6-A183-9DD1C9238C4"));
        assert!(!is_udid("----DE1344BE7D1D48A6A1839DD1C9238C4E"));
        assert!(is_avd_name("Medium_Phone_API_35"));
        assert!(is_avd_name("pixel.9-pro"));
        assert!(!is_avd_name("-wipe-data"));
        assert!(!is_avd_name("../etc"));
        assert!(!is_avd_name("Two words"));
        assert!(!is_avd_name(""));
    }

    #[test]
    fn avd_listing_and_config() {
        let listing = "INFO    | Storing crashdata in: /tmp/android/emu-crash.db\nAndroid_TV_1080p_API_34\nMedium_Phone_API_35\n\nPixel_Tablet_API_35\n";
        assert_eq!(
            parse_avd_names(listing),
            vec![
                "Android_TV_1080p_API_34",
                "Medium_Phone_API_35",
                "Pixel_Tablet_API_35"
            ]
        );
        let tv = ini_values(
            "avd.ini.displayname=Android TV 1080p API 34\nimage.sysdir.1=system-images/android-34/android-tv/arm64-v8a/\ntag.id=android-tv\nhw.device.name=tv_1080p\n",
        );
        let info = avd_info("Android_TV_1080p_API_34", &tv);
        assert_eq!(info.name, "Android TV 1080p API 34");
        assert_eq!(info.api, Some(34));
        assert_eq!(info.kind, DeviceKind::Tv);
        let tablet = ini_values("hw.device.name = pixel_tablet\ntag.id=google_apis_playstore\n");
        let info = avd_info("Pixel_Tablet", &tablet);
        assert_eq!(info.name, "Pixel Tablet");
        assert_eq!(info.api, None);
        assert_eq!(info.kind, DeviceKind::Tablet);
    }

    #[test]
    fn adb_device_states() {
        let text = "List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\nR58M123ABC\tdevice\n\n";
        assert_eq!(
            parse_adb_devices(text),
            vec![
                ("emulator-5554".to_string(), DeviceState::Booted),
                ("emulator-5556".to_string(), DeviceState::Booting),
            ]
        );
    }

    #[test]
    fn emulator_log_excerpt() {
        let log = "INFO         | Android emulator version 37.3.9.0\nERROR        | Unknown AVD name [Nope], use -list-avds to see valid list.\nERROR        | HOME is defined but there is no file Nope.ini\nERROR        | (Note: …)\n";
        assert_eq!(
            log_excerpt(log),
            "Unknown AVD name [Nope], use -list-avds to see valid list. HOME is defined but there is no file Nope.ini"
        );
        assert_eq!(log_excerpt("one\ntwo\nthree\n"), "two three");
    }

    #[tokio::test]
    async fn empty_fake_dir_reports_missing_tools() {
        let dir = tempfile::tempdir().unwrap();
        let status = tools_status(&Tools::in_dir(dir.path())).await;
        if cfg!(target_os = "macos") {
            assert_eq!(
                status.ios,
                IosTool::Missing {
                    reason: IosMissing::NoDeveloperTools,
                    detail: None
                }
            );
        }
        assert_eq!(status.android, AndroidTool::Missing { install: None });
        assert!(android_devices(&Tools::in_dir(dir.path())).await.is_err());
        assert!(
            open_android(&Tools::in_dir(dir.path()), "Pixel", false)
                .await
                .is_err()
        );
    }

    pub(crate) struct Fake {
        pub(crate) dir: tempfile::TempDir,
    }

    impl Fake {
        pub(crate) fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path();
            let developer = root.join("Xcode.app/Contents/Developer");
            std::fs::create_dir_all(developer.join("Applications/Simulator.app")).unwrap();
            let calls = root.join("calls.log");
            let json = root.join("simctl.json");
            std::fs::write(&json, SIMCTL).unwrap();
            script(
                root,
                "xcode-select",
                &format!("echo '{}'", developer.display()),
            );
            script(
                root,
                "xcrun",
                &format!(
                    r#"echo "xcrun $*" >> '{calls}'
case "$1 $2" in
  "--find simctl") echo /fake/simctl ;;
  "xcodebuild -version") printf 'Xcode 99.1\nBuild version 99A1\n' ;;
  "simctl list") cat '{json}' ;;
  "simctl boot") [ "$3" = "A770ED4C-C8F1-4C90-85A2-E81A4411C855" ] && echo 'Unable to boot device in current state: Booted' >&2 && exit 149 ;;
esac
exit 0"#,
                    calls = calls.display(),
                    json = json.display()
                ),
            );
            script(
                root,
                "open",
                &format!(r#"echo "open $*" >> '{}'"#, calls.display()),
            );
            script(
                root,
                "emulator",
                &format!(
                    r#"echo "emulator $*" >> '{calls}'
case "$1" in
  -version) echo 'Android emulator version 99.2.0.0 (build_id 1) (CL:N/A)' ;;
  -list-avds) printf 'INFO    | noise\nPixel_9\nRunning_One\n' ;;
  -avd) [ "$2" = "Broken" ] && echo 'ERROR        | Unknown AVD name [Broken]' && exit 1; sleep 6 ;;
esac"#,
                    calls = calls.display()
                ),
            );
            script(
                root,
                "adb",
                &format!(
                    r#"echo "adb $*" >> '{calls}'
case "$*" in
  version) printf 'Android Debug Bridge version 1.0.41\nVersion 99.3.1-1234\n' ;;
  devices) printf 'List of devices attached\nemulator-5554\tdevice\n\n' ;;
  "-s emulator-5554 emu avd name") printf 'Running_One\r\nOK\r\n' ;;
esac"#,
                    calls = calls.display()
                ),
            );
            let avd = root.join("avd");
            std::fs::create_dir_all(avd.join("Pixel_9.avd")).unwrap();
            std::fs::write(
                avd.join("Pixel_9.ini"),
                format!("path={}\n", avd.join("Pixel_9.avd").display()),
            )
            .unwrap();
            std::fs::write(
                avd.join("Pixel_9.avd/config.ini"),
                "avd.ini.displayname=Pixel 9\nimage.sysdir.1=system-images/android-36/google_apis/arm64-v8a/\n",
            )
            .unwrap();
            Self { dir }
        }

        fn tools(&self) -> Tools {
            Tools::in_dir(self.dir.path())
        }

        #[cfg(target_os = "macos")]
        pub(crate) fn shut_down(&self) {
            let json = self.dir.path().join("simctl.json");
            let list = std::fs::read_to_string(&json).unwrap();
            let list = list.replace("\"Booted\"", "\"Shutdown\"");
            std::fs::write(&json, list).unwrap();
        }

        #[cfg(target_os = "macos")]
        pub(crate) fn boot(&self) {
            std::fs::write(self.dir.path().join("simctl.json"), SIMCTL).unwrap();
        }

        pub(crate) fn calls(&self) -> String {
            std::fs::read_to_string(self.dir.path().join("calls.log")).unwrap_or_default()
        }
    }

    #[tokio::test]
    async fn fake_tools_report_ready_and_list_devices() {
        let fake = Fake::new();
        let status = tools_status(&fake.tools()).await;
        if cfg!(target_os = "macos") {
            assert!(matches!(
                status.ios,
                IosTool::Ready { xcode: Some(ref version), .. } if version == "99.1"
            ));
            assert_eq!(ios_devices(&fake.tools()).await.unwrap().len(), 4);
        }
        assert_eq!(
            status.android,
            AndroidTool::Ready {
                sdk: Some(fake.dir.path().to_string_lossy().into_owned()),
                emulator_version: Some("99.2.0.0".into()),
                adb: true,
                adb_version: Some("99.3.1".into()),
            }
        );
        let devices = android_devices(&fake.tools()).await.unwrap();
        let rows: Vec<(&str, &str, Option<&str>, DeviceState)> = devices
            .iter()
            .map(|device| {
                (
                    device.id.as_str(),
                    device.name.as_str(),
                    device.runtime.as_deref(),
                    device.state,
                )
            })
            .collect();
        assert_eq!(
            rows,
            vec![
                ("Pixel_9", "Pixel 9", Some("API 36"), DeviceState::Shutdown),
                ("Running_One", "Running One", None, DeviceState::Booted),
            ]
        );
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn fake_ios_open_shutdown_erase() {
        let fake = Fake::new();
        let tools = fake.tools();
        let udid = "DE1344BE-7D1D-48A6-A183-9DD1C9238C4E";
        assert_eq!(open_ios(&tools, udid).await.unwrap(), OpenOutcome::Opened);
        let booted = "A770ED4C-C8F1-4C90-85A2-E81A4411C855";
        assert_eq!(open_ios(&tools, booted).await.unwrap(), OpenOutcome::Opened);
        assert!(open_ios(&tools, "--set").await.is_err());
        shutdown(&tools, Platform::Ios, udid).await.unwrap();
        erase(&tools, udid).await.unwrap();
        let calls = fake.calls();
        let simulator = fake
            .dir
            .path()
            .join("Xcode.app/Contents/Developer/Applications/Simulator.app");
        assert!(calls.contains(&format!("xcrun simctl boot {udid}")));
        assert!(calls.contains(&format!(
            "open -a {} --args -CurrentDeviceUDID {udid}",
            simulator.display()
        )));
        assert!(calls.contains(&format!(
            "open -a {} --args -CurrentDeviceUDID {booted}",
            simulator.display()
        )));
        assert!(calls.contains(&format!("xcrun simctl shutdown {udid}")));
        assert!(calls.contains(&format!("xcrun simctl erase {udid}")));
        assert!(!calls.contains("--set"));
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn xcode_27_opens_device_hub() {
        let fake = Fake::new();
        let contents = fake.dir.path().join("Xcode.app/Contents");
        std::fs::remove_dir_all(contents.join("Developer/Applications")).unwrap();
        std::fs::create_dir_all(contents.join("Applications/DeviceHub.app")).unwrap();
        let udid = "DE1344BE-7D1D-48A6-A183-9DD1C9238C4E";
        assert_eq!(
            open_ios(&fake.tools(), udid).await.unwrap(),
            OpenOutcome::OpenedInDeviceHub
        );
        let calls = fake.calls();
        assert!(calls.contains(&format!("xcrun simctl boot {udid}")));
        assert!(calls.contains("Developer/../Applications/DeviceHub.app\n"));
    }

    #[tokio::test]
    async fn fake_android_open_and_shutdown() {
        let fake = Fake::new();
        let tools = fake.tools();
        assert_eq!(
            open_android(&tools, "Running_One", false).await.unwrap(),
            OpenOutcome::AlreadyRunning
        );
        let error = open_android(&tools, "Broken", false).await.unwrap_err();
        assert_eq!(
            error.to_string(),
            "The emulator quit as it started: Unknown AVD name [Broken]"
        );
        assert_eq!(
            open_android(&tools, "Pixel_9", true).await.unwrap(),
            OpenOutcome::Opened
        );
        shutdown(&tools, Platform::Android, "Running_One")
            .await
            .unwrap();
        assert!(
            shutdown(&tools, Platform::Android, "Pixel_9")
                .await
                .is_err()
        );
        let calls = fake.calls();
        assert!(calls.contains("emulator -avd Pixel_9 -no-snapshot-load"));
        assert!(!calls.contains("emulator -avd Running_One"));
        assert!(calls.contains("adb -s emulator-5554 emu kill"));
    }
}
