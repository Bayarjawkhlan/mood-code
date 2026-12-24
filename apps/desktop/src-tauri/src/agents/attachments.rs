use std::path::Path;

use base64::Engine;
use serde::Serialize;

use crate::error::{AppError, AppResult, blocking};

// The Claude API refuses images over 5 MB; a larger one is attached as a file mention instead.
const MAX_IMAGE_BYTES: u64 = 5 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AttachedImage {
    pub media_type: String,
    pub data_base64: String,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AttachedPath {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
    pub image: Option<AttachedImage>,
}

fn image_type(path: &Path) -> Option<&'static str> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    match extension.as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "gif" => Some("image/gif"),
        "webp" => Some("image/webp"),
        _ => None,
    }
}

fn inspect(raw: &str) -> AppResult<AttachedPath> {
    let path = Path::new(raw);
    if !path.is_absolute() {
        return Err(AppError::msg(format!("{raw} is not an absolute path")));
    }
    let metadata = std::fs::metadata(path)
        .map_err(|error| AppError::msg(format!("Could not attach {raw}: {error}")))?;
    let image = match image_type(path) {
        Some(media_type) if metadata.is_file() && metadata.len() <= MAX_IMAGE_BYTES => {
            Some(AttachedImage {
                media_type: media_type.to_string(),
                data_base64: base64::engine::general_purpose::STANDARD
                    .encode(crate::system::guarded::read(path)?),
            })
        }
        _ => None,
    };
    Ok(AttachedPath {
        path: raw.to_string(),
        name: path.file_name().map_or_else(
            || raw.to_string(),
            |name| name.to_string_lossy().into_owned(),
        ),
        is_dir: metadata.is_dir(),
        size: if metadata.is_file() {
            metadata.len()
        } else {
            0
        },
        image,
    })
}

#[tauri::command]
pub async fn agent_inspect_paths(paths: Vec<String>) -> AppResult<Vec<AttachedPath>> {
    blocking(move || paths.iter().map(|path| inspect(path)).collect()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tells_folders_files_and_small_images_apart() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::write(root.join("notes.md"), "# hi").unwrap();
        std::fs::write(root.join("shot.PNG"), [1u8, 2, 3]).unwrap();
        let path = |name: &str| root.join(name).to_string_lossy().into_owned();

        let folder = inspect(&root.to_string_lossy()).unwrap();
        assert!(folder.is_dir && folder.image.is_none());
        assert_eq!(folder.size, 0);
        let file = inspect(&path("notes.md")).unwrap();
        assert_eq!(file.name, "notes.md");
        assert_eq!(file.size, 4);
        assert!(!file.is_dir && file.image.is_none());
        let image = inspect(&path("shot.PNG")).unwrap().image.unwrap();
        assert_eq!(image.media_type, "image/png");
        assert_eq!(image.data_base64, "AQID");
        assert!(inspect("relative/path").is_err());
        assert!(inspect(&path("missing.txt")).is_err());
    }
}
