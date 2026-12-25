use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine as _;
use serde_json::{Value, json};

use super::control::PHONE_SESSION;
use super::engine::{self, Engine};
use super::{DeviceState, OpenOutcome, Platform, SimDevice, Tools};
use crate::error::{AppError, AppResult};

pub const TOOLS: [&str; 12] = [
    "simulator_list",
    "simulator_boot",
    "simulator_install_app",
    "simulator_launch_app",
    "simulator_open_url",
    "simulator_snapshot",
    "simulator_tap",
    "simulator_type",
    "simulator_swipe",
    "simulator_press",
    "simulator_screenshot",
    "simulator_shutdown",
];
pub const READ_ONLY: [&str; 3] = [
    "simulator_list",
    "simulator_snapshot",
    "simulator_screenshot",
];
// The first launch on a simulator prepares agent-device's XCTest runner, which can take minutes.
pub(super) const LAUNCH_TIMEOUT: Duration = Duration::from_secs(600);
pub(super) const ACTION_TIMEOUT: Duration = Duration::from_secs(120);
const SCREENSHOTS_KEPT: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const MAX_OUTPUT: usize = 20_000;
const KEYS: [&str; 5] = ["home", "back", "enter", "dismiss_keyboard", "app_switcher"];
const DIRECTIONS: [&str; 4] = ["up", "down", "left", "right"];

fn device_property() -> Value {
    json!({ "type": "string", "description": "Device id or name from simulator_list. Defaults to the device booted or used last." })
}

fn tool(name: &str, description: &str, properties: Value, required: &[&str]) -> Value {
    let mut properties = properties;
    if name != "simulator_list" {
        properties["device"] = device_property();
    }
    let read_only = READ_ONLY.contains(&name);
    json!({
        "name": name,
        "description": description,
        "inputSchema": { "type": "object", "properties": properties, "required": required },
        "annotations": { "readOnlyHint": read_only, "destructiveHint": false, "openWorldHint": false }
    })
}

pub fn definitions() -> Vec<Value> {
    vec![
        tool(
            "simulator_list",
            "List the iOS simulators and Android emulators on this computer, with their ids and whether they are booted.",
            json!({ "platform": { "type": "string", "enum": ["ios", "android"] } }),
            &[],
        ),
        tool(
            "simulator_boot",
            "Boot a simulator or emulator and show it in its own window. The other simulator tools then use it unless they name another device.",
            json!({}),
            &["device"],
        ),
        tool(
            "simulator_install_app",
            "Install an app build on a booted device: an iOS simulator .app (or .ipa) or an Android .apk, by absolute path.",
            json!({ "path": { "type": "string", "description": "Absolute path to the .app, .ipa or .apk" } }),
            &["path"],
        ),
        tool(
            "simulator_launch_app",
            "Launch an installed app (bundle id, package name or app name, for example com.apple.Preferences) and return its first screen's accessibility snapshot with element refs.",
            json!({
                "app": { "type": "string" },
                "relaunch": { "type": "boolean", "description": "Quit the app first so it starts fresh" }
            }),
            &["app"],
        ),
        tool(
            "simulator_open_url",
            "Open a URL or deep link (https://…, myapp://…) on the device.",
            json!({ "url": { "type": "string" } }),
            &["url"],
        ),
        tool(
            "simulator_snapshot",
            "Read the current screen as an accessibility tree. Elements carry refs like @e3 for simulator_tap and simulator_type; refs expire after any action. Launch an app with simulator_launch_app first.",
            json!({ "all": { "type": "boolean", "description": "Include elements you cannot act on (default: interactive elements only)" } }),
            &[],
        ),
        tool(
            "simulator_tap",
            "Tap an element by its ref from the latest snapshot (@e3), or a point in screen points (x, y). Returns what changed on screen.",
            json!({
                "ref": { "type": "string" },
                "x": { "type": "number" },
                "y": { "type": "number" },
                "double": { "type": "boolean" }
            }),
            &[],
        ),
        tool(
            "simulator_type",
            "Type text. With ref, replace the text of that field; without, add it to the focused field. submit presses Return afterwards.",
            json!({
                "text": { "type": "string" },
                "ref": { "type": "string" },
                "submit": { "type": "boolean" }
            }),
            &["text"],
        ),
        tool(
            "simulator_swipe",
            "Scroll the screen's content in a direction, or swipe from one point to another (screen points).",
            json!({
                "direction": { "type": "string", "enum": DIRECTIONS },
                "from_x": { "type": "number" },
                "from_y": { "type": "number" },
                "to_x": { "type": "number" },
                "to_y": { "type": "number" }
            }),
            &[],
        ),
        tool(
            "simulator_press",
            "Press a device button or key: home, back (navigation back; Android's back button), enter (Return in the focused field), dismiss_keyboard or app_switcher.",
            json!({ "key": { "type": "string", "enum": KEYS } }),
            &["key"],
        ),
        tool(
            "simulator_screenshot",
            "Take a screenshot of the device screen. Returns the PNG image.",
            json!({}),
            &[],
        ),
        tool(
            "simulator_shutdown",
            "Shut down a simulator or emulator.",
            json!({}),
            &[],
        ),
    ]
}

#[derive(Debug, Clone, PartialEq)]
struct Target {
    platform: Platform,
    id: String,
    name: String,
    runtime: Option<String>,
    state: DeviceState,
}

impl Target {
    fn from_device(device: &SimDevice) -> Self {
        Self {
            platform: device.platform,
            id: device.id.clone(),
            name: device.name.clone(),
            runtime: device.runtime.clone(),
            state: device.state,
        }
    }

    fn label(&self) -> String {
        match &self.runtime {
            Some(runtime) => format!("{} ({runtime})", self.name),
            None => self.name.clone(),
        }
    }

    fn key(&self) -> String {
        format!("{:?}:{}", self.platform, self.id)
    }
}

#[derive(Debug, PartialEq)]
pub(super) struct Invocation {
    pub(super) args: Vec<String>,
    pub(super) stdin: Option<String>,
}

pub(super) fn invocation(args: Vec<String>) -> Invocation {
    Invocation { args, stdin: None }
}

pub(super) fn strings(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| (*part).to_string()).collect()
}

pub(super) fn selector(platform: Platform, device: &str, session: &str) -> Vec<String> {
    let (platform, flag) = match platform {
        Platform::Ios => ("ios", "--udid"),
        Platform::Android => ("android", "--serial"),
    };
    strings(&["--platform", platform, flag, device, "--session", session])
}

fn str_arg<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args[key]
        .as_str()
        .map(str::trim)
        .filter(|text| !text.is_empty())
}

fn required<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    str_arg(args, key).ok_or_else(|| format!("`{key}` is required."))
}

fn element_ref(text: &str) -> Result<String, String> {
    let bare = text.trim().trim_start_matches('@');
    let (element, pin) = match bare.split_once("-s") {
        Some((element, pin)) => (element, Some(pin)),
        None => (bare, None),
    };
    let digits = |part: &str| !part.is_empty() && part.chars().all(|c| c.is_ascii_digit());
    let valid = element.strip_prefix('e').is_some_and(digits) && pin.is_none_or(digits);
    if valid {
        Ok(format!("@{bare}"))
    } else {
        Err(format!(
            "`{text}` is not an element ref: use one from the latest snapshot, like @e3."
        ))
    }
}

fn point(args: &Value, x: &str, y: &str) -> Option<Result<[String; 2], String>> {
    let (x, y) = (args[x].as_f64(), args[y].as_f64());
    if x.is_none() && y.is_none() {
        return None;
    }
    Some(match (x, y) {
        (Some(x), Some(y)) if x >= 0.0 && y >= 0.0 && x.is_finite() && y.is_finite() => {
            Ok([format!("{}", x.round()), format!("{}", y.round())])
        }
        _ => Err("A point needs both coordinates, zero or more, in screen points.".into()),
    })
}

pub(super) fn is_plain_text(text: &str) -> bool {
    !text
        .chars()
        .any(|c| c.is_control() && c != '\n' && c != '\t')
}

// Everything the agent typed follows `--`, so text that starts with a dash can never become a flag.
pub(super) fn action(name: &str, args: &Value, device: &[String]) -> Result<Invocation, String> {
    let with = |command: &[&str], tail: &[&str]| {
        let mut all = strings(command);
        all.extend_from_slice(device);
        all.extend(strings(tail));
        all
    };
    match name {
        "simulator_install_app" => {
            let path = required(args, "path")?;
            if !Path::new(path).is_absolute() {
                return Err("`path` must be an absolute path.".into());
            }
            Ok(invocation(with(&["install"], &["--", path])))
        }
        "simulator_launch_app" => {
            let app = required(args, "app")?;
            if !is_plain_text(app) || app.len() > 200 {
                return Err("`app` is not an app id or name.".into());
            }
            let mut flags = vec!["--foreground"];
            if args["relaunch"].as_bool() == Some(true) {
                flags.push("--relaunch");
            }
            flags.extend(["--", app]);
            Ok(invocation(with(&["open"], &flags)))
        }
        "simulator_open_url" => {
            let url = required(args, "url")?;
            let scheme = url.split_once(':').map(|(scheme, _)| scheme);
            let valid = scheme.is_some_and(|scheme| {
                scheme.starts_with(|c: char| c.is_ascii_alphabetic())
                    && scheme
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
            });
            if !valid || !is_plain_text(url) {
                return Err(
                    "`url` needs a scheme, like https://example.com or myapp://home.".into(),
                );
            }
            Ok(invocation(with(&["open"], &["--", url])))
        }
        "simulator_snapshot" => {
            let flags: &[&str] = if args["all"].as_bool() == Some(true) {
                &[]
            } else {
                &["-i"]
            };
            Ok(invocation(with(&["snapshot"], flags)))
        }
        "simulator_tap" => {
            let mut flags = Vec::new();
            if args["double"].as_bool() == Some(true) {
                flags.push("--double-tap".to_string());
            }
            flags.push("--settle".into());
            let target: Vec<String> = match (str_arg(args, "ref"), point(args, "x", "y")) {
                (Some(text), None) => vec![element_ref(text)?],
                (None, Some(point)) => point?.to_vec(),
                (Some(_), Some(_)) => {
                    return Err("Pass either `ref` or `x` and `y`, not both.".into());
                }
                (None, None) => {
                    return Err("Pass `ref` from the latest snapshot, or `x` and `y`.".into());
                }
            };
            let mut all = strings(&["press"]);
            all.extend(target);
            all.extend_from_slice(device);
            all.extend(flags);
            Ok(invocation(all))
        }
        "simulator_type" => {
            let Some(text) = args["text"].as_str().filter(|text| !text.is_empty()) else {
                return Err("`text` is required.".into());
            };
            if !is_plain_text(text) {
                return Err("`text` has control characters.".into());
            }
            match str_arg(args, "ref") {
                Some(target) => {
                    let mut all = strings(&["fill", &element_ref(target)?]);
                    all.extend_from_slice(device);
                    all.push("--text-stdin".into());
                    Ok(Invocation {
                        args: all,
                        stdin: Some(format!("{text}\n")),
                    })
                }
                None => Ok(invocation(with(&["type"], &["--", text]))),
            }
        }
        "simulator_swipe" => match (
            str_arg(args, "direction"),
            point(args, "from_x", "from_y"),
            point(args, "to_x", "to_y"),
        ) {
            (Some(direction), None, None) => {
                if !DIRECTIONS.contains(&direction) {
                    return Err(format!("`direction` is one of {}.", DIRECTIONS.join(", ")));
                }
                Ok(invocation(with(&["scroll", direction], &["--settle"])))
            }
            (None, Some(from), Some(to)) => {
                let (from, to) = (from?, to?);
                Ok(invocation(with(
                    &["swipe", &from[0], &from[1], &to[0], &to[1]],
                    &["--settle"],
                )))
            }
            _ => Err("Pass `direction`, or `from_x`, `from_y`, `to_x` and `to_y`.".into()),
        },
        "simulator_press" => {
            let command: &[&str] = match required(args, "key")? {
                "home" => &["home"],
                "back" => &["back"],
                "enter" => &["keyboard", "enter"],
                "dismiss_keyboard" => &["keyboard", "dismiss"],
                "app_switcher" => &["app-switcher"],
                other => {
                    return Err(format!(
                        "Unknown key {other}: use one of {}.",
                        KEYS.join(", ")
                    ));
                }
            };
            Ok(invocation(with(command, &[])))
        }
        _ => Err(format!("Unknown tool {name}")),
    }
}

// agent-device prints its error on both streams and a log path after it; the agent needs the message once.
pub(super) fn clean_output(text: &str) -> String {
    let mut lines: Vec<&str> = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim_end();
        if trimmed.starts_with("Log: ") || trimmed.starts_with("Session state: ") {
            continue;
        }
        if lines.last() == Some(&trimmed) {
            continue;
        }
        lines.push(trimmed);
    }
    let joined = lines.join("\n").trim().to_string();
    crate::agents::truncate(&joined, MAX_OUTPUT)
}

fn phone_session((ok, text): &(bool, String)) -> Option<String> {
    if *ok || !text.contains("(DEVICE_IN_USE)") {
        return None;
    }
    let from = text.find(PHONE_SESSION)?;
    Some(
        text[from..]
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || *c == '-')
            .collect(),
    )
}

pub struct Reply {
    pub text: String,
    pub image: Option<String>,
    pub is_error: bool,
}

impl Reply {
    fn text(text: String) -> Self {
        Self {
            text,
            image: None,
            is_error: false,
        }
    }

    fn error(text: String) -> Self {
        Self {
            text,
            image: None,
            is_error: true,
        }
    }

    pub fn to_value(&self) -> Value {
        let mut content = vec![json!({ "type": "text", "text": self.text })];
        if let Some(data) = &self.image {
            content.push(json!({ "type": "image", "data": data, "mimeType": "image/png" }));
        }
        json!({ "content": content, "isError": self.is_error })
    }
}

fn describe(device: &SimDevice) -> String {
    let platform = match device.platform {
        Platform::Ios => "iOS",
        Platform::Android => "Android",
    };
    let state = match device.state {
        DeviceState::Booted => "booted",
        DeviceState::Booting => "booting",
        DeviceState::ShuttingDown => "shutting down",
        DeviceState::Shutdown => "shut down",
        DeviceState::Unknown => "state unknown",
    };
    let runtime = device
        .runtime
        .as_deref()
        .map(|runtime| format!(", {runtime}"))
        .unwrap_or_default();
    format!(
        "- {} ({platform}{runtime}): {state}, id {}",
        device.name, device.id
    )
}

fn pick(devices: &[SimDevice], wanted: &str) -> Option<SimDevice> {
    if let Some(device) = devices.iter().find(|device| device.id == wanted) {
        return Some(device.clone());
    }
    let named: Vec<&SimDevice> = devices
        .iter()
        .filter(|device| device.name.eq_ignore_ascii_case(wanted))
        .collect();
    named
        .iter()
        .find(|device| device.state == DeviceState::Booted)
        .or_else(|| named.first())
        .map(|device| (*device).clone())
}

fn prune_screenshots(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|modified| modified.elapsed().ok())
            .is_some_and(|age| age > SCREENSHOTS_KEPT);
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

pub struct Agent {
    data_dir: PathBuf,
    session: String,
    fake_tools: Option<PathBuf>,
    engine: tokio::sync::OnceCell<Engine>,
    current: Mutex<Option<Target>>,
    opened: Mutex<HashSet<String>>,
}

impl Agent {
    pub fn new(data_dir: PathBuf) -> Self {
        prune_screenshots(&engine::screenshot_dir(&data_dir));
        let id = uuid::Uuid::new_v4().simple().to_string();
        Self {
            data_dir,
            session: format!("mood-code-{}", &id[..12]),
            fake_tools: None,
            engine: tokio::sync::OnceCell::new(),
            current: Mutex::new(None),
            opened: Mutex::new(HashSet::new()),
        }
    }

    #[cfg(all(test, target_os = "macos"))]
    fn for_test(data_dir: &Path, fake_tools: &Path, engine: Engine) -> Self {
        Self {
            data_dir: data_dir.to_path_buf(),
            session: "test-session".into(),
            fake_tools: Some(fake_tools.to_path_buf()),
            engine: tokio::sync::OnceCell::new_with(Some(engine)),
            current: Mutex::new(None),
            opened: Mutex::new(HashSet::new()),
        }
    }

    fn tools(&self) -> Tools {
        match &self.fake_tools {
            Some(dir) => Tools::in_dir(dir),
            None => Tools::system(),
        }
    }

    async fn engine(&self) -> AppResult<&Engine> {
        self.engine
            .get_or_try_init(|| engine::ensure(&self.data_dir))
            .await
    }

    async fn devices(&self, platform: Option<Platform>) -> AppResult<Vec<SimDevice>> {
        super::all_devices(&self.tools(), platform).await
    }

    fn remember(&self, target: Option<Target>) {
        if let Ok(mut current) = self.current.lock() {
            *current = target;
        }
    }

    fn current(&self) -> Option<Target> {
        self.current.lock().ok()?.clone()
    }

    async fn target(&self, args: &Value) -> AppResult<Target> {
        let devices = self.devices(None).await?;
        if let Some(wanted) = str_arg(args, "device") {
            return pick(&devices, wanted)
                .map(|device| Target::from_device(&device))
                .ok_or_else(|| {
                    AppError::msg(format!(
                        "No simulator or emulator is called {wanted}. Call simulator_list for ids."
                    ))
                });
        }
        if let Some(current) = self.current()
            && let Some(device) = devices
                .iter()
                .find(|device| device.platform == current.platform && device.id == current.id)
        {
            return Ok(Target::from_device(device));
        }
        let booted: Vec<&SimDevice> = devices
            .iter()
            .filter(|device| device.state == DeviceState::Booted)
            .collect();
        match booted.as_slice() {
            [device] => Ok(Target::from_device(device)),
            [] => Err(AppError::msg(
                "No simulator is booted. Boot one with simulator_boot (simulator_list shows them).",
            )),
            several => Err(AppError::msg(format!(
                "Several devices are booted; name one with `device`: {}",
                several
                    .iter()
                    .map(|device| format!("{} ({})", device.name, device.id))
                    .collect::<Vec<_>>()
                    .join(", ")
            ))),
        }
    }

    async fn selector_for(&self, target: &Target) -> AppResult<Vec<String>> {
        if target.state != DeviceState::Booted {
            return Err(AppError::msg(format!(
                "{} is not booted. Boot it with simulator_boot.",
                target.label()
            )));
        }
        let device = match target.platform {
            Platform::Ios => target.id.clone(),
            Platform::Android => {
                let adb = self.tools().adb.ok_or_else(|| {
                    AppError::msg("adb was not found, so Mood Code cannot drive the emulator.")
                })?;
                super::running_avds(&adb)
                    .await
                    .remove(&target.id)
                    .map(|(serial, _)| serial)
                    .ok_or_else(|| AppError::msg(format!("{} is not running.", target.label())))?
            }
        };
        Ok(selector(target.platform, &device, &self.session))
    }

    async fn run_once(
        &self,
        invocation: &Invocation,
        limit: Duration,
    ) -> AppResult<(bool, String)> {
        let engine = self.engine().await?;
        let command = engine.command(&invocation.args);
        let output = crate::git::output(command, invocation.stdin.as_deref(), limit).await?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        let text = if output.status.success() || stderr.trim().is_empty() {
            format!("{stdout}\n{stderr}")
        } else {
            stderr.into_owned()
        };
        Ok((output.status.success(), clean_output(&text)))
    }

    // A paired phone that tapped this device holds it for a while; an agent goes first.
    async fn run(&self, invocation: &Invocation, limit: Duration) -> AppResult<(bool, String)> {
        let result = self.run_once(invocation, limit).await?;
        let Some(session) = phone_session(&result) else {
            return Ok(result);
        };
        let close = self::invocation(strings(&["close", "--session", &session]));
        self.run_once(&close, ACTION_TIMEOUT).await?;
        self.run_once(invocation, limit).await
    }

    // agent-device acts only inside a session; a bare `open` starts one without launching an app.
    async fn ensure_session(&self, target: &Target, selector: &[String]) -> AppResult<()> {
        if self
            .opened
            .lock()
            .is_ok_and(|opened| opened.contains(&target.key()))
        {
            return Ok(());
        }
        let mut args = strings(&["open"]);
        args.extend_from_slice(selector);
        let (ok, text) = self.run(&invocation(args), LAUNCH_TIMEOUT).await?;
        if !ok {
            return Err(AppError::msg(text));
        }
        self.mark_opened(target);
        Ok(())
    }

    fn mark_opened(&self, target: &Target) {
        if let Ok(mut opened) = self.opened.lock() {
            opened.insert(target.key());
        }
    }

    // agent-device holds a device for the session that opened it, so another thread could not drive it after this one.
    pub async fn close_all(&self) {
        let opened: Vec<String> = self
            .opened
            .lock()
            .map(|opened| opened.iter().cloned().collect())
            .unwrap_or_default();
        if opened.is_empty() {
            return;
        }
        let Ok(devices) = self.devices(None).await else {
            return;
        };
        for device in &devices {
            let target = Target::from_device(device);
            if !opened.contains(&target.key()) {
                continue;
            }
            if let Ok(selector) = self.selector_for(&target).await {
                let mut close = strings(&["close"]);
                close.extend(selector);
                let _ = self.run(&invocation(close), ACTION_TIMEOUT).await;
            }
        }
    }

    pub async fn call(&self, name: &str, args: &Value) -> Reply {
        match self.dispatch(name, args).await {
            Ok(reply) => reply,
            Err(error) => Reply::error(error.to_string()),
        }
    }

    async fn dispatch(&self, name: &str, args: &Value) -> AppResult<Reply> {
        match name {
            "simulator_list" => self.list(args).await,
            "simulator_boot" => self.boot(args).await,
            "simulator_screenshot" => self.screenshot(args).await,
            "simulator_shutdown" => self.shutdown(args).await,
            _ if TOOLS.contains(&name) => self.act(name, args).await,
            _ => Ok(Reply::error(format!("Unknown tool {name}"))),
        }
    }

    async fn list(&self, args: &Value) -> AppResult<Reply> {
        let platform = match str_arg(args, "platform") {
            Some("ios") => Some(Platform::Ios),
            Some("android") => Some(Platform::Android),
            Some(other) => return Ok(Reply::error(format!("Unknown platform {other}"))),
            None => None,
        };
        let devices = self.devices(platform).await?;
        if devices.is_empty() {
            return Ok(Reply::text(
                "No simulators or emulators were found. The user can add one in Xcode or Android Studio.".into(),
            ));
        }
        Ok(Reply::text(
            devices.iter().map(describe).collect::<Vec<_>>().join("\n"),
        ))
    }

    async fn boot(&self, args: &Value) -> AppResult<Reply> {
        if str_arg(args, "device").is_none() {
            return Ok(Reply::error(
                "`device` is required: an id or name from simulator_list.".into(),
            ));
        }
        let mut target = self.target(args).await?;
        let tools = self.tools();
        let outcome = match target.platform {
            Platform::Ios => {
                let outcome = super::open_ios(&tools, &target.id).await?;
                super::wait_for_ios(&tools, &target.id).await?;
                outcome
            }
            Platform::Android => {
                let outcome = super::open_android(&tools, &target.id, false).await?;
                super::wait_for_android(&tools, &target.id)
                    .await
                    .map_err(|error| {
                        AppError::msg(format!(
                            "{error} Call simulator_list to see when it is booted."
                        ))
                    })?;
                outcome
            }
        };
        target.state = DeviceState::Booted;
        let label = target.label();
        self.remember(Some(target));
        let shown = match outcome {
            OpenOutcome::Opened => "It shows in its own window.",
            OpenOutcome::OpenedInDeviceHub => "It shows in Xcode's Device Hub window.",
            OpenOutcome::AlreadyRunning => "It was already running.",
        };
        Ok(Reply::text(format!("Device: {label}\nBooted. {shown}")))
    }

    async fn act(&self, name: &str, args: &Value) -> AppResult<Reply> {
        let target = self.target(args).await?;
        let selector = self.selector_for(&target).await?;
        let invocation = match action(name, args, &selector) {
            Ok(invocation) => invocation,
            Err(message) => return Ok(Reply::error(message)),
        };
        let opens = matches!(name, "simulator_launch_app" | "simulator_open_url");
        if !opens {
            self.ensure_session(&target, &selector).await?;
        }
        let limit = if opens || name == "simulator_install_app" {
            LAUNCH_TIMEOUT
        } else {
            ACTION_TIMEOUT
        };
        let (mut ok, mut text) = self.run(&invocation, limit).await?;
        if ok && opens {
            self.mark_opened(&target);
        }
        if ok && name == "simulator_type" && args["submit"].as_bool() == Some(true) {
            let mut enter = strings(&["keyboard", "enter"]);
            enter.extend(selector);
            let enter = Invocation {
                args: enter,
                stdin: None,
            };
            let (entered, more) = self.run(&enter, ACTION_TIMEOUT).await?;
            ok = entered;
            text = format!("{text}\n{more}");
        }
        let label = target.label();
        self.remember(Some(target));
        let reply = format!("Device: {label}\n{text}");
        Ok(if ok {
            Reply::text(reply)
        } else {
            Reply::error(reply)
        })
    }

    async fn screenshot(&self, args: &Value) -> AppResult<Reply> {
        let target = self.target(args).await?;
        let selector = self.selector_for(&target).await?;
        self.ensure_session(&target, &selector).await?;
        let dir = engine::screenshot_dir(&self.data_dir);
        tokio::fs::create_dir_all(&dir).await?;
        let path = dir.join(format!(
            "{}-{}.png",
            self.session,
            chrono::Local::now().format("%Y%m%d-%H%M%S%3f")
        ));
        let mut command = strings(&["screenshot"]);
        command.extend(selector);
        command.extend(["--out".to_string(), path.to_string_lossy().into_owned()]);
        let (ok, text) = self.run(&invocation(command), ACTION_TIMEOUT).await?;
        let label = target.label();
        self.remember(Some(target));
        if !ok {
            return Ok(Reply::error(format!("Device: {label}\n{text}")));
        }
        let bytes = tokio::fs::read(&path).await?;
        Ok(Reply {
            text: format!("Device: {label}\nScreenshot saved to {}", path.display()),
            image: Some(base64::engine::general_purpose::STANDARD.encode(bytes)),
            is_error: false,
        })
    }

    async fn shutdown(&self, args: &Value) -> AppResult<Reply> {
        let target = self.target(args).await?;
        if let Ok(selector) = self.selector_for(&target).await {
            let mut close = strings(&["close"]);
            close.extend(selector);
            let _ = self.run(&invocation(close), ACTION_TIMEOUT).await;
        }
        if target.state != DeviceState::Shutdown {
            super::shutdown(&self.tools(), target.platform, &target.id).await?;
        }
        if let Ok(mut opened) = self.opened.lock() {
            opened.remove(&target.key());
        }
        if self
            .current()
            .is_some_and(|current| current.key() == target.key())
        {
            self.remember(None);
        }
        Ok(Reply::text(format!(
            "Device: {}\nShut down.",
            target.label()
        )))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    use crate::simulators::tests::{Fake, script};

    const SESSION: &[&str] = &["--platform", "ios", "--udid", "U", "--session", "s"];

    fn device() -> Vec<String> {
        strings(SESSION)
    }

    fn built(name: &str, args: Value) -> Result<Invocation, String> {
        action(name, &args, &device())
    }

    fn line(invocation: &Invocation) -> String {
        invocation.args.join(" ")
    }

    #[test]
    fn an_agent_takes_a_device_back_from_a_phone() {
        let refused = |session: &str| {
            let text = format!(
                "Error (DEVICE_IN_USE): Device is already in use by session \"{session}\". Not dispatched."
            );
            phone_session(&(false, text))
        };
        assert_eq!(
            refused("mood-code-phone-1a2b3c4d").as_deref(),
            Some("mood-code-phone-1a2b3c4d")
        );
        assert_eq!(refused("mood-code-1a2b3c4d5e6f"), None);
        assert_eq!(phone_session(&(true, "mood-code-phone-1".into())), None);
    }

    #[test]
    fn every_tool_has_a_schema_and_only_reads_are_read_only() {
        let definitions = definitions();
        let names: Vec<&str> = definitions
            .iter()
            .map(|tool| tool["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, TOOLS);
        for tool in &definitions {
            let name = tool["name"].as_str().unwrap();
            assert_eq!(tool["inputSchema"]["type"], "object", "{name}");
            assert_eq!(
                tool["annotations"]["readOnlyHint"],
                READ_ONLY.contains(&name),
                "{name}"
            );
            assert_eq!(
                tool["inputSchema"]["properties"]["device"].is_object(),
                name != "simulator_list",
                "{name}"
            );
        }
    }

    #[test]
    fn selectors_name_the_device_and_session() {
        assert_eq!(selector(Platform::Ios, "U", "s"), device());
        assert_eq!(
            selector(Platform::Android, "emulator-5554", "s").join(" "),
            "--platform android --serial emulator-5554 --session s"
        );
    }

    #[test]
    fn taps_take_a_ref_or_a_point() {
        assert_eq!(
            line(&built("simulator_tap", json!({ "ref": "e9" })).unwrap()),
            "press @e9 --platform ios --udid U --session s --settle"
        );
        assert_eq!(
            line(
                &built(
                    "simulator_tap",
                    json!({ "ref": "@e2-s395705", "double": true })
                )
                .unwrap()
            ),
            "press @e2-s395705 --platform ios --udid U --session s --double-tap --settle"
        );
        assert_eq!(
            line(&built("simulator_tap", json!({ "x": 120.4, "y": 300 })).unwrap()),
            "press 120 300 --platform ios --udid U --session s --settle"
        );
        for bad in [
            json!({}),
            json!({ "ref": "--udid" }),
            json!({ "ref": "e1", "x": 1, "y": 2 }),
            json!({ "x": 1 }),
            json!({ "x": -1, "y": 2 }),
        ] {
            assert!(built("simulator_tap", bad.clone()).is_err(), "{bad}");
        }
    }

    #[test]
    fn typed_text_never_becomes_a_flag() {
        let append = built("simulator_type", json!({ "text": "--shutdown" })).unwrap();
        assert_eq!(
            append.args,
            strings(&[
                "type",
                "--platform",
                "ios",
                "--udid",
                "U",
                "--session",
                "s",
                "--",
                "--shutdown"
            ])
        );
        let fill = built("simulator_type", json!({ "text": "-a b", "ref": "@e3" })).unwrap();
        assert_eq!(
            line(&fill),
            "fill @e3 --platform ios --udid U --session s --text-stdin"
        );
        assert_eq!(fill.stdin.as_deref(), Some("-a b\n"));
        assert!(built("simulator_type", json!({ "text": "" })).is_err());
        assert!(built("simulator_type", json!({ "text": "a\u{1b}b" })).is_err());
    }

    #[test]
    fn launches_urls_installs_swipes_and_keys() {
        assert_eq!(
            line(
                &built(
                    "simulator_launch_app",
                    json!({ "app": "com.apple.Preferences", "relaunch": true })
                )
                .unwrap()
            ),
            "open --platform ios --udid U --session s --foreground --relaunch -- com.apple.Preferences"
        );
        assert_eq!(
            line(&built("simulator_open_url", json!({ "url": "myapp://home" })).unwrap()),
            "open --platform ios --udid U --session s -- myapp://home"
        );
        assert!(built("simulator_open_url", json!({ "url": "--relaunch" })).is_err());
        assert!(built("simulator_open_url", json!({ "url": "no scheme" })).is_err());
        assert_eq!(
            line(&built("simulator_install_app", json!({ "path": "/b/App.app" })).unwrap()),
            "install --platform ios --udid U --session s -- /b/App.app"
        );
        assert!(built("simulator_install_app", json!({ "path": "App.app" })).is_err());
        assert_eq!(
            line(&built("simulator_swipe", json!({ "direction": "down" })).unwrap()),
            "scroll down --platform ios --udid U --session s --settle"
        );
        assert_eq!(
            line(
                &built(
                    "simulator_swipe",
                    json!({ "from_x": 200, "from_y": 600, "to_x": 200, "to_y": 200 })
                )
                .unwrap()
            ),
            "swipe 200 600 200 200 --platform ios --udid U --session s --settle"
        );
        assert!(built("simulator_swipe", json!({ "direction": "sideways" })).is_err());
        assert!(built("simulator_swipe", json!({ "from_x": 1, "from_y": 2 })).is_err());
        assert_eq!(
            line(&built("simulator_press", json!({ "key": "enter" })).unwrap()),
            "keyboard enter --platform ios --udid U --session s"
        );
        assert_eq!(
            line(&built("simulator_snapshot", json!({})).unwrap()),
            "snapshot --platform ios --udid U --session s -i"
        );
        assert!(built("simulator_press", json!({ "key": "power" })).is_err());
    }

    #[test]
    fn engine_output_keeps_the_message_once() {
        let text = "Error (COMMAND_FAILED): Ref expired.\nLog: /x/y.ndjson\nError (COMMAND_FAILED): Ref expired.\n";
        assert_eq!(clean_output(text), "Error (COMMAND_FAILED): Ref expired.");
        assert_eq!(
            clean_output(
                "Opened: com.apple.Preferences\nSession state: /s\n@e1 [cell] \"General\"\n"
            ),
            "Opened: com.apple.Preferences\n@e1 [cell] \"General\""
        );
    }

    #[test]
    fn screenshots_become_image_content() {
        let reply = Reply {
            text: "Screenshot saved to /s.png".into(),
            image: Some("aGVsbG8=".into()),
            is_error: false,
        };
        assert_eq!(
            reply.to_value(),
            json!({
                "content": [
                    { "type": "text", "text": "Screenshot saved to /s.png" },
                    { "type": "image", "data": "aGVsbG8=", "mimeType": "image/png" }
                ],
                "isError": false
            })
        );
    }

    #[cfg(target_os = "macos")]
    fn fake_agent(fake: &Fake) -> Agent {
        let root = fake.dir.path();
        let calls = root.join("calls.log");
        script(
            root,
            "node",
            &format!(
                r#"shift
echo "engine $*" >> '{calls}'
case "$1" in
  screenshot) while [ "$1" != "--out" ]; do shift; done; printf 'PNG' > "$2" ;;
  press) echo 'Tapped @e9 (195, 335)' ;;
esac
exit 0"#,
                calls = calls.display()
            ),
        );
        let state = root.join("state");
        std::fs::create_dir_all(&state).unwrap();
        Agent::for_test(
            root,
            root,
            Engine::at(&root.join("node"), Path::new("cli.mjs"), &state),
        )
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn tools_drive_the_booted_device_through_the_engine() {
        let fake = Fake::new();
        let agent = fake_agent(&fake);
        let list = agent.call("simulator_list", &json!({})).await;
        assert!(!list.is_error, "{}", list.text);
        assert!(list.text.contains(
            "iPad Pro 11-inch (M4) (iOS, iOS 18.3): booted, id A770ED4C-C8F1-4C90-85A2-E81A4411C855"
        ));
        assert!(
            list.text
                .contains("Pixel 9 (Android, API 36): shut down, id Pixel_9")
        );

        let tap = agent
            .call(
                "simulator_tap",
                &json!({ "ref": "@e9", "device": "A770ED4C-C8F1-4C90-85A2-E81A4411C855" }),
            )
            .await;
        assert!(!tap.is_error, "{}", tap.text);
        assert!(
            tap.text
                .starts_with("Device: iPad Pro 11-inch (M4) (iOS 18.3)\nTapped @e9")
        );
        let calls = fake.calls();
        let session =
            "--platform ios --udid A770ED4C-C8F1-4C90-85A2-E81A4411C855 --session test-session";
        assert!(
            calls.contains(&format!("engine open {session}\n")),
            "{calls}"
        );
        assert!(calls.contains(&format!("engine press @e9 {session} --settle")));

        let typed = agent
            .call("simulator_type", &json!({ "text": "hi", "submit": true }))
            .await;
        assert!(!typed.is_error, "{}", typed.text);
        let calls = fake.calls();
        assert!(
            calls.contains(&format!(
                "engine type {session} -- hi\nengine keyboard enter {session}\n"
            )),
            "{calls}"
        );

        let shot = agent.call("simulator_screenshot", &json!({})).await;
        assert!(!shot.is_error, "{}", shot.text);
        assert_eq!(shot.image.as_deref(), Some("UE5H"));
        assert_eq!(fake.calls().matches("engine open").count(), 1);

        let idle = agent
            .call(
                "simulator_tap",
                &json!({ "x": 1, "y": 1, "device": "iPhone 16 Pro" }),
            )
            .await;
        assert!(idle.is_error);
        assert!(idle.text.contains("is not booted"));

        let boot = agent
            .call(
                "simulator_boot",
                &json!({ "device": "BB7C1390-F198-474D-9C57-74103155A507" }),
            )
            .await;
        assert!(!boot.is_error, "{}", boot.text);
        assert!(
            fake.calls()
                .contains("xcrun simctl boot BB7C1390-F198-474D-9C57-74103155A507")
        );
        assert!(
            fake.calls()
                .contains("xcrun simctl bootstatus BB7C1390-F198-474D-9C57-74103155A507")
        );
        assert!(agent.call("simulator_boot", &json!({})).await.is_error);
        assert!(agent.call("simulator_unknown", &json!({})).await.is_error);
    }
}
