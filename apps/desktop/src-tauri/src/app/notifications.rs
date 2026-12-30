use serde::Serialize;
use tauri::{AppHandle, Runtime};
use tauri_plugin_opener::OpenerExt;

use crate::error::{AppError, AppResult};

// Made by `scripts/sounds/generate.ts`; ids match NOTIFICATION_SOUNDS in src/features/notifications/constants.ts.
const SOUNDS: [(&str, &[u8]); 7] = [
    ("chime", include_bytes!("../../sounds/chime.wav")),
    ("ding", include_bytes!("../../sounds/ding.wav")),
    ("pop", include_bytes!("../../sounds/pop.wav")),
    ("marimba", include_bytes!("../../sounds/marimba.wav")),
    ("pulse", include_bytes!("../../sounds/pulse.wav")),
    ("glass", include_bytes!("../../sounds/glass.wav")),
    ("soft", include_bytes!("../../sounds/soft.wav")),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(
    not(target_os = "macos"),
    allow(dead_code, reason = "only macOS can ask; elsewhere it stays unknown")
)]
pub enum NotificationPermission {
    Granted,
    Denied,
    // Not asked yet, or not knowable: a development build runs outside an app bundle.
    Unknown,
}

fn sound_bytes(id: &str) -> Option<&'static [u8]> {
    SOUNDS
        .iter()
        .find(|(name, _)| *name == id)
        .map(|(_, bytes)| *bytes)
}

#[tauri::command]
pub fn notification_sound_play<R: Runtime>(
    app: AppHandle<R>,
    sound: String,
    volume: f32,
) -> AppResult<()> {
    let bytes = sound_bytes(&sound).ok_or_else(|| AppError::msg(format!("No sound {sound}")))?;
    let volume = volume.clamp(0.0, 1.0);
    #[cfg(target_os = "macos")]
    if volume > 0.0 {
        tauri::Manager::state::<crate::music::Music>(&app).duck(length(bytes));
    }
    app.run_on_main_thread(move || play(bytes, volume))?;
    Ok(())
}

// From the byte rate in the WAV header.
#[cfg(target_os = "macos")]
fn length(wav: &[u8]) -> std::time::Duration {
    let rate = wav
        .get(28..32)
        .and_then(|bytes| bytes.try_into().ok())
        .map_or(0, u32::from_le_bytes);
    std::time::Duration::from_millis(wav.len() as u64 * 1000 / u64::from(rate.max(1)))
}

#[cfg(target_os = "macos")]
fn play(bytes: &'static [u8], volume: f32) {
    use std::cell::RefCell;

    use objc2::AllocAnyThread;
    use objc2::rc::Retained;
    use objc2_app_kit::NSSound;
    use objc2_foundation::NSData;

    thread_local! {
        // A sound stops when its last reference goes, so the latest one is kept until the next replaces it.
        static PLAYING: RefCell<Option<Retained<NSSound>>> = const { RefCell::new(None) };
    }

    let data = NSData::with_bytes(bytes);
    let Some(sound) = NSSound::initWithData(NSSound::alloc(), &data) else {
        return;
    };
    sound.setVolume(volume);
    sound.play();
    PLAYING.with(|playing| playing.replace(Some(sound)));
}

#[cfg(not(target_os = "macos"))]
fn play(_bytes: &'static [u8], _volume: f32) {}

#[tauri::command]
pub async fn notification_permission() -> NotificationPermission {
    permission().await
}

#[cfg(target_os = "macos")]
async fn permission() -> NotificationPermission {
    use std::time::Duration;

    use block2::RcBlock;
    use objc2_user_notifications::{
        UNAuthorizationStatus, UNNotificationSettings, UNUserNotificationCenter,
    };

    // UNUserNotificationCenter throws outside an app bundle, which would abort `tauri dev`.
    let is_bundled = std::env::current_exe()
        .is_ok_and(|path| path.to_string_lossy().contains(".app/Contents/MacOS/"));
    if !is_bundled {
        return NotificationPermission::Unknown;
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let sender = std::sync::Mutex::new(Some(sender));
    // Scoped so the block and the center, which are not Send, are gone before the await.
    {
        let handler = RcBlock::new(move |settings: std::ptr::NonNull<UNNotificationSettings>| {
            // SAFETY: the completion handler receives a valid settings object for the duration of the call.
            let status = unsafe { settings.as_ref() }.authorizationStatus();
            let permission = match status {
                UNAuthorizationStatus::Denied => NotificationPermission::Denied,
                UNAuthorizationStatus::NotDetermined => NotificationPermission::Unknown,
                _ => NotificationPermission::Granted,
            };
            if let Some(sender) = sender.lock().ok().and_then(|mut slot| slot.take()) {
                let _ = sender.send(permission);
            }
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .getNotificationSettingsWithCompletionHandler(&handler);
    }
    tokio::time::timeout(Duration::from_secs(2), receiver)
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or(NotificationPermission::Unknown)
}

#[cfg(not(target_os = "macos"))]
async fn permission() -> NotificationPermission {
    NotificationPermission::Unknown
}

#[tauri::command]
pub fn notification_settings_open<R: Runtime>(app: AppHandle<R>) -> AppResult<()> {
    let url = settings_url(&app.config().identifier);
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| AppError::msg(error.to_string()))
}

fn settings_url(identifier: &str) -> String {
    format!("x-apple.systempreferences:com.apple.Notifications-Settings.extension?id={identifier}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_sound_is_a_wav() {
        for (id, bytes) in SOUNDS {
            assert_eq!(&bytes[..4], b"RIFF", "{id}");
            assert_eq!(&bytes[8..12], b"WAVE", "{id}");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_length_of_a_sound_is_known() {
        for (id, bytes) in SOUNDS {
            let length = length(bytes).as_millis();
            assert!((50..5_000).contains(&length), "{id}: {length}");
        }
    }

    #[test]
    fn unknown_sound_is_none() {
        assert!(sound_bytes("chime").is_some());
        assert!(sound_bytes("../../etc/passwd").is_none());
    }
}
