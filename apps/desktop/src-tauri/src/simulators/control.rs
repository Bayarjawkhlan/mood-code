use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use mood_protocol::simulators::{SimulatorInput, SimulatorKey};
use serde_json::{Value, json};
use tokio::sync::{Mutex, OnceCell};

use super::Platform;
use super::agent::{
    ACTION_TIMEOUT, Invocation, LAUNCH_TIMEOUT, action, clean_output, invocation, selector, strings,
};
use super::engine::{self, Engine};
use super::screen::Screen;
use crate::error::{AppError, AppResult};

// An agent that finds its device held by a session of this name closes it and goes on (`agent.rs`).
pub const PHONE_SESSION: &str = "mood-code-phone-";
// A bare `close` also quits the app the session acts on, which is the owner's. Naming one that is not there ends only the
// session.
const NO_APP: &str = "mood.code.none";
const LATE_SESSION: Duration = Duration::from_secs(2);
const OFF_CHECK_EVERY: Duration = Duration::from_secs(if cfg!(test) { 1 } else { 30 });
const NOT_TAKEN: &str = "The simulator did not take that.";
const IN_USE: &str = "Another program uses this simulator.";
const NOT_RUNNING: &str = "That simulator is not running.";
const OTHER_APP: &str = "An agent uses this simulator with another app than the one in front. Open the agent's app, or try again when the agent is done.";
const NO_LINK_NOW: &str =
    "An agent uses this simulator, so no link can be opened now. Try again when the agent is done.";
const PREPARE_LIMIT_MS: &str = "480000";
const MAX_TEXT_CHARS: usize = 1000;
const MAX_URL_CHARS: usize = 2000;
// Schemes that reach files, other apps' insides or a script instead of an app's own deep link.
const REFUSED_SCHEMES: [&str; 16] = [
    "about",
    "android-app",
    "asset",
    "blob",
    "chrome",
    "content",
    "data",
    "file",
    "filesystem",
    "intent",
    "jar",
    "javascript",
    "res",
    "resource",
    "vbscript",
    "view-source",
];

fn is_open(url: &str) -> bool {
    let Some((scheme, rest)) = url.split_once("://") else {
        return false;
    };
    let scheme = scheme.to_ascii_lowercase();
    !rest.is_empty()
        && url.chars().count() <= MAX_URL_CHARS
        && !url.chars().any(|c| c.is_control() || c.is_whitespace())
        && scheme.starts_with(|c: char| c.is_ascii_lowercase())
        && scheme
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
        && !REFUSED_SCHEMES.contains(&scheme.as_str())
}

fn is_fraction(value: f64) -> bool {
    (0.0..=1.0).contains(&value)
}

pub fn check(input: &SimulatorInput) -> Result<(), &'static str> {
    match input {
        SimulatorInput::Tap { x, y } => {
            if [*x, *y].into_iter().all(is_fraction) {
                Ok(())
            } else {
                Err("A place on the screen is from 0 to 1.")
            }
        }
        SimulatorInput::Swipe {
            from_x,
            from_y,
            to_x,
            to_y,
        } => {
            if [*from_x, *from_y, *to_x, *to_y]
                .into_iter()
                .all(is_fraction)
            {
                Ok(())
            } else {
                Err("A place on the screen is from 0 to 1.")
            }
        }
        SimulatorInput::Text { text } => {
            if text.is_empty() {
                Err("There is no text to type.")
            } else if text.chars().count() > MAX_TEXT_CHARS {
                Err("That text is too long to type at once.")
            } else if super::agent::is_plain_text(text) {
                Ok(())
            } else {
                Err("That text has characters that cannot be typed.")
            }
        }
        SimulatorInput::Key { .. } => Ok(()),
        SimulatorInput::OpenUrl { url } => {
            if is_open(url) {
                Ok(())
            } else {
                Err("Only http, https and an app's own links such as myapp://home can be opened.")
            }
        }
    }
}

// The agents' own builder makes the command line, so typed text and links follow `--` here too.
fn command(
    input: &SimulatorInput,
    place: impl Fn(f64, f64) -> (f64, f64),
    device: &[String],
) -> Result<Invocation, String> {
    let agent = |name: &str, args: Value| {
        let mut built = action(name, &args, device)?;
        // The next picture shows what changed, so nothing waits for the screen to settle.
        if name != "simulator_type" && name != "simulator_open_url" {
            built.args.retain(|arg| arg != "--settle");
        }
        Ok(built)
    };
    let own = |parts: &[&str]| {
        let mut args = strings(parts);
        args.extend_from_slice(device);
        Ok(invocation(args))
    };
    match input {
        SimulatorInput::Tap { x, y } => {
            let (x, y) = place(*x, *y);
            agent("simulator_tap", json!({ "x": x, "y": y }))
        }
        SimulatorInput::Swipe {
            from_x,
            from_y,
            to_x,
            to_y,
        } => {
            let (from, to) = (place(*from_x, *from_y), place(*to_x, *to_y));
            agent(
                "simulator_swipe",
                json!({ "from_x": from.0, "from_y": from.1, "to_x": to.0, "to_y": to.1 }),
            )
        }
        SimulatorInput::Text { text } => agent("simulator_type", json!({ "text": text })),
        SimulatorInput::OpenUrl { url } => agent("simulator_open_url", json!({ "url": url })),
        SimulatorInput::Key { key } => match key {
            SimulatorKey::Home => agent("simulator_press", json!({ "key": "home" })),
            SimulatorKey::Back => agent("simulator_press", json!({ "key": "back" })),
            SimulatorKey::Enter => agent("simulator_press", json!({ "key": "enter" })),
            SimulatorKey::Lock => own(&["lock-screen", "lock"]),
            SimulatorKey::Unlock => own(&["lock-screen", "unlock"]),
        },
    }
}

// "Error (CODE): What happened. Next: advice for an agent" → "What happened."
fn plain_error(text: &str) -> String {
    let line = text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("");
    let message = line
        .strip_prefix("Error (")
        .and_then(|rest| rest.split_once("): "))
        .map_or(line, |(_, message)| message);
    let message = message
        .split(" Next: ")
        .next()
        .unwrap_or(message)
        .replace(" May have reached the device.", "")
        .replace(" Not dispatched.", "");
    if message.is_empty() {
        NOT_TAKEN.into()
    } else {
        message
    }
}

fn is_lost_session(text: &str) -> bool {
    text.contains("(SESSION_NOT_FOUND)") || text.contains("(DEVICE_IN_USE)")
}

fn session_on(listing: &str, address: &str) -> Option<String> {
    let listing: Value = serde_json::from_str(listing).ok()?;
    let session = listing["data"]["sessions"]
        .as_array()?
        .iter()
        .find(|session| {
            ["id", "device_udid", "serial"]
                .iter()
                .any(|key| session[*key] == address)
        })?;
    session["name"].as_str().map(str::to_owned)
}

pub fn close_session(session: &str) -> Vec<String> {
    strings(&["close", NO_APP, "--session", session])
}

fn session_app(state: &str) -> Option<String> {
    let state: Value = serde_json::from_str(state).ok()?;
    state["data"]["appBundleId"].as_str().map(str::to_owned)
}

pub enum InputError {
    // The engine's own sentence about the device, free of this computer's paths.
    Told(String),
    Busy(&'static str),
    Broken(AppError),
}

impl From<AppError> for InputError {
    fn from(error: AppError) -> Self {
        Self::Broken(error)
    }
}

fn told(output: &str) -> InputError {
    let message = plain_error(&clean_output(output));
    InputError::Told(if message.contains(['/', '\\']) {
        NOT_TAKEN.into()
    } else {
        message
    })
}

// A session of a phone, which nobody else needs. Never one of an agent.
fn is_only_session(listing: &str, session: &str) -> bool {
    let Ok(listing) = serde_json::from_str::<Value>(listing) else {
        return false;
    };
    listing["data"]["sessions"]
        .as_array()
        .is_some_and(|sessions| sessions.iter().all(|listed| listed["name"] == session))
}

struct Held {
    session: String,
    // False until the engine has prepared it. A phone that leaves before still closes it by its name.
    is_ready: bool,
    // The app the session acts on, when we were the last to say.
    app: Option<String>,
}

enum Taken<'a> {
    Ours(&'a mut Held),
    Agents(String),
}

const HOME_SCREEN: &str = "com.apple.springboard";

// The engine sends these to the session's app and brings that app to the front, or its own when the session has none.
fn acts_on_an_app(screen: &Screen, input: &SimulatorInput) -> bool {
    screen.platform() == Platform::Ios
        && !matches!(
            input,
            SimulatorInput::OpenUrl { .. }
                | SimulatorInput::Key {
                    key: SimulatorKey::Home | SimulatorKey::Lock | SimulatorKey::Unlock
                }
        )
}

pub struct Control {
    data_dir: PathBuf,
    name: String,
    engine: OnceCell<Engine>,
    // Held for a whole input, so inputs run one after another in the order they came.
    held: Mutex<Option<Held>>,
    // The device is off, and closing the session would boot it.
    is_off: AtomicBool,
}

impl Control {
    pub fn new(data_dir: &Path) -> Self {
        let id = uuid::Uuid::new_v4().simple().to_string();
        Self {
            data_dir: data_dir.to_path_buf(),
            name: format!("{PHONE_SESSION}{}", &id[..8]),
            engine: OnceCell::new(),
            held: Mutex::new(None),
            is_off: AtomicBool::new(false),
        }
    }

    #[cfg(all(test, target_os = "macos"))]
    fn with_engine(engine: Engine) -> Self {
        Self {
            data_dir: PathBuf::new(),
            name: format!("{PHONE_SESSION}test"),
            engine: OnceCell::new_with(Some(engine)),
            held: Mutex::new(None),
            is_off: AtomicBool::new(false),
        }
    }

    async fn run(&self, built: &Invocation, long: bool) -> AppResult<(bool, String)> {
        let engine = self
            .engine
            .get_or_try_init(|| engine::ensure(&self.data_dir))
            .await?;
        let limit = if long { LAUNCH_TIMEOUT } else { ACTION_TIMEOUT };
        let output =
            crate::git::output(engine.command(&built.args), built.stdin.as_deref(), limit).await?;
        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        let text = if output.status.success() || stderr.trim().is_empty() {
            stdout
        } else {
            stderr
        };
        Ok((output.status.success(), text.into_owned()))
    }

    async fn sessions(&self) -> AppResult<String> {
        let (_, listing) = self
            .run(&invocation(strings(&["session", "list", "--json"])), false)
            .await?;
        Ok(listing)
    }

    fn device(screen: &Screen, session: &str) -> Vec<String> {
        selector(screen.platform(), screen.address(), session)
    }

    async fn take<'a>(
        &self,
        screen: &Screen,
        held: &'a mut Option<Held>,
        opens: bool,
    ) -> Result<Taken<'a>, InputError> {
        if held.as_ref().is_none_or(|held| !held.is_ready) {
            match session_on(&self.sessions().await?, screen.address()) {
                Some(session) if !session.starts_with(PHONE_SESSION) => {
                    *held = None;
                    return Ok(Taken::Agents(session));
                }
                Some(session) => {
                    *held = Some(Held {
                        session,
                        is_ready: true,
                        app: None,
                    });
                }
                None => {
                    let own = held.insert(Held {
                        session: self.name.clone(),
                        is_ready: false,
                        app: None,
                    });
                    self.prepare(screen, opens).await?;
                    own.is_ready = true;
                }
            }
        }
        held.as_mut()
            .map(Taken::Ours)
            .ok_or(InputError::Busy(IN_USE))
    }

    async fn prepare(&self, screen: &Screen, opens: bool) -> Result<(), InputError> {
        let device = Self::device(screen, &self.name);
        if screen.platform() == Platform::Ios {
            let mut prepare = strings(&["prepare", "ios-runner"]);
            prepare.extend_from_slice(&device);
            prepare.extend(strings(&["--timeout", PREPARE_LIMIT_MS]));
            self.must(prepare).await?;
        }
        if opens {
            let mut open = strings(&["open"]);
            open.extend(device);
            self.must(open).await?;
        }
        Ok(())
    }

    // Opening the app that is in front, or the home screen while that shows, moves nothing on the device. False when an
    // agent has taken the device since.
    async fn follow(&self, screen: &Screen, held: &mut Held) -> Result<bool, InputError> {
        let front = Self::front(screen).await?;
        if held.app.as_deref() == Some(front.as_str()) {
            return Ok(true);
        }
        held.app = None;
        let mut open = strings(&["open", &front]);
        open.extend(Self::device(screen, &held.session));
        let (ok, text) = self.run(&invocation(open), true).await?;
        if ok {
            held.app = Some(front);
        } else if !is_lost_session(&text) {
            return Err(told(&text));
        }
        Ok(ok)
    }

    async fn front(screen: &Screen) -> AppResult<String> {
        let front = screen.front_app().await?;
        Ok(front.unwrap_or_else(|| HOME_SCREEN.into()))
    }

    // Another app means moving the session there, and moving it back would bring the agent's app to the front. So an
    // input goes through an agent's session only in the app that session is in.
    async fn check_shared(
        &self,
        screen: &Screen,
        session: &str,
        input: &SimulatorInput,
    ) -> Result<(), InputError> {
        if matches!(input, SimulatorInput::OpenUrl { .. }) {
            return Err(InputError::Busy(NO_LINK_NOW));
        }
        if !acts_on_an_app(screen, input) {
            return Ok(());
        }
        let mut ask = strings(&["appstate", "--json"]);
        ask.extend(Self::device(screen, session));
        let (ok, state) = self.run(&invocation(ask), false).await?;
        let app = ok.then(|| session_app(&state)).flatten();
        if app == Some(Self::front(screen).await?) {
            Ok(())
        } else {
            Err(InputError::Busy(OTHER_APP))
        }
    }

    async fn must(&self, args: Vec<String>) -> Result<(), InputError> {
        let (ok, text) = self.run(&invocation(args), true).await?;
        if ok { Ok(()) } else { Err(told(&text)) }
    }

    // It can be dropped at any await, so `held` always says what the engine may have open.
    pub async fn send(
        &self,
        screen: &Screen,
        full: (u32, u32),
        input: &SimulatorInput,
    ) -> Result<(), InputError> {
        let mut held = self.held.lock().await;
        let follows = acts_on_an_app(screen, input);
        let opens = matches!(input, SimulatorInput::OpenUrl { .. });
        // The engine boots a device that was shut down.
        if !screen.is_booted().await? {
            return Err(InputError::Busy(NOT_RUNNING));
        }
        for attempt in 0..2 {
            let session = match self.take(screen, &mut held, !follows).await? {
                Taken::Ours(now) => {
                    if follows && !self.follow(screen, now).await? {
                        *held = None;
                        continue;
                    }
                    if opens {
                        now.app = None;
                    }
                    now.session.clone()
                }
                Taken::Agents(session) => {
                    self.check_shared(screen, &session, input).await?;
                    session
                }
            };
            let device = Self::device(screen, &session);
            let built =
                command(input, |x, y| screen.point(full, x, y), &device).map_err(AppError::msg)?;
            let (ok, text) = self.run(&built, opens).await?;
            if ok {
                return Ok(());
            }
            if attempt == 0 && is_lost_session(&text) {
                *held = None;
                continue;
            }
            return Err(told(&text));
        }
        Err(InputError::Busy(IN_USE))
    }

    // The device goes back to the agents; the engine stays warm for the next tap.
    pub async fn let_go(&self) {
        if let Ok(mut held) = self.held.try_lock() {
            self.close(&mut held, close_session).await;
        }
    }

    async fn close(&self, held: &mut Option<Held>, command: fn(&str) -> Vec<String>) -> bool {
        let Some(now) = held.as_ref() else {
            return true;
        };
        let close = command(&now.session);
        let is_closed = self
            .run(&invocation(close), false)
            .await
            .is_ok_and(|(ok, _)| ok);
        if is_closed {
            *held = None;
        }
        is_closed
    }

    // Only the session: the engine is shared with the agents, does not list a launch that still runs, and stops by
    // itself 5 minutes after its last session.
    pub async fn release(&self, screen: &Screen) {
        if self.engine.get().is_none() {
            return;
        }
        let mut held = self.held.lock().await;
        if let Some(session) = held.as_ref().map(|held| held.session.clone())
            && !self.wait_while_off(screen, &session).await
        {
            *held = None;
            return;
        }
        // An input that was cut short can have its session listed a moment after it.
        if self.close(&mut held, close_session).await {
            return;
        }
        tokio::time::sleep(LATE_SESSION).await;
        if !self.close(&mut held, close_session).await {
            // A session that stays would keep the device from the agents and the engine from its exit.
            let bare = |session: &str| strings(&["close", "--session", session]);
            self.close(&mut held, bare).await;
        }
    }

    // Closing a session boots a device that was shut down; stopping the engine does not. The engine's test runner boots it
    // too, for about 20 s, and leaves it on when it is cut short. So only the same answer twice counts.
    // True once the device runs, false when the engine was stopped.
    async fn wait_while_off(&self, screen: &Screen, session: &str) -> bool {
        if screen.is_booted().await.unwrap_or(true) {
            return true;
        }
        self.is_off.store(true, Ordering::Release);
        let mut before = false;
        loop {
            tokio::time::sleep(OFF_CHECK_EVERY).await;
            let Ok(is_booted) = screen.is_booted().await else {
                continue;
            };
            if is_booted && before {
                self.is_off.store(false, Ordering::Release);
                return true;
            }
            if !is_booted && !before && self.is_alone(session).await {
                let stop = invocation(strings(&["daemon", "stop", "--clean"]));
                let _ = self.run(&stop, false).await;
                return false;
            }
            before = is_booted;
        }
    }

    // The list leaves out a launch that still runs, but its command is there to see.
    async fn is_alone(&self, session: &str) -> bool {
        let Some(engine) = self.engine.get() else {
            return false;
        };
        let is_only = self
            .sessions()
            .await
            .is_ok_and(|listing| is_only_session(&listing, session));
        is_only && engine.is_idle().await.unwrap_or(false)
    }

    // On app exit nothing can wait, so this runs on its own and ends by itself.
    pub fn abandon(&self) {
        let Some(engine) = self.engine.get() else {
            return;
        };
        let session = match self.held.try_lock() {
            Ok(held) => held.as_ref().map(|held| held.session.clone()),
            Err(_) => None,
        };
        let session = session.unwrap_or_else(|| self.name.clone());
        let close = if self.is_off.load(Ordering::Acquire) {
            Vec::new()
        } else {
            close_session(&session)
        };
        let mut leave = engine.leave(&session, &close);
        let _ = leave
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device() -> Vec<String> {
        strings(&["--platform", "ios", "--udid", "U", "--session", "s"])
    }

    fn line(input: &SimulatorInput) -> String {
        check(input).unwrap();
        command(input, |x, y| (x * 400.0, y * 800.0), &device())
            .unwrap()
            .args
            .join(" ")
    }

    #[test]
    fn inputs_become_command_lines() {
        const AT: &str = "--platform ios --udid U --session s";
        assert_eq!(
            line(&SimulatorInput::Tap { x: 0.5, y: 0.25 }),
            format!("press 200 200 {AT}")
        );
        assert_eq!(
            line(&SimulatorInput::Swipe {
                from_x: 0.5,
                from_y: 0.75,
                to_x: 0.5,
                to_y: 0.25
            }),
            format!("swipe 200 600 200 200 {AT}")
        );
        let key = |key| line(&SimulatorInput::Key { key });
        assert_eq!(key(SimulatorKey::Home), format!("home {AT}"));
        assert_eq!(key(SimulatorKey::Back), format!("back {AT}"));
        assert_eq!(key(SimulatorKey::Enter), format!("keyboard enter {AT}"));
        assert_eq!(key(SimulatorKey::Lock), format!("lock-screen lock {AT}"));
        assert_eq!(
            key(SimulatorKey::Unlock),
            format!("lock-screen unlock {AT}")
        );
    }

    #[test]
    fn typed_text_and_links_never_become_a_flag() {
        for text in ["--state-dir /tmp", "-h", "--settle", "$(id); `id`"] {
            let input = SimulatorInput::Text { text: text.into() };
            check(&input).unwrap();
            let args = command(&input, |x, y| (x, y), &device()).unwrap().args;
            let at = args.iter().position(|arg| arg == "--").unwrap();
            assert_eq!(args[at + 1..], [text.to_string()]);
        }
        let url = SimulatorInput::OpenUrl {
            url: "myapp://--settle".into(),
        };
        let args = command(&url, |x, y| (x, y), &device()).unwrap().args;
        assert_eq!(args[args.len() - 2..], ["--", "myapp://--settle"]);
    }

    #[test]
    fn places_outside_the_screen_are_refused() {
        for (x, y) in [
            (-0.1, 0.5),
            (0.5, 1.01),
            (f64::NAN, 0.5),
            (f64::INFINITY, 0.0),
        ] {
            assert!(check(&SimulatorInput::Tap { x, y }).is_err(), "{x} {y}");
            assert!(
                check(&SimulatorInput::Swipe {
                    from_x: 0.5,
                    from_y: 0.5,
                    to_x: x,
                    to_y: y
                })
                .is_err()
            );
        }
        assert!(check(&SimulatorInput::Tap { x: 0.0, y: 1.0 }).is_ok());
    }

    #[test]
    fn only_web_and_app_links_open() {
        for url in [
            "http://localhost:3000",
            "https://example.com/a?b=c#d",
            "myapp://home",
            "exp+mood://open",
            "com.example.app://x",
        ] {
            assert!(is_open(url), "{url}");
        }
        let long = format!("https://{}", "a".repeat(MAX_URL_CHARS));
        for url in [
            "file:///etc/passwd",
            "FILE:///etc/passwd",
            "content://media/1",
            "intent://scan/#Intent;end",
            "javascript:alert(1)",
            "javascript://%0aalert(1)",
            "data:text/html,x",
            "tel:123",
            "mailto:a@b.c",
            "https://",
            "https://a b",
            "https://a\n--flag",
            "-flag://x",
            "--url://x",
            "example.com",
            "/etc/passwd",
            "",
            &long,
        ] {
            assert!(!is_open(url), "{url}");
        }
    }

    #[test]
    fn text_is_checked() {
        let text = |text: &str| check(&SimulatorInput::Text { text: text.into() });
        assert!(text("Hello\n世界").is_ok());
        assert!(text("").is_err());
        assert!(text("a\u{1b}[31m").is_err());
        assert!(text(&"a".repeat(MAX_TEXT_CHARS + 1)).is_err());
    }

    #[test]
    fn errors_lose_the_advice_for_agents() {
        assert_eq!(
            plain_error(
                "Error (TEXT_INPUT_NOT_FOCUSED): No focused text input was available for typing. May have reached the device. Next: Run snapshot."
            ),
            "No focused text input was available for typing."
        );
        assert_eq!(plain_error(""), "The simulator did not take that.");
    }

    #[test]
    fn an_error_with_a_path_stays_on_the_computer() {
        let text = |output: &str| match told(output) {
            InputError::Told(message) => message,
            _ => panic!("expected the engine's words"),
        };
        assert_eq!(
            text("Error (X): No focused field.\nLog: /Users/me/log"),
            "No focused field."
        );
        for output in [
            "Error (X): Could not read /Users/me/.agent/state. Next: Retry.",
            "spawn ~/bin/xcrun ENOENT",
            r"Error (X): C:\Users\me is missing.",
        ] {
            assert_eq!(text(output), NOT_TAKEN);
        }
    }

    #[test]
    fn a_session_is_found_by_its_device() {
        let listing = r#"{"success":true,"data":{"sessions":[
            {"name":"mood-code-1","id":"A","device_udid":"A"},{"name":"other","serial":"emulator-5554"}]}}"#;
        assert_eq!(session_on(listing, "A").as_deref(), Some("mood-code-1"));
        assert_eq!(
            session_on(listing, "emulator-5554").as_deref(),
            Some("other")
        );
        assert_eq!(session_on(listing, "B"), None);
        assert_eq!(session_on("not json", "A"), None);
    }

    #[cfg(target_os = "macos")]
    mod with_a_fake_engine {
        use super::*;
        use crate::simulators::Tools;
        use crate::simulators::tests::{Fake, script};

        async fn screen(fake: &Fake) -> Screen {
            let id = "A770ED4C-C8F1-4C90-85A2-E81A4411C855";
            match Screen::open_with(Tools::in_dir(fake.dir.path()), id).await {
                Ok(screen) => screen,
                Err(_) => panic!("the fake device did not open"),
            }
        }

        // A shell script stands in for node: its first argument is the engine's path, the rest is the command.
        fn engine(fake: &Fake, sessions: &str) -> Engine {
            let root = fake.dir.path();
            std::fs::write(root.join("sessions.json"), sessions).unwrap();
            script(
                root,
                "node",
                &format!(
                    r#"shift; echo "$*" >> '{log}'
if [ -f '{root}/hangs' ] && [ "$1" = "$(cat '{root}/hangs')" ]; then exec sleep 30; fi
case "$1 $2" in
  "session list") cat '{root}/sessions.json' ;;
  "appstate --json") cat '{root}/appstate.json' ;;
  "close mood.code.none") [ ! -f '{root}/late' ] || {{ rm '{root}/late'; echo "Error (SESSION_NOT_FOUND): None." >&2; exit 1; }} ;;
esac"#,
                    log = root.join("engine.log").display(),
                    root = root.display()
                ),
            );
            Engine::at(&root.join("node"), Path::new("cli.mjs"), root)
        }

        fn log(fake: &Fake) -> Vec<String> {
            std::fs::read_to_string(fake.dir.path().join("engine.log"))
                .unwrap_or_default()
                .lines()
                .map(|line| line.split(" --platform").next().unwrap_or(line).to_owned())
                .collect()
        }

        async fn send(
            control: &Control,
            screen: &Screen,
            input: &SimulatorInput,
        ) -> Result<(), String> {
            let sent = control.send(screen, (2000, 1000), input).await;
            sent.map_err(|error| match error {
                InputError::Told(message) => message,
                InputError::Busy(message) => message.into(),
                InputError::Broken(error) => panic!("{error}"),
            })
        }

        async fn tap(control: &Control, screen: &Screen) {
            send(control, screen, &TAP).await.unwrap();
        }

        // Sends a tap and drops it while the engine still works on `command`, as when the phone leaves.
        async fn leave_during(fake: &Fake, control: &Control, screen: &Screen, command: &str) {
            let hangs = fake.dir.path().join("hangs");
            std::fs::write(&hangs, command).unwrap();
            let started = async {
                while !log(fake).iter().any(|line| line.starts_with(command)) {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            };
            tokio::select! {
                sent = send(control, screen, &TAP) => panic!("{sent:?}"),
                () = started => {}
            }
            std::fs::remove_file(&hangs).unwrap();
        }

        async fn stopped(fake: &Fake) -> bool {
            for _ in 0..40 {
                if log(fake).iter().any(|line| line == "daemon stop --clean") {
                    return true;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            false
        }

        const USED: &str = r#"{"data":{"sessions":[{"name":"mood-code-agent","id":"A770ED4C-C8F1-4C90-85A2-E81A4411C855"}]}}"#;
        const NONE: &str = r#"{"data":{"sessions":[]}}"#;
        const TAP: SimulatorInput = SimulatorInput::Tap { x: 0.5, y: 0.5 };

        #[tokio::test]
        async fn the_first_tap_prepares_and_the_end_closes_only_the_session() {
            let fake = Fake::new();
            let control = Control::with_engine(engine(&fake, NONE));
            let screen = screen(&fake).await;
            tap(&control, &screen).await;
            tap(&control, &screen).await;
            control.release(&screen).await;
            assert_eq!(
                log(&fake),
                [
                    "session list --json",
                    "prepare ios-runner",
                    "open com.apple.springboard",
                    "press 500 250",
                    "press 500 250",
                    "close mood.code.none --session mood-code-phone-test",
                ]
            );
        }

        #[tokio::test]
        async fn a_phone_that_leaves_during_an_input_leaves_no_session() {
            for command in ["prepare", "open", "press"] {
                let fake = Fake::new();
                let control = Control::with_engine(engine(&fake, NONE));
                let screen = screen(&fake).await;
                leave_during(&fake, &control, &screen, command).await;
                control.release(&screen).await;
                assert_eq!(
                    log(&fake).last().unwrap(),
                    "close mood.code.none --session mood-code-phone-test",
                    "{command}"
                );
            }
        }

        #[tokio::test]
        async fn a_first_input_that_was_cut_short_is_prepared_again() {
            let fake = Fake::new();
            let control = Control::with_engine(engine(&fake, NONE));
            let screen = screen(&fake).await;
            leave_during(&fake, &control, &screen, "prepare").await;
            tap(&control, &screen).await;
            let prepared = |line: &&String| line.starts_with("prepare");
            assert_eq!(log(&fake).iter().filter(prepared).count(), 2);
        }

        #[tokio::test]
        async fn a_session_that_is_listed_late_is_closed_too() {
            let fake = Fake::new();
            let control = Control::with_engine(engine(&fake, NONE));
            let screen = screen(&fake).await;
            leave_during(&fake, &control, &screen, "open").await;
            std::fs::write(fake.dir.path().join("late"), "").unwrap();
            control.release(&screen).await;
            let closed = |line: &&String| line.starts_with("close");
            assert_eq!(log(&fake).iter().filter(closed).count(), 2);
        }

        #[tokio::test]
        async fn a_key_of_the_device_needs_no_app_and_a_link_changes_it() {
            let fake = Fake::new();
            let control = Control::with_engine(engine(&fake, NONE));
            let screen = screen(&fake).await;
            let home = SimulatorInput::Key {
                key: SimulatorKey::Home,
            };
            let link = SimulatorInput::OpenUrl {
                url: "https://example.com".into(),
            };
            for input in [&home, &TAP, &link, &TAP] {
                send(&control, &screen, input).await.unwrap();
            }
            let opened: Vec<String> = log(&fake)
                .into_iter()
                .filter(|line| line.starts_with("open"))
                .collect();
            let [plain, first, _, second] = opened.as_slice() else {
                panic!("{opened:?}");
            };
            assert_eq!(plain, "open");
            assert_eq!(first, "open com.apple.springboard");
            assert_eq!(second, "open com.apple.springboard");
        }

        #[tokio::test]
        async fn an_agents_session_is_shared_and_left_alone() {
            let fake = Fake::new();
            let control = Control::with_engine(engine(&fake, USED));
            let screen = screen(&fake).await;
            app_of_the_agent(&fake, r#"{"data":{"appBundleId":"com.apple.springboard"}}"#);
            tap(&control, &screen).await;
            control.let_go().await;
            control.release(&screen).await;
            assert_eq!(
                log(&fake),
                ["session list --json", "appstate --json", "press 500 250",]
            );
            let sent = std::fs::read_to_string(fake.dir.path().join("engine.log")).unwrap();
            assert!(sent.contains("press 500 250 --platform ios"));
            assert_eq!(sent.matches("--session mood-code-agent").count(), 2);
        }

        fn app_of_the_agent(fake: &Fake, state: &str) {
            std::fs::write(fake.dir.path().join("appstate.json"), state).unwrap();
        }

        #[tokio::test]
        async fn an_input_never_boots_a_device_that_was_shut_down() {
            let fake = Fake::new();
            let control = Control::with_engine(engine(&fake, NONE));
            let screen = screen(&fake).await;
            fake.shut_down();
            assert_eq!(
                send(&control, &screen, &TAP).await.unwrap_err(),
                NOT_RUNNING
            );
            assert!(log(&fake).is_empty());
        }

        // The home screen is in front of the fake device.
        #[tokio::test]
        async fn an_agents_session_is_never_moved_to_another_app() {
            let fake = Fake::new();
            let control = Control::with_engine(engine(&fake, USED));
            let screen = screen(&fake).await;
            for state in [
                r#"{"data":{"appBundleId":"com.example.app"}}"#,
                r#"{"success":false,"error":{"code":"COMMAND_FAILED"}}"#,
            ] {
                app_of_the_agent(&fake, state);
                assert_eq!(send(&control, &screen, &TAP).await.unwrap_err(), OTHER_APP);
            }
            let link = SimulatorInput::OpenUrl {
                url: "https://example.com".into(),
            };
            assert_eq!(
                send(&control, &screen, &link).await.unwrap_err(),
                NO_LINK_NOW
            );
            let home = SimulatorInput::Key {
                key: SimulatorKey::Home,
            };
            send(&control, &screen, &home).await.unwrap();
            let moved = |line: &String| line.starts_with("open") || line.starts_with("press");
            assert!(!log(&fake).iter().any(moved), "{:?}", log(&fake));
        }

        #[tokio::test]
        async fn an_app_that_quits_stops_an_engine_that_nobody_else_uses() {
            for (sessions, stops) in [(NONE, true), (USED, false)] {
                let fake = Fake::new();
                let control = Control::with_engine(engine(&fake, NONE));
                let screen = screen(&fake).await;
                tap(&control, &screen).await;
                std::fs::write(fake.dir.path().join("sessions.json"), sessions).unwrap();
                control.abandon();
                assert_eq!(stopped(&fake).await, stops);
                assert!(
                    log(&fake).contains(
                        &"close mood.code.none --session mood-code-phone-test".to_owned()
                    )
                );
            }
        }

        // Any `close` would boot it again.
        #[tokio::test]
        async fn a_device_that_is_off_stays_off_when_the_phone_leaves() {
            let fake = Fake::new();
            let control = Control::with_engine(engine(&fake, NONE));
            let screen = screen(&fake).await;
            tap(&control, &screen).await;
            fake.shut_down();
            let ours = USED.replace("mood-code-agent", "mood-code-phone-test");
            let sessions = |list: String| {
                std::fs::write(fake.dir.path().join("sessions.json"), list).unwrap();
            };
            let both = r#"{"name":"mood-code-other","id":"B"},{"name":"mood-code-phone-test""#;
            sessions(ours.replace(r#"{"name":"mood-code-phone-test""#, both));
            let released = control.release(&screen);
            tokio::pin!(released);
            let waited = tokio::time::timeout(Duration::from_millis(2500), &mut released).await;
            assert!(waited.is_err());
            control.abandon();
            assert!(!stopped(&fake).await);
            sessions(ours);
            // An agent's launch on another device, which is not listed yet.
            let root = fake.dir.path();
            let mut launch = tokio::process::Command::new("/bin/sh")
                .args(["-c", "sleep 6; :"])
                .arg(root.join("node"))
                .args(["cli.mjs", "open"])
                .spawn()
                .unwrap();
            let waited = tokio::time::timeout(Duration::from_millis(2500), &mut released).await;
            assert!(waited.is_err());
            launch.kill().await.unwrap();
            released.await;
            assert!(stopped(&fake).await);
            assert!(!log(&fake).iter().any(|line| line.starts_with("close")));
        }

        #[tokio::test]
        async fn a_device_that_comes_back_has_its_session_closed() {
            let fake = Fake::new();
            let control = Control::with_engine(engine(&fake, NONE));
            let screen = screen(&fake).await;
            tap(&control, &screen).await;
            fake.shut_down();
            let released = control.release(&screen);
            tokio::pin!(released);
            let waited = tokio::time::timeout(Duration::from_millis(500), &mut released).await;
            assert!(waited.is_err());
            fake.boot();
            let waited = tokio::time::timeout(Duration::from_millis(1000), &mut released).await;
            assert!(waited.is_err(), "one look is not enough");
            released.await;
            assert!(log(&fake).last().unwrap().starts_with("close"));
        }

        #[tokio::test]
        async fn a_control_that_was_never_used_starts_nothing() {
            let fake = Fake::new();
            let screen = screen(&fake).await;
            let control = Control::new(Path::new("/nowhere"));
            control.release(&screen).await;
            control.abandon();
        }
    }
}
