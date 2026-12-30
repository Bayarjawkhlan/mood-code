use std::cell::RefCell;
use std::sync::mpsc::Sender;
use std::time::Duration;

use souvlaki::{
    MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, MediaPosition, PlatformConfig,
};
use tauri::AppHandle;

use super::engine::{Message, Now, Status};
use super::playlist::Track;

// The library converts the length to a smaller number and panics when it does not fit.
const LONGEST: f64 = 1e9;

thread_local! {
    // Only touched on the main thread, which the system's media service needs.
    static CONTROLS: RefCell<Option<MediaControls>> = const { RefCell::new(None) };
}

pub fn show(app: &AppHandle, messages: &Sender<Message>, now: &Now, track: Option<&Track>) {
    let (now, track, messages) = (now.clone(), track.cloned(), messages.clone());
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        CONTROLS.with_borrow_mut(|controls| {
            if now.status == Status::Stopped {
                if let Some(mut controls) = controls.take() {
                    let _ = controls.set_playback(MediaPlayback::Stopped);
                }
                return;
            }
            if controls.is_none() {
                *controls = connect(&handle, messages);
            }
            if let Some(controls) = controls {
                publish(controls, &now, track.as_ref());
            }
        });
    });
}

fn publish(controls: &mut MediaControls, now: &Now, track: Option<&Track>) {
    if let Some(track) = track {
        let _ = controls.set_metadata(MediaMetadata {
            title: Some(&track.title),
            artist: track.artist.as_deref(),
            duration: track
                .seconds
                .filter(|seconds| *seconds < LONGEST)
                .and_then(|seconds| Duration::try_from_secs_f64(seconds).ok()),
            ..MediaMetadata::default()
        });
    }
    let progress = Duration::try_from_secs_f64(now.position)
        .ok()
        .map(MediaPosition);
    let _ = controls.set_playback(match now.status {
        Status::Playing => MediaPlayback::Playing { progress },
        _ => MediaPlayback::Paused { progress },
    });
}

fn connect(app: &AppHandle, messages: Sender<Message>) -> Option<MediaControls> {
    let mut controls = MediaControls::new(PlatformConfig {
        display_name: "Mood Code",
        dbus_name: "mood_code",
        hwnd: window_handle(app)?,
    })
    .ok()?;
    controls
        .attach(move |event| {
            if let Some(message) = message_of(event) {
                let _ = messages.send(message);
            }
        })
        .ok()?;
    Some(controls)
}

// The outer None means there is no window yet, and Windows can't connect without one.
#[cfg(target_os = "windows")]
fn window_handle(app: &AppHandle) -> Option<Option<*mut std::ffi::c_void>> {
    use tauri::Manager;
    Some(Some(app.get_webview_window("main")?.hwnd().ok()?.0))
}

#[cfg(not(target_os = "windows"))]
#[allow(clippy::unnecessary_wraps, reason = "Windows can have no window")]
const fn window_handle(_app: &AppHandle) -> Option<Option<*mut std::ffi::c_void>> {
    Some(None)
}

fn message_of(event: MediaControlEvent) -> Option<Message> {
    Some(match event {
        MediaControlEvent::Play => Message::Play(None),
        MediaControlEvent::Pause | MediaControlEvent::Stop => Message::Pause,
        MediaControlEvent::Toggle => Message::Toggle,
        MediaControlEvent::Next => Message::Next,
        MediaControlEvent::Previous => Message::Previous,
        MediaControlEvent::SetPosition(MediaPosition(to)) => Message::Seek(to.as_secs_f64()),
        _ => return None,
    })
}
