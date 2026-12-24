use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use tauri::AppHandle;

use crate::app::store::data_dir;
use crate::error::{AppError, AppResult, blocking};
use crate::workspace::fs::write_atomic;

const MAX_ICON_BYTES: u64 = 512 * 1024;
const MAX_STORE_ID_LEN: usize = 64;
const PROJECT_ICONS_DIR: &str = "project-icons";

const ICON_EXTENSIONS: &[&str] = &["svg", "png", "ico", "jpg", "jpeg", "webp"];

struct ScanBudget {
    max_depth: usize,
    max_entries: usize,
    time: Duration,
}

const SCAN_BUDGET: ScanBudget = ScanBudget {
    max_depth: 6,
    max_entries: 20_000,
    time: Duration::from_millis(400),
};

const SKIPPED_DIRS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "out",
    "coverage",
    "vendor",
    "pods",
    "deriveddata",
    "__pycache__",
    "venv",
    "test",
    "tests",
    "__tests__",
    "fixtures",
    "__fixtures__",
    "e2e",
    "examples",
];

// Folders an app's own icon usually sits in; an `icons` folder inside one counts as the folder itself.
const PREFERRED_DIRS: &[&str] = &[
    "",
    "public",
    "static",
    "assets",
    "src/assets",
    "app",
    "src/app",
    "resources",
    "src/main/resources/static",
    "src-tauri",
];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundIcon {
    path: String,
    data_url: String,
}

fn relative_string(path: &Path) -> String {
    path.components()
        .map(|part| part.as_os_str().to_string_lossy())
        .collect::<Vec<_>>()
        .join("/")
}

fn is_skipped_dir(name: &str) -> bool {
    name.starts_with('.') || SKIPPED_DIRS.contains(&name.to_ascii_lowercase().as_str())
}

fn strip_size_suffix(name: &str) -> &str {
    let name = name.strip_suffix("square").unwrap_or(name);
    let run = name
        .bytes()
        .rev()
        .take_while(|byte| byte.is_ascii_digit() || *byte == b'x' || *byte == b'@')
        .count();
    let has_digit = name[name.len() - run..]
        .bytes()
        .any(|byte| byte.is_ascii_digit());
    let name = if has_digit {
        &name[..name.len() - run]
    } else {
        name
    };
    name.strip_suffix(['-', '_']).unwrap_or(name)
}

fn icon_base(stem: &str) -> String {
    let mut base = stem.to_ascii_lowercase();
    loop {
        let stripped = strip_size_suffix(&base);
        if stripped.len() == base.len() {
            return base;
        }
        base = stripped.to_string();
    }
}

fn name_score(folder: &str, stem: &str, extension: &str) -> Option<i32> {
    let folder = folder.to_ascii_lowercase();
    if folder.ends_with(".appiconset") {
        return (extension == "png").then_some(60);
    }
    if folder.starts_with("mipmap") {
        return (stem == "ic_launcher").then_some(60);
    }
    match icon_base(stem).as_str() {
        "favicon" => Some(100),
        "icon" | "app-icon" | "app_icon" | "appicon" | "apple-touch-icon" | "android-chrome" => {
            Some(90)
        }
        "logo" | "logo-icon" | "logo_icon" | "logomark" | "logo-mark" => Some(70),
        "" if folder == "icons" => Some(60),
        _ => None,
    }
}

fn location_score(parent: &str) -> i32 {
    let base = if parent == "icons" {
        ""
    } else {
        parent.strip_suffix("/icons").unwrap_or(parent)
    };
    if PREFERRED_DIRS.contains(&base) {
        20
    } else {
        0
    }
}

fn png_size(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.get(..8)? != b"\x89PNG\r\n\x1a\n" || bytes.get(12..16)? != b"IHDR" {
        return None;
    }
    let width = u32::from_be_bytes(bytes.get(16..20)?.try_into().ok()?);
    let height = u32::from_be_bytes(bytes.get(20..24)?.try_into().ok()?);
    Some((width, height))
}

fn ico_size(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.get(..4)? != [0, 0, 1, 0] {
        return None;
    }
    let count = usize::from(u16::from_le_bytes([*bytes.get(4)?, *bytes.get(5)?]));
    // A 0 in the directory means 256 px, the largest an ICO entry can declare.
    let side = |byte: u8| if byte == 0 { 256 } else { u32::from(byte) };
    (0..count)
        .filter_map(|index| bytes.get(6 + index * 16..6 + index * 16 + 2))
        .map(|entry| (side(entry[0]), side(entry[1])))
        .max_by_key(|(width, height)| width * height)
}

fn shape_score(bytes: &[u8], extension: &str) -> Option<i32> {
    if extension == "svg" {
        let is_svg = bytes
            .windows(4)
            .any(|window| window.eq_ignore_ascii_case(b"<svg"));
        return is_svg.then_some(30);
    }
    let Some((width, height)) = png_size(bytes).or_else(|| ico_size(bytes)) else {
        return Some(10);
    };
    let (small, large) = (u64::from(width.min(height)), u64::from(width.max(height)));
    if small == 0 || large > small * 2 {
        return None;
    }
    if large * 100 > small * 115 {
        return Some(-100);
    }
    if small < 64 {
        return Some(5);
    }
    Some(30 + small.min(512) as i32 / 64)
}

fn icon_score(relative: &str, path: &Path, size: u64) -> Option<i32> {
    let (parent, file) = relative.rsplit_once('/').unwrap_or(("", relative));
    let (stem, extension) = file.rsplit_once('.')?;
    let extension = extension.to_ascii_lowercase();
    if !ICON_EXTENSIONS.contains(&extension.as_str()) || size > MAX_ICON_BYTES {
        return None;
    }
    let folder = parent.rsplit('/').next().unwrap_or(parent);
    let name = name_score(folder, stem, &extension)?;
    let shape = shape_score(&crate::system::guarded::read(path).ok()?, &extension)?;
    let depth = parent.split('/').filter(|part| !part.is_empty()).count();
    Some(name + location_score(parent) + shape - 4 * depth as i32)
}

fn find_icon(root: &Path, budget: &ScanBudget) -> Option<PathBuf> {
    let started = Instant::now();
    let mut queue = VecDeque::from([(root.to_path_buf(), 0)]);
    let mut seen = 0;
    let mut best: Option<(i32, String, PathBuf)> = None;
    'walk: while let Some((dir, depth)) = queue.pop_front() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            seen += 1;
            if seen > budget.max_entries || started.elapsed() > budget.time {
                break 'walk;
            }
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            if kind.is_dir() {
                if depth < budget.max_depth && !is_skipped_dir(&entry.file_name().to_string_lossy())
                {
                    queue.push_back((path, depth + 1));
                }
                continue;
            }
            if !kind.is_file() {
                continue;
            }
            let Ok(relative) = path.strip_prefix(root).map(relative_string) else {
                continue;
            };
            let size = entry.metadata().map_or(u64::MAX, |meta| meta.len());
            let Some(score) = icon_score(&relative, &path, size) else {
                continue;
            };
            let better = best.as_ref().is_none_or(|(top, top_relative, _)| {
                score > *top
                    || (score == *top
                        && (relative.len(), relative.as_str())
                            < (top_relative.len(), top_relative.as_str()))
            });
            if better {
                best = Some((score, relative, path));
            }
        }
    }
    best.map(|(_, _, path)| path)
}

fn mime_type(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    match extension.as_str() {
        "svg" => Some("image/svg+xml"),
        "png" => Some("image/png"),
        "ico" => Some("image/x-icon"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

fn fits_icon_cap(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_ICON_BYTES)
}

fn data_url(path: &Path) -> AppResult<String> {
    let mime =
        mime_type(path).ok_or_else(|| AppError::msg("Use an SVG, PNG, ICO, JPG or WebP image."))?;
    if !fits_icon_cap(path) {
        return Err(AppError::msg("The image must be a file of 512 KB or less."));
    }
    let bytes = crate::system::guarded::read(path)?;
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

pub(crate) fn is_store_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_STORE_ID_LEN
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn extension_for(mime: &str) -> Option<&'static str> {
    match mime {
        "image/svg+xml" => Some("svg"),
        "image/png" => Some("png"),
        "image/x-icon" | "image/vnd.microsoft.icon" => Some("ico"),
        "image/jpeg" => Some("jpg"),
        "image/webp" => Some("webp"),
        _ => None,
    }
}

fn decode_data_url(url: &str) -> AppResult<(&'static str, Vec<u8>)> {
    let invalid = || AppError::msg("The project image is not a base64 data URL.");
    let (mime, data) = url
        .strip_prefix("data:")
        .and_then(|rest| rest.split_once(";base64,"))
        .ok_or_else(invalid)?;
    let extension = extension_for(mime)
        .ok_or_else(|| AppError::msg("Use an SVG, PNG, ICO, JPG or WebP image."))?;
    let bytes = STANDARD.decode(data).map_err(|_| invalid())?;
    if bytes.len() as u64 > MAX_ICON_BYTES {
        return Err(AppError::msg("The image must be a file of 512 KB or less."));
    }
    Ok((extension, bytes))
}

fn icon_files<'a>(dir: &'a Path, project_id: &'a str) -> impl Iterator<Item = PathBuf> + 'a {
    ICON_EXTENSIONS
        .iter()
        .map(move |extension| dir.join(format!("{project_id}.{extension}")))
}

fn remove_icons(dir: &Path, project_id: &str, keep: Option<&Path>) -> AppResult<()> {
    for path in icon_files(dir, project_id).filter(|path| Some(path.as_path()) != keep) {
        match std::fs::remove_file(&path) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

fn write_icon(dir: &Path, project_id: &str, url: &str) -> AppResult<PathBuf> {
    let (extension, bytes) = decode_data_url(url)?;
    std::fs::create_dir_all(dir)?;
    let path = dir.join(format!("{project_id}.{extension}"));
    remove_icons(dir, project_id, Some(&path))?;
    write_atomic(&path, &bytes)?;
    Ok(path)
}

fn read_icon(dir: &Path, project_id: &str) -> AppResult<Option<String>> {
    icon_files(dir, project_id)
        .find(|path| path.is_file())
        .map(|path| data_url(&path))
        .transpose()
}

fn project_icons_dir(app: &AppHandle, project_id: &str) -> AppResult<PathBuf> {
    if !is_store_id(project_id) {
        return Err(AppError::msg("Invalid project id for a project image."));
    }
    Ok(data_dir(app)?.join(PROJECT_ICONS_DIR))
}

pub(crate) fn scratch_root(app: &AppHandle, thread_id: &str) -> AppResult<PathBuf> {
    if !is_store_id(thread_id) {
        return Err(AppError::msg("Invalid thread id for a scratch folder."));
    }
    Ok(data_dir(app)?.join("scratch").join(thread_id))
}

#[tauri::command]
pub async fn project_icon(root: String) -> AppResult<Option<FoundIcon>> {
    blocking(move || {
        let root = Path::new(&root);
        let Some(path) = find_icon(root, &SCAN_BUDGET) else {
            return Ok(None);
        };
        let relative = path
            .strip_prefix(root)
            .map(relative_string)
            .unwrap_or_default();
        Ok(Some(FoundIcon {
            data_url: data_url(&path)?,
            path: relative,
        }))
    })
    .await
}

#[tauri::command]
pub async fn image_data_url(path: String) -> AppResult<String> {
    blocking(move || data_url(Path::new(&path))).await
}

#[tauri::command]
pub async fn scratch_dir(app: AppHandle, thread_id: String) -> AppResult<String> {
    let dir = scratch_root(&app, &thread_id)?;
    blocking(move || {
        std::fs::create_dir_all(&dir)?;
        Ok(dir.to_string_lossy().into_owned())
    })
    .await
}

#[tauri::command]
pub async fn scratch_remove(app: AppHandle, thread_id: String) -> AppResult<()> {
    let dir = scratch_root(&app, &thread_id)?;
    blocking(move || match std::fs::remove_dir_all(&dir) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    })
    .await
}

#[tauri::command]
pub async fn save_project_icon(
    app: AppHandle,
    project_id: String,
    data_url: String,
) -> AppResult<String> {
    let dir = project_icons_dir(&app, &project_id)?;
    let path = blocking(move || write_icon(&dir, &project_id, &data_url)).await?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn read_project_icon(app: AppHandle, project_id: String) -> AppResult<Option<String>> {
    let dir = project_icons_dir(&app, &project_id)?;
    blocking(move || read_icon(&dir, &project_id)).await
}

#[tauri::command]
pub async fn remove_project_icon(app: AppHandle, project_id: String) -> AppResult<()> {
    let dir = project_icons_dir(&app, &project_id)?;
    blocking(move || remove_icons(&dir, &project_id, None)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir()
                .join(format!("mood-code-projects-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn write(&self, relative: &str, size: usize) {
            self.write_bytes(relative, &vec![0u8; size]);
        }

        fn write_bytes(&self, relative: &str, bytes: &[u8]) {
            let path = self.0.join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, bytes).unwrap();
        }

        fn find(&self) -> Option<String> {
            find_icon(&self.0, &SCAN_BUDGET)
                .map(|path| relative_string(path.strip_prefix(&self.0).unwrap()))
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        bytes.extend(width.to_be_bytes());
        bytes.extend(height.to_be_bytes());
        bytes.extend([8, 6, 0, 0, 0]);
        bytes
    }

    fn ico(sides: &[u8]) -> Vec<u8> {
        let mut bytes = vec![0, 0, 1, 0];
        bytes.extend((sides.len() as u16).to_le_bytes());
        for side in sides {
            bytes.extend([*side, *side]);
            bytes.extend([0u8; 14]);
        }
        bytes
    }

    const SVG: &[u8] = b"<?xml version=\"1.0\"?><svg xmlns=\"http://www.w3.org/2000/svg\"/>";

    #[test]
    fn find_icon_prefers_root_favicon_over_a_public_logo() {
        let dir = TempDir::new("order");
        dir.write_bytes("public/logo.png", &png(192, 192));
        dir.write_bytes("favicon.ico", &ico(&[16, 32, 64]));
        assert_eq!(dir.find().as_deref(), Some("favicon.ico"));
    }

    #[test]
    fn find_icon_prefers_a_square_icon_over_a_wide_logo() {
        let dir = TempDir::new("square");
        dir.write_bytes("logo.png", &png(240, 200));
        dir.write_bytes("assets/images/icon.png", &png(128, 128));
        assert_eq!(dir.find().as_deref(), Some("assets/images/icon.png"));
    }

    #[test]
    fn find_icon_drops_wordmarks() {
        let dir = TempDir::new("wordmark");
        dir.write_bytes("public/logo.png", &png(600, 120));
        assert_eq!(dir.find(), None);
    }

    #[test]
    fn find_icon_prefers_the_largest_tauri_icon() {
        let dir = TempDir::new("tauri");
        dir.write_bytes("src-tauri/icons/32x32.png", &png(32, 32));
        dir.write_bytes("src-tauri/icons/128x128.png", &png(128, 128));
        dir.write_bytes("src-tauri/icons/icon.png", &png(512, 512));
        assert_eq!(dir.find().as_deref(), Some("src-tauri/icons/icon.png"));
    }

    #[test]
    fn find_icon_prefers_svg_over_an_unknown_raster_of_the_same_name() {
        let dir = TempDir::new("extension");
        dir.write("public/icon.webp", 10);
        dir.write_bytes("public/icon.svg", SVG);
        assert_eq!(dir.find().as_deref(), Some("public/icon.svg"));
    }

    #[test]
    fn find_icon_skips_svg_files_without_an_svg_element() {
        let dir = TempDir::new("fake-svg");
        dir.write_bytes("favicon.svg", b"export default 1");
        assert_eq!(dir.find(), None);
    }

    #[test]
    fn find_icon_ignores_node_modules_hidden_and_test_folders() {
        let dir = TempDir::new("skipped");
        dir.write_bytes("node_modules/pkg/favicon.ico", &ico(&[0]));
        dir.write_bytes(".git/favicon.svg", SVG);
        dir.write_bytes("tests/fixtures/icon.svg", SVG);
        assert_eq!(dir.find(), None);
    }

    #[test]
    fn find_icon_finds_monorepo_spring_and_native_app_icons() {
        let dir = TempDir::new("monorepo");
        dir.write_bytes("apps/web/public/favicon.svg", SVG);
        assert_eq!(dir.find().as_deref(), Some("apps/web/public/favicon.svg"));

        let dir = TempDir::new("spring");
        dir.write_bytes("src/main/resources/static/favicon.ico", &ico(&[32]));
        assert_eq!(
            dir.find().as_deref(),
            Some("src/main/resources/static/favicon.ico")
        );

        let dir = TempDir::new("android");
        dir.write_bytes(
            "android/app/src/main/res/mipmap-mdpi/ic_launcher.png",
            &png(48, 48),
        );
        dir.write_bytes(
            "android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png",
            &png(192, 192),
        );
        assert_eq!(
            dir.find().as_deref(),
            Some("android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png")
        );

        let dir = TempDir::new("ios");
        dir.write_bytes(
            "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png",
            &png(1024, 1024),
        );
        dir.write_bytes(
            "ios/App/App/Assets.xcassets/AppIcon.appiconset/Contents.json",
            b"{}",
        );
        assert_eq!(
            dir.find().as_deref(),
            Some("ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png")
        );
    }

    #[test]
    fn find_icon_ignores_unrelated_images_in_an_icons_folder() {
        let dir = TempDir::new("ui-icons");
        dir.write_bytes("src/components/icons/arrow-left.svg", SVG);
        assert_eq!(dir.find(), None);
    }

    #[test]
    fn find_icon_stops_at_the_entry_budget() {
        let dir = TempDir::new("budget");
        for index in 0..10 {
            dir.write(&format!("a{index}.txt"), 1);
        }
        dir.write_bytes("z/favicon.svg", SVG);
        let budget = ScanBudget {
            max_entries: 5,
            ..SCAN_BUDGET
        };
        assert_eq!(find_icon(&dir.0, &budget), None);
        assert!(find_icon(&dir.0, &SCAN_BUDGET).is_some());
    }

    #[test]
    fn find_icon_skips_files_over_the_size_cap() {
        let dir = TempDir::new("cap");
        dir.write("favicon.svg", MAX_ICON_BYTES as usize + 1);
        dir.write("assets/icon.webp", MAX_ICON_BYTES as usize);
        assert_eq!(dir.find().as_deref(), Some("assets/icon.webp"));
    }

    #[test]
    fn find_icon_returns_none_without_candidates() {
        let dir = TempDir::new("none");
        dir.write("README.md", 10);
        assert_eq!(dir.find(), None);
    }

    #[test]
    fn icon_base_strips_size_and_square_suffixes() {
        for (stem, base) in [
            ("favicon-32x32", "favicon"),
            ("logo192", "logo"),
            ("icon-512", "icon"),
            ("128x128@2x", ""),
            ("Logo-Square", "logo"),
            ("apple-touch-icon", "apple-touch-icon"),
            ("box", "box"),
        ] {
            assert_eq!(icon_base(stem), base, "{stem}");
        }
    }

    #[test]
    fn ico_size_reads_256_from_a_zero_entry() {
        assert_eq!(ico_size(&ico(&[16, 0, 48])), Some((256, 256)));
        assert_eq!(ico_size(b"\0\0\x02\0"), None);
    }

    #[test]
    fn data_url_uses_the_mime_type_of_the_extension() {
        let dir = TempDir::new("mime");
        std::fs::write(dir.0.join("favicon.svg"), "<svg/>").unwrap();
        assert_eq!(
            data_url(&dir.0.join("favicon.svg")).unwrap(),
            "data:image/svg+xml;base64,PHN2Zy8+"
        );
    }

    #[test]
    fn data_url_rejects_unknown_extensions() {
        let dir = TempDir::new("unknown");
        dir.write("logo.gif", 10);
        assert!(data_url(&dir.0.join("logo.gif")).is_err());
    }

    #[test]
    fn write_icon_replaces_an_icon_with_another_extension_and_reads_it_back() {
        let dir = TempDir::new("icons");
        let id = "3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b";
        let png = write_icon(&dir.0, id, "data:image/png;base64,AAAA").unwrap();
        assert_eq!(png, dir.0.join(format!("{id}.png")));

        let svg = write_icon(&dir.0, id, "data:image/svg+xml;base64,PHN2Zy8+").unwrap();
        assert_eq!(svg, dir.0.join(format!("{id}.svg")));
        assert!(!png.exists());
        assert_eq!(
            read_icon(&dir.0, id).unwrap().as_deref(),
            Some("data:image/svg+xml;base64,PHN2Zy8+")
        );

        remove_icons(&dir.0, id, None).unwrap();
        assert_eq!(read_icon(&dir.0, id).unwrap(), None);
    }

    #[test]
    fn decode_data_url_rejects_other_urls_and_types() {
        assert!(decode_data_url("https://example.com/icon.png").is_err());
        assert!(decode_data_url("data:image/gif;base64,AAAA").is_err());
        assert!(decode_data_url("data:image/png;base64,***").is_err());
    }

    #[test]
    fn is_store_id_accepts_a_uuid() {
        assert!(is_store_id("3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b"));
    }

    #[test]
    fn is_store_id_rejects_path_escapes() {
        for id in [
            "",
            "..",
            "../x",
            "a/b",
            "a\\b",
            "/tmp",
            "a.b",
            &"a".repeat(65),
        ] {
            assert!(!is_store_id(id), "{id:?} should be rejected");
        }
    }
}
