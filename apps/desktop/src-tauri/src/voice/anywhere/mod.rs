mod flow;
mod key;
mod paste;
mod pill;
mod transcript;

#[cfg(test)]
mod fuzz;
#[cfg(target_os = "linux")]
mod linux_desk;
#[cfg(target_os = "linux")]
mod linux_keys;
#[cfg(target_os = "macos")]
mod macos_desk;
#[cfg(target_os = "macos")]
mod macos_keys;
#[cfg(target_os = "linux")]
mod portal;
#[cfg(target_os = "windows")]
mod windows_desk;
#[cfg(target_os = "windows")]
mod windows_keys;

#[cfg(target_os = "linux")]
use {linux_desk as desk, linux_keys as keys};
#[cfg(target_os = "macos")]
use {macos_desk as desk, macos_keys as keys};
#[cfg(target_os = "windows")]
use {windows_desk as desk, windows_keys as keys};

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use super::VoiceState;
use super::dictation::{DictationEvent, DictationOptions, RecordingStart, Setup};
use super::models::{is_installed, spec};
use crate::app::window::MAIN_WINDOW;
use crate::error::{AppError, AppResult, blocking};
use flow::{Act, Event, Flow, Look, Trouble, View};
use key::KeyEvent;
use paste::{Clerk, Delivery, Job, Taken, Ticket};

pub use pill::{WINDOW as PILL_WINDOW, guard};

const LOOKS: Duration = Duration::from_millis(250);
// A look that comes this late was held up by a sleeping computer.
const SLEPT: Duration = Duration::from_secs(3);
const PAGE_ANSWERS: Duration = Duration::from_secs(1);

// Named like the web's `KeyboardEvent.code`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum TriggerKey {
    ControlLeft,
    ControlRight,
    AltLeft,
    AltRight,
    MetaLeft,
    MetaRight,
}

// Right Alt types characters such as @ on many Windows and Linux keyboards.
const DEFAULT_KEY: TriggerKey = if cfg!(target_os = "macos") {
    TriggerKey::AltRight
} else {
    TriggerKey::ControlRight
};

#[derive(Debug, Clone, Copy, PartialEq)]
struct Rect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl Rect {
    fn holds_middle_of(self, other: Self) -> bool {
        self.holds(other.x + other.width / 2.0, other.y + other.height / 2.0)
    }

    fn holds(self, x: f64, y: f64) -> bool {
        (self.x..self.x + self.width).contains(&x) && (self.y..self.y + self.height).contains(&y)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[allow(dead_code, reason = "no system has all of these")]
enum Blocked {
    NotAllowed,
    // Wayland without the desktop's portal for global shortcuts.
    NoPortal,
    Other(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Heard {
    Ready,
    Key(KeyEvent),
    Escape,
    Lost(Blocked),
}

type Hear = Arc<dyn Fn(Heard) + Send + Sync>;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnywhereConfig {
    key: Option<TriggerKey>,
    locale: String,
    reduced_motion: bool,
    dictation: DictationOptions,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AnywhereStatus {
    #[default]
    Off,
    Starting,
    On,
    NotAllowed,
    NoPortal,
    Failed {
        message: String,
    },
}

impl From<Blocked> for AnywhereStatus {
    fn from(blocked: Blocked) -> Self {
        match blocked {
            Blocked::NotAllowed => Self::NotAllowed,
            Blocked::NoPortal => Self::NoPortal,
            Blocked::Other(message) => Self::Failed { message },
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnywhereInfo {
    status: AnywhereStatus,
    default_key: TriggerKey,
    // The desktop asks which keys to use, so the choice in Settings is only a proposal.
    asks_for_key: bool,
    // False where the text only goes to the clipboard.
    can_paste: bool,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PillState {
    version: u64,
    locale: String,
    reduced_motion: bool,
    view: Option<View>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DictatedText {
    id: u64,
    text: String,
}

enum Message {
    Flow(Event),
    Keys { listener: u64, heard: Heard },
    Config(Box<AnywhereConfig>),
}

#[derive(Default)]
struct Shared {
    status: AnywhereStatus,
    page: Option<Channel<PillState>>,
    pill: PillState,
    // Dropping it ends the thread.
    thread: Option<Sender<Message>>,
    // The next one waits for it, or both would open and close the same pill.
    last: Option<JoinHandle<()>>,
    waiting_for_page: Option<(u64, Sender<bool>)>,
}

#[derive(Default)]
pub struct Anywhere {
    shared: Mutex<Shared>,
    ids: AtomicU64,
    clerk: OnceLock<Arc<Clerk<desk::System>>>,
}

impl Anywhere {
    fn shared(&self) -> MutexGuard<'_, Shared> {
        self.shared.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn next_id(&self) -> u64 {
        self.ids.fetch_add(1, Ordering::SeqCst) + 1
    }

    fn clerk(&self, app: &AppHandle) -> Arc<Clerk<desk::System>> {
        let clerk = self
            .clerk
            .get_or_init(|| Arc::new(Clerk::new(desk::System::new(app))));
        Arc::clone(clerk)
    }

    // False when it is switched off and nobody listens.
    fn send(&self, event: Event) -> bool {
        self.shared()
            .thread
            .as_ref()
            .is_some_and(|thread| thread.send(Message::Flow(event)).is_ok())
    }

    fn tell_pill(&self, pill: PillState) {
        let mut shared = self.shared();
        if let Some(page) = &shared.page {
            let _ = page.send(pill.clone());
        }
        shared.pill = pill;
    }
}

fn set_status(app: &AppHandle, status: AnywhereStatus) {
    let state = app.state::<Anywhere>();
    if std::mem::replace(&mut state.shared().status, status.clone()) != status {
        let _ = app.emit_to(MAIN_WINDOW, "dictate-anywhere-status", ());
    }
}

// The message box with the focus puts the text at its cursor, as it does with its own dictation.
fn insert_in_message_box(app: &AppHandle, text: &str) -> Taken {
    let windows = app.webview_windows();
    let Some(window) = windows
        .values()
        .find(|window| window.label() != PILL_WINDOW && window.is_focused().unwrap_or(false))
    else {
        return Taken::No;
    };
    let state = app.state::<Anywhere>();
    let id = state.next_id();
    let (answer, answered) = channel();
    state.shared().waiting_for_page = Some((id, answer));
    let text = text.to_owned();
    if app
        .emit_to(window.label(), "dictated-text", DictatedText { id, text })
        .is_err()
    {
        return Taken::No;
    }
    match answered.recv_timeout(PAGE_ANSWERS) {
        Ok(true) => Taken::Yes,
        Ok(false) => Taken::No,
        Err(_) => Taken::NoAnswer,
    }
}

// For the end of the app. `settle` alone is for an end that may still fail, after which the key has to work.
pub fn leave<R: Runtime>(app: &AppHandle<R>, longest: Duration) {
    let state = app.state::<Anywhere>();
    state.shared().thread = None;
    settle(app, longest);
}

pub fn settle<R: Runtime>(app: &AppHandle<R>, longest: Duration) {
    if let Some(clerk) = app.state::<Anywhere>().clerk.get() {
        clerk.leave(longest);
    }
}

struct Runner {
    app: AppHandle,
    config: AnywhereConfig,
    flow: Flow,
    keys: Option<keys::Keys>,
    listener: u64,
    has_pill: bool,
    delivery: Option<(u64, Arc<Ticket>)>,
    // Dropping the first one ends what `desk::prepare` did. The thread is waited for, or it would undo the next one.
    prepared: Option<Sender<()>>,
    preparing: Option<JoinHandle<()>>,
    started: Instant,
    started_in: Option<u32>,
    near: Option<Rect>,
    last_look: Option<(Instant, SystemTime)>,
    told: u64,
    shown: Option<(f64, f64)>,
    has_escape: bool,
}

impl Runner {
    fn new(app: AppHandle, config: AnywhereConfig) -> Self {
        Self {
            // Runs of a runner that was switched off can still report, and must not pass for one of this one.
            flow: Flow::after(app.state::<Anywhere>().next_id() << 32),
            app,
            config,
            keys: None,
            listener: 0,
            has_pill: false,
            delivery: None,
            prepared: None,
            preparing: None,
            started: Instant::now(),
            started_in: None,
            near: None,
            last_look: None,
            told: 0,
            shown: None,
            has_escape: false,
        }
    }

    fn run(mut self, inbox: &Receiver<Message>) {
        self.listen();
        loop {
            let message = match self.next_wait() {
                Some(wait) => match inbox.recv_timeout(wait) {
                    Ok(message) => Some(message),
                    Err(RecvTimeoutError::Timeout) => None,
                    Err(RecvTimeoutError::Disconnected) => break,
                },
                None => match inbox.recv() {
                    Ok(message) => Some(message),
                    Err(_) => break,
                },
            };
            let now = self.started.elapsed();
            let acts = self.flow.wake(now);
            self.act(acts);
            match message {
                Some(Message::Flow(event)) => self.handle(event),
                Some(Message::Keys { listener, heard }) if listener == self.listener => {
                    self.hear(heard);
                }
                Some(Message::Keys { .. }) | None => {}
                Some(Message::Config(config)) => self.change(*config),
            }
            self.look_if_due();
            self.show();
            if !self.flow.wants_escape() {
                drop(self.prepared.take());
            }
        }
        self.keys = None;
        self.handle(Event::SwitchedOff);
        pill::close(&self.app);
    }

    fn next_wait(&self) -> Option<Duration> {
        let wake = self
            .flow
            .next_wake()
            .map(|at| at.saturating_sub(self.started.elapsed()));
        let look = self.flow.wants_looks().then(|| {
            self.last_look
                .map_or(LOOKS, |(at, _)| LOOKS.saturating_sub(at.elapsed()))
        });
        [wake, look].into_iter().flatten().min()
    }

    fn listen(&mut self) {
        self.keys = None;
        self.listener = self.app.state::<Anywhere>().next_id();
        set_status(&self.app, AnywhereStatus::Starting);
        if !self.has_pill {
            if let Err(error) = pill::open(&self.app) {
                let message = error.to_string();
                set_status(&self.app, AnywhereStatus::Failed { message });
                return;
            }
            self.has_pill = true;
        }
        let (app, listener) = (self.app.clone(), self.listener);
        let hear: Hear = Arc::new(move |heard| {
            if let Some(thread) = &app.state::<Anywhere>().shared().thread {
                let _ = thread.send(Message::Keys { listener, heard });
            }
        });
        let key = self.config.key.unwrap_or(DEFAULT_KEY);
        self.keys = Some(keys::Keys::listen(&self.app, key, hear));
    }

    fn change(&mut self, config: AnywhereConfig) {
        let old = std::mem::replace(&mut self.config, config);
        if old.key != self.config.key || self.keys.is_none() {
            self.handle(Event::SwitchedOff);
            self.has_escape = false;
            self.listen();
        }
    }

    fn hear(&mut self, heard: Heard) {
        match heard {
            Heard::Ready => set_status(&self.app, AnywhereStatus::On),
            Heard::Key(event) => self.handle(Event::Key(event)),
            Heard::Escape => self.handle(Event::Dismiss),
            Heard::Lost(blocked) => {
                self.handle(Event::SwitchedOff);
                // A missing permission is looked for again; every other listener has ended, and `change` starts a new one.
                if blocked != Blocked::NotAllowed {
                    self.keys = None;
                }
                set_status(&self.app, blocked.into());
            }
        }
    }

    fn handle(&mut self, event: Event) {
        let acts = self.flow.handle(event, self.started.elapsed());
        self.act(acts);
    }

    fn look_if_due(&mut self) {
        if !self.flow.wants_looks() {
            self.last_look = None;
            return;
        }
        let (now, clock) = (Instant::now(), SystemTime::now());
        let Some((at, clock_then)) = self.last_look else {
            self.last_look = Some((now, clock));
            return;
        };
        let slept_for = clock.duration_since(clock_then).unwrap_or_default();
        if at.elapsed() < LOOKS && slept_for < SLEPT {
            return;
        }
        self.last_look = Some((now, clock));
        let look = Look {
            is_key_held: self.keys.as_ref().is_some_and(keys::Keys::is_held),
            is_away: keys::is_away(),
            has_slept: slept_for >= SLEPT,
            is_pill_shown: self.is_pill_shown(),
        };
        self.handle(Event::Looked(look));
    }

    // A screen can be unplugged under the pill, so it gets one more chance on another one.
    fn is_pill_shown(&mut self) -> bool {
        if pill::is_shown(&self.app) {
            return true;
        }
        let Some(size) = self.shown else {
            return false;
        };
        pill::show(&self.app, None, size).is_ok() && pill::is_shown(&self.app)
    }

    fn act(&mut self, acts: Vec<Act>) {
        for act in acts {
            match act {
                Act::Start { run } => {
                    self.started_in = desk::front();
                    self.near = self.started_in.and_then(desk::focused_window);
                    // Nobody would see the microphone of a pill that is not there.
                    if self.show() {
                        self.start(run);
                    } else {
                        self.handle(Event::PillFailed);
                    }
                }
                Act::Stop { id } => self.app.state::<VoiceState>().dictations.stop(id),
                Act::Cancel { id } => self.app.state::<VoiceState>().dictations.cancel(id),
                Act::Deliver {
                    run,
                    text,
                    may_paste,
                } => self.deliver(run, text, may_paste),
                Act::Copy { run, text } => {
                    self.send_out(run, move |_, clerk, ticket, report| {
                        report(clerk.copy_over_anything(&text, ticket));
                    });
                }
                Act::CancelDelivery => {
                    if let Some((run, ticket)) = self.delivery.take()
                        && ticket.cancel()
                    {
                        let delivery = Delivery::Cancelled;
                        self.handle(Event::Delivered { run, delivery });
                    }
                }
                Act::PillFailed => {
                    self.keys = None;
                    self.shown = None;
                    self.has_pill = false;
                    pill::close(&self.app);
                    let message = "The voice pill did not open.".to_owned();
                    set_status(&self.app, AnywhereStatus::Failed { message });
                }
            }
        }
    }

    fn start(&mut self, run: u64) {
        self.last_look = None;
        if let Some(app) = self.started_in {
            let (prepared, ended) = channel();
            self.prepared = Some(prepared);
            let last = self.preparing.take();
            self.preparing = Some(std::thread::spawn(move || {
                if let Some(last) = last {
                    let _ = last.join();
                }
                desk::prepare(app, &ended);
            }));
        }
        let (app, options) = (self.app.clone(), self.config.dictation.clone());
        tauri::async_runtime::spawn(async move {
            let trouble = match begin(&app, options, run).await {
                Ok(RecordingStart::Recording { .. }) => return,
                Ok(RecordingStart::Refused { reason }) => Some(reason.into()),
                Ok(RecordingStart::Ended) => None,
                Err(trouble) => Some(trouble),
            };
            app.state::<Anywhere>()
                .send(Event::NotStarted { run, trouble });
        });
    }

    fn deliver(&mut self, run: u64, text: String, may_paste: bool) {
        let started_in = self.started_in;
        self.send_out(run, move |app, clerk, ticket, report| {
            if !may_paste {
                return report(clerk.copy(&text, ticket));
            }
            let job = Job {
                text: &text,
                started_in,
                ticket,
            };
            clerk.deliver(&job, &|text| insert_in_message_box(app, text), report);
        });
    }

    fn send_out(
        &mut self,
        run: u64,
        work: impl FnOnce(&AppHandle, &Clerk<desk::System>, &Ticket, &dyn Fn(Delivery)) + Send + 'static,
    ) {
        let ticket = Arc::<Ticket>::default();
        self.delivery = Some((run, Arc::clone(&ticket)));
        let app = self.app.clone();
        std::thread::spawn(move || {
            let clerk = app.state::<Anywhere>().clerk(&app);
            work(&app, &clerk, &ticket, &|delivery| {
                app.state::<Anywhere>()
                    .send(Event::Delivered { run, delivery });
            });
        });
    }

    // False when the pill is not on a screen.
    fn show(&mut self) -> bool {
        if let Some(keys) = &self.keys
            && self.has_escape != self.flow.wants_escape()
        {
            self.has_escape = !self.has_escape;
            keys.watch_escape(self.has_escape);
        }
        if self.told == self.flow.version() {
            return true;
        }
        self.told = self.flow.version();
        let view = self.flow.view().cloned();
        let size = view.as_ref().map(pill::size);
        self.app.state::<Anywhere>().tell_pill(PillState {
            version: self.told,
            locale: self.config.locale.clone(),
            reduced_motion: self.config.reduced_motion,
            view,
        });
        if size == self.shown {
            return true;
        }
        self.shown = size;
        let Some(size) = size else {
            pill::hide(&self.app);
            return true;
        };
        if let Err(error) = pill::show(&self.app, self.near, size) {
            eprintln!("Could not show the voice pill: {error}");
            self.shown = None;
            return false;
        }
        true
    }
}

async fn begin(
    app: &AppHandle,
    options: DictationOptions,
    run: u64,
) -> Result<RecordingStart, Trouble> {
    let other = |error: AppError| Trouble::Other {
        message: error.to_string(),
    };
    let models = super::models_dir(app).map_err(other)?;
    if !is_installed(&models, spec(options.model()).map_err(other)?) {
        // The main window starts the same download that its own microphone button starts.
        let _ = app.emit_to(MAIN_WINDOW, "dictate-anywhere-no-model", ());
        return Err(Trouble::NoModel);
    }
    let setup = {
        let voice = app.state::<VoiceState>();
        Setup {
            models,
            engines: voice.engines.clone(),
            dictations: voice.dictations.clone(),
        }
    };
    let events = app.clone();
    let report = Arc::new(move |event| {
        let started = match &event {
            DictationEvent::Starting { id } => Some(*id),
            _ => None,
        };
        let is_heard = events.state::<Anywhere>().send(Event::Heard { run, event });
        // Switched off right after the key went down: nobody else would turn this microphone off.
        if let (Some(id), false) = (started, is_heard) {
            events.state::<VoiceState>().dictations.cancel(id);
        }
    });
    setup.start(options, None, report).await.map_err(other)
}

// The main window sends this at its start and after every change of a setting it is made of. None switches it off.
#[tauri::command]
pub async fn dictate_anywhere_set(
    app: AppHandle,
    state: State<'_, Anywhere>,
    config: Option<AnywhereConfig>,
) -> AppResult<()> {
    let Some(config) = config else {
        state.shared().thread = None;
        set_status(&app, AnywhereStatus::Off);
        return Ok(());
    };
    if let Err(blocked) = blocking(|| Ok(keys::support())).await? {
        set_status(&app, blocked.into());
        return Ok(());
    }
    let mut shared = state.shared();
    if let Some(thread) = &shared.thread {
        let _ = thread.send(Message::Config(Box::new(config)));
        return Ok(());
    }
    let (sender, inbox) = channel();
    let last = shared.last.take();
    let thread = std::thread::Builder::new()
        .name("dictate-anywhere".to_owned())
        .spawn(move || {
            if let Some(last) = last {
                let _ = last.join();
            }
            Runner::new(app, config).run(&inbox);
        })?;
    shared.thread = Some(sender);
    shared.last = Some(thread);
    Ok(())
}

#[tauri::command]
pub async fn dictate_anywhere_info(state: State<'_, Anywhere>) -> AppResult<AnywhereInfo> {
    let status = state.shared().status.clone();
    Ok(AnywhereInfo {
        status,
        default_key: DEFAULT_KEY,
        asks_for_key: keys::asks_for_key(),
        can_paste: desk::can_paste(),
    })
}

#[tauri::command]
pub async fn dictated_text_taken(
    state: State<'_, Anywhere>,
    id: u64,
    is_taken: bool,
) -> AppResult<()> {
    let waiting = state
        .shared()
        .waiting_for_page
        .take_if(|(waiting, _)| *waiting == id);
    if let Some((_, answer)) = waiting {
        let _ = answer.send(is_taken);
    }
    Ok(())
}

#[tauri::command]
pub async fn voice_pill_watch(
    state: State<'_, Anywhere>,
    states: Channel<PillState>,
) -> AppResult<()> {
    let mut shared = state.shared();
    let _ = states.send(shared.pill.clone());
    shared.page = Some(states);
    Ok(())
}

#[tauri::command]
pub async fn voice_pill_seen(state: State<'_, Anywhere>, version: u64) -> AppResult<()> {
    state.send(Event::PillSaw(version));
    Ok(())
}

#[tauri::command]
pub async fn voice_pill_stop(state: State<'_, Anywhere>) -> AppResult<()> {
    state.send(Event::Stop);
    Ok(())
}

#[tauri::command]
pub async fn voice_pill_copy(state: State<'_, Anywhere>) -> AppResult<()> {
    state.send(Event::Copy);
    Ok(())
}

#[tauri::command]
pub async fn voice_pill_cancel(state: State<'_, Anywhere>) -> AppResult<()> {
    state.send(Event::Dismiss);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_page_names_a_key_as_the_browser_does() {
        let config = serde_json::json!({
            "key": "AltRight",
            "locale": "de",
            "reducedMotion": false,
            "dictation": {
                "microphone": "", "silenceSeconds": 60, "model": "whisper-base", "language": "en",
                "useGpu": true, "keepLoadedMinutes": 15, "removeFillers": true, "terms": [], "projects": []
            }
        });
        let config: AnywhereConfig = serde_json::from_value(config).unwrap();
        assert_eq!(config.key, Some(TriggerKey::AltRight));
        assert_eq!(config.dictation.model(), "whisper-base");
    }

    #[test]
    fn a_window_belongs_to_the_screen_that_holds_its_middle() {
        let screen = Rect {
            x: 0.0,
            y: 0.0,
            width: 1000.0,
            height: 800.0,
        };
        let window = |x| Rect { x, ..screen };
        assert!(screen.holds_middle_of(window(400.0)));
        assert!(!screen.holds_middle_of(window(501.0)));
        assert!(screen.holds(0.0, 799.0));
        assert!(!screen.holds(0.0, 800.0));
    }
}
