use std::fs::File;
use std::io::Cursor;
use std::path::Path;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use image::{DynamicImage, ImageFormat, ImageReader, Limits};
use serde::{Deserialize, Serialize};
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::{MetadataOptions, MetadataRevision, StandardTagKey};
use symphonia::core::probe::{Hint, ProbeResult};

const COVER_SIZE: u32 = 128;
const LARGEST_SIDE: u32 = 8_000;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Tags {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub seconds: Option<f64>,
}

fn probe(path: &Path) -> Option<ProbeResult> {
    let stream = MediaSourceStream::new(Box::new(File::open(path).ok()?), Default::default());
    let mut hint = Hint::new();
    if let Some(extension) = path.extension().and_then(|extension| extension.to_str()) {
        hint.with_extension(&extension.to_ascii_lowercase());
    }
    symphonia::default::get_probe()
        .format(
            &hint,
            stream,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .ok()
}

// ID3 tags sit in front of the audio and are found by the probe; the other formats keep theirs inside.
fn each_revision(probed: &mut ProbeResult, mut visit: impl FnMut(&MetadataRevision)) {
    if let Some(mut metadata) = probed.metadata.get()
        && let Some(revision) = metadata.skip_to_latest()
    {
        visit(revision);
    }
    if let Some(revision) = probed.format.metadata().skip_to_latest() {
        visit(revision);
    }
}

pub fn read(path: &Path) -> Tags {
    let Some(mut probed) = probe(path) else {
        return Tags::default();
    };
    let seconds = probed.format.default_track().and_then(|track| {
        let time = track
            .codec_params
            .time_base?
            .calc_time(track.codec_params.n_frames?);
        #[allow(
            clippy::cast_precision_loss,
            reason = "a track is not 2^52 seconds long"
        )]
        Some(time.seconds as f64 + time.frac)
    });
    let mut tags = Tags {
        seconds,
        ..Tags::default()
    };
    each_revision(&mut probed, |revision| {
        for tag in revision.tags() {
            let slot = match tag.std_key {
                Some(StandardTagKey::TrackTitle) => &mut tags.title,
                Some(StandardTagKey::Artist) => &mut tags.artist,
                _ => continue,
            };
            let value = tag.value.to_string();
            let value = value.trim_matches(|letter: char| letter == '\0' || letter.is_whitespace());
            if slot.is_none() && !value.is_empty() {
                *slot = Some(value.to_owned());
            }
        }
    });
    tags
}

pub fn cover(path: &Path) -> Option<String> {
    let mut probed = probe(path)?;
    let mut picture = None;
    each_revision(&mut probed, |revision| {
        if picture.is_none() {
            picture = revision.visuals().first().map(|visual| visual.data.clone());
        }
    });
    small(&picture?)
}

fn small(picture: &[u8]) -> Option<String> {
    let mut reader = ImageReader::new(Cursor::new(picture))
        .with_guessed_format()
        .ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(LARGEST_SIDE);
    limits.max_image_height = Some(LARGEST_SIDE);
    reader.limits(limits);
    let cover = reader
        .decode()
        .ok()?
        .resize_to_fill(
            COVER_SIZE,
            COVER_SIZE,
            image::imageops::FilterType::Triangle,
        )
        .to_rgb8();
    let mut jpeg = Vec::new();
    DynamicImage::ImageRgb8(cover)
        .write_to(&mut Cursor::new(&mut jpeg), ImageFormat::Jpeg)
        .ok()?;
    Some(format!("data:image/jpeg;base64,{}", STANDARD.encode(jpeg)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_that_is_no_music_has_no_tags() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notes.mp3");
        std::fs::write(&path, "not a song").unwrap();
        assert_eq!(read(&path), Tags::default());
        assert_eq!(cover(&path), None);
    }

    #[test]
    fn a_cover_is_made_small() {
        let mut png = Vec::new();
        DynamicImage::new_rgb8(900, 400)
            .write_to(&mut Cursor::new(&mut png), ImageFormat::Png)
            .unwrap();
        let url = small(&png).unwrap();
        let data = STANDARD
            .decode(url.strip_prefix("data:image/jpeg;base64,").unwrap())
            .unwrap();
        let cover = image::load_from_memory(&data).unwrap();
        assert_eq!((cover.width(), cover.height()), (COVER_SIZE, COVER_SIZE));
        assert_eq!(small(b"no picture"), None);
    }
}
