use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use serde::Deserialize;
use tokio::sync::watch;

use super::engine::Problem;
use super::playlist::Track;
use crate::system::download::{
    DownloadFailure, Downloader, RETRY_WAITS, RemoteFile, Stop, client, free_space,
};

// Written by scripts/music/prepare.ts.
const LIST: &str = include_str!("../../music/tracks.json");
const PREFIX: &str = "default:";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: &'static str,
    title: &'static str,
    artist: &'static str,
    source: &'static str,
    license: &'static str,
    seconds: f64,
    file: &'static str,
    url: &'static str,
    sha256: &'static str,
    size: u64,
}

pub struct DefaultTrack {
    id: &'static str,
    title: &'static str,
    artist: &'static str,
    source: &'static str,
    license: &'static str,
    seconds: f64,
    file: RemoteFile,
}

static TRACKS: LazyLock<Vec<DefaultTrack>> = LazyLock::new(|| {
    let entries: Vec<Entry> = serde_json::from_str(LIST).unwrap_or_else(|error| {
        eprintln!("The list of default tracks could not be read: {error}");
        Vec::new()
    });
    #[cfg(debug_assertions)]
    if entries.is_empty() && (cfg!(test) || std::env::var_os("MOOD_CODE_TEST_MUSIC").is_some()) {
        return super::test_tracks::all();
    }
    entries.into_iter().map(DefaultTrack::from).collect()
});

impl From<Entry> for DefaultTrack {
    fn from(entry: Entry) -> Self {
        Self {
            id: entry.id,
            title: entry.title,
            artist: entry.artist,
            source: entry.source,
            license: entry.license,
            seconds: entry.seconds,
            file: RemoteFile {
                name: entry.file,
                url: entry.url,
                sha256: entry.sha256,
                size: entry.size,
            },
        }
    }
}

impl DefaultTrack {
    #[cfg(debug_assertions)]
    pub const fn test(
        id: &'static str,
        title: &'static str,
        file: &'static str,
        seconds: f64,
        size: u64,
    ) -> Self {
        Self {
            id,
            title,
            artist: "Test track",
            source: "",
            license: "",
            seconds,
            file: RemoteFile {
                name: file,
                url: "",
                sha256: "",
                size,
            },
        }
    }

    fn is_ready(&self, dir: &Path) -> bool {
        std::fs::metadata(dir.join(self.file.name))
            .is_ok_and(|metadata| metadata.len() == self.file.size)
    }
}

pub fn all() -> Vec<Track> {
    let filled = |text: &str| (!text.is_empty()).then(|| text.to_owned());
    TRACKS
        .iter()
        .map(|track| Track {
            id: format!("{PREFIX}{}", track.id),
            title: track.title.to_owned(),
            artist: filled(track.artist),
            seconds: Some(track.seconds),
            is_default: true,
            source: filled(track.source),
            license: filled(track.license),
        })
        .collect()
}

fn find(id: &str) -> Option<&'static DefaultTrack> {
    let id = id.strip_prefix(PREFIX)?;
    TRACKS.iter().find(|track| track.id == id)
}

pub fn path_if_ready(dir: &Path, id: &str) -> Option<PathBuf> {
    let track = find(id)?;
    track.is_ready(dir).then(|| dir.join(track.file.name))
}

pub async fn fetch(dir: &Path, id: &str, cancel: &mut watch::Receiver<bool>) -> Option<Problem> {
    let Some(track) = find(id) else {
        return Some(Problem::Missing);
    };
    #[cfg(debug_assertions)]
    if track.file.url.is_empty() {
        return super::test_tracks::write(dir, track.file.name)
            .err()
            .map(|_| Problem::Download);
    }
    download(dir, std::slice::from_ref(&track.file), cancel).await
}

async fn download(
    dir: &Path,
    files: &'static [RemoteFile],
    cancel: &mut watch::Receiver<bool>,
) -> Option<Problem> {
    let Ok(client) = client() else {
        return Some(Problem::Download);
    };
    let downloader = Downloader {
        client,
        dir,
        files,
        waits: &RETRY_WAITS[..1],
        free_space,
        report: &|_, _| {},
    };
    match downloader.run(cancel).await {
        Ok(()) => None,
        Err(Stop::Failed(DownloadFailure::Connection)) => Some(Problem::Offline),
        Err(Stop::Failed(_) | Stop::Cancelled) => Some(Problem::Download),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_of_default_tracks_can_be_read() {
        let entries: Vec<Entry> = serde_json::from_str(LIST).unwrap();
        for entry in &entries {
            assert!(entry.url.starts_with("https://"));
            assert_eq!(entry.sha256.len(), 64);
            assert!(!entry.file.contains(['/', '\\']));
        }
    }

    #[tokio::test]
    async fn a_test_track_is_ready_once_it_is_written() {
        let dir = tempfile::tempdir().unwrap();
        let id = all()[0].id.clone();
        assert_eq!(path_if_ready(dir.path(), &id), None);
        if find(&id).unwrap().file.url.is_empty() {
            let (_keep, mut cancel) = watch::channel(false);
            assert_eq!(fetch(dir.path(), &id, &mut cancel).await, None);
            assert!(path_if_ready(dir.path(), &id).is_some());
        }
    }
}
