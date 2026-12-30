mod engine;
mod folder;
mod helper;
#[cfg(not(target_os = "linux"))]
mod keys;
#[cfg(target_os = "linux")]
#[path = "mpris.rs"]
mod keys;
mod playlist;
mod speaker;
mod stream;
mod tags;
#[cfg(debug_assertions)]
mod test_tracks;
mod tracks;

use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::watch;

use crate::app::store::{OwnFile, check_not_blocked, data_dir, read_own_file};
use crate::error::{AppError, AppResult, blocking};
use crate::workspace::fs::write_atomic;
use engine::{Engine, Host, Library, Message, Now};
use helper::Helper;
pub use helper::serve_if_asked;
use playlist::{Playlist, SAVED_VERSION, Saved, Track, file_of};
use speaker::Speaker;

const NOW_EVENT: &str = "music-changed";
const LIBRARY_EVENT: &str = "music-library-changed";
const QUIT_WAIT: Duration = Duration::from_millis(500);

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicState {
    now: Now,
    library: Library,
}

#[derive(Default)]
struct Inner {
    messages: OnceLock<Sender<Message>>,
    state: Mutex<MusicState>,
}

#[derive(Default, Clone)]
pub struct Music(Arc<Inner>);

// Music stays silent until every hold is dropped.
pub struct Hold(Music);

impl Drop for Hold {
    fn drop(&mut self) {
        self.0.send(Message::LetGo);
    }
}

impl Music {
    pub fn start(&self, app: &AppHandle) -> AppResult<()> {
        let dir = data_dir(app)?;
        let (sender, messages) = channel();
        let desk = Desk {
            app: app.clone(),
            music: self.clone(),
            messages: sender.clone(),
            tracks: dir.join("music"),
            saved: dir.join("music.json"),
            blocked: None,
            reader: None,
            download: None,
        };
        let speaker = Speaker::new(sender.clone());
        std::thread::Builder::new()
            .name("music".to_owned())
            .spawn(move || run(desk, speaker, &messages))?;
        let _ = self.0.messages.set(sender);
        Ok(())
    }

    fn send(&self, message: Message) {
        if let Some(messages) = self.0.messages.get() {
            let _ = messages.send(message);
        }
    }

    fn change(&self, change: impl FnOnce(&mut MusicState)) {
        change(
            &mut self
                .0
                .state
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner),
        );
    }

    fn state(&self) -> MusicState {
        self.0
            .state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    pub fn hold(&self) -> Hold {
        self.send(Message::Hold);
        Hold(self.clone())
    }

    pub fn duck(&self, length: Duration) {
        self.send(Message::Duck(length));
    }

    pub fn toggle(&self) {
        self.send(Message::Toggle);
    }

    pub fn next(&self) {
        self.send(Message::Next);
    }

    pub fn quit(&self) {
        let (done, quit) = channel();
        self.send(Message::Quit(done));
        let _ = quit.recv_timeout(QUIT_WAIT);
    }
}

fn run(mut desk: Desk, speaker: Speaker, messages: &Receiver<Message>) {
    let OwnFile { value, blocked } = read_own_file::<Saved>(&desk.saved, SAVED_VERSION);
    desk.blocked.clone_from(&blocked);
    let playlist = Playlist::new(value.unwrap_or_default(), tracks::all(), desk.millis());
    let mut engine = Engine::new(speaker, desk, playlist, blocked);
    loop {
        let message = match engine.tick(Instant::now()) {
            Some(wait) => messages.recv_timeout(wait),
            None => messages.recv().map_err(RecvTimeoutError::from),
        };
        match message {
            Ok(message) => engine.handle(message, Instant::now()),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}

struct Desk {
    app: AppHandle,
    music: Music,
    messages: Sender<Message>,
    tracks: PathBuf,
    saved: PathBuf,
    blocked: Option<String>,
    reader: Option<folder::Reader>,
    download: Option<Download>,
}

struct Download {
    cancel: watch::Sender<bool>,
    task: JoinHandle<()>,
}

impl Host for Desk {
    fn defaults(&self) -> Vec<Track> {
        tracks::all()
    }

    fn path_of(&self, id: &str, folder: Option<&str>) -> Option<PathBuf> {
        path_of(&self.tracks, id, folder)
    }

    fn fetch(&mut self, id: &str) {
        let (dir, id, messages) = (self.tracks.clone(), id.to_owned(), self.messages.clone());
        self.stop_fetching();
        let before = self.download.take().map(|download| download.task);
        let (cancel, mut cancelled) = watch::channel(false);
        let task = tauri::async_runtime::spawn(async move {
            // Both can want the same file, and only one may write it.
            if let Some(before) = before {
                let _ = before.await;
            }
            let problem = tracks::fetch(&dir, &id, &mut cancelled).await;
            if !*cancelled.borrow() {
                let _ = messages.send(Message::Fetched { id, problem });
            }
        });
        self.download = Some(Download { cancel, task });
    }

    fn stop_fetching(&mut self) {
        if let Some(download) = &self.download {
            let _ = download.cancel.send(true);
        }
    }

    fn read_folder(&mut self, folder: Option<&str>) {
        self.reader = folder.and_then(|folder| {
            folder::Reader::start(folder.to_owned(), self.messages.clone())
                .inspect_err(|error| eprintln!("Could not read the music folder: {error}"))
                .ok()
        });
    }

    fn save(&self, saved: &Saved) -> Result<(), String> {
        let write = || {
            check_not_blocked(self.blocked.as_ref())?;
            write_atomic(&self.saved, &serde_json::to_vec_pretty(saved)?)
        };
        write().map_err(|error: AppError| error.to_string())
    }

    fn now_changed(&self, now: &Now, track: Option<&Track>) {
        self.music.change(|state| state.now = now.clone());
        let _ = self.app.emit(NOW_EVENT, now);
        keys::show(&self.app, &self.messages, now, track);
    }

    fn library_changed(&self, library: Library) {
        self.music.change(|state| state.library = library);
        let _ = self.app.emit(LIBRARY_EVENT, ());
    }

    fn millis(&self) -> u64 {
        crate::remote::now_millis()
    }
}

// None: a default track that is not downloaded yet.
fn path_of(tracks: &Path, id: &str, folder: Option<&str>) -> Option<PathBuf> {
    match file_of(id) {
        Some(relative) => Some(Path::new(folder.unwrap_or_default()).join(relative)),
        None => tracks::path_if_ready(tracks, id),
    }
}

#[tauri::command]
pub async fn music_state(music: State<'_, Music>) -> AppResult<MusicState> {
    Ok(music.state())
}

#[tauri::command]
pub async fn music_open(music: State<'_, Music>) -> AppResult<()> {
    music.send(Message::Open);
    Ok(())
}

#[tauri::command]
pub async fn music_play(music: State<'_, Music>, id: Option<String>) -> AppResult<()> {
    music.send(Message::Play(id));
    Ok(())
}

#[tauri::command]
pub async fn music_pause(music: State<'_, Music>) -> AppResult<()> {
    music.send(Message::Pause);
    Ok(())
}

#[tauri::command]
pub async fn music_next(music: State<'_, Music>) -> AppResult<()> {
    music.send(Message::Next);
    Ok(())
}

#[tauri::command]
pub async fn music_previous(music: State<'_, Music>) -> AppResult<()> {
    music.send(Message::Previous);
    Ok(())
}

#[tauri::command]
pub async fn music_seek(music: State<'_, Music>, seconds: f64) -> AppResult<()> {
    music.send(Message::Seek(seconds));
    Ok(())
}

#[tauri::command]
pub async fn music_volume_set(music: State<'_, Music>, volume: f32) -> AppResult<()> {
    music.send(Message::Volume(volume));
    Ok(())
}

#[tauri::command]
pub async fn music_shuffle_set(music: State<'_, Music>, on: bool) -> AppResult<()> {
    music.send(Message::Shuffle(on));
    Ok(())
}

#[tauri::command]
pub async fn music_order_set(music: State<'_, Music>, ids: Vec<String>) -> AppResult<()> {
    music.send(Message::Order(ids));
    Ok(())
}

#[tauri::command]
pub async fn music_order_reset(music: State<'_, Music>) -> AppResult<()> {
    music.send(Message::ResetOrder);
    Ok(())
}

#[tauri::command]
pub async fn music_track_set(music: State<'_, Music>, id: String, on: bool) -> AppResult<()> {
    music.send(Message::On(id, on));
    Ok(())
}

#[tauri::command]
pub async fn music_defaults_set(music: State<'_, Music>, on: bool) -> AppResult<()> {
    music.send(Message::DefaultsOn(on));
    Ok(())
}

#[tauri::command]
pub async fn music_folder_set(music: State<'_, Music>, folder: Option<String>) -> AppResult<()> {
    if folder
        .as_ref()
        .is_some_and(|folder| !Path::new(folder).is_absolute())
    {
        return Err(AppError::msg("Choose a folder on this computer."));
    }
    music.send(Message::Folder(folder));
    Ok(())
}

#[tauri::command]
pub async fn music_stop(music: State<'_, Music>) -> AppResult<()> {
    music.send(Message::Stop);
    Ok(())
}

#[tauri::command]
pub async fn music_cover(
    app: AppHandle,
    music: State<'_, Music>,
    id: String,
) -> AppResult<Option<String>> {
    let state = music.state();
    if !state.library.rows.iter().any(|row| row.track.id == id) {
        return Ok(None);
    }
    let tracks = data_dir(&app)?.join("music");
    blocking(move || {
        Ok(path_of(&tracks, &id, state.library.folder.as_deref())
            .and_then(|path| Helper::default().cover(&path)))
    })
    .await
}
