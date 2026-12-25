use serde::Serialize;
use tauri::{AppHandle, Runtime};

use crate::error::{AppError, AppResult, blocking};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PermissionStatus {
    Granted,
    NotGranted,
    // The OS has not asked yet, so Request shows its prompt.
    NotAsked,
    // Mood Code can't read this one honestly.
    Unknown,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Permission {
    pub id: &'static str,
    pub status: PermissionStatus,
    pub can_request: bool,
}

#[tauri::command]
pub async fn permissions_list() -> AppResult<Vec<Permission>> {
    blocking(|| Ok(os::list())).await
}

#[tauri::command]
pub async fn permission_request<R: Runtime>(app: AppHandle<R>, id: String) -> AppResult<()> {
    os::request(&app, &id).await
}

#[tauri::command]
pub async fn permission_open_settings<R: Runtime>(app: AppHandle<R>, id: String) -> AppResult<()> {
    os::open_settings(&app, &id).await
}

fn unknown_permission(id: &str) -> AppError {
    AppError::msg(format!("No permission is called {id}."))
}

pub async fn allow_microphone() -> bool {
    os::allow_microphone().await
}

#[cfg(target_os = "macos")]
mod os {
    use std::ffi::c_void;
    use std::path::Path;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    use block2::RcBlock;
    use objc2::runtime::Bool;
    use objc2_av_foundation::{
        AVAuthorizationStatus, AVCaptureDevice, AVMediaType, AVMediaTypeAudio, AVMediaTypeVideo,
    };
    use objc2_foundation::{NSDictionary, NSNumber, NSString};
    use tauri::{AppHandle, Runtime};
    use tauri_plugin_opener::OpenerExt;
    use tokio::process::Command;

    use super::{Permission, PermissionStatus, unknown_permission};
    use crate::error::{AppError, AppResult};

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXIsProcessTrustedWithOptions(options: *const c_void) -> bool;
    }

    static SCREEN_RESET: AtomicBool = AtomicBool::new(false);
    static ACCESSIBILITY_RESET: AtomicBool = AtomicBool::new(false);

    const ANSWER_TIMEOUT: Duration = Duration::from_secs(120);

    // Reading a protected folder is the only check, and it can show the prompt, so it runs only on Request.
    static FOLDERS: std::sync::Mutex<Option<PermissionStatus>> = std::sync::Mutex::new(None);
    const PROTECTED_FOLDERS: [&str; 3] = ["Documents", "Desktop", "Downloads"];

    fn request_folders() -> PermissionStatus {
        let Some(home) = crate::providers::accounts::home() else {
            return PermissionStatus::Unknown;
        };
        let denied = PROTECTED_FOLDERS.iter().any(|name| {
            matches!(std::fs::read_dir(home.join(name)), Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied)
        });
        let status = granted(!denied);
        if let Ok(mut slot) = FOLDERS.lock() {
            *slot = Some(status);
        }
        status
    }

    fn folders_status() -> PermissionStatus {
        FOLDERS
            .lock()
            .ok()
            .and_then(|slot| *slot)
            .unwrap_or(PermissionStatus::Unknown)
    }

    fn media_type(id: &str) -> Option<&'static AVMediaType> {
        // SAFETY: AVFoundation's media type constants are immutable statics set at load time.
        unsafe {
            match id {
                "microphone" => AVMediaTypeAudio,
                "camera" => AVMediaTypeVideo,
                _ => None,
            }
        }
    }

    fn media_status(id: &str) -> PermissionStatus {
        let Some(media) = media_type(id) else {
            return PermissionStatus::Unknown;
        };
        // SAFETY: only audio and video are passed; any other type throws.
        let status = unsafe { AVCaptureDevice::authorizationStatusForMediaType(media) };
        match status {
            AVAuthorizationStatus::Authorized => PermissionStatus::Granted,
            AVAuthorizationStatus::NotDetermined => PermissionStatus::NotAsked,
            _ => PermissionStatus::NotGranted,
        }
    }

    fn granted(is_granted: bool) -> PermissionStatus {
        if is_granted {
            PermissionStatus::Granted
        } else {
            PermissionStatus::NotGranted
        }
    }

    // Only a process with Full Disk Access may open this file. Newer macOS versions have no copy in the home folder.
    fn full_disk_access() -> PermissionStatus {
        match std::fs::File::open("/Library/Application Support/com.apple.TCC/TCC.db") {
            Ok(_) => PermissionStatus::Granted,
            Err(error) if error.kind() == std::io::ErrorKind::PermissionDenied => {
                PermissionStatus::NotGranted
            }
            Err(_) => PermissionStatus::Unknown,
        }
    }

    pub fn list() -> Vec<Permission> {
        let microphone = media_status("microphone");
        let camera = media_status("camera");
        // SAFETY: plain C calls with no arguments.
        let (screen, accessibility) =
            unsafe { (CGPreflightScreenCaptureAccess(), AXIsProcessTrusted()) };
        vec![
            Permission {
                id: "microphone",
                status: microphone,
                can_request: microphone == PermissionStatus::NotAsked,
            },
            Permission {
                id: "camera",
                status: camera,
                can_request: camera == PermissionStatus::NotAsked,
            },
            Permission {
                id: "screenRecording",
                status: granted(screen),
                can_request: !screen,
            },
            Permission {
                id: "accessibility",
                status: granted(accessibility),
                can_request: !accessibility,
            },
            Permission {
                id: "filesAndFolders",
                status: folders_status(),
                can_request: folders_status() != PermissionStatus::Granted,
            },
            Permission {
                id: "fullDiskAccess",
                status: full_disk_access(),
                can_request: false,
            },
            Permission {
                id: "automation",
                status: PermissionStatus::Unknown,
                can_request: false,
            },
            Permission {
                id: "localNetwork",
                status: PermissionStatus::Unknown,
                can_request: false,
            },
        ]
    }

    async fn request_media(id: &str) -> AppResult<()> {
        let media = media_type(id).ok_or_else(|| unknown_permission(id))?;
        let (sender, receiver) = tokio::sync::oneshot::channel();
        let sender = std::sync::Mutex::new(Some(sender));
        // Scoped so the block, which is not Send, is gone before the await.
        {
            let handler = RcBlock::new(move |_granted: Bool| {
                if let Some(sender) = sender.lock().ok().and_then(|mut slot| slot.take()) {
                    let _ = sender.send(());
                }
            });
            // SAFETY: only audio and video reach here, and the block outlives the call.
            unsafe {
                AVCaptureDevice::requestAccessForMediaType_completionHandler(media, &handler)
            };
        }
        let _ = tokio::time::timeout(ANSWER_TIMEOUT, receiver).await;
        Ok(())
    }

    pub async fn allow_microphone() -> bool {
        if media_status("microphone") == PermissionStatus::NotAsked {
            let _ = request_media("microphone").await;
        }
        media_status("microphone") == PermissionStatus::Granted
    }

    fn is_bundled(executable: &Path) -> bool {
        executable.ancestors().any(|folder| {
            folder
                .extension()
                .is_some_and(|extension| extension == "app")
        })
    }

    // A grant given to a build with another signature keeps its switch on in System Settings but never applies,
    // and macOS won't ask again until that record is gone.
    async fn forget_stale_grant(identifier: &str, service: &str, was_reset: &AtomicBool) {
        // Without a bundle the grant belongs to the terminal that started the app, not to this identifier.
        if !std::env::current_exe().is_ok_and(|executable| is_bundled(&executable)) {
            return;
        }
        // Once per run: a grant given after that applies only from the next start, and a second reset would remove it.
        if was_reset.swap(true, Ordering::Relaxed) {
            return;
        }
        let output = Command::new("/usr/bin/tccutil")
            .args(["reset", service, identifier])
            .output()
            .await;
        match output {
            Ok(output) if output.status.success() => {}
            Ok(output) => eprintln!(
                "Could not reset {service}: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ),
            Err(error) => eprintln!("Could not reset {service}: {error}"),
        }
    }

    pub async fn request<R: Runtime>(app: &AppHandle<R>, id: &str) -> AppResult<()> {
        let identifier = &app.config().identifier;
        match id {
            "microphone" | "camera" => request_media(id).await,
            "screenRecording" => {
                // SAFETY: plain C call with no arguments.
                if unsafe { CGPreflightScreenCaptureAccess() } {
                    return Ok(());
                }
                forget_stale_grant(identifier, "ScreenCapture", &SCREEN_RESET).await;
                // SAFETY: plain C call; macOS prompts once, later calls only list the app in Settings.
                unsafe { CGRequestScreenCaptureAccess() };
                Ok(())
            }
            "filesAndFolders" => {
                crate::error::blocking(|| Ok(request_folders())).await?;
                Ok(())
            }
            "accessibility" => {
                // SAFETY: plain C call with no arguments.
                if unsafe { AXIsProcessTrusted() } {
                    return Ok(());
                }
                forget_stale_grant(identifier, "Accessibility", &ACCESSIBILITY_RESET).await;
                let key = NSString::from_str("AXTrustedCheckOptionPrompt");
                let options = NSDictionary::from_slices(&[&*key], &[&*NSNumber::new_bool(true)]);
                let pointer = std::ptr::from_ref(&*options).cast::<c_void>();
                // SAFETY: NSDictionary is toll-free bridged to the CFDictionary this call expects.
                unsafe { AXIsProcessTrustedWithOptions(pointer) };
                Ok(())
            }
            _ => Err(AppError::msg(
                "This permission can only be granted in System Settings.",
            )),
        }
    }

    fn pane(id: &str) -> Option<&'static str> {
        Some(match id {
            "microphone" => "Privacy_Microphone",
            "camera" => "Privacy_Camera",
            "screenRecording" => "Privacy_ScreenCapture",
            "accessibility" => "Privacy_Accessibility",
            "filesAndFolders" => "Privacy_FilesAndFolders",
            "fullDiskAccess" => "Privacy_AllFiles",
            "automation" => "Privacy_Automation",
            "localNetwork" => "Privacy_LocalNetwork",
            _ => return None,
        })
    }

    pub async fn open_settings<R: Runtime>(app: &AppHandle<R>, id: &str) -> AppResult<()> {
        let pane = pane(id).ok_or_else(|| unknown_permission(id))?;
        let url = format!("x-apple.systempreferences:com.apple.preference.security?{pane}");
        app.opener()
            .open_url(url, None::<&str>)
            .map_err(|error| AppError::msg(error.to_string()))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn every_listed_permission_has_a_settings_pane() {
            for permission in list() {
                assert!(pane(permission.id).is_some(), "{}", permission.id);
            }
        }

        #[test]
        fn only_an_app_bundle_may_reset_its_grants() {
            assert!(is_bundled(Path::new(
                "/Applications/Mood Code.app/Contents/MacOS/mood-code"
            )));
            assert!(!is_bundled(Path::new(
                "/repo/apps/desktop/src-tauri/target/debug/mood-code"
            )));
        }
    }
}

#[cfg(target_os = "windows")]
mod os {
    use std::process::Command;

    use tauri::{AppHandle, Runtime};
    use tauri_plugin_opener::OpenerExt;

    use super::{Permission, PermissionStatus, unknown_permission};
    use crate::error::{AppError, AppResult};

    const CONSENT_STORE: &str =
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore";
    const DEV_MODE_KEY: &str = r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock";

    fn reg_value(key: &str, name: &str) -> Option<String> {
        let output = Command::new("reg")
            .args(["query", key, "/v", name])
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        super::last_word_of_line(&String::from_utf8_lossy(&output.stdout), name)
    }

    fn consent(capability: &str) -> PermissionStatus {
        match reg_value(&format!(r"{CONSENT_STORE}\{capability}"), "Value").as_deref() {
            Some("Allow") => PermissionStatus::Granted,
            Some("Deny") => PermissionStatus::NotGranted,
            _ => PermissionStatus::Unknown,
        }
    }

    fn developer_mode() -> PermissionStatus {
        match reg_value(DEV_MODE_KEY, "AllowDevelopmentWithoutDevLicense").as_deref() {
            Some("0x1") => PermissionStatus::Granted,
            _ => PermissionStatus::NotGranted,
        }
    }

    pub fn list() -> Vec<Permission> {
        vec![
            Permission {
                id: "microphone",
                status: consent("microphone"),
                can_request: false,
            },
            Permission {
                id: "camera",
                status: consent("webcam"),
                can_request: false,
            },
            Permission {
                id: "firewall",
                status: PermissionStatus::Unknown,
                can_request: false,
            },
            Permission {
                id: "developerMode",
                status: developer_mode(),
                can_request: false,
            },
        ]
    }

    // Opening the microphone asks, and fails when the answer is no.
    pub async fn allow_microphone() -> bool {
        true
    }

    pub async fn request<R: Runtime>(_app: &AppHandle<R>, _id: &str) -> AppResult<()> {
        Err(AppError::msg(
            "This permission can only be granted in Windows Settings.",
        ))
    }

    pub async fn open_settings<R: Runtime>(app: &AppHandle<R>, id: &str) -> AppResult<()> {
        let url = match id {
            "microphone" => "ms-settings:privacy-microphone",
            "camera" => "ms-settings:privacy-webcam",
            "developerMode" => "ms-settings:developers",
            "firewall" => "windowsdefender://network",
            _ => return Err(unknown_permission(id)),
        };
        app.opener()
            .open_url(url, None::<&str>)
            .map_err(|error| AppError::msg(error.to_string()))
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod os {
    use std::path::Path;
    use std::process::Command;

    use tauri::{AppHandle, Runtime};

    use super::{Permission, PermissionStatus, unknown_permission};
    use crate::error::{AppError, AppResult};

    fn pipewire() -> PermissionStatus {
        let runtime = std::env::var_os("XDG_RUNTIME_DIR");
        match runtime {
            Some(dir) if Path::new(&dir).join("pipewire-0").exists() => PermissionStatus::Granted,
            _ => PermissionStatus::Unknown,
        }
    }

    // The emulator needs /dev/kvm, which the `kvm` group may open.
    fn kvm() -> PermissionStatus {
        if !Path::new("/dev/kvm").exists() {
            return PermissionStatus::Unknown;
        }
        match std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open("/dev/kvm")
        {
            Ok(_) => PermissionStatus::Granted,
            Err(_) => PermissionStatus::NotGranted,
        }
    }

    pub fn list() -> Vec<Permission> {
        vec![
            Permission {
                id: "microphone",
                status: pipewire(),
                can_request: false,
            },
            Permission {
                id: "screenCapture",
                status: PermissionStatus::Unknown,
                can_request: false,
            },
            Permission {
                id: "kvm",
                status: kvm(),
                can_request: false,
            },
            Permission {
                id: "firewall",
                status: PermissionStatus::Unknown,
                can_request: false,
            },
        ]
    }

    // Opening the microphone asks, and fails when the answer is no.
    pub async fn allow_microphone() -> bool {
        true
    }

    pub async fn request<R: Runtime>(_app: &AppHandle<R>, _id: &str) -> AppResult<()> {
        Err(AppError::msg(
            "This permission can only be granted in your system settings.",
        ))
    }

    // Desktops differ, so each known settings app is tried in turn.
    fn candidates(id: &str) -> Option<&'static [&'static [&'static str]]> {
        Some(match id {
            "microphone" => &[
                &["gnome-control-center", "sound"],
                &["systemsettings", "kcm_pulseaudio"],
                &["pavucontrol"],
            ],
            "screenCapture" => &[
                &["gnome-control-center", "privacy"],
                &["systemsettings", "kcm_screenlocker"],
            ],
            "firewall" => &[
                &["gufw"],
                &["firewall-config"],
                &["gnome-control-center", "network"],
            ],
            "kvm" => &[
                &["gnome-control-center", "system"],
                &["systemsettings", "kcm_users"],
            ],
            _ => return None,
        })
    }

    pub async fn open_settings<R: Runtime>(_app: &AppHandle<R>, id: &str) -> AppResult<()> {
        let candidates = candidates(id).ok_or_else(|| unknown_permission(id))?;
        for command in candidates {
            let Some((program, args)) = command.split_first() else {
                continue;
            };
            if Command::new(program).args(args).spawn().is_ok() {
                return Ok(());
            }
        }
        Err(AppError::msg(
            "No settings app was found. Change this in your desktop's settings.",
        ))
    }
}

#[cfg(any(test, target_os = "windows"))]
fn last_word_of_line(text: &str, name: &str) -> Option<String> {
    text.lines()
        .find(|line| line.split_whitespace().next() == Some(name))
        .and_then(|line| line.split_whitespace().last())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_value_from_reg_query_output() {
        let output = "\r\nHKEY_CURRENT_USER\\Software\\x\\microphone\r\n    Value    REG_SZ    Allow\r\n\r\n";
        assert_eq!(last_word_of_line(output, "Value").as_deref(), Some("Allow"));
        assert_eq!(last_word_of_line(output, "Other"), None);
    }
}
