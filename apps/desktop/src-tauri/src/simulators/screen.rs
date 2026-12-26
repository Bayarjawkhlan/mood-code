use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::time::Duration;

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;

use super::{
    DeviceKind, DeviceState, PROBE_TIMEOUT, Platform, SimDevice, Tools, all_devices, ios_ready,
    run, running_avds, stdout_of, succeeded,
};
use crate::error::{AppError, AppResult, blocking};

const CAPTURE_TIMEOUT: Duration = Duration::from_secs(10);
const JPEG_QUALITY: u8 = 60;
// Of a Mac process in use; an app that just left the screen has 31 and a suspended one 4.
const FRONT_PRIORITY: u32 = 46;
const PNG_START: &[u8] = b"\x89PNG\r\n\x1a\n";

pub struct Picture {
    pub jpeg: Vec<u8>,
    pub width: u32,
    pub height: u32,
    pub full: (u32, u32),
}

// One booted device, found by its exact id in the list made just before.
pub struct Screen {
    tools: Tools,
    device: SimDevice,
    // The id simctl or adb knows it by.
    address: String,
    // Pixels per screen point: agent-device taps in points on iOS and in pixels on Android.
    scale: f64,
    dir: tempfile::TempDir,
}

pub enum OpenError {
    NotFound,
    NotBooted(String),
    Failed(AppError),
}

impl From<AppError> for OpenError {
    fn from(error: AppError) -> Self {
        Self::Failed(error)
    }
}

impl Screen {
    pub async fn open(id: &str) -> Result<Self, OpenError> {
        Self::open_with(Tools::system(), id).await
    }

    #[cfg(all(test, target_os = "macos"))]
    pub async fn open_in(dir: &std::path::Path, id: &str) -> Result<Self, OpenError> {
        Self::open_with(Tools::in_dir(dir), id).await
    }

    pub(super) async fn open_with(tools: Tools, id: &str) -> Result<Self, OpenError> {
        let device = all_devices(&tools, None)
            .await?
            .into_iter()
            .find(|device| device.id == id)
            .ok_or(OpenError::NotFound)?;
        if device.state != DeviceState::Booted {
            return Err(OpenError::NotBooted(device.name));
        }
        let (address, scale) = match device.platform {
            Platform::Ios => (device.id.clone(), ios_scale(&tools, &device).await?),
            Platform::Android => (serial_of(&tools, &device.id).await?, 1.0),
        };
        let dir = blocking(|| {
            Ok(tempfile::Builder::new()
                .prefix("mood-code-screen-")
                .tempdir()?)
        })
        .await?;
        Ok(Self {
            tools,
            device,
            address,
            scale,
            dir,
        })
    }

    pub fn id(&self) -> &str {
        &self.device.id
    }

    pub fn name(&self) -> &str {
        &self.device.name
    }

    pub fn platform(&self) -> Platform {
        self.device.platform
    }

    pub fn address(&self) -> &str {
        &self.address
    }

    pub fn takes_input(&self) -> bool {
        self.device.takes_input
    }

    pub fn folder(&self) -> PathBuf {
        self.dir.path().to_path_buf()
    }

    pub async fn is_booted(&self) -> AppResult<bool> {
        let devices = all_devices(&self.tools, Some(self.device.platform)).await?;
        Ok(devices
            .iter()
            .any(|device| device.id == self.device.id && device.state == DeviceState::Booted))
    }

    // Null on the home screen, and always on Android, where a tap goes to whatever is in front.
    pub async fn front_app(&self) -> AppResult<Option<String>> {
        if self.device.platform == Platform::Android {
            return Ok(None);
        }
        let xcrun = ios_ready(&self.tools).await?;
        let args = ["simctl", "spawn", &self.address, "launchctl", "list"];
        let listed = run(&xcrun, &args, PROBE_TIMEOUT).await?;
        let listed = succeeded(listed, "Could not see which app is open")?;
        let apps = running_apps(&stdout_of(&listed));
        if apps.is_empty() {
            return Ok(None);
        }
        let pids: Vec<&str> = apps.iter().map(|(pid, _)| pid.as_str()).collect();
        let args = ["-o", "pid=,pri=", "-p", &pids.join(",")];
        let priorities = run(Path::new("/bin/ps"), &args, PROBE_TIMEOUT).await?;
        Ok(front_of(&apps, &stdout_of(&priorities)))
    }

    pub async fn capture(&self) -> AppResult<Vec<u8>> {
        match self.device.platform {
            Platform::Ios => {
                let xcrun = ios_ready(&self.tools).await?;
                let file = self.dir.path().join("screen.jpeg");
                let path = file.to_string_lossy();
                let args = [
                    "simctl",
                    "io",
                    &self.address,
                    "screenshot",
                    "--type=jpeg",
                    &path,
                ];
                let taken = run(&xcrun, &args, CAPTURE_TIMEOUT).await;
                let bytes = tokio::fs::read(&file).await;
                let _ = tokio::fs::remove_file(&file).await;
                succeeded(taken?, "Could not capture the simulator's screen")?;
                Ok(bytes?)
            }
            Platform::Android => {
                let adb = adb(&self.tools)?;
                let args = ["-s", &self.address, "exec-out", "screencap", "-p"];
                let taken = run(&adb, &args, CAPTURE_TIMEOUT).await?;
                let mut bytes = succeeded(taken, "Could not capture the emulator's screen")?.stdout;
                // screencap prints a warning before the picture when the emulator has several displays.
                let start = bytes
                    .windows(PNG_START.len())
                    .position(|window| window == PNG_START)
                    .ok_or_else(|| AppError::msg("The emulator sent no picture."))?;
                Ok(bytes.split_off(start))
            }
        }
    }

    // A place in the picture as a fraction of it, on a screen whose picture is `full` pixels.
    pub fn point(&self, full: (u32, u32), x: f64, y: f64) -> (f64, f64) {
        let place = |fraction: f64, pixels: u32| {
            let length = f64::from(pixels) / self.scale;
            (fraction * length)
                .round()
                .clamp(0.0, (length - 1.0).max(0.0))
        };
        (place(x, full.0), place(y, full.1))
    }
}

fn adb(tools: &Tools) -> AppResult<PathBuf> {
    tools
        .adb
        .clone()
        .ok_or_else(|| AppError::msg("adb was not found, so Mood Code cannot see the emulator."))
}

async fn serial_of(tools: &Tools, name: &str) -> AppResult<String> {
    running_avds(&adb(tools)?)
        .await
        .remove(name)
        .map(|(serial, _)| serial)
        .ok_or_else(|| AppError::msg("The emulator is not running."))
}

// Parts of iOS and of the engine that run like apps but are never the app on the screen.
fn is_part(app: &str) -> bool {
    app.starts_with("com.callstack.agentdevice.")
        || app.strip_prefix("com.apple.").is_some_and(|name| {
            name == "Spotlight" || name.contains("Service") || name.contains("Renderer")
        })
}

fn running_apps(listing: &str) -> Vec<(String, String)> {
    listing
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let pid = fields.next()?;
            let app = fields.nth(1)?.strip_prefix("UIKitApplication:")?;
            let app = app.split('[').next().unwrap_or(app);
            let is_app = pid.parse::<u32>().is_ok() && !app.starts_with('-') && !is_part(app);
            is_app.then(|| (pid.to_owned(), app.to_owned()))
        })
        .collect()
}

// simctl does not say which app is in front. iOS runs that one at the priority of the app in use, and the others lower.
fn front_of(apps: &[(String, String)], priorities: &str) -> Option<String> {
    let front = priorities.lines().find_map(|line| {
        let (pid, priority) = line.trim().split_once(char::is_whitespace)?;
        (priority.trim().parse::<u32>().ok()? >= FRONT_PRIORITY).then_some(pid)
    })?;
    apps.iter()
        .find(|(pid, _)| pid == front)
        .map(|(_, app)| app.clone())
}

async fn ios_scale(tools: &Tools, device: &SimDevice) -> AppResult<f64> {
    let xcrun = ios_ready(tools).await?;
    let args = ["simctl", "getenv", &device.id, "SIMULATOR_MAINSCREEN_SCALE"];
    let result = run(&xcrun, &args, PROBE_TIMEOUT).await?;
    let usual = if device.kind == DeviceKind::Tablet {
        2.0
    } else {
        3.0
    };
    Ok(stdout_of(&result)
        .trim()
        .parse()
        .ok()
        .filter(|scale| (1.0..=4.0).contains(scale))
        .unwrap_or(usual))
}

pub fn shrink(bytes: &[u8], max_side: u32) -> AppResult<Picture> {
    let unreadable =
        |error: image::ImageError| AppError::msg(format!("The picture cannot be read: {error}"));
    let shot = image::load_from_memory(bytes)
        .map_err(unreadable)?
        .into_rgb8();
    let full = shot.dimensions();
    let longest = full.0.max(full.1);
    let small = if longest > max_side {
        let side = |pixels: u32| {
            let scaled = u64::from(pixels) * u64::from(max_side) / u64::from(longest);
            u32::try_from(scaled).unwrap_or(max_side).max(1)
        };
        image::imageops::resize(&shot, side(full.0), side(full.1), FilterType::Triangle)
    } else {
        shot
    };
    let mut jpeg = Cursor::new(Vec::new());
    JpegEncoder::new_with_quality(&mut jpeg, JPEG_QUALITY)
        .encode_image(&small)
        .map_err(unreadable)?;
    Ok(Picture {
        jpeg: jpeg.into_inner(),
        width: small.width(),
        height: small.height(),
        full,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    #[cfg(target_os = "macos")]
    use crate::simulators::tests::{Fake, script};

    pub(crate) fn jpeg(width: u32, height: u32, shade: u8) -> Vec<u8> {
        let picture = image::RgbImage::from_pixel(width, height, image::Rgb([shade, 0, 0]));
        let mut bytes = Cursor::new(Vec::new());
        JpegEncoder::new(&mut bytes).encode_image(&picture).unwrap();
        bytes.into_inner()
    }

    #[test]
    fn a_picture_shrinks_to_its_longer_side() {
        let picture = shrink(&jpeg(1206, 2622, 9), 1100).unwrap();
        assert_eq!((picture.width, picture.height), (505, 1100));
        assert_eq!(picture.full, (1206, 2622));
        assert!(picture.jpeg.starts_with(&[0xff, 0xd8]));
        let small = shrink(&jpeg(300, 200, 9), 1100).unwrap();
        assert_eq!((small.width, small.height), (300, 200));
        assert!(shrink(b"not a picture", 1100).is_err());
    }

    #[test]
    fn the_app_in_front_is_the_one_in_use() {
        let listing = "PID\tStatus\tLabel\n\
            11\t0\tUIKitApplication:com.apple.mobilesafari[c5d6][rb-legacy]\n\
            12\t0\tUIKitApplication:com.example.shop[aa][rb-legacy]\n\
            -\t0\tUIKitApplication:com.example.ended[bb][rb-legacy]\n\
            13\t0\tUIKitApplication:com.callstack.agentdevice.runner[1206][rb-legacy]\n\
            14\t0\tUIKitApplication:com.apple.chrono.WidgetRenderer-Default[25][rb-legacy]\n\
            15\t0\tcom.apple.backboardd\n";
        let apps = running_apps(listing);
        let names: Vec<&str> = apps.iter().map(|(_, app)| app.as_str()).collect();
        assert_eq!(names, ["com.apple.mobilesafari", "com.example.shop"]);
        let front = front_of(&apps, "   11   4\n   12  47\n");
        assert_eq!(front.as_deref(), Some("com.example.shop"));
        assert_eq!(front_of(&apps, "   11  31\n   12   4\n"), None);
        assert_eq!(front_of(&apps, ""), None);
    }

    #[cfg(target_os = "macos")]
    const BOOTED: &str = "A770ED4C-C8F1-4C90-85A2-E81A4411C855";

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn only_a_booted_device_from_the_list_opens() {
        let fake = Fake::new();
        let open = |id: &'static str| {
            let tools = Tools::in_dir(fake.dir.path());
            async move { Screen::open_with(tools, id).await }
        };
        assert!(matches!(open("--help").await, Err(OpenError::NotFound)));
        assert!(matches!(
            open("iPad Pro 11-inch (M4)").await,
            Err(OpenError::NotFound)
        ));
        assert!(matches!(
            open("BB7C1390-F198-474D-9C57-74103155A507").await,
            Err(OpenError::NotBooted(name)) if name == "iPhone 16 Pro"
        ));
        let Ok(screen) = open(BOOTED).await else {
            panic!("a booted device did not open");
        };
        assert!(screen.takes_input());
        // A tablet without a reported scale has two pixels a point.
        assert_eq!(screen.point((2000, 1000), 0.5, 0.5), (500.0, 250.0));
        assert_eq!(screen.point((2000, 1000), 1.0, 0.0), (999.0, 0.0));
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    async fn a_capture_leaves_no_file_behind() {
        let fake = Fake::new();
        let Ok(screen) = Screen::open_with(Tools::in_dir(fake.dir.path()), BOOTED).await else {
            panic!("a booted device did not open");
        };
        let shot = fake.dir.path().join("shot.jpg");
        std::fs::write(&shot, jpeg(20, 40, 1)).unwrap();
        script(
            fake.dir.path(),
            "xcrun",
            &format!(
                r#"[ "$2 $4 $5" = "io screenshot --type=jpeg" ] && cp '{}' "$6""#,
                shot.display()
            ),
        );
        let bytes = screen.capture().await.unwrap();
        assert_eq!(bytes, std::fs::read(&shot).unwrap());
        assert_eq!(std::fs::read_dir(screen.folder()).unwrap().count(), 0);
        let folder = screen.folder();
        drop(screen);
        assert!(!folder.exists());
    }
}
