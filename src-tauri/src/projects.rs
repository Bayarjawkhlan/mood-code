use std::path::{Path, PathBuf};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use tauri::AppHandle;

use crate::error::{AppError, AppResult, blocking};
use crate::store::data_dir;

const MAX_ICON_BYTES: u64 = 512 * 1024;
const MAX_SESSION_ID_LEN: usize = 64;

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

fn is_session_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= MAX_SESSION_ID_LEN
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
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
    if !is_session_id(&session_id) {
        return Err(AppError::msg("Invalid session id for a scratch folder."));
    }
    let dir = data_dir(&app)?.join("scratch").join(&session_id);
    blocking(move || {
        std::fs::create_dir_all(&dir)?;
        Ok(dir.to_string_lossy().into_owned())
    })
    .await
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
    fn is_session_id_accepts_a_uuid() {
        assert!(is_session_id("3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b"));
    }

    #[test]
    fn is_session_id_rejects_path_escapes() {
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
            assert!(!is_session_id(id), "{id:?} should be rejected");
        }
    }
}
