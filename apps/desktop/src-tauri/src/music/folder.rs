use std::collections::HashMap;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant, SystemTime};

use notify::event::{EventKind, ModifyKind, RemoveKind};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};

use super::engine::{FolderProblem, FolderRead, Message};
use super::helper::Helper;
use super::playlist::{Track, file_id};
use super::tags::Tags;

const TYPES: [&str; 7] = ["mp3", "m4a", "mp4", "aac", "flac", "wav", "ogg"];
const MOST_FILES: usize = 2_000;
const MOST_ENTRIES: usize = 50_000;
const DEEPEST: usize = 12;
const SETTLE: Duration = Duration::from_secs(1);
const LOOK_AGAIN: Duration = Duration::from_secs(30);

#[derive(Clone, Copy, PartialEq, Eq)]
struct Stamp {
    size: u64,
    modified: SystemTime,
}

struct Found {
    relative: String,
    path: PathBuf,
    stamp: Stamp,
}

enum Nudge {
    Changed,
    Stop,
}

pub struct Reader(Sender<Nudge>);

impl Reader {
    pub fn start(folder: String, messages: Sender<Message>) -> std::io::Result<Self> {
        let (nudge, nudges) = channel();
        let changed = nudge.clone();
        std::thread::Builder::new()
            .name("music-folder".to_owned())
            .spawn(move || follow(&folder, &messages, &changed, &nudges))?;
        Ok(Self(nudge))
    }
}

impl Drop for Reader {
    fn drop(&mut self) {
        let _ = self.0.send(Nudge::Stop);
    }
}

type Known = HashMap<String, (Stamp, Tags)>;

fn follow(
    folder: &str,
    messages: &Sender<Message>,
    changed: &Sender<Nudge>,
    nudges: &Receiver<Nudge>,
) {
    let root = Path::new(folder);
    let mut watcher: Option<RecommendedWatcher> = None;
    let mut known = Known::new();
    let mut before: Option<HashMap<String, Stamp>> = None;
    let mut sent: Option<(Vec<Track>, bool)> = None;
    let send = |read| {
        messages
            .send(Message::Files {
                folder: folder.to_owned(),
                read,
            })
            .is_ok()
    };
    loop {
        // Watched before it is read, so a file that lands in between is not missed.
        if watcher.is_none() {
            watcher = watch(root, changed.clone());
        }
        let mut wait = if watcher.is_some() {
            None
        } else {
            Some(LOOK_AGAIN)
        };
        let began = Instant::now();
        let listing = list(root);
        let pause = (began.elapsed() * 20).clamp(SETTLE / 2, LOOK_AGAIN);
        match listing {
            Ok(Listing { found, is_whole }) => {
                let is_first = before.is_none();
                let marked = settled(found, before.as_ref(), SystemTime::now());
                before = Some(marked.iter().map(stamp_of).collect());
                let has_changing = marked.iter().any(|(_, is_settled)| !is_settled);
                if has_changing {
                    wait = Some(SETTLE);
                }
                // An empty folder can also be the place of a drive that is not connected.
                let is_whole = is_whole && !has_changing && !marked.is_empty();
                let read = |known: &Known, is_done| FolderRead::Found {
                    files: tracks(&marked, known),
                    is_whole,
                    is_done,
                };
                known.retain(|relative, _| {
                    marked.iter().any(|(file, _)| file.relative == *relative)
                });
                // The names show at once; reading the tags of a large folder takes a while.
                if is_first && !marked.is_empty() && !send(read(&known, false)) {
                    return;
                }
                let mut helper = Helper::default();
                for (file, _) in marked.iter().filter(|(_, is_settled)| *is_settled) {
                    if known
                        .get(&file.relative)
                        .is_some_and(|(stamp, _)| *stamp == file.stamp)
                    {
                        continue;
                    }
                    match nudges.try_recv() {
                        Ok(Nudge::Stop) => return,
                        Ok(Nudge::Changed) => wait = Some(SETTLE),
                        Err(_) => {}
                    }
                    known.insert(file.relative.clone(), (file.stamp, helper.tags(&file.path)));
                }
                let result = (tracks(&marked, &known), is_whole);
                if sent.as_ref() != Some(&result) {
                    if !send(read(&known, true)) {
                        return;
                    }
                    sent = Some(result);
                }
            }
            Err(error) => {
                watcher = None;
                before = None;
                sent = None;
                let problem = if error.kind() == ErrorKind::PermissionDenied {
                    FolderProblem::NotAllowed
                } else {
                    FolderProblem::Missing
                };
                if !send(FolderRead::Failed(problem)) {
                    return;
                }
                wait = Some(LOOK_AGAIN);
            }
        }
        let nudge = match wait {
            Some(wait) => match nudges.recv_timeout(wait) {
                Ok(nudge) => nudge,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => return,
            },
            None => match nudges.recv() {
                Ok(nudge) => nudge,
                Err(_) => return,
            },
        };
        // One copied file causes many events; they are answered together.
        if matches!(nudge, Nudge::Stop) || is_stopped_after(nudges, pause) {
            return;
        }
    }
}

fn is_stopped_after(nudges: &Receiver<Nudge>, pause: Duration) -> bool {
    std::thread::sleep(pause);
    nudges.try_iter().any(|nudge| matches!(nudge, Nudge::Stop))
}

fn stamp_of((found, _): &(Found, bool)) -> (String, Stamp) {
    (found.relative.clone(), found.stamp)
}

fn watch(root: &Path, changed: Sender<Nudge>) -> Option<RecommendedWatcher> {
    // macOS reports real paths, which differ from the chosen one when that is a link.
    let real = root.canonicalize().unwrap_or_else(|_| root.to_owned());
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
        if event.map_or(true, |event| matters(&real, &event)) {
            let _ = changed.send(Nudge::Changed);
        }
    })
    .ok()?;
    watcher.watch(root, RecursiveMode::Recursive).ok()?;
    Some(watcher)
}

// A folder can hold a lot besides music, and every change there would read it all again.
fn matters(root: &Path, event: &Event) -> bool {
    let is_quiet = matches!(
        event.kind,
        EventKind::Access(_) | EventKind::Modify(ModifyKind::Metadata(_))
    );
    if event.need_rescan() || event.paths.is_empty() {
        return true;
    }
    !is_quiet
        && event.paths.iter().any(|path| {
            let inside = path.strip_prefix(root).unwrap_or(path);
            let is_hidden = inside
                .components()
                .any(|part| part.as_os_str().to_string_lossy().starts_with('.'));
            let is_folder = matches!(event.kind, EventKind::Remove(RemoveKind::Folder))
                || path.extension().is_none()
                || path.is_dir();
            !is_hidden && (is_music(path) || is_folder)
        })
}

// A file that is still being written grows or was touched a moment ago; it is looked at again.
fn settled(
    found: Vec<Found>,
    before: Option<&HashMap<String, Stamp>>,
    now: SystemTime,
) -> Vec<(Found, bool)> {
    found
        .into_iter()
        .map(|found| {
            let is_settled = match before {
                Some(before) => before.get(&found.relative) == Some(&found.stamp),
                None => now
                    .duration_since(found.stamp.modified)
                    .map_or(true, |age| age >= SETTLE * 2),
            };
            (found, is_settled)
        })
        .collect()
}

// A known file that is being changed stays, or it would lose its place in the playlist.
fn tracks(marked: &[(Found, bool)], known: &Known) -> Vec<Track> {
    marked
        .iter()
        .filter(|(found, is_settled)| *is_settled || known.contains_key(&found.relative))
        .map(|(found, _)| {
            let tags = known
                .get(&found.relative)
                .map(|(_, tags)| tags.clone())
                .unwrap_or_default();
            Track {
                id: file_id(&found.relative),
                title: tags.title.unwrap_or_else(|| name_of(&found.path)),
                artist: tags.artist,
                seconds: tags.seconds,
                is_default: false,
                source: None,
                license: None,
            }
        })
        .collect()
}

fn name_of(path: &Path) -> String {
    path.file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

struct Listing {
    found: Vec<Found>,
    // False when something could not be read, so a file that is not listed may still be there.
    is_whole: bool,
}

fn list(root: &Path) -> std::io::Result<Listing> {
    let mut found = Vec::new();
    let mut is_whole = true;
    let mut folders = vec![(root.to_path_buf(), 0)];
    let mut left = MOST_ENTRIES;
    while let Some((folder, depth)) = folders.pop() {
        let entries = match std::fs::read_dir(&folder) {
            Ok(entries) => entries,
            Err(error) if depth == 0 => return Err(error),
            Err(_) => {
                is_whole = false;
                continue;
            }
        };
        for entry in entries {
            if left == 0 {
                is_whole = false;
                folders.clear();
                break;
            }
            left -= 1;
            let Ok(entry) = entry else {
                is_whole = false;
                continue;
            };
            let path = entry.path();
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            // `DirEntry::metadata` does not follow links, so a link never leads out of the folder.
            let Ok(metadata) = entry.metadata() else {
                is_whole = false;
                continue;
            };
            if metadata.is_dir() && depth < DEEPEST {
                folders.push((path, depth + 1));
            } else if metadata.is_file() && is_music(&path) && metadata.len() > 0 {
                let Some(relative) = relative(root, &path) else {
                    continue;
                };
                found.push(Found {
                    relative,
                    path,
                    stamp: Stamp {
                        size: metadata.len(),
                        modified: metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH),
                    },
                });
            }
        }
    }
    found.sort_by_cached_key(|file| file.relative.to_lowercase());
    is_whole &= found.len() <= MOST_FILES;
    found.truncate(MOST_FILES);
    Ok(Listing { found, is_whole })
}

fn relative(root: &Path, path: &Path) -> Option<String> {
    let parts: Option<Vec<&str>> = path
        .strip_prefix(root)
        .ok()?
        .iter()
        .map(|part| part.to_str())
        .collect();
    Some(parts?.join("/"))
}

fn is_music(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| TYPES.contains(&extension.to_ascii_lowercase().as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(root: &Path) -> Vec<String> {
        list(root)
            .unwrap()
            .found
            .into_iter()
            .map(|file| file.relative)
            .collect()
    }

    #[test]
    fn only_music_and_folders_make_it_read_again() {
        let root = Path::new("/music");
        let matters = |path: &str, kind| matters(root, &Event::new(kind).add_path(path.into()));
        let create = EventKind::Create(notify::event::CreateKind::Any);
        let remove = EventKind::Remove(RemoveKind::Any);
        assert!(matters("/music/a.mp3", create));
        assert!(matters("/music/album/b.FLAC", remove));
        assert!(matters("/music/album", remove));
        assert!(!matters("/music/project/main.rs", create));
        assert!(!matters("/music/project/.git/index", create));
        assert!(!matters(
            "/music/a.mp3",
            EventKind::Access(notify::event::AccessKind::Any)
        ));
        assert!(super::matters(root, &Event::new(EventKind::Any)));
    }

    #[test]
    fn finds_music_in_subfolders_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("Night")).unwrap();
        for name in [
            "b.MP3",
            "a.flac",
            "Night/c.ogg",
            "cover.jpg",
            ".hidden.mp3",
            "song.mp3.part",
        ] {
            std::fs::write(dir.path().join(name), "x").unwrap();
        }
        std::fs::write(dir.path().join("empty.mp3"), "").unwrap();
        assert_eq!(names(dir.path()), ["a.flac", "b.MP3", "Night/c.ogg"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_subfolder_that_can_not_be_read_is_not_taken_for_empty() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a.mp3"), "x").unwrap();
        assert!(list(dir.path()).unwrap().is_whole);
        let closed = dir.path().join("closed");
        std::fs::create_dir(&closed).unwrap();
        let allow = |mode| {
            std::fs::set_permissions(&closed, std::fs::Permissions::from_mode(mode)).unwrap();
        };
        allow(0o000);
        let can_read_anything = std::fs::read_dir(&closed).is_ok();
        let listing = list(dir.path()).unwrap();
        allow(0o700);
        assert_eq!(listing.found.len(), 1);
        assert_eq!(listing.is_whole, can_read_anything);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_does_not_lead_out_of_the_folder() {
        let outside = tempfile::tempdir().unwrap();
        std::fs::write(outside.path().join("secret.mp3"), "x").unwrap();
        let dir = tempfile::tempdir().unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("link")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret.mp3"), dir.path().join("s.mp3"))
            .unwrap();
        assert!(names(dir.path()).is_empty());
    }

    #[test]
    fn a_file_that_still_grows_waits_until_it_stops() {
        let now = SystemTime::now();
        let file = |size| {
            vec![Found {
                relative: "a.mp3".into(),
                path: "a.mp3".into(),
                stamp: Stamp {
                    size,
                    modified: now,
                },
            }]
        };
        let first = settled(file(10), None, now);
        assert!(!first[0].1);
        let before: HashMap<String, Stamp> = first.iter().map(stamp_of).collect();
        let second = settled(file(20), Some(&before), now);
        assert!(!second[0].1);
        assert!(tracks(&second, &Known::new()).is_empty());
        let before: HashMap<String, Stamp> = second.iter().map(stamp_of).collect();
        let third = settled(file(20), Some(&before), now);
        assert!(third[0].1);
    }

    #[test]
    fn a_new_file_and_a_deleted_one_are_reported() {
        let dir = tempfile::tempdir().unwrap();
        let (sender, messages) = channel();
        let folder = dir.path().to_string_lossy().into_owned();
        let reader = Reader::start(folder, sender).unwrap();
        let until = |wanted: usize| {
            let end = std::time::Instant::now() + Duration::from_secs(20);
            while std::time::Instant::now() < end {
                if let Ok(Message::Files {
                    read:
                        FolderRead::Found {
                            files,
                            is_done: true,
                            ..
                        },
                    ..
                }) = messages.recv_timeout(Duration::from_secs(20))
                    && files.len() == wanted
                {
                    return true;
                }
            }
            false
        };
        assert!(until(0));
        std::fs::write(dir.path().join("a.mp3"), "x").unwrap();
        assert!(until(1));
        std::fs::remove_file(dir.path().join("a.mp3")).unwrap();
        assert!(until(0));
        drop(reader);
    }
}
