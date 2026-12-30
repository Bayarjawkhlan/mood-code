use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use super::playlist::{Playlist, Saved, Track};

const RELEASE_AFTER: Duration = Duration::from_secs(10);
const RESUME_AFTER: Duration = Duration::from_secs(1);
const SAVE_AFTER: Duration = Duration::from_millis(500);
const OFFLINE_FOR: Duration = Duration::from_secs(60);
const FADE_DOWN: Duration = Duration::from_millis(100);
const FADE_UP: Duration = Duration::from_millis(500);
const FADE_STEP: Duration = Duration::from_millis(25);
const QUIET: f32 = 0.3;
const RESTART_AFTER: Duration = Duration::from_secs(3);
// A track that ends sooner than this never really played, so it counts as damaged.
const HEARD: Duration = Duration::from_millis(200);
const MOST_FAILURES: usize = 25;
const LONGEST_WAIT: Duration = Duration::from_secs(1);
const SHORTEST_WAIT: Duration = Duration::from_millis(20);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Problem {
    Missing,
    Damaged,
    Offline,
    Download,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Trouble {
    NoTracks,
    NothingPlays,
    NoOutput,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    #[default]
    Stopped,
    Waiting,
    Playing,
    Paused,
    Held,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Now {
    pub status: Status,
    pub track_id: Option<String>,
    pub position: f64,
    pub measured_at: u64,
    pub volume: f32,
    pub shuffle: bool,
    pub trouble: Option<Trouble>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    #[serde(flatten)]
    pub track: Track,
    pub is_on: bool,
    pub problem: Option<Problem>,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub rows: Vec<Row>,
    pub defaults_on: bool,
    pub folder: Option<String>,
    pub folder_problem: Option<FolderProblem>,
    pub is_reading: bool,
    pub save_problem: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FolderProblem {
    Missing,
    NotAllowed,
}

pub enum FolderRead {
    Found {
        files: Vec<Track>,
        // False when files may be missing from the list although they are still in the folder.
        is_whole: bool,
        is_done: bool,
    },
    Failed(FolderProblem),
}

pub enum Message {
    Open,
    Play(Option<String>),
    Pause,
    Toggle,
    Next,
    Previous,
    Seek(f64),
    Volume(f32),
    Shuffle(bool),
    Order(Vec<String>),
    ResetOrder,
    On(String, bool),
    DefaultsOn(bool),
    Folder(Option<String>),
    Stop,
    Hold,
    LetGo,
    Duck(Duration),
    Files {
        folder: String,
        read: FolderRead,
    },
    Fetched {
        id: String,
        problem: Option<Problem>,
    },
    DeviceChanged,
    DeviceLost,
    DeviceStale,
    // Wakes the engine, which then sees that a track failed.
    Look,
    Quit(std::sync::mpsc::Sender<()>),
}

pub enum LoadError {
    Track(Problem),
    Device,
}

pub trait Output {
    fn load(&mut self, path: &Path, at: Duration) -> Result<(), LoadError>;
    fn is_loaded(&self) -> bool;
    fn play(&self);
    fn pause(&self);
    fn position(&self) -> Duration;
    fn is_over(&self) -> bool;
    // Only for a track that made no sound at all.
    fn problem(&self) -> Option<Problem>;
    fn set_gain(&self, gain: f32);
    fn unload(&mut self);
    fn release(&mut self);
    fn lost_its_device(&mut self) -> bool;
}

pub trait Host {
    fn defaults(&self) -> Vec<Track>;
    // None: the track still has to be downloaded.
    fn path_of(&self, id: &str, folder: Option<&str>) -> Option<PathBuf>;
    // Replaces a download that is still running.
    fn fetch(&mut self, id: &str);
    fn stop_fetching(&mut self);
    fn read_folder(&mut self, folder: Option<&str>);
    fn save(&self, saved: &Saved) -> Result<(), String>;
    fn now_changed(&self, now: &Now, track: Option<&Track>);
    fn library_changed(&self, library: Library);
    fn millis(&self) -> u64;
}

#[derive(Clone, Copy)]
struct Duck {
    since: Instant,
    until: Instant,
    from: f32,
}

impl Duck {
    fn level(&self, now: Instant) -> f32 {
        let part = |done: Duration, whole: Duration| {
            (done.as_secs_f32() / whole.as_secs_f32()).clamp(0.0, 1.0)
        };
        if now < self.until {
            let down = part(now.saturating_duration_since(self.since), FADE_DOWN);
            (QUIET - self.from).mul_add(down, self.from)
        } else {
            let up = part(now.saturating_duration_since(self.until), FADE_UP);
            (1.0 - QUIET).mul_add(up, QUIET)
        }
    }

    fn wait(&self, now: Instant) -> Duration {
        if now < self.since + FADE_DOWN || now >= self.until {
            FADE_STEP
        } else {
            self.until - now
        }
    }
}

pub struct Engine<O, H> {
    output: O,
    host: H,
    playlist: Playlist,
    current: Option<String>,
    // What the user asked for; a hold can keep it silent meanwhile.
    wants: bool,
    is_active: bool,
    waiting: bool,
    holds: usize,
    resume_at: Option<Instant>,
    release_at: Option<Instant>,
    save_at: Option<Instant>,
    offline_until: Option<Instant>,
    duck: Option<Duck>,
    position: Duration,
    failed: HashSet<String>,
    skips: bool,
    goes_back: bool,
    problems: HashMap<String, Problem>,
    fetching: Option<String>,
    trouble: Option<Trouble>,
    folder_problem: Option<FolderProblem>,
    is_reading: bool,
    is_open: bool,
    save_problem: Option<String>,
    stored: Saved,
    last_now: Now,
}

impl<O: Output, H: Host> Engine<O, H> {
    pub fn new(output: O, host: H, playlist: Playlist, save_problem: Option<String>) -> Self {
        let current = playlist.saved.last.clone();
        let stored = playlist.saved.clone();
        Self {
            output,
            host,
            playlist,
            current,
            wants: false,
            is_active: false,
            waiting: false,
            holds: 0,
            resume_at: None,
            release_at: None,
            save_at: None,
            offline_until: None,
            duck: None,
            position: Duration::ZERO,
            failed: HashSet::new(),
            skips: false,
            goes_back: false,
            problems: HashMap::new(),
            fetching: None,
            trouble: None,
            folder_problem: None,
            is_reading: false,
            is_open: false,
            save_problem,
            stored,
            last_now: Now::default(),
        }
    }

    pub fn handle(&mut self, message: Message, now: Instant) {
        let mut jumped = false;
        match message {
            Message::Open => self.open(),
            Message::Play(id) => {
                self.play(id, now);
                jumped = true;
            }
            Message::Pause => self.pause(now),
            Message::Toggle if self.wants => self.pause(now),
            Message::Toggle => self.play(None, now),
            Message::Next => {
                self.forgive();
                self.go_on(now);
                jumped = true;
            }
            Message::Previous => {
                self.back(now);
                jumped = true;
            }
            Message::Seek(seconds) => {
                self.seek(seconds, now);
                jumped = true;
            }
            Message::Volume(volume) => {
                self.playlist.saved.volume = volume.clamp(0.0, 1.0);
                self.apply_gain(now);
                self.save_soon(now);
            }
            Message::Shuffle(on) => {
                self.playlist.set_shuffle(on);
                if let Some(current) = &self.current
                    && self.is_active
                {
                    self.playlist.started(current);
                }
                self.save_soon(now);
            }
            Message::Order(ids) => {
                self.playlist.set_order(ids);
                self.library_changed(now);
            }
            Message::ResetOrder => {
                self.playlist.reset_order(&self.host.defaults());
                self.library_changed(now);
            }
            Message::On(id, on) => {
                self.playlist.set_on(&id, on);
                self.leave_if_off(now);
                self.library_changed(now);
            }
            Message::DefaultsOn(on) => {
                self.playlist.set_defaults_on(on);
                self.leave_if_off(now);
                self.library_changed(now);
            }
            Message::Folder(folder) => self.set_folder(folder, now),
            Message::Stop => {
                self.stop();
                self.is_open = false;
                self.host.read_folder(None);
                self.is_reading = false;
            }
            Message::Hold => {
                self.holds += 1;
                self.resume_at = None;
                self.silence();
            }
            Message::LetGo => {
                self.holds = self.holds.saturating_sub(1);
                if self.holds == 0 && self.wants {
                    self.resume_at = Some(now + RESUME_AFTER);
                }
            }
            Message::Duck(length) => self.duck(length, now),
            Message::Files { folder, read } => self.files(&folder, read, now),
            Message::Fetched { id, problem } => self.fetched(&id, problem, now),
            Message::DeviceChanged => {
                if self.output.is_loaded() && self.output.lost_its_device() {
                    self.pause_and_release(now);
                }
            }
            Message::DeviceLost => self.pause_and_release(now),
            Message::DeviceStale if self.output.lost_its_device() => self.pause_and_release(now),
            Message::DeviceStale => {
                self.silence();
                self.output.release();
                self.start_or_wait(now);
            }
            Message::Look => {}
            Message::Quit(done) => {
                self.output.release();
                self.save();
                let _ = done.send(());
            }
        }
        self.publish(jumped);
    }

    // None: nothing to do until the next message.
    pub fn tick(&mut self, now: Instant) -> Option<Duration> {
        if self.resume_at.is_some_and(|at| now >= at) {
            self.resume_at = None;
            self.start_or_wait(now);
        }
        if std::mem::take(&mut self.skips) {
            // Shuffle's way back ends at the current track, which would fail again forever.
            if self.goes_back && !self.playlist.saved.shuffle {
                self.go_back(now);
            } else {
                self.go_on(now);
            }
            self.publish(true);
        }
        if self.is_sounding() && self.output.is_over() {
            let is_heard = self.output.position() >= HEARD;
            let silent = (!is_heard).then_some(Problem::Damaged);
            if let Some(problem) = self.output.problem().or(silent) {
                self.fail(problem);
            } else {
                self.failed.clear();
                self.goes_back = false;
                self.go_on(now);
            }
            self.publish(true);
        }
        if self.release_at.is_some_and(|at| now >= at) {
            self.release_at = None;
            self.silence();
            self.output.release();
        }
        if self.duck.is_some_and(|duck| now >= duck.until + FADE_UP) {
            self.duck = None;
            self.apply_gain(now);
        } else if self.duck.is_some() {
            self.apply_gain(now);
        }
        if self.save_at.is_some_and(|at| now >= at) {
            self.save();
        }
        self.publish(false);
        self.wait(now)
    }

    fn wait(&self, now: Instant) -> Option<Duration> {
        if self.skips {
            return Some(Duration::ZERO);
        }
        let timers = [self.resume_at, self.release_at, self.save_at]
            .into_iter()
            .flatten()
            .map(|at| at.saturating_duration_since(now));
        let duck = self.duck.map(|duck| duck.wait(now));
        let end = self.is_sounding().then(|| {
            let seconds = self
                .current
                .as_deref()
                .and_then(|id| self.playlist.track(id))
                .and_then(|track| track.seconds);
            let left = seconds.map_or(LONGEST_WAIT / 5, |seconds| {
                Duration::try_from_secs_f64(seconds)
                    .unwrap_or_default()
                    .saturating_sub(self.output.position())
            });
            // The length in a file can be wrong, and the track then plays on past it.
            if left.is_zero() {
                LONGEST_WAIT / 5
            } else {
                left.clamp(SHORTEST_WAIT, LONGEST_WAIT)
            }
        });
        timers.chain(duck).chain(end).min()
    }

    fn is_sounding(&self) -> bool {
        self.wants
            && self.holds == 0
            && self.resume_at.is_none()
            && !self.waiting
            && self.output.is_loaded()
    }

    fn open(&mut self) {
        if self.is_open {
            return;
        }
        self.is_open = true;
        self.is_reading = self.playlist.saved.folder.is_some();
        self.host.read_folder(self.playlist.saved.folder.as_deref());
        self.show_library();
    }

    fn forgive(&mut self) {
        self.failed.clear();
        self.goes_back = false;
        self.offline_until = None;
        self.trouble = None;
    }

    fn play(&mut self, id: Option<String>, now: Instant) {
        self.open();
        self.forgive();
        self.wants = true;
        self.release_at = None;
        if self.holds == 0 {
            self.resume_at = None;
        }
        let wanted = id.or_else(|| {
            self.current
                .clone()
                .filter(|id| self.playlist.is_playable(id))
        });
        match wanted {
            Some(id) if self.current.as_ref() == Some(&id) && self.is_active => {
                self.start_or_wait(now);
            }
            Some(id) => self.start(id, now),
            None => match self.playlist.opening() {
                Some(id) => self.start(id, now),
                None => self.give_up(Trouble::NoTracks),
            },
        }
    }

    // A hold only delays the sound, so the track is loaded once it is let go.
    fn start_or_wait(&mut self, now: Instant) {
        if !self.wants || self.holds > 0 || self.resume_at.is_some() {
            return;
        }
        if self.output.is_loaded() {
            self.apply_gain(now);
            self.output.play();
        } else if let Some(id) = self.current.clone() {
            self.load(&id, self.position, now);
        }
    }

    fn start(&mut self, id: String, now: Instant) {
        self.output.unload();
        self.position = Duration::ZERO;
        // Next and Previous while paused choose a track without playing it.
        self.release_at = (!self.wants).then(|| now + RELEASE_AFTER);
        // Choosing a track before the first Play must not take the media keys.
        self.is_active |= self.wants;
        self.waiting = false;
        self.skips = false;
        self.playlist.started(&id);
        self.save_soon(now);
        self.current = Some(id);
        self.start_or_wait(now);
    }

    fn load(&mut self, id: &str, at: Duration, now: Instant) {
        let folder = self.playlist.saved.folder.clone();
        let Some(path) = self.host.path_of(id, folder.as_deref()) else {
            if self.offline_until.is_some_and(|until| now < until) {
                self.fail(Problem::Offline);
                return;
            }
            self.waiting = true;
            self.fetch(id);
            return;
        };
        self.waiting = false;
        match self.output.load(&path, at) {
            Ok(()) => {
                if self.problems.remove(id).is_some() {
                    self.show_library();
                }
                self.apply_gain(now);
                self.output.play();
                self.fetch_ahead(now);
            }
            Err(LoadError::Track(problem)) => self.fail(problem),
            Err(LoadError::Device) => self.give_up(Trouble::NoOutput),
        }
    }

    fn fetch(&mut self, id: &str) {
        if self.fetching.as_deref() != Some(id) {
            self.fetching = Some(id.to_owned());
            self.host.fetch(id);
        }
    }

    fn fetch_ahead(&mut self, now: Instant) {
        if self.offline_until.is_some_and(|until| now < until) {
            return;
        }
        if let Some(next) = self.playlist.peek(self.current.as_deref())
            && self
                .host
                .path_of(&next, self.playlist.saved.folder.as_deref())
                .is_none()
        {
            self.fetch(&next);
        }
    }

    fn fetched(&mut self, id: &str, problem: Option<Problem>, now: Instant) {
        if self.fetching.as_deref() == Some(id) {
            self.fetching = None;
        }
        if problem == Some(Problem::Offline) {
            self.offline_until = Some(now + OFFLINE_FOR);
        }
        if self.waiting && self.current.as_deref() == Some(id) {
            self.waiting = false;
            match problem {
                Some(problem) if self.wants => self.fail(problem),
                _ => self.start_or_wait(now),
            }
        }
    }

    fn fail(&mut self, problem: Problem) {
        if let Some(id) = &self.current {
            self.problems.insert(id.clone(), problem);
            self.failed.insert(id.clone());
        }
        self.output.unload();
        self.waiting = false;
        self.show_library();
        if self.failed.len() >= MOST_FAILURES || self.playlist.all_playable_in(&self.failed) {
            self.give_up(Trouble::NothingPlays);
        } else {
            // Left to the next tick: a folder can hold thousands of damaged files, too many to go through in one call.
            self.skips = true;
        }
    }

    fn go_on(&mut self, now: Instant) {
        match self.playlist.peek(self.current.as_deref()) {
            Some(id) => self.start(id, now),
            None => self.give_up(Trouble::NoTracks),
        }
    }

    fn back(&mut self, now: Instant) {
        self.forgive();
        if self.output.is_loaded() && self.output.position() > RESTART_AFTER {
            self.seek(0.0, now);
            return;
        }
        self.goes_back = true;
        self.go_back(now);
    }

    fn go_back(&mut self, now: Instant) {
        match self.playlist.previous(self.current.as_deref()) {
            Some(id) => self.start(id, now),
            None => self.give_up(Trouble::NoTracks),
        }
    }

    fn seek(&mut self, seconds: f64, now: Instant) {
        self.position = Duration::try_from_secs_f64(seconds).unwrap_or_default();
        self.output.unload();
        self.start_or_wait(now);
    }

    fn give_up(&mut self, trouble: Trouble) {
        self.output.unload();
        self.output.release();
        self.wants = false;
        self.waiting = false;
        self.is_active = false;
        self.position = Duration::ZERO;
        self.trouble = Some(trouble);
    }

    fn silence(&mut self) {
        if self.output.is_loaded() {
            self.output.pause();
            self.position = self.output.position();
        }
    }

    fn pause(&mut self, now: Instant) {
        if !self.wants {
            return;
        }
        self.wants = false;
        self.waiting = false;
        self.resume_at = None;
        self.silence();
        self.release_at = Some(now + RELEASE_AFTER);
    }

    fn pause_and_release(&mut self, now: Instant) {
        self.pause(now);
        self.silence();
        self.output.release();
        self.release_at = None;
    }

    fn stop(&mut self) {
        self.host.stop_fetching();
        self.fetching = None;
        self.output.unload();
        self.output.release();
        self.wants = false;
        self.waiting = false;
        self.is_active = false;
        self.skips = false;
        self.resume_at = None;
        self.release_at = None;
        self.position = Duration::ZERO;
        self.trouble = None;
    }

    fn leave_if_off(&mut self, now: Instant) {
        let is_off = self
            .current
            .as_deref()
            .is_some_and(|id| self.is_active && !self.playlist.is_playable(id));
        if is_off {
            if self.playlist.playable_count() == 0 {
                self.stop();
            } else {
                self.go_on(now);
            }
        }
    }

    fn set_folder(&mut self, folder: Option<String>, now: Instant) {
        self.is_open = true;
        if self.playlist.saved.folder != folder {
            let plays_a_file = self
                .current
                .as_deref()
                .is_some_and(|id| super::playlist::file_of(id).is_some());
            self.playlist.set_files(Vec::new(), true);
            self.playlist.saved.folder = folder;
            if plays_a_file {
                self.stop();
                self.current = None;
                self.playlist.saved.last = None;
            }
        }
        self.folder_problem = None;
        self.is_reading = self.playlist.saved.folder.is_some();
        self.host.read_folder(self.playlist.saved.folder.as_deref());
        self.library_changed(now);
    }

    fn files(&mut self, folder: &str, read: FolderRead, now: Instant) {
        // An answer for a folder that was changed or removed meanwhile.
        if self.playlist.saved.folder.as_deref() != Some(folder) {
            return;
        }
        match read {
            FolderRead::Found {
                files,
                is_whole,
                is_done,
            } => {
                self.folder_problem = None;
                self.is_reading = !is_done;
                self.problems
                    .retain(|id, _| super::playlist::file_of(id).is_none());
                self.playlist.set_files(files, is_whole);
            }
            FolderRead::Failed(problem) => {
                self.folder_problem = Some(problem);
                self.is_reading = false;
                self.playlist.hide_files();
            }
        }
        self.library_changed(now);
    }

    fn duck(&mut self, length: Duration, now: Instant) {
        self.duck = Some(Duck {
            since: now,
            until: now + length.max(FADE_DOWN),
            from: self.duck.map_or(1.0, |duck| duck.level(now)),
        });
        self.apply_gain(now);
    }

    fn apply_gain(&self, now: Instant) {
        let volume = self.playlist.saved.volume;
        let level = self.duck.map_or(1.0, |duck| duck.level(now));
        // Squared, because the ear hears loudness on a curve.
        self.output.set_gain(volume * volume * level);
    }

    fn save_soon(&mut self, now: Instant) {
        self.save_at.get_or_insert(now + SAVE_AFTER);
    }

    fn save(&mut self) {
        if self.save_at.take().is_none() || self.playlist.saved == self.stored {
            return;
        }
        let problem = self.host.save(&self.playlist.saved).err();
        if problem.is_none() {
            self.stored = self.playlist.saved.clone();
        }
        if problem != self.save_problem {
            self.save_problem = problem;
            self.show_library();
        }
    }

    fn library_changed(&mut self, now: Instant) {
        if self.trouble == Some(Trouble::NoTracks) && self.playlist.playable_count() > 0 {
            self.trouble = None;
        }
        self.save_soon(now);
        self.show_library();
    }

    fn show_library(&self) {
        let rows = self
            .playlist
            .rows()
            .map(|track| Row {
                track: track.clone(),
                is_on: self.playlist.is_on(&track.id),
                problem: self.problems.get(&track.id).copied(),
            })
            .collect();
        self.host.library_changed(Library {
            rows,
            defaults_on: self.playlist.saved.defaults_on,
            folder: self.playlist.saved.folder.clone(),
            folder_problem: self.folder_problem,
            is_reading: self.is_reading,
            save_problem: self.save_problem.clone(),
        });
    }

    fn status(&self) -> Status {
        if !self.is_active {
            Status::Stopped
        } else if !self.wants {
            Status::Paused
        } else if self.holds > 0 || self.resume_at.is_some() {
            Status::Held
        } else if self.waiting {
            Status::Waiting
        } else {
            Status::Playing
        }
    }

    fn publish(&mut self, jumped: bool) {
        let position = if self.output.is_loaded() {
            self.output.position()
        } else {
            self.position
        };
        let now = Now {
            status: self.status(),
            track_id: self.current.clone(),
            position: self.last_now.position,
            measured_at: self.last_now.measured_at,
            volume: self.playlist.saved.volume,
            shuffle: self.playlist.saved.shuffle,
            trouble: self.trouble,
        };
        if !jumped && now == self.last_now {
            return;
        }
        self.last_now = Now {
            position: position.as_secs_f64(),
            measured_at: self.host.millis(),
            ..now
        };
        let track = self
            .current
            .as_deref()
            .and_then(|id| self.playlist.track(id));
        self.host.now_changed(&self.last_now, track);
    }
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};
    use std::rc::Rc;

    use super::*;

    #[derive(Default)]
    struct Speaker {
        loaded: RefCell<Option<String>>,
        sounds: Cell<bool>,
        position: Cell<Duration>,
        over: Cell<bool>,
        gain: Cell<f32>,
        is_open: Cell<bool>,
        lost: Cell<bool>,
        damaged: RefCell<Vec<String>>,
        missing_files: RefCell<Vec<String>>,
        fetched: RefCell<Vec<String>>,
        stopped_fetching: Cell<bool>,
        saves: Cell<usize>,
        now: RefCell<Now>,
        library: RefCell<Library>,
    }

    #[derive(Clone, Default)]
    struct Fake(Rc<Speaker>);

    impl Output for Fake {
        fn load(&mut self, path: &Path, at: Duration) -> Result<(), LoadError> {
            let name = path.to_string_lossy().into_owned();
            self.0.is_open.set(true);
            if self.0.damaged.borrow().contains(&name) {
                return Err(LoadError::Track(Problem::Damaged));
            }
            self.0.loaded.replace(Some(name));
            self.0.position.set(at);
            self.0.over.set(false);
            self.0.sounds.set(false);
            Ok(())
        }
        fn is_loaded(&self) -> bool {
            self.0.loaded.borrow().is_some()
        }
        fn play(&self) {
            self.0.sounds.set(true);
        }
        fn pause(&self) {
            self.0.sounds.set(false);
        }
        fn position(&self) -> Duration {
            self.0.position.get()
        }
        fn is_over(&self) -> bool {
            self.0.over.get()
        }
        fn problem(&self) -> Option<Problem> {
            None
        }
        fn set_gain(&self, gain: f32) {
            self.0.gain.set(gain);
        }
        fn unload(&mut self) {
            self.0.loaded.replace(None);
            self.0.sounds.set(false);
        }
        fn release(&mut self) {
            self.unload();
            self.0.is_open.set(false);
        }
        fn lost_its_device(&mut self) -> bool {
            self.0.lost.get()
        }
    }

    impl Host for Fake {
        fn defaults(&self) -> Vec<Track> {
            Vec::new()
        }
        fn path_of(&self, id: &str, _folder: Option<&str>) -> Option<PathBuf> {
            (!self.0.missing_files.borrow().iter().any(|item| item == id)).then(|| id.into())
        }
        fn fetch(&mut self, id: &str) {
            self.0.fetched.borrow_mut().push(id.to_owned());
        }
        fn stop_fetching(&mut self) {
            self.0.stopped_fetching.set(true);
        }
        fn read_folder(&mut self, _folder: Option<&str>) {}
        fn save(&self, _saved: &Saved) -> Result<(), String> {
            self.0.saves.set(self.0.saves.get() + 1);
            Ok(())
        }
        fn now_changed(&self, now: &Now, _track: Option<&Track>) {
            self.0.now.replace(now.clone());
        }
        fn library_changed(&self, library: Library) {
            self.0.library.replace(library);
        }
        fn millis(&self) -> u64 {
            0
        }
    }

    struct Bench {
        fake: Fake,
        engine: Engine<Fake, Fake>,
        now: Instant,
    }

    impl Bench {
        fn new(ids: &[&str]) -> Self {
            let tracks = ids
                .iter()
                .map(|id| Track {
                    id: (*id).to_owned(),
                    title: (*id).to_owned(),
                    artist: None,
                    seconds: Some(60.0),
                    is_default: true,
                    source: None,
                    license: None,
                })
                .collect();
            let fake = Fake::default();
            let playlist = Playlist::new(Saved::default(), tracks, 3);
            Self {
                engine: Engine::new(fake.clone(), fake.clone(), playlist, None),
                fake,
                now: Instant::now(),
            }
        }

        fn send(&mut self, message: Message) {
            self.engine.handle(message, self.now);
            while self.engine.tick(self.now) == Some(Duration::ZERO) {}
        }

        fn pass(&mut self, millis: u64) {
            self.now += Duration::from_millis(millis);
            while self.engine.tick(self.now) == Some(Duration::ZERO) {}
        }

        fn end_track(&mut self) {
            self.fake.0.position.set(Duration::from_secs(60));
            self.fake.0.over.set(true);
            self.pass(20);
        }

        fn status(&self) -> Status {
            self.fake.0.now.borrow().status
        }

        fn track(&self) -> Option<String> {
            self.fake.0.now.borrow().track_id.clone()
        }

        fn sounds(&self) -> bool {
            self.fake.0.sounds.get()
        }
    }

    #[test]
    fn nothing_opens_before_the_first_play() {
        let mut bench = Bench::new(&["a", "b"]);
        bench.send(Message::Open);
        bench.pass(5_000);
        assert!(!bench.fake.0.is_open.get());
        assert!(bench.fake.0.fetched.borrow().is_empty());
        assert_eq!(bench.status(), Status::Stopped);
    }

    #[test]
    fn goes_on_to_the_next_track_and_around() {
        let mut bench = Bench::new(&["a", "b"]);
        bench.send(Message::Play(None));
        assert_eq!(bench.track().as_deref(), Some("a"));
        bench.end_track();
        assert_eq!(bench.track().as_deref(), Some("b"));
        bench.end_track();
        assert_eq!(bench.track().as_deref(), Some("a"));
        assert!(bench.sounds());
    }

    #[test]
    fn a_pause_gives_the_device_back_and_play_goes_on_where_it_was() {
        let mut bench = Bench::new(&["a"]);
        bench.send(Message::Play(None));
        bench.fake.0.position.set(Duration::from_secs(12));
        bench.send(Message::Pause);
        assert!(bench.fake.0.is_open.get());
        bench.pass(10_000);
        assert!(!bench.fake.0.is_open.get());
        bench.send(Message::Play(None));
        assert_eq!(bench.fake.0.position.get(), Duration::from_secs(12));
        assert!(bench.sounds());
    }

    #[test]
    fn dictation_pauses_and_the_music_comes_back() {
        let mut bench = Bench::new(&["a"]);
        bench.send(Message::Play(None));
        bench.send(Message::Hold);
        assert!(!bench.sounds());
        assert_eq!(bench.status(), Status::Held);
        bench.send(Message::LetGo);
        bench.pass(900);
        assert!(!bench.sounds());
        bench.pass(200);
        assert!(bench.sounds());
        assert_eq!(bench.status(), Status::Playing);
    }

    #[test]
    fn a_pause_during_dictation_wins() {
        let mut bench = Bench::new(&["a"]);
        bench.send(Message::Play(None));
        bench.send(Message::Hold);
        bench.send(Message::Pause);
        bench.send(Message::LetGo);
        bench.pass(3_000);
        assert!(!bench.sounds());
        assert_eq!(bench.status(), Status::Paused);
    }

    #[test]
    fn dictation_does_not_start_music_that_was_paused() {
        let mut bench = Bench::new(&["a"]);
        bench.send(Message::Hold);
        bench.send(Message::LetGo);
        bench.pass(3_000);
        assert!(!bench.sounds());
    }

    #[test]
    fn a_second_dictation_keeps_the_music_quiet() {
        let mut bench = Bench::new(&["a"]);
        bench.send(Message::Play(None));
        bench.send(Message::Hold);
        bench.send(Message::Hold);
        bench.send(Message::LetGo);
        bench.pass(3_000);
        assert!(!bench.sounds());
        bench.send(Message::LetGo);
        bench.pass(500);
        bench.send(Message::Hold);
        bench.pass(3_000);
        assert!(!bench.sounds());
    }

    #[test]
    fn damaged_tracks_are_skipped_and_marked() {
        let mut bench = Bench::new(&["a", "b", "c"]);
        bench.fake.0.damaged.replace(vec!["a".into(), "b".into()]);
        bench.send(Message::Play(None));
        assert_eq!(bench.track().as_deref(), Some("c"));
        let library = bench.fake.0.library.borrow();
        assert_eq!(library.rows[0].problem, Some(Problem::Damaged));
        assert_eq!(library.rows[2].problem, None);
    }

    #[test]
    fn a_folder_full_of_damaged_files_is_given_up_early() {
        let ids: Vec<String> = (0..200).map(|number| format!("t{number}")).collect();
        let names: Vec<&str> = ids.iter().map(String::as_str).collect();
        let mut bench = Bench::new(&names);
        bench.fake.0.damaged.replace(ids.clone());
        bench.send(Message::Play(None));
        for _ in 0..200 {
            bench.pass(1);
        }
        assert_eq!(
            bench.fake.0.now.borrow().trouble,
            Some(Trouble::NothingPlays)
        );
        let library = bench.fake.0.library.borrow();
        let tried = library.rows.iter().filter(|row| row.problem.is_some());
        assert_eq!(tried.count(), MOST_FAILURES);
    }

    #[test]
    fn previous_goes_back_past_a_damaged_track() {
        let mut bench = Bench::new(&["a", "b", "c"]);
        bench.fake.0.damaged.replace(vec!["b".into()]);
        bench.send(Message::Play(Some("c".into())));
        bench.send(Message::Previous);
        assert_eq!(bench.track().as_deref(), Some("a"));
        bench.end_track();
        assert_eq!(bench.track().as_deref(), Some("c"));
    }

    #[test]
    fn stops_when_no_track_can_play() {
        let mut bench = Bench::new(&["a", "b"]);
        bench.fake.0.damaged.replace(vec!["a".into(), "b".into()]);
        bench.send(Message::Play(None));
        assert_eq!(bench.status(), Status::Stopped);
        assert_eq!(
            bench.fake.0.now.borrow().trouble,
            Some(Trouble::NothingPlays)
        );
        assert!(!bench.fake.0.is_open.get());
    }

    #[test]
    fn a_track_that_ends_at_once_counts_as_damaged() {
        let mut bench = Bench::new(&["a"]);
        bench.send(Message::Play(None));
        bench.fake.0.over.set(true);
        bench.pass(20);
        assert_eq!(bench.status(), Status::Stopped);
    }

    #[test]
    fn waits_for_a_download_and_gets_the_next_track_early() {
        let mut bench = Bench::new(&["a", "b", "c"]);
        bench
            .fake
            .0
            .missing_files
            .replace(vec!["a".into(), "b".into(), "c".into()]);
        bench.send(Message::Play(None));
        assert_eq!(bench.status(), Status::Waiting);
        assert_eq!(*bench.fake.0.fetched.borrow(), ["a"]);
        bench
            .fake
            .0
            .missing_files
            .replace(vec!["b".into(), "c".into()]);
        bench.send(Message::Fetched {
            id: "a".into(),
            problem: None,
        });
        assert!(bench.sounds());
        assert_eq!(*bench.fake.0.fetched.borrow(), ["a", "b"]);
    }

    #[test]
    fn offline_plays_what_is_already_here_without_asking_again() {
        let mut bench = Bench::new(&["a", "b", "c"]);
        bench
            .fake
            .0
            .missing_files
            .replace(vec!["a".into(), "b".into()]);
        bench.send(Message::Play(None));
        bench.send(Message::Fetched {
            id: "a".into(),
            problem: Some(Problem::Offline),
        });
        assert_eq!(bench.track().as_deref(), Some("c"));
        assert_eq!(*bench.fake.0.fetched.borrow(), ["a"]);
    }

    #[test]
    fn a_lost_device_pauses_and_a_new_default_does_not() {
        let mut bench = Bench::new(&["a"]);
        bench.send(Message::Play(None));
        bench.send(Message::DeviceChanged);
        assert!(bench.sounds());
        bench.fake.0.lost.set(true);
        bench.send(Message::DeviceChanged);
        assert_eq!(bench.status(), Status::Paused);
        assert!(!bench.fake.0.is_open.get());
    }

    #[test]
    fn a_stale_stream_pauses_only_when_its_device_is_gone() {
        let mut bench = Bench::new(&["a"]);
        bench.send(Message::Play(None));
        bench.send(Message::DeviceStale);
        assert!(bench.sounds());
        bench.fake.0.lost.set(true);
        bench.send(Message::DeviceStale);
        assert_eq!(bench.status(), Status::Paused);
        assert!(!bench.sounds());
    }

    #[test]
    fn shuffle_does_not_give_up_while_one_track_still_plays() {
        for _ in 0..3 {
            let mut bench = Bench::new(&["a", "b", "c"]);
            bench.fake.0.damaged.replace(vec!["a".into(), "b".into()]);
            bench.send(Message::Shuffle(true));
            bench.send(Message::Play(None));
            for _ in 0..40 {
                assert_eq!(bench.track().as_deref(), Some("c"));
                assert!(bench.sounds());
                bench.end_track();
            }
        }
    }

    #[test]
    fn choosing_a_track_before_the_first_play_stays_stopped() {
        let mut bench = Bench::new(&["a", "b"]);
        bench.send(Message::Next);
        assert_eq!(bench.status(), Status::Stopped);
        let chosen = bench.track();
        bench.send(Message::Play(None));
        assert_eq!(bench.track(), chosen);
        assert!(bench.sounds());
    }

    #[test]
    fn hiding_the_player_stops_its_download() {
        let mut bench = Bench::new(&["a"]);
        bench.fake.0.missing_files.replace(vec!["a".into()]);
        bench.send(Message::Play(None));
        bench.send(Message::Stop);
        assert!(bench.fake.0.stopped_fetching.get());
        bench.send(Message::Play(None));
        assert_eq!(*bench.fake.0.fetched.borrow(), ["a", "a"]);
    }

    #[test]
    fn a_new_folder_ends_the_message_that_there_are_no_tracks() {
        let mut bench = Bench::new(&[]);
        bench.send(Message::Play(None));
        assert_eq!(bench.fake.0.now.borrow().trouble, Some(Trouble::NoTracks));
        bench.send(Message::Folder(Some("/music".into())));
        bench.send(Message::Files {
            folder: "/music".into(),
            read: FolderRead::Found {
                files: vec![Track {
                    id: "file:a.mp3".into(),
                    title: "a".into(),
                    artist: None,
                    seconds: None,
                    is_default: false,
                    source: None,
                    license: None,
                }],
                is_whole: true,
                is_done: true,
            },
        });
        assert_eq!(bench.fake.0.now.borrow().trouble, None);
    }

    #[test]
    fn a_notification_lowers_the_music_and_brings_it_back() {
        let mut bench = Bench::new(&["a"]);
        bench.send(Message::Play(None));
        let full = bench.fake.0.gain.get();
        bench.send(Message::Duck(Duration::from_secs(1)));
        bench.pass(200);
        assert!((bench.fake.0.gain.get() - full * QUIET).abs() < 0.001);
        bench.pass(1_000);
        let rising = bench.fake.0.gain.get();
        assert!(rising > full * QUIET && rising < full);
        bench.pass(600);
        assert!((bench.fake.0.gain.get() - full).abs() < 0.001);
    }

    #[test]
    fn next_while_paused_stays_paused() {
        let mut bench = Bench::new(&["a", "b"]);
        bench.send(Message::Play(None));
        bench.send(Message::Pause);
        bench.send(Message::Next);
        assert_eq!(bench.track().as_deref(), Some("b"));
        assert_eq!(bench.status(), Status::Paused);
        assert!(!bench.sounds());
        bench.pass(10_000);
        assert!(!bench.fake.0.is_open.get());
        bench.send(Message::Play(None));
        assert_eq!(bench.track().as_deref(), Some("b"));
        assert!(bench.sounds());
    }

    #[test]
    fn turning_off_the_track_that_plays_moves_on() {
        let mut bench = Bench::new(&["a", "b"]);
        bench.send(Message::Play(None));
        bench.send(Message::On("a".into(), false));
        assert_eq!(bench.track().as_deref(), Some("b"));
        bench.send(Message::DefaultsOn(false));
        assert_eq!(bench.status(), Status::Stopped);
    }

    #[test]
    fn hiding_the_player_lets_everything_go() {
        let mut bench = Bench::new(&["a"]);
        bench.send(Message::Play(None));
        bench.send(Message::Stop);
        assert_eq!(bench.status(), Status::Stopped);
        assert!(!bench.fake.0.is_open.get());
        assert_eq!(bench.track().as_deref(), Some("a"));
    }

    #[test]
    fn many_volume_steps_are_saved_once_and_an_unchanged_list_never() {
        let mut bench = Bench::new(&["a"]);
        for step in 0..20u8 {
            bench.send(Message::Volume(f32::from(step) / 20.0));
        }
        bench.pass(600);
        assert_eq!(bench.fake.0.saves.get(), 1);
        bench.send(Message::ResetOrder);
        bench.send(Message::Order(vec!["a".into()]));
        let before = bench.fake.0.saves.get();
        bench.pass(600);
        bench.send(Message::Order(vec!["a".into()]));
        bench.pass(600);
        assert!(bench.fake.0.saves.get() <= before + 1);
    }

    #[test]
    fn files_of_a_folder_that_was_changed_meanwhile_are_ignored() {
        let mut bench = Bench::new(&["a"]);
        bench.send(Message::Folder(Some("/new".into())));
        bench.send(Message::Files {
            folder: "/old".into(),
            read: FolderRead::Failed(FolderProblem::Missing),
        });
        assert_eq!(bench.fake.0.library.borrow().folder_problem, None);
        assert!(bench.fake.0.library.borrow().is_reading);
    }
}
