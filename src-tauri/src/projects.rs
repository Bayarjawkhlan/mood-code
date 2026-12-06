use std::path::{Path, PathBuf};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use tauri::AppHandle;

use crate::error::{AppError, AppResult, blocking};
use crate::fs::write_atomic;
use crate::store::data_dir;

const MAX_ICON_BYTES: u64 = 512 * 1024;
const MAX_STORE_ID_LEN: usize = 64;
const PROJECT_ICONS_DIR: &str = "project-icons";

const ICON_STEMS: &[&str] = &[
    "favicon",
    "public/favicon",
    "public/icon",
    "public/logo",
    "app/icon",
    "src/app/icon",
    "assets/icon",
];
const ICON_FILES: &[&str] = &["src-tauri/icons/icon.png", "icon.png"];
const ICON_EXTENSIONS: &[&str] = &["svg", "png", "ico", "jpg", "jpeg", "webp"];

fn icon_candidates(root: &Path) -> impl Iterator<Item = PathBuf> + '_ {
    let stems = ICON_STEMS.iter().flat_map(move |stem| {
        ICON_EXTENSIONS
            .iter()
            .map(move |extension| root.join(format!("{stem}.{extension}")))
    });
    stems.chain(ICON_FILES.iter().map(move |file| root.join(file)))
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

fn find_icon(root: &Path) -> Option<PathBuf> {
    icon_candidates(root).find(|path| fits_icon_cap(path))
}

fn data_url(path: &Path) -> AppResult<String> {
    let mime =
        mime_type(path).ok_or_else(|| AppError::msg("Use an SVG, PNG, ICO, JPG or WebP image."))?;
    if !fits_icon_cap(path) {
        return Err(AppError::msg("The image must be a file of 512 KB or less."));
    }
    let bytes = std::fs::read(path)?;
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

fn scratch_root(app: &AppHandle, session_id: &str) -> AppResult<PathBuf> {
    if !is_store_id(session_id) {
        return Err(AppError::msg("Invalid session id for a scratch folder."));
    }
    Ok(data_dir(app)?.join("scratch").join(session_id))
}

#[tauri::command]
pub async fn project_icon(root: String) -> AppResult<Option<String>> {
    blocking(move || {
        find_icon(Path::new(&root))
            .map(|path| data_url(&path))
            .transpose()
    })
    .await
}

#[tauri::command]
pub async fn image_data_url(path: String) -> AppResult<String> {
    blocking(move || data_url(Path::new(&path))).await
}

#[tauri::command]
pub async fn scratch_dir(app: AppHandle, session_id: String) -> AppResult<String> {
    let dir = scratch_root(&app, &session_id)?;
    blocking(move || {
        std::fs::create_dir_all(&dir)?;
        Ok(dir.to_string_lossy().into_owned())
    })
    .await
}

#[tauri::command]
pub async fn scratch_remove(app: AppHandle, session_id: String) -> AppResult<()> {
    let dir = scratch_root(&app, &session_id)?;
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
            let path = self.0.join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(path, vec![0u8; size]).unwrap();
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn find_icon_prefers_root_favicon_over_public_files() {
        let dir = TempDir::new("order");
        dir.write("public/logo.png", 10);
        dir.write("favicon.ico", 10);
        assert_eq!(find_icon(&dir.0), Some(dir.0.join("favicon.ico")));
    }

    #[test]
    fn find_icon_prefers_svg_over_png_for_the_same_stem() {
        let dir = TempDir::new("extension");
        dir.write("public/icon.png", 10);
        dir.write("public/icon.svg", 10);
        assert_eq!(find_icon(&dir.0), Some(dir.0.join("public/icon.svg")));
    }

    #[test]
    fn find_icon_falls_back_to_tauri_icon_before_root_icon_png() {
        let dir = TempDir::new("fallback");
        dir.write("icon.png", 10);
        dir.write("src-tauri/icons/icon.png", 10);
        assert_eq!(
            find_icon(&dir.0),
            Some(dir.0.join("src-tauri/icons/icon.png"))
        );
    }

    #[test]
    fn find_icon_skips_files_over_the_size_cap() {
        let dir = TempDir::new("cap");
        dir.write("favicon.svg", MAX_ICON_BYTES as usize + 1);
        dir.write("assets/icon.webp", MAX_ICON_BYTES as usize);
        assert_eq!(find_icon(&dir.0), Some(dir.0.join("assets/icon.webp")));
    }

    #[test]
    fn find_icon_returns_none_without_candidates() {
        let dir = TempDir::new("none");
        dir.write("README.md", 10);
        assert_eq!(find_icon(&dir.0), None);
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
