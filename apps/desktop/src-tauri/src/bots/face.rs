use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const PICTURE_MAX_BYTES: usize = 128 * 1024;

// Mirrored by FACE_CHARACTERS and FACE_COLORS in `features/bots/faces.ts`, which draws them.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FaceCharacter {
    Calm,
    Cheery,
    Sleepy,
    Curious,
    Grumpy,
    Startled,
    Focused,
    Shy,
    Sly,
    Proud,
    Frazzled,
    Cool,
    Dreamy,
    Chatty,
    Picky,
    Winky,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum FaceColor {
    Red,
    Orange,
    Yellow,
    Green,
    Cyan,
    Blue,
    Purple,
    Gray,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Face {
    Drawn {
        character: FaceCharacter,
        color: FaceColor,
    },
    Picture {
        data_url: String,
    },
}

fn is_image(mime: &str, bytes: &[u8]) -> bool {
    match mime {
        "image/png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => bytes.starts_with(b"\xff\xd8\xff"),
        "image/webp" => bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP"),
        _ => false,
    }
}

// SVG is left out: a picture from a stranger's file must not be able to load or run anything.
pub fn checked(face: Face) -> AppResult<Face> {
    let Face::Picture { data_url } = &face else {
        return Ok(face);
    };
    let invalid = || AppError::msg("A bot's picture must be a PNG, JPEG or WebP image");
    let (mime, data) = data_url
        .strip_prefix("data:")
        .and_then(|rest| rest.split_once(";base64,"))
        .ok_or_else(invalid)?;
    let bytes = STANDARD.decode(data).map_err(|_| invalid())?;
    if bytes.len() > PICTURE_MAX_BYTES {
        return Err(AppError::msg("A bot's picture can have at most 128 KB"));
    }
    if is_image(mime, &bytes) {
        Ok(face)
    } else {
        Err(invalid())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(mime: &str, bytes: &[u8]) -> Face {
        Face::Picture {
            data_url: format!("data:{mime};base64,{}", STANDARD.encode(bytes)),
        }
    }

    #[test]
    fn a_picture_is_a_small_raster_image_of_the_type_it_names() {
        let png = b"\x89PNG\r\n\x1a\nrest";
        assert!(checked(picture("image/png", png)).is_ok());
        assert!(checked(picture("image/webp", b"RIFF\0\0\0\0WEBPVP8 ")).is_ok());
        assert!(checked(picture("image/jpeg", png)).is_err());
        assert!(checked(picture("image/svg+xml", b"<svg onload='x()'/>")).is_err());
        assert!(checked(picture("text/html", b"<script>")).is_err());
        let mut large = png.to_vec();
        large.resize(PICTURE_MAX_BYTES + 1, 0);
        assert!(checked(picture("image/png", &large)).is_err());
        let remote = Face::Picture {
            data_url: "https://example.com/track.png".into(),
        };
        assert!(checked(remote).is_err());
    }

    #[test]
    fn a_face_refuses_characters_and_keys_it_does_not_know() {
        let read = |json: &str| serde_json::from_str::<Face>(json);
        assert!(read(r#"{"type":"drawn","character":"sly","color":"red"}"#).is_ok());
        assert!(read(r#"{"type":"drawn","character":"orca","color":"red"}"#).is_err());
        assert!(read(r#"{"type":"drawn","character":"sly","color":"red","x":1}"#).is_err());
        assert!(read(r#"{"type":"picture","dataUrl":"data:","path":"/etc"}"#).is_err());
    }
}
