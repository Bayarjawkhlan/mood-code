use std::path::{Path, PathBuf};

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
        "The simulator did not take that.".into()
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

struct Held {
    session: String,
    is_ours: bool,
    // The app the session acts on, when we were the last to say.
    app: Option<String>,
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
}

impl Control {
    pub fn new(data_dir: &Path) -> Self {
        let id = uuid::Uuid::new_v4().simple().to_string();
        Self {
            data_dir: data_dir.to_path_buf(),
            name: format!("{PHONE_SESSION}{}", &id[..8]),
            engine: OnceCell::new(),
            held: Mutex::new(None),
        }
    }

    #[cfg(all(test, target_os = "macos"))]
    fn with_engine(engine: Engine) -> Self {
        Self {
            data_dir: PathBuf::new(),
            name: format!("{PHONE_SESSION}test"),
            engine: OnceCell::new_with(Some(engine)),
            held: Mutex::new(None),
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

    // An agent that already holds the device shares its session, so both can use it at once.
    async fn hold(&self, screen: &Screen, opens: bool) -> AppResult<Held> {
        if let Some(session) = session_on(&self.sessions().await?, screen.address()) {
            let is_ours = session.starts_with(PHONE_SESSION);
            return Ok(Held {
                session,
                is_ours,
                app: None,
            });
        }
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
        Ok(Held {
            session: self.name.clone(),
            is_ours: true,
            app: None,
        })
    }

    // Opening the app that is in front, or the home screen while that shows, moves nothing on the device. False when an
    // agent has taken the device since.
    async fn follow(&self, screen: &Screen, held: &mut Held) -> AppResult<bool> {
        let front = screen.front_app().await?;
        let front = front.unwrap_or_else(|| HOME_SCREEN.into());
        if held.app.as_deref() == Some(front.as_str()) {
            return Ok(true);
        }
        let mut open = strings(&["open", &front]);
        open.extend(Self::device(screen, &held.session));
        let (ok, text) = self.run(&invocation(open), true).await?;
        if ok {
            held.app = Some(front);
        } else if !is_lost_session(&text) {
            return Err(AppError::msg(plain_error(&clean_output(&text))));
        }
        Ok(ok)
    }

    async fn must(&self, args: Vec<String>) -> AppResult<()> {
        let (ok, text) = self.run(&invocation(args), true).await?;
        if ok {
            return Ok(());
        }
        Err(AppError::msg(plain_error(&clean_output(&text))))
    }

    pub async fn send(
        &self,
        screen: &Screen,
        full: (u32, u32),
        input: &SimulatorInput,
    ) -> AppResult<()> {
        let mut held = self.held.lock().await;
        for attempt in 0..2 {
            let follows = acts_on_an_app(screen, input);
            let mut now = match held.take() {
                Some(now) => now,
                None => self.hold(screen, !follows).await?,
            };
            if follows {
                match self.follow(screen, &mut now).await {
                    Ok(true) => {}
                    Ok(false) => continue,
                    // Kept, so it is closed later.
                    Err(error) => {
                        *held = Some(now);
                        return Err(error);
                    }
                }
            }
            let device = Self::device(screen, &now.session);
            let opens = matches!(input, SimulatorInput::OpenUrl { .. });
            if opens {
                now.app = None;
            }
            *held = Some(now);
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
            return Err(AppError::msg(plain_error(&clean_output(&text))));
        }
        Err(AppError::msg("Another program uses this simulator."))
    }

    // The device goes back to the agents; the engine stays warm for the next tap.
    pub async fn let_go(&self) {
        let Ok(mut held) = self.held.try_lock() else {
            return;
        };
        if held.as_ref().is_some_and(|held| held.is_ours) {
            self.close(&mut held).await;
        }
    }

    async fn close(&self, held: &mut Option<Held>) {
        let Some(Held {
            session, is_ours, ..
        }) = held.take()
        else {
            return;
        };
        if is_ours {
            let close = strings(&["close", "--session", &session]);
            let _ = self.run(&invocation(close), false).await;
        }
    }

    // Nothing of the engine stays when no agent uses it either.
    pub async fn release(&self) {
        if self.engine.get().is_none() {
            return;
        }
        self.close(&mut *self.held.lock().await).await;
        let is_idle = self.sessions().await.is_ok_and(|listing| {
            serde_json::from_str::<Value>(&listing).is_ok_and(|listing| {
                listing["data"]["sessions"]
                    .as_array()
                    .is_some_and(Vec::is_empty)
            })
        });
        if is_idle {
            let _ = self.run(&stop_engine(), false).await;
        }
    }

    // On app exit nothing can wait, so the engine's own stop runs on its own and ends by itself.
    pub fn abandon(&self) {
        if let Some(engine) = self.engine.get() {
            let mut stop = engine.command(&stop_engine().args);
            let _ = stop
                .as_std_mut()
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn();
        }
    }
}

fn stop_engine() -> Invocation {
    invocation(strings(&["daemon", "stop", "--clean"]))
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
case "$1 $2" in "session list") cat '{sessions}' ;; esac"#,
                    log = root.join("engine.log").display(),
                    sessions = root.join("sessions.json").display()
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

        const NONE: &str = r#"{"data":{"sessions":[]}}"#;
        const TAP: SimulatorInput = SimulatorInput::Tap { x: 0.5, y: 0.5 };

        #[tokio::test]
        async fn the_first_tap_prepares_and_the_end_stops_the_engine() {
            let fake = Fake::new();
            let control = Control::with_engine(engine(&fake, NONE));
            let screen = screen(&fake).await;
            control.send(&screen, (2000, 1000), &TAP).await.unwrap();
            control.send(&screen, (2000, 1000), &TAP).await.unwrap();
            control.release().await;
            assert_eq!(
                log(&fake),
                [
                    "session list --json",
                    "prepare ios-runner",
                    "open com.apple.springboard",
                    "press 500 250",
                    "press 500 250",
                    "close --session mood-code-phone-test",
                    "session list --json",
                    "daemon stop --clean",
                ]
            );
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
                control.send(&screen, (2000, 1000), input).await.unwrap();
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
            let used = r#"{"data":{"sessions":[{"name":"mood-code-agent","id":"A770ED4C-C8F1-4C90-85A2-E81A4411C855"}]}}"#;
            let control = Control::with_engine(engine(&fake, used));
            let screen = screen(&fake).await;
            control.send(&screen, (2000, 1000), &TAP).await.unwrap();
            control.let_go().await;
            control.release().await;
            assert_eq!(
                log(&fake),
                [
                    "session list --json",
                    "open com.apple.springboard",
                    "press 500 250",
                    "session list --json"
                ]
            );
            let sent = std::fs::read_to_string(fake.dir.path().join("engine.log")).unwrap();
            assert!(sent.contains("--session mood-code-agent"));
        }

        #[tokio::test]
        async fn an_app_that_quits_still_stops_the_engine() {
            let fake = Fake::new();
            let control = Control::with_engine(engine(&fake, NONE));
            let screen = screen(&fake).await;
            control.send(&screen, (2000, 1000), &TAP).await.unwrap();
            control.abandon();
            for _ in 0..100 {
                if log(&fake)
                    .last()
                    .is_some_and(|line| line == "daemon stop --clean")
                {
                    return;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
            panic!("{:?}", log(&fake));
        }

        #[tokio::test]
        async fn a_control_that_was_never_used_starts_nothing() {
            let control = Control::new(Path::new("/nowhere"));
            control.release().await;
            control.abandon();
        }
    }
}
