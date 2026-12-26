use std::collections::HashMap;
use std::collections::hash_map::DefaultHasher;
use std::future::Future;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::Duration;

use base64::Engine as _;
use mood_protocol::simulators::{SimulatorInput, SimulatorWatchEnd};
use mood_protocol::{ErrorCode, Event};
use tokio::sync::{Notify, Semaphore, oneshot};
use tokio::task::JoinHandle;
use tokio::time::Instant;

use super::hub::{ConnId, Pictures};
use super::now_millis;
use crate::error::{AppError, AppResult};
use crate::simulators::control::{self, Control, InputError};
use crate::simulators::screen::{OpenError, Screen, shrink};

pub const DEFAULT_SIDE: u32 = 1100;
const SIDES: std::ops::RangeInclusive<u32> = 320..=1600;
const CAPTURE_EVERY: Duration = Duration::from_millis(250);
// A screen that stands still is looked at less often, until the next input.
const CAPTURE_STILL_EVERY: Duration = Duration::from_millis(1500);
const STILL_AFTER: u32 = 6;
const LATE_CAPTURE: Duration = Duration::from_secs(1);
const UNCHANGED_EVERY: Duration = Duration::from_secs(2);
const FAILURES_IN_A_ROW: u32 = 3;
// The phone gives the device back to agents after this long without an input.
const HOLD_AFTER_INPUT: Duration = Duration::from_secs(60);
const MAX_WAITING_INPUTS: usize = 8;
const INPUT_TIMEOUT: Duration = Duration::from_secs(10 * 60);

const NO_PICTURE: &str = "The screen could not be captured.";
const NOT_WATCHED: &str = "The simulator is no longer watched.";
// The real error can name folders of this computer, so it stays here.
const NOT_READ: &str =
    "The computer could not read its simulators. Look at Settings → Simulators there.";
const NO_TOOLS: &str =
    "The computer could not use its simulator tools. Look at Settings → Simulators there.";

type Refusal = (ErrorCode, String);

fn refuse<T>(code: ErrorCode, message: impl Into<String>) -> Result<T, Refusal> {
    Err((code, message.into()))
}

type FullSize = Arc<Mutex<Option<(u32, u32)>>>;

struct Watch {
    turn: u64,
    screen: Arc<Screen>,
    control: Arc<Control>,
    task: JoinHandle<()>,
    acted: Arc<Notify>,
    full: FullSize,
    inputs: Arc<Semaphore>,
    // Dropped with the watch, which ends an input that is still running.
    alive: tokio::sync::watch::Sender<()>,
}

impl Watch {
    fn end(self) {
        self.task.abort();
        self.leave();
    }

    fn leave(self) {
        drop(self.alive);
        let (control, screen) = (self.control, self.screen);
        tauri::async_runtime::spawn(async move { control.release(&screen).await });
    }

    fn end_at_exit(self) {
        self.task.abort();
        self.control.abandon();
        let _ = std::fs::remove_dir_all(self.screen.folder());
    }
}

#[derive(Default)]
struct Watching {
    watches: HashMap<ConnId, Watch>,
    // The newest wish of each connection. Opening a device takes a while, and a wish that is older by then is dropped.
    turns: HashMap<ConnId, u64>,
    next: u64,
    // Their release can still run, or wait for a device that is off, when the app exits.
    leaving: Vec<Weak<Control>>,
}

impl Watching {
    fn take(&mut self, conn: ConnId) -> Option<Watch> {
        let watch = self.watches.remove(&conn)?;
        self.leaving.retain(|control| control.strong_count() > 0);
        self.leaving.push(Arc::downgrade(&watch.control));
        Some(watch)
    }
}

type SharedWatching = Arc<Mutex<Watching>>;

#[derive(Default)]
pub struct SimulatorWatches {
    watching: SharedWatching,
    // Two phones that watch take turns, so the computer captures one picture at a time.
    camera: Arc<tokio::sync::Mutex<()>>,
}

impl SimulatorWatches {
    fn lock(&self) -> Option<MutexGuard<'_, Watching>> {
        self.watching.lock().ok()
    }

    // Called as the command is read, so the order of the phone's commands decides and not how long each one takes.
    pub fn begin(&self, conn: ConnId) -> u64 {
        self.lock().map_or(0, |mut watching| {
            watching.next += 1;
            let turn = watching.next;
            watching.turns.insert(conn, turn);
            turn
        })
    }

    pub async fn open(device_id: &str) -> Result<Screen, Refusal> {
        match Screen::open(device_id).await {
            Ok(screen) => Ok(screen),
            Err(OpenError::NotFound) => refuse(
                ErrorCode::NotFound,
                "That simulator is not on this computer.",
            ),
            Err(OpenError::NotBooted(name)) => {
                refuse(ErrorCode::InvalidState, format!("{name} is not running."))
            }
            Err(OpenError::Failed(error)) => {
                eprintln!("A simulator could not be opened for a phone: {error}");
                refuse(ErrorCode::Internal, NOT_READ)
            }
        }
    }

    pub fn side(asked: Option<u32>) -> Result<u32, Refusal> {
        match asked {
            None => Ok(DEFAULT_SIDE),
            Some(side) if SIDES.contains(&side) => Ok(side),
            Some(_) => refuse(
                ErrorCode::BadRequest,
                format!("maxSide is from {} to {}.", SIDES.start(), SIDES.end()),
            ),
        }
    }

    pub fn watch(
        &self,
        (conn, turn): (ConnId, u64),
        screen: Screen,
        side: u32,
        data_dir: &Path,
        out: Pictures,
    ) -> Result<(), Refusal> {
        let screen = Arc::new(screen);
        let control = Arc::new(Control::new(data_dir));
        let acted = Arc::new(Notify::new());
        let full = FullSize::default();
        let camera = Arc::clone(&self.camera);
        let source = Arc::clone(&screen);
        let capture = move || {
            let (screen, camera) = (Arc::clone(&source), Arc::clone(&camera));
            async move {
                let _turn = camera.lock().await;
                shoot(&screen).await
            }
        };
        let show = Show {
            device_id: screen.id().to_owned(),
            side,
            out,
            acted: Arc::clone(&acted),
            full: Arc::clone(&full),
            idle: Some(Arc::clone(&control)),
        };
        let (started, start) = oneshot::channel::<()>();
        let watching = Arc::clone(&self.watching);
        let task = tokio::spawn(async move {
            if start.await.is_ok() {
                show.play(capture, || leave(&watching, conn, turn)).await;
            }
        });
        let watch = Watch {
            turn,
            screen,
            control,
            task,
            acted,
            full,
            inputs: Arc::new(Semaphore::new(MAX_WAITING_INPUTS)),
            alive: tokio::sync::watch::Sender::new(()),
        };
        let replaced = match self.lock() {
            Some(mut watching) if watching.turns.get(&conn) == Some(&turn) => {
                let before = watching.take(conn);
                watching.watches.insert(conn, watch);
                Ok(before)
            }
            _ => Err(watch),
        };
        match replaced {
            Ok(before) => {
                if let Some(before) = before {
                    before.end();
                }
                let _ = started.send(());
                Ok(())
            }
            Err(watch) => {
                watch.end();
                refuse(ErrorCode::InvalidState, NOT_WATCHED)
            }
        }
    }

    pub fn unwatch(&self, conn: ConnId) {
        let ended = self.lock().and_then(|mut watching| {
            watching.turns.remove(&conn);
            watching.take(conn)
        });
        if let Some(watch) = ended {
            watch.end();
        }
    }

    pub fn shutdown(&self) {
        let Some(mut watching) = self.lock() else {
            return;
        };
        watching.turns.clear();
        for (_, watch) in watching.watches.drain() {
            watch.end_at_exit();
        }
        for control in watching.leaving.drain(..).filter_map(|left| left.upgrade()) {
            control.abandon();
        }
    }

    #[cfg(all(test, target_os = "macos"))]
    pub fn count(&self) -> usize {
        self.lock().map_or(0, |watching| watching.watches.len())
    }

    // Returns the work to do, so the caller runs it without holding up the connection's next command.
    pub fn input(
        &self,
        conn: ConnId,
        device_id: &str,
        input: SimulatorInput,
    ) -> Result<impl Future<Output = Result<(), Refusal>> + Send + 'static, Refusal> {
        if let Err(message) = control::check(&input) {
            return refuse(ErrorCode::BadRequest, message);
        }
        let watching = self.lock().ok_or((
            ErrorCode::Internal,
            "Simulators are unavailable.".to_owned(),
        ))?;
        let Some(watch) = watching
            .watches
            .get(&conn)
            .filter(|watch| watch.screen.id() == device_id)
        else {
            return refuse(ErrorCode::InvalidState, "Watch that simulator first.");
        };
        if !watch.screen.takes_input() {
            return refuse(
                ErrorCode::InvalidState,
                format!("{} can only be watched from here.", watch.screen.name()),
            );
        }
        let Some(full) = watch.full.lock().ok().and_then(|full| *full) else {
            return refuse(ErrorCode::InvalidState, "Wait for the first picture.");
        };
        let Ok(place) = Arc::clone(&watch.inputs).try_acquire_owned() else {
            return refuse(
                ErrorCode::RateLimited,
                "The simulator is still busy with what you did before.",
            );
        };
        let (screen, control) = (Arc::clone(&watch.screen), Arc::clone(&watch.control));
        let acted = Arc::clone(&watch.acted);
        let mut alive = watch.alive.subscribe();
        Ok(async move {
            let _place = place;
            let sent = tokio::select! {
                biased;
                _ = alive.changed() => return refuse(ErrorCode::InvalidState, NOT_WATCHED),
                sent = tokio::time::timeout(INPUT_TIMEOUT, control.send(&screen, full, &input)) => sent,
            };
            acted.notify_one();
            match sent {
                Ok(Ok(())) => Ok(()),
                Ok(Err(error)) => Err(refusal_of(error)),
                Err(_) => refuse(ErrorCode::Timeout, "The simulator did not answer in time."),
            }
        })
    }
}

fn refusal_of(error: InputError) -> Refusal {
    match error {
        InputError::Told(message) => (ErrorCode::Internal, message),
        InputError::Busy(message) => (ErrorCode::InvalidState, message.into()),
        InputError::Broken(error) => {
            eprintln!("A phone's input for a simulator failed: {error}");
            (ErrorCode::Internal, NO_TOOLS.into())
        }
    }
}

// For a watch that ends by itself. Another one of the same connection may have taken its place.
fn leave(watching: &SharedWatching, conn: ConnId, turn: u64) {
    let ended = watching.lock().ok().and_then(|mut watching| {
        let is_same = watching.watches.get(&conn)?.turn == turn;
        is_same.then(|| watching.take(conn)).flatten()
    });
    if let Some(watch) = ended {
        watch.leave();
    }
}

async fn shoot(screen: &Screen) -> Shot {
    let is_shut_down = async || screen.is_booted().await.is_ok_and(|is_booted| !is_booted);
    let mut capture = std::pin::pin!(screen.capture());
    loop {
        tokio::select! {
            taken = &mut capture => return match taken {
                Ok(bytes) => Shot::Taken(bytes),
                Err(_) if is_shut_down().await => Shot::ShutDown,
                Err(_) => Shot::Failed,
            },
            // simctl waits a minute for the screen of a device that was shut down.
            () = tokio::time::sleep(LATE_CAPTURE) => {
                if is_shut_down().await {
                    return Shot::ShutDown;
                }
            }
        }
    }
}

pub enum Shot {
    Taken(Vec<u8>),
    Failed,
    ShutDown,
}

struct Show {
    device_id: String,
    side: u32,
    out: Pictures,
    acted: Arc<Notify>,
    full: FullSize,
    idle: Option<Arc<Control>>,
}

struct Look {
    hash: u64,
    event: Event,
    full: (u32, u32),
}

fn hash_of(bytes: &[u8]) -> u64 {
    let mut hasher = DefaultHasher::new();
    bytes.hash(&mut hasher);
    hasher.finish()
}

async fn look(device_id: &str, bytes: Vec<u8>, hash: u64, side: u32, at: u64) -> AppResult<Look> {
    let device_id = device_id.to_owned();
    tokio::task::spawn_blocking(move || {
        let picture = shrink(&bytes, side)?;
        Ok(Look {
            hash,
            full: picture.full,
            event: Event::SimulatorPicture {
                device_id,
                at,
                width: picture.width,
                height: picture.height,
                picture: base64::engine::general_purpose::STANDARD.encode(picture.jpeg),
            },
        })
    })
    .await
    .map_err(|_| AppError::msg("The picture could not be made."))?
}

type End = (SimulatorWatchEnd, Option<String>);

impl Show {
    // `on_end` comes before the phone hears of the end, so an input that follows that is refused.
    async fn play<F: Future<Output = Shot>>(
        self,
        capture: impl FnMut() -> F,
        on_end: impl FnOnce(),
    ) {
        let end = self.run(capture).await;
        on_end();
        if let Some((reason, message)) = end {
            let device_id = self.device_id;
            let event = Event::SimulatorWatchEnded {
                device_id,
                reason,
                message,
            };
            self.out.send(&event).await;
        }
    }

    // `out.send` returns once the phone has the event, so nothing is captured ahead of a slow connection.
    async fn run<F: Future<Output = Shot>>(&self, mut capture: impl FnMut() -> F) -> Option<End> {
        let failed = || Some((SimulatorWatchEnd::Failed, Some(NO_PICTURE.to_owned())));
        let mut last: Option<u64> = None;
        let mut told = Instant::now();
        let mut still = 0;
        let mut failures = 0;
        let mut acted_at: Option<Instant> = None;
        loop {
            let started = Instant::now();
            let at = now_millis();
            match capture().await {
                Shot::Taken(bytes) => {
                    failures = 0;
                    let hash = hash_of(&bytes);
                    if last == Some(hash) {
                        still += 1;
                        if told.elapsed() >= UNCHANGED_EVERY {
                            let device_id = self.device_id.clone();
                            if !self
                                .out
                                .send(&Event::SimulatorUnchanged { device_id, at })
                                .await
                            {
                                return None;
                            }
                            told = Instant::now();
                        }
                    } else {
                        still = 0;
                        match look(&self.device_id, bytes, hash, self.side, at).await {
                            Ok(look) => {
                                if let Ok(mut full) = self.full.lock() {
                                    *full = Some(look.full);
                                }
                                if !self.out.send(&look.event).await {
                                    return None;
                                }
                                last = Some(look.hash);
                                told = Instant::now();
                            }
                            Err(_) => return failed(),
                        }
                    }
                }
                Shot::ShutDown => return Some((SimulatorWatchEnd::ShutDown, None)),
                Shot::Failed => {
                    failures += 1;
                    if failures >= FAILURES_IN_A_ROW {
                        return failed();
                    }
                }
            }
            if acted_at.is_some_and(|at| at.elapsed() >= HOLD_AFTER_INPUT) {
                acted_at = None;
                if let Some(control) = &self.idle {
                    control.let_go().await;
                }
            }
            let pause = if still >= STILL_AFTER {
                CAPTURE_STILL_EVERY
            } else {
                CAPTURE_EVERY
            };
            tokio::select! {
                () = self.acted.notified() => {
                    acted_at = Some(Instant::now());
                    still = 0;
                }
                () = tokio::time::sleep_until(started + pause) => {}
            }
        }
    }
}

// Pictures of a run that crashed; a live one removes its own.
pub fn forget_old_pictures(temp: &Path) {
    let Ok(entries) = std::fs::read_dir(temp) else {
        return;
    };
    let folders: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .filter(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("mood-code-screen-")
        })
        .filter(|entry| {
            entry
                .metadata()
                .and_then(|meta| meta.modified())
                .ok()
                .and_then(|modified| modified.elapsed().ok())
                .is_some_and(|age| age > Duration::from_secs(60 * 60))
        })
        .map(|entry| entry.path())
        .collect();
    for folder in folders {
        let _ = std::fs::remove_dir_all(folder);
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};

    use tokio::sync::mpsc;

    use super::super::hub::{Hub, PictureFrame, test_conn};
    use super::*;
    use crate::simulators::screen::tests::jpeg;

    fn show(out: Pictures) -> Show {
        Show {
            device_id: "D".into(),
            side: 100,
            out,
            acted: Arc::default(),
            full: FullSize::default(),
            idle: None,
        }
    }

    async fn play<F: Future<Output = Shot>>(show: Show, capture: impl FnMut() -> F) {
        show.play(capture, || ()).await;
    }

    fn event_of(frame: &PictureFrame) -> Event {
        let envelope: mood_protocol::Envelope = serde_json::from_slice(&frame.frame).unwrap();
        match envelope.body {
            mood_protocol::Body::Event { event } => event,
            _ => panic!("expected an event"),
        }
    }

    fn lane() -> (Pictures, mpsc::Receiver<PictureFrame>) {
        let hub = Hub::default();
        let (conn, pictures) = test_conn("phone");
        hub.register(1, conn);
        (hub.pictures(1).unwrap(), pictures)
    }

    #[tokio::test(start_paused = true)]
    async fn the_next_capture_waits_until_the_phone_has_the_last() {
        let (out, mut frames) = lane();
        let taken = Arc::new(AtomicU32::new(0));
        let counting = Arc::clone(&taken);
        let task = tokio::spawn(play(show(out), move || {
            let shade = counting.fetch_add(1, Ordering::SeqCst) as u8 * 40;
            async move { Shot::Taken(jpeg(10, 20, shade)) }
        }));
        let first = frames.recv().await.unwrap();
        let Event::SimulatorPicture {
            width: 10,
            height: 20,
            picture: first_picture,
            ..
        } = event_of(&first)
        else {
            panic!("expected a picture");
        };
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert_eq!(taken.load(Ordering::SeqCst), 1);
        assert!(frames.try_recv().is_err());
        first.received.send(()).unwrap();
        let second = frames.recv().await.unwrap();
        assert_eq!(taken.load(Ordering::SeqCst), 2);
        let picture = |frame: &PictureFrame| match event_of(frame) {
            Event::SimulatorPicture { picture, .. } => picture,
            other => panic!("{other:?}"),
        };
        assert_ne!(first_picture, picture(&second));
        task.abort();
    }

    #[tokio::test(start_paused = true)]
    async fn an_equal_picture_is_not_sent_again() {
        let (out, mut frames) = lane();
        let task = tokio::spawn(play(show(out), || async { Shot::Taken(jpeg(10, 20, 7)) }));
        let mut pictures = 0;
        let mut unchanged = 0;
        let until = Instant::now() + Duration::from_secs(20);
        while let Ok(Some(frame)) = tokio::time::timeout_at(until, frames.recv()).await {
            match event_of(&frame) {
                Event::SimulatorPicture { .. } => pictures += 1,
                Event::SimulatorUnchanged { .. } => unchanged += 1,
                other => panic!("{other:?}"),
            }
            let _ = frame.received.send(());
        }
        assert_eq!(pictures, 1);
        assert!((5..=10).contains(&unchanged), "{unchanged}");
        task.abort();
    }

    #[tokio::test(start_paused = true)]
    async fn an_input_is_followed_by_a_capture_at_once() {
        let (out, mut frames) = lane();
        let show = show(out);
        let acted = Arc::clone(&show.acted);
        let taken = Arc::new(AtomicUsize::new(0));
        let counting = Arc::clone(&taken);
        let task = tokio::spawn(play(show, move || {
            counting.fetch_add(1, Ordering::SeqCst);
            async { Shot::Taken(jpeg(10, 20, 7)) }
        }));
        tokio::spawn(async move {
            while let Some(frame) = frames.recv().await {
                let _ = frame.received.send(());
            }
        });
        // Long still, so the next look would come more than a second later.
        tokio::time::sleep(Duration::from_secs(10)).await;
        let before = taken.load(Ordering::SeqCst);
        acted.notify_one();
        tokio::time::sleep(Duration::from_millis(10)).await;
        assert_eq!(taken.load(Ordering::SeqCst), before + 1);
        task.abort();
    }

    #[tokio::test(start_paused = true)]
    async fn a_shut_down_device_ends_the_watch() {
        let (out, mut frames) = lane();
        let task = tokio::spawn(play(show(out), || async { Shot::ShutDown }));
        let ended = frames.recv().await.unwrap();
        assert!(matches!(
            event_of(&ended),
            Event::SimulatorWatchEnded {
                reason: SimulatorWatchEnd::ShutDown,
                ..
            }
        ));
        let _ = ended.received.send(());
        task.await.unwrap();
    }

    #[tokio::test(start_paused = true)]
    async fn one_failed_capture_is_tried_again() {
        let (out, mut frames) = lane();
        let calls = Arc::new(AtomicUsize::new(0));
        let counting = Arc::clone(&calls);
        let task = tokio::spawn(play(show(out), move || {
            let call = counting.fetch_add(1, Ordering::SeqCst);
            async move {
                if call == 1 {
                    Shot::Taken(jpeg(4, 4, 1))
                } else {
                    Shot::Failed
                }
            }
        }));
        let picture = frames.recv().await.unwrap();
        assert!(matches!(event_of(&picture), Event::SimulatorPicture { .. }));
        let _ = picture.received.send(());
        let ended = frames.recv().await.unwrap();
        assert!(matches!(
            event_of(&ended),
            Event::SimulatorWatchEnded {
                reason: SimulatorWatchEnd::Failed,
                ..
            }
        ));
        let _ = ended.received.send(());
        task.await.unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 5);
    }

    #[tokio::test(start_paused = true)]
    async fn a_closed_connection_ends_the_captures() {
        let (out, frames) = lane();
        drop(frames);
        let task = tokio::spawn(play(show(out), || async { Shot::Taken(jpeg(4, 4, 1)) }));
        tokio::time::timeout(Duration::from_secs(5), task)
            .await
            .unwrap()
            .unwrap();
    }

    #[test]
    fn the_size_of_a_picture_has_a_range() {
        assert_eq!(SimulatorWatches::side(None).unwrap(), 1100);
        assert_eq!(SimulatorWatches::side(Some(320)).unwrap(), 320);
        assert!(SimulatorWatches::side(Some(319)).is_err());
        assert!(SimulatorWatches::side(Some(100_000)).is_err());
    }

    #[test]
    fn an_input_needs_a_watch() {
        let watches = SimulatorWatches::default();
        let tap = SimulatorInput::Tap { x: 0.5, y: 0.5 };
        let Err((code, _)) = watches.input(1, "D", tap) else {
            panic!("an input without a watch went through");
        };
        assert_eq!(code, ErrorCode::InvalidState);
        let Err((code, _)) = watches.input(1, "D", SimulatorInput::Tap { x: 2.0, y: 0.5 }) else {
            panic!("a place outside the screen went through");
        };
        assert_eq!(code, ErrorCode::BadRequest);
    }

    #[test]
    fn a_tool_that_does_not_run_is_named_without_its_path() {
        let error = AppError::msg("Could not run /Users/me/bin/node: No such file");
        let (code, message) = refusal_of(InputError::Broken(error));
        assert_eq!(code, ErrorCode::Internal);
        assert_eq!(message, NO_TOOLS);
        let (code, _) = refusal_of(InputError::Busy("An agent uses it."));
        assert_eq!(code, ErrorCode::InvalidState);
    }

    #[cfg(target_os = "macos")]
    mod with_a_fake_simulator {
        use super::*;
        use crate::simulators::tests::{Fake, script};

        const BOOTED: &str = "A770ED4C-C8F1-4C90-85A2-E81A4411C855";

        // Every capture leaves its process id, so a test sees whether one is still running.
        fn slow_camera(fake: &Fake) {
            let root = fake.dir.path();
            std::fs::write(root.join("shot.jpg"), jpeg(20, 40, 1)).unwrap();
            std::fs::copy(root.join("xcrun"), root.join("simctl")).unwrap();
            script(
                root,
                "xcrun",
                &format!(
                    r#"if [ "$2 $4" = "io screenshot" ]; then echo $$ >> '{0}/pids'; cp '{0}/shot.jpg' "$6"; exec sleep 30; fi
exec '{0}/simctl' "$@""#,
                    root.display()
                ),
            );
        }

        fn is_running(pid: &str) -> bool {
            std::process::Command::new("kill")
                .args(["-0", pid])
                .status()
                .is_ok_and(|status| status.success())
        }

        async fn capturing(fake: &Fake, count: usize) -> Vec<String> {
            for _ in 0..200 {
                let pids: Vec<String> = std::fs::read_to_string(fake.dir.path().join("pids"))
                    .unwrap_or_default()
                    .lines()
                    .map(str::to_owned)
                    .collect();
                if pids.len() >= count {
                    return pids;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            panic!("no capture started");
        }

        async fn gone(pid: &str) {
            for _ in 0..100 {
                if !is_running(pid) {
                    return;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            panic!("the capture still runs");
        }

        async fn open(fake: &Fake) -> Screen {
            match Screen::open_in(fake.dir.path(), BOOTED).await {
                Ok(screen) => screen,
                Err(_) => panic!("the fake device did not open"),
            }
        }

        #[tokio::test]
        async fn the_newest_wish_of_a_connection_wins_however_long_each_takes() {
            let fake = Fake::new();
            slow_camera(&fake);
            let watches = SimulatorWatches::default();
            let watch = async |turn: u64| {
                let (out, _frames) = lane();
                let screen = open(&fake).await;
                watches.watch((1, turn), screen, 1100, fake.dir.path(), out)
            };
            let left = watches.begin(1);
            watches.unwatch(1);
            assert!(watch(left).await.is_err());
            assert_eq!(watches.count(), 0);

            let (first, second) = (watches.begin(1), watches.begin(1));
            watch(second).await.unwrap();
            assert!(watch(first).await.is_err());
            assert_eq!(watches.lock().unwrap().watches[&1].turn, second);
            watches.shutdown();
        }

        #[tokio::test]
        async fn a_watch_that_ends_by_itself_leaves_nothing_and_takes_no_input() {
            let fake = Fake::new();
            let root = fake.dir.path();
            let screen = open(&fake).await;
            // Its captures hang, as simctl's do for a device that is shut down.
            slow_camera(&fake);
            fake.shut_down();
            let watches = SimulatorWatches::default();
            let (out, mut frames) = lane();
            let turn = watches.begin(1);
            watches.watch((1, turn), screen, 1100, root, out).unwrap();
            let ended = tokio::time::timeout(Duration::from_secs(5), frames.recv()).await;
            assert!(matches!(
                event_of(&ended.unwrap().unwrap()),
                Event::SimulatorWatchEnded {
                    reason: SimulatorWatchEnd::ShutDown,
                    ..
                }
            ));
            assert_eq!(watches.count(), 0);
            let tap = SimulatorInput::Tap { x: 0.5, y: 0.5 };
            let Err((code, _)) = watches.input(1, BOOTED, tap) else {
                panic!("an input after the end went through");
            };
            assert_eq!(code, ErrorCode::InvalidState);
        }

        #[tokio::test]
        async fn unwatching_ends_the_capture_and_two_phones_take_turns() {
            let fake = Fake::new();
            slow_camera(&fake);
            let watches = SimulatorWatches::default();
            let mut folders = Vec::new();
            for conn in [1, 2] {
                let (out, _frames) = lane();
                let Ok(screen) = Screen::open_in(fake.dir.path(), BOOTED).await else {
                    panic!("the fake device did not open");
                };
                folders.push(screen.folder());
                let turn = watches.begin(conn);
                let wish = (conn, turn);
                watches
                    .watch(wish, screen, 1100, fake.dir.path(), out)
                    .unwrap();
            }
            let first = capturing(&fake, 1).await;
            tokio::time::sleep(Duration::from_millis(200)).await;
            assert_eq!(capturing(&fake, 1).await.len(), 1);
            assert!(is_running(&first[0]));
            watches.unwatch(1);
            gone(&first[0]).await;
            let second = capturing(&fake, 2).await;
            assert_eq!(watches.count(), 1);
            watches.shutdown();
            assert!(!folders[1].exists());
            gone(&second[1]).await;
            assert_eq!(watches.count(), 0);
        }
    }
}
