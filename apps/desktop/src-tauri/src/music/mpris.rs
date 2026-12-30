use std::collections::HashMap;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use tauri::AppHandle;
use zbus::blocking::{Connection, connection};
use zbus::interface;
use zbus::zvariant::{ObjectPath, OwnedValue, Value};

use super::engine::{Message, Now, Status};
use super::playlist::Track;

const PATH: &str = "/org/mpris/MediaPlayer2";
const PLAYER: &str = "org.mpris.MediaPlayer2.Player";
const TRACK: &str = "/io/github/bayarjawkhlan/moodcode/track";
const NO_TRACK: &str = "/org/mpris/MediaPlayer2/TrackList/NoTrack";

struct Shown {
    now: Now,
    track: Option<Track>,
    measured: Instant,
}

impl Shown {
    fn status(&self) -> &'static str {
        match self.now.status {
            Status::Playing => "Playing",
            Status::Stopped => "Stopped",
            _ => "Paused",
        }
    }

    fn metadata(&self) -> HashMap<&'static str, OwnedValue> {
        let mut metadata = HashMap::new();
        let mut put = |key, value: Value<'_>| {
            if let Ok(value) = value.try_into_owned() {
                metadata.insert(key, value);
            }
        };
        let Some(track) = &self.track else {
            put(
                "mpris:trackid",
                Value::from(ObjectPath::from_static_str_unchecked(NO_TRACK)),
            );
            return metadata;
        };
        put(
            "mpris:trackid",
            Value::from(ObjectPath::from_static_str_unchecked(TRACK)),
        );
        put("xesam:title", Value::from(track.title.as_str()));
        if let Some(artist) = &track.artist {
            put("xesam:artist", Value::from(vec![artist.as_str()]));
        }
        if let Some(length) = track
            .seconds
            .and_then(|seconds| Duration::try_from_secs_f64(seconds).ok())
        {
            put("mpris:length", Value::from(micros(length)));
        }
        metadata
    }

    fn position(&self) -> Duration {
        let base = Duration::try_from_secs_f64(self.now.position).unwrap_or_default();
        if self.now.status == Status::Playing {
            base.saturating_add(self.measured.elapsed())
        } else {
            base
        }
    }
}

fn micros(time: Duration) -> i64 {
    i64::try_from(time.as_micros()).unwrap_or(i64::MAX)
}

fn locked(shown: &Mutex<Shown>) -> MutexGuard<'_, Shown> {
    shown.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn show(_app: &AppHandle, messages: &Sender<Message>, now: &Now, track: Option<&Track>) {
    static UPDATES: OnceLock<Sender<Shown>> = OnceLock::new();
    if UPDATES.get().is_none() {
        if now.status == Status::Stopped {
            return;
        }
        let (sender, updates) = channel();
        let messages = messages.clone();
        let started = std::thread::Builder::new()
            .name("music-keys".to_owned())
            .spawn(move || serve(&updates, &messages));
        if started.is_err() {
            return;
        }
        let _ = UPDATES.set(sender);
    }
    if let Some(updates) = UPDATES.get() {
        let _ = updates.send(Shown {
            now: now.clone(),
            track: track.cloned(),
            measured: Instant::now(),
        });
    }
}

// The bus can be missing or go away, so every error here only costs the media keys.
fn serve(updates: &Receiver<Shown>, messages: &Sender<Message>) {
    let mut service: Option<(Connection, Arc<Mutex<Shown>>)> = None;
    while let Ok(update) = updates.recv() {
        if update.now.status == Status::Stopped {
            service = None;
            continue;
        }
        if let Some((bus, shown)) = &service {
            let has_jumped = update.position().abs_diff(locked(shown).position()) > JUMP;
            *locked(shown) = update;
            if let Err(error) = tell(bus, shown, has_jumped) {
                eprintln!("Lost the connection for the media keys: {error}");
                service = None;
            }
        } else {
            let shown = Arc::new(Mutex::new(update));
            match connect(&shown, messages) {
                Ok(bus) => service = Some((bus, shown)),
                Err(error) => eprintln!("Could not connect the media keys: {error}"),
            }
        }
    }
}

const JUMP: Duration = Duration::from_secs(1);

fn connect(shown: &Arc<Mutex<Shown>>, messages: &Sender<Message>) -> zbus::Result<Connection> {
    // A second copy of the app has its own name, as the MPRIS standard asks.
    let name = format!(
        "org.mpris.MediaPlayer2.mood_code.instance{}",
        std::process::id()
    );
    connection::Builder::session()?
        .serve_at(PATH, Root)?
        .serve_at(
            PATH,
            Player {
                shown: shown.clone(),
                messages: messages.clone(),
            },
        )?
        .name(name)?
        .build()
}

fn tell(bus: &Connection, shown: &Mutex<Shown>, has_jumped: bool) -> zbus::Result<()> {
    let (status, metadata, position) = {
        let shown = locked(shown);
        (shown.status(), shown.metadata(), shown.position())
    };
    let changed: HashMap<&str, Value<'_>> = HashMap::from([
        ("PlaybackStatus", Value::from(status)),
        ("Metadata", Value::from(metadata)),
    ]);
    bus.emit_signal(
        None::<&str>,
        PATH,
        "org.freedesktop.DBus.Properties",
        "PropertiesChanged",
        &(PLAYER, changed, Vec::<&str>::new()),
    )?;
    if has_jumped {
        bus.emit_signal(None::<&str>, PATH, PLAYER, "Seeked", &micros(position))?;
    }
    Ok(())
}

struct Root;

#[interface(name = "org.mpris.MediaPlayer2")]
impl Root {
    fn raise(&self) {}

    fn quit(&self) {}

    #[zbus(property)]
    fn can_quit(&self) -> bool {
        false
    }

    #[zbus(property)]
    fn can_raise(&self) -> bool {
        false
    }

    #[zbus(property)]
    fn has_track_list(&self) -> bool {
        false
    }

    #[zbus(property)]
    fn identity(&self) -> &'static str {
        "Mood Code"
    }

    #[zbus(property)]
    fn supported_uri_schemes(&self) -> Vec<String> {
        Vec::new()
    }

    #[zbus(property)]
    fn supported_mime_types(&self) -> Vec<String> {
        Vec::new()
    }
}

struct Player {
    shown: Arc<Mutex<Shown>>,
    messages: Sender<Message>,
}

impl Player {
    fn send(&self, message: Message) {
        let _ = self.messages.send(message);
    }

    fn seek_to(&self, position: i64) {
        let to = Duration::from_micros(u64::try_from(position).unwrap_or_default());
        self.send(Message::Seek(to.as_secs_f64()));
    }
}

#[interface(name = "org.mpris.MediaPlayer2.Player")]
impl Player {
    fn next(&self) {
        self.send(Message::Next);
    }

    fn previous(&self) {
        self.send(Message::Previous);
    }

    fn pause(&self) {
        self.send(Message::Pause);
    }

    fn play_pause(&self) {
        self.send(Message::Toggle);
    }

    fn stop(&self) {
        self.send(Message::Pause);
    }

    fn play(&self) {
        self.send(Message::Play(None));
    }

    fn seek(&self, by: i64) {
        self.seek_to(micros(locked(&self.shown).position()).saturating_add(by));
    }

    fn set_position(&self, _track: ObjectPath<'_>, position: i64) {
        self.seek_to(position);
    }

    fn open_uri(&self, _uri: &str) {}

    #[zbus(property)]
    fn playback_status(&self) -> &'static str {
        locked(&self.shown).status()
    }

    #[zbus(property)]
    fn metadata(&self) -> HashMap<&'static str, OwnedValue> {
        locked(&self.shown).metadata()
    }

    #[zbus(property(emits_changed_signal = "false"))]
    fn position(&self) -> i64 {
        micros(locked(&self.shown).position())
    }

    #[zbus(property)]
    fn rate(&self) -> f64 {
        1.0
    }

    #[zbus(property)]
    fn minimum_rate(&self) -> f64 {
        1.0
    }

    #[zbus(property)]
    fn maximum_rate(&self) -> f64 {
        1.0
    }

    #[zbus(property)]
    fn volume(&self) -> f64 {
        f64::from(locked(&self.shown).now.volume)
    }

    #[zbus(property)]
    fn can_go_next(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_go_previous(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_play(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_pause(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_seek(&self) -> bool {
        true
    }

    #[zbus(property)]
    fn can_control(&self) -> bool {
        true
    }
}
