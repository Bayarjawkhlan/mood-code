use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const PICTURE_MAX_BYTES: usize = 128 * 1024;
const PICTURE_MAX_PX: u32 = 512;

// Mirrored by FACE_CHARACTERS and FACE_COLORS in `features/bots/faces.ts`; `packages/protocol/ts/faces.ts` draws them.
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

fn png_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let field = |at: usize| Some(u32::from_be_bytes(bytes.get(at..at + 4)?.try_into().ok()?));
    (bytes.get(12..16)? == b"IHDR").then_some(())?;
    Some((field(16)?, field(20)?))
}

fn webp_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let byte = |at: usize| bytes.get(at).map(|byte| u32::from(*byte));
    let pair = |at: usize| Some(byte(at)? | (byte(at + 1)? << 8));
    let triple = |at: usize| Some(pair(at)? | (byte(at + 2)? << 16));
    match bytes.get(12..16)? {
        b"VP8X" => Some((triple(24)? + 1, triple(27)? + 1)),
        b"VP8L" => {
            (byte(20)? == 0x2f).then_some(())?;
            let bits = pair(21)? | (pair(23)? << 16);
            Some(((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1))
        }
        b"VP8 " => {
            (bytes.get(23..26)? == b"\x9d\x01\x2a").then_some(())?;
            Some((pair(26)? & 0x3fff, pair(28)? & 0x3fff))
        }
        _ => None,
    }
}

// The first frame header holds the size; the segments before it carry their own length.
fn jpeg_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut at = 2;
    loop {
        let [mark, kind] = *bytes.get(at..at + 2)? else {
            return None;
        };
        if mark != 0xff {
            return None;
        }
        if kind == 0xff {
            at += 1;
            continue;
        }
        let pair = |at: usize| Some(u16::from_be_bytes(bytes.get(at..at + 2)?.try_into().ok()?));
        if matches!(kind, 0xc0..=0xcf) && !matches!(kind, 0xc4 | 0xc8 | 0xcc) {
            return Some((pair(at + 7)?.into(), pair(at + 5)?.into()));
        }
        at += 2 + usize::from(pair(at + 2)?.max(2));
    }
}

fn size_of(mime: &str, bytes: &[u8]) -> Option<(u32, u32)> {
    match mime {
        "image/png" => png_size(bytes),
        "image/jpeg" => jpeg_size(bytes),
        "image/webp" => webp_size(bytes),
        _ => None,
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
    if !is_image(mime, &bytes) {
        return Err(invalid());
    }
    // A few KB can unpack to gigabytes, so the size is read before the web view decodes anything.
    let (width, height) = size_of(mime, &bytes).ok_or_else(invalid)?;
    if width.max(height) > PICTURE_MAX_PX || width.min(height) == 0 {
        return Err(AppError::msg(format!(
            "A bot's picture can be at most {PICTURE_MAX_PX} by {PICTURE_MAX_PX} pixels"
        )));
    }
    Ok(face)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(mime: &str, bytes: &[u8]) -> Face {
        Face::Picture {
            data_url: format!("data:{mime};base64,{}", STANDARD.encode(bytes)),
        }
    }

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        bytes.extend(width.to_be_bytes());
        bytes.extend(height.to_be_bytes());
        bytes
    }

    fn jpeg(width: u16, height: u16) -> Vec<u8> {
        let mut bytes = b"\xff\xd8\xff\xe0\0\x04ab\xff\xff\xc2\0\x11\x08".to_vec();
        bytes.extend(height.to_be_bytes());
        bytes.extend(width.to_be_bytes());
        bytes
    }

    fn webp(kind: &[u8; 4], rest: &[u8]) -> Vec<u8> {
        [b"RIFF\0\0\0\0WEBP", kind.as_slice(), &[0; 4], rest].concat()
    }

    #[test]
    fn a_picture_has_at_most_512_pixels_a_side() {
        let is_ok = |mime: &str, bytes: &[u8]| checked(picture(mime, bytes)).is_ok();
        assert!(is_ok("image/png", &png(512, 512)));
        assert!(!is_ok("image/png", &png(513, 1)));
        assert!(!is_ok("image/png", &png(1, 60_000)));
        assert!(!is_ok("image/png", &png(0, 10)));
        assert!(!is_ok("image/png", b"\x89PNG\r\n\x1a\n\0\0"));
        assert_eq!(jpeg_size(&jpeg(300, 200)), Some((300, 200)));
        assert!(is_ok("image/jpeg", &jpeg(512, 512)));
        assert!(!is_ok("image/jpeg", &jpeg(65_000, 65_000)));
        assert!(!is_ok("image/jpeg", b"\xff\xd8\xff\xe0\0\x04ab"));
        let extended = webp(b"VP8X", &[0, 0, 0, 0, 0xff, 1, 0, 0xff, 1, 0]);
        assert_eq!(webp_size(&extended), Some((512, 512)));
        assert!(is_ok("image/webp", &extended));
        assert!(!is_ok(
            "image/webp",
            &webp(b"VP8X", &[0, 0, 0, 0, 0, 2, 0, 0, 0, 0])
        ));
        let lossless = webp(b"VP8L", &[0x2f, 0x7f, 0xc0, 0x1f, 0]);
        assert_eq!(webp_size(&lossless), Some((128, 128)));
        let lossy = webp(b"VP8 ", &[0, 0, 0, 0x9d, 1, 0x2a, 0x80, 0, 0x40, 0]);
        assert_eq!(webp_size(&lossy), Some((128, 64)));
        assert!(!is_ok("image/webp", &webp(b"ANIM", &[0; 20])));
    }

    #[test]
    fn a_picture_is_a_small_raster_image_of_the_type_it_names() {
        let png = &png(128, 128);
        assert!(checked(picture("image/png", png)).is_ok());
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
