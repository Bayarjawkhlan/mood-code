use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use mood_protocol::previews::MAX_FILE_PIECE_BYTES;
use mood_protocol::{Command, CommandResult, ErrorCode, Outcome};
use tokio::io::AsyncWriteExt;
use tokio::sync::Semaphore;

use super::Environments;
use super::sync::is_key;
use crate::error::{AppError, AppResult};

// Matches REMOTE_ROOT_SCHEME in `src/features/environments/mirror.ts`.
const SCHEME: &str = "moodenv://";
// Matches REMOTE_PREVIEW_ROOT in `src/features/previews/constants.ts`. No real path starts with it.
const URI_ROOT: &str = "/@environments/";
const FOLDER: &str = "environment-files";
const PARTS: &str = "parts";
const FILES: &str = "files";
const MAX_KEPT_BYTES: u64 = 4 * 1024 * 1024 * 1024;
const MAX_STARTS: u32 = 3;
const MAX_TRIES: u32 = 6;
const RETRY_WAIT: Duration = Duration::from_secs(3);

// A page can name many files at once. The other computer refuses a device with too many open requests, the ones that
// have nothing to do with files too.
static ASKS: Semaphore = Semaphore::const_new(4);

pub fn is_remote(path: &str) -> bool {
    path.starts_with(SCHEME)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Place {
    environment_id: String,
    project_id: String,
    relative: String,
}

impl Place {
    pub fn of(path: &str) -> AppResult<Self> {
        path.strip_prefix(SCHEME)
            .and_then(Self::from_parts)
            .ok_or_else(|| AppError::msg("That path is not in a project on the other computer."))
    }

    pub fn of_uri(decoded: &str) -> Option<Self> {
        Self::from_parts(decoded.strip_prefix(URI_ROOT)?)
    }

    fn from_parts(rest: &str) -> Option<Self> {
        let mut parts = rest.splitn(3, '/');
        let (environment_id, project_id, relative) = (parts.next()?, parts.next()?, parts.next()?);
        let is_plain = !relative.is_empty()
            && Path::new(relative)
                .components()
                .all(|part| matches!(part, Component::Normal(_)));
        (is_key(environment_id) && is_key(project_id) && is_plain).then(|| Self {
            environment_id: environment_id.to_owned(),
            project_id: project_id.to_owned(),
            relative: relative.to_owned(),
        })
    }

    pub fn name(&self) -> &Path {
        Path::new(&self.relative)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Version {
    pub size: u64,
    pub modified_ms: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Loaded {
    Here(PathBuf, Version),
    TooLarge(Version),
    Cancelled,
}

struct Known {
    version: Version,
    used: Instant,
}

#[derive(Default)]
struct Index {
    known: HashMap<PathBuf, Known>,
    turns: HashMap<PathBuf, Arc<tokio::sync::Mutex<()>>>,
    cancelled: HashSet<PathBuf>,
}

// Copies of files from other computers, for the previews. They last until the app starts again.
#[derive(Clone, Default)]
pub struct Copies(Arc<Inner>);

#[derive(Default)]
struct Inner {
    folder: OnceLock<PathBuf>,
    index: Mutex<Index>,
}

type Piece = (Version, Vec<u8>);

impl Copies {
    pub fn init(&self, data_dir: &Path) {
        let folder = data_dir.join(FOLDER);
        if let Err(error) = std::fs::remove_dir_all(&folder)
            && error.kind() != std::io::ErrorKind::NotFound
        {
            eprintln!("Could not remove old copies of remote files: {error}");
        }
        let _ = self.0.folder.set(folder);
    }

    fn folder(&self) -> AppResult<&PathBuf> {
        self.0
            .folder
            .get()
            .ok_or_else(|| AppError::msg("Files from other computers are unavailable."))
    }

    fn change<T>(&self, change: impl FnOnce(&mut Index) -> T) -> AppResult<T> {
        self.0
            .index
            .lock()
            .map(|mut index| change(&mut index))
            .map_err(|_| AppError::msg("Files from other computers are unavailable."))
    }

    // The folder that stands for the project; what lies in it may be shown together.
    pub fn root_of(&self, place: &Place) -> AppResult<PathBuf> {
        Ok(self
            .folder()?
            .join(FILES)
            .join(&place.environment_id)
            .join(&place.project_id))
    }

    pub fn path_of(&self, place: &Place) -> AppResult<PathBuf> {
        Ok(self.root_of(place)?.join(&place.relative))
    }

    fn known(&self, path: &Path) -> Option<Version> {
        let version = self
            .change(|index| {
                let known = index.known.get_mut(path)?;
                known.used = Instant::now();
                Some(known.version)
            })
            .ok()??;
        let size = std::fs::metadata(path).ok()?.len();
        (size == version.size).then_some(version)
    }

    // The copy an address with its version asks for, without a word to the other computer.
    pub fn at_version(&self, place: &Place, modified_ms: u64) -> Option<PathBuf> {
        let path = self.path_of(place).ok()?;
        (self.known(&path)?.modified_ms == modified_ms).then_some(path)
    }

    pub fn cancel(&self, place: &Place) -> AppResult<()> {
        let path = self.path_of(place)?;
        self.change(|index| {
            if index.turns.contains_key(&path) {
                index.cancelled.insert(path);
            }
        })
    }

    pub async fn version(&self, environments: &Environments, place: &Place) -> AppResult<Version> {
        ask(environments, place, 0, 0)
            .await
            .map(|(version, _)| version)
            .map_err(|(error, _)| error)
    }

    pub async fn load(
        &self,
        environments: &Environments,
        place: &Place,
        limit: u64,
        on_progress: impl Fn(u64),
    ) -> AppResult<Loaded> {
        self.load_with(place, limit, on_progress, |offset, max| {
            ask(environments, place, offset, max)
        })
        .await
    }

    async fn load_with<F>(
        &self,
        place: &Place,
        limit: u64,
        on_progress: impl Fn(u64),
        ask: impl Fn(u64, u32) -> F,
    ) -> AppResult<Loaded>
    where
        F: Future<Output = Result<Piece, (AppError, bool)>>,
    {
        let path = self.path_of(place)?;
        let turn = self.change(|index| Arc::clone(index.turns.entry(path.clone()).or_default()))?;
        let held = turn.lock().await;
        let loaded = self.load_now(&path, limit, on_progress, ask).await;
        drop(held);
        self.change(|index| {
            index.cancelled.remove(&path);
            // One for the index and one here: nobody else waits for this file.
            if Arc::strong_count(&turn) <= 2 {
                index.turns.remove(&path);
            }
        })?;
        loaded
    }

    async fn load_now<F>(
        &self,
        path: &Path,
        limit: u64,
        on_progress: impl Fn(u64),
        ask: impl Fn(u64, u32) -> F,
    ) -> AppResult<Loaded>
    where
        F: Future<Output = Result<Piece, (AppError, bool)>>,
    {
        let (mut version, _) = ask_again(|| ask(0, 0)).await?;
        if self.known(path) == Some(version) {
            return Ok(Loaded::Here(path.to_owned(), version));
        }
        for _ in 0..MAX_STARTS {
            if version.size > limit {
                return Ok(Loaded::TooLarge(version));
            }
            let parts = self.folder()?.join(PARTS);
            tokio::fs::create_dir_all(&parts).await?;
            let part = parts.join(uuid::Uuid::new_v4().to_string());
            let fetched = self.fetch(path, &part, version, &on_progress, &ask).await;
            match fetched {
                Ok(Fetched::Whole) => {
                    self.keep(path, &part, version)?;
                    return Ok(Loaded::Here(path.to_owned(), version));
                }
                other => {
                    let _ = tokio::fs::remove_file(&part).await;
                    match other? {
                        Fetched::Changed(next) => version = next,
                        _ => return Ok(Loaded::Cancelled),
                    }
                }
            }
        }
        Err(AppError::msg(
            "The file keeps changing on the other computer. Try again in a moment.",
        ))
    }

    async fn fetch<F>(
        &self,
        path: &Path,
        part: &Path,
        version: Version,
        on_progress: &impl Fn(u64),
        ask: &impl Fn(u64, u32) -> F,
    ) -> AppResult<Fetched>
    where
        F: Future<Output = Result<Piece, (AppError, bool)>>,
    {
        let mut file = tokio::fs::File::create(part).await?;
        let mut offset = 0;
        while offset < version.size {
            if self.change(|index| index.cancelled.contains(path))? {
                return Ok(Fetched::Cancelled);
            }
            let (now, bytes) = ask_again(|| ask(offset, MAX_FILE_PIECE_BYTES)).await?;
            if now != version || bytes.is_empty() {
                return Ok(Fetched::Changed(now));
            }
            file.write_all(&bytes).await?;
            offset += bytes.len() as u64;
            on_progress(offset);
        }
        file.flush().await?;
        Ok(Fetched::Whole)
    }

    fn keep(&self, path: &Path, part: &Path, version: Version) -> AppResult<()> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::rename(part, path)?;
        self.change(|index| {
            let used = Instant::now();
            index.known.insert(path.to_owned(), Known { version, used });
            for old in too_many(&index.known, path, MAX_KEPT_BYTES) {
                index.known.remove(&old);
                let _ = std::fs::remove_file(old);
            }
        })
    }
}

async fn ask_again<F>(ask: impl Fn() -> F) -> AppResult<Piece>
where
    F: Future<Output = Result<Piece, (AppError, bool)>>,
{
    let mut tries = 1;
    loop {
        match ask().await {
            Ok(piece) => return Ok(piece),
            Err((_, true)) if tries < MAX_TRIES => {
                tries += 1;
                tokio::time::sleep(RETRY_WAIT).await;
            }
            Err((error, _)) => return Err(error),
        }
    }
}

enum Fetched {
    Whole,
    Changed(Version),
    Cancelled,
}

// The copies that were not used for the longest time, until the rest fits.
fn too_many(known: &HashMap<PathBuf, Known>, newest: &Path, max: u64) -> Vec<PathBuf> {
    let mut total: u64 = known.values().map(|known| known.version.size).sum();
    let mut by_use: Vec<_> = known.iter().filter(|(path, _)| *path != newest).collect();
    by_use.sort_by_key(|(_, known)| known.used);
    let mut gone = Vec::new();
    for (path, known) in by_use {
        if total <= max {
            break;
        }
        total -= known.version.size;
        gone.push(path.clone());
    }
    gone
}

// The error says whether asking again may help.
async fn ask(
    environments: &Environments,
    place: &Place,
    offset: u64,
    max_bytes: u32,
) -> Result<Piece, (AppError, bool)> {
    let command = Command::FilePiece {
        project_id: place.project_id.clone(),
        path: place.relative.clone(),
        offset,
        max_bytes: Some(max_bytes),
    };
    let unreadable = || {
        let error = AppError::msg("The other computer did not send the file.");
        (error, false)
    };
    let _turn = ASKS.acquire().await;
    match environments.request(&place.environment_id, command).await {
        Outcome::Ok { result } => match *result {
            CommandResult::FilePiece {
                size,
                modified_ms,
                data,
                ..
            } => {
                let bytes = STANDARD.decode(data).map_err(|_| unreadable())?;
                Ok((Version { size, modified_ms }, bytes))
            }
            _ => Err(unreadable()),
        },
        Outcome::Error { error } if error.code == ErrorCode::UnknownCommand => {
            let message = "Update Mood Code on the other computer to see this file.";
            Err((AppError::msg(message), false))
        }
        Outcome::Error { error } => Err((AppError::msg(error.message), error.retryable)),
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::*;

    fn copies() -> (tempfile::TempDir, Copies) {
        let dir = tempfile::tempdir().unwrap();
        let copies = Copies::default();
        copies.init(dir.path());
        (dir, copies)
    }

    fn place() -> Place {
        Place::of("moodenv://env-1/project_1/site/a page.html").unwrap()
    }

    fn version(size: usize, modified_ms: u64) -> Version {
        Version {
            size: size as u64,
            modified_ms,
        }
    }

    fn cut(file: &[u8], offset: u64, max: u32) -> Vec<u8> {
        let start = usize::try_from(offset).unwrap().min(file.len());
        let end = (start + max as usize).min(file.len());
        file[start..end].to_vec()
    }

    #[test]
    fn a_place_stays_inside_its_project() {
        assert_eq!(place().name(), Path::new("site/a page.html"));
        assert_eq!(
            Place::of_uri("/@environments/env-1/project_1/site/a page.html"),
            Some(place())
        );
        for path in [
            "moodenv://env-1",
            "moodenv://env-1/project_1",
            "moodenv://env-1/project_1/",
            "moodenv://env-1/project_1/../x.md",
            "moodenv://env-1/project_1/a/../../x.md",
            "moodenv://env-1/project_1//etc/passwd",
            "moodenv://../project_1/x.md",
            "moodenv://env-1/../x.md",
            "/Users/me/x.md",
        ] {
            assert!(Place::of(path).is_err(), "{path}");
        }
        assert_eq!(Place::of_uri("/Users/me/x.md"), None);
    }

    #[tokio::test]
    async fn a_file_comes_in_pieces_and_is_not_fetched_twice() {
        let (_dir, copies) = copies();
        let file = vec![7u8; MAX_FILE_PIECE_BYTES as usize * 2 + 10];
        let asked = AtomicU32::new(0);
        let seen = Mutex::new(Vec::new());
        let now = version(file.len(), 5);
        let ask = |offset, max| {
            asked.fetch_add(1, Ordering::Relaxed);
            let piece = cut(&file, offset, max);
            async move { Ok((now, piece)) }
        };
        let note = |bytes| seen.lock().unwrap().push(bytes);
        let path = copies.path_of(&place()).unwrap();
        let loaded = copies.load_with(&place(), u64::MAX, note, ask).await;
        assert_eq!(loaded.unwrap(), Loaded::Here(path.clone(), now));
        assert_eq!(std::fs::read(&path).unwrap(), file);
        assert_eq!(asked.load(Ordering::Relaxed), 4);
        assert_eq!(seen.lock().unwrap().last(), Some(&(file.len() as u64)));

        copies.load_with(&place(), 1, |_| (), ask).await.unwrap();
        assert_eq!(asked.load(Ordering::Relaxed), 5);
        assert_eq!(copies.at_version(&place(), 5), Some(path));
        assert_eq!(copies.at_version(&place(), 6), None);
    }

    #[tokio::test]
    async fn a_file_over_the_limit_is_only_measured() {
        let (_dir, copies) = copies();
        let now = version(100, 1);
        let loaded = copies
            .load_with(
                &place(),
                99,
                |_| (),
                |offset, max| {
                    assert_eq!((offset, max), (0, 0));
                    async move { Ok((now, Vec::new())) }
                },
            )
            .await;
        assert_eq!(loaded.unwrap(), Loaded::TooLarge(now));
    }

    #[tokio::test]
    async fn a_file_that_changes_on_the_way_starts_again() {
        let (_dir, copies) = copies();
        let old = vec![1u8; MAX_FILE_PIECE_BYTES as usize + 1];
        let new = b"short".to_vec();
        let asked = AtomicU32::new(0);
        let loaded = copies
            .load_with(
                &place(),
                u64::MAX,
                |_| (),
                |offset, max| {
                    let is_old = asked.fetch_add(1, Ordering::Relaxed) < 2;
                    let (file, at) = if is_old { (&old, 1) } else { (&new, 2) };
                    let piece = (version(file.len(), at), cut(file, offset, max));
                    async move { Ok(piece) }
                },
            )
            .await;
        let path = copies.path_of(&place()).unwrap();
        assert_eq!(loaded.unwrap(), Loaded::Here(path.clone(), version(5, 2)));
        assert_eq!(std::fs::read(path).unwrap(), new);
    }

    #[tokio::test]
    async fn a_cancelled_load_leaves_nothing_behind() {
        let (dir, copies) = copies();
        let file = vec![1u8; MAX_FILE_PIECE_BYTES as usize * 4];
        let now = version(file.len(), 1);
        let cancel = |_| copies.cancel(&place()).unwrap();
        let ask = |offset, max| {
            let piece = cut(&file, offset, max);
            async move { Ok((now, piece)) }
        };
        let loaded = copies.load_with(&place(), u64::MAX, cancel, ask).await;
        assert_eq!(loaded.unwrap(), Loaded::Cancelled);
        let parts = dir.path().join(FOLDER).join(PARTS);
        assert_eq!(std::fs::read_dir(parts).unwrap().count(), 0);
        let again = copies.load_with(&place(), u64::MAX, |_| (), ask).await;
        assert!(matches!(again.unwrap(), Loaded::Here(..)));
    }

    #[tokio::test(start_paused = true)]
    async fn a_lost_connection_is_waited_for_and_a_refusal_is_not() {
        let (_dir, copies) = copies();
        let now = version(3, 1);
        let asked = AtomicU32::new(0);
        let loaded = copies
            .load_with(
                &place(),
                u64::MAX,
                |_| (),
                |_, max| {
                    let turn = asked.fetch_add(1, Ordering::Relaxed);
                    async move {
                        match (max, turn) {
                            (0, _) => Ok((now, Vec::new())),
                            (_, 1 | 2) => Err((AppError::msg("offline"), true)),
                            _ => Ok((now, b"abc".to_vec())),
                        }
                    }
                },
            )
            .await;
        assert!(matches!(loaded.unwrap(), Loaded::Here(..)));
        let other = Place::of("moodenv://env-1/project_1/b.md").unwrap();
        let refused = copies
            .load_with(
                &other,
                u64::MAX,
                |_| (),
                |_, max| async move {
                    if max == 0 {
                        Ok((now, Vec::new()))
                    } else {
                        Err((AppError::msg("outside"), false))
                    }
                },
            )
            .await;
        assert_eq!(refused.unwrap_err().to_string(), "outside");
    }

    #[test]
    fn the_copies_used_longest_ago_make_room() {
        let start = Instant::now();
        let known: HashMap<PathBuf, Known> = [("a", 3), ("b", 1), ("c", 2), ("new", 0)]
            .into_iter()
            .map(|(name, age)| {
                let used = start + Duration::from_secs(10 - age);
                let version = version(10, 1);
                (PathBuf::from(name), Known { version, used })
            })
            .collect();
        let gone = too_many(&known, Path::new("new"), 25);
        assert_eq!(gone, [PathBuf::from("a"), PathBuf::from("c")]);
        assert_eq!(
            too_many(&known, Path::new("new"), 40),
            Vec::<PathBuf>::new()
        );
    }

    #[test]
    fn old_copies_go_when_the_app_starts() {
        let (dir, copies) = copies();
        let path = copies.path_of(&place()).unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "x").unwrap();
        std::fs::write(dir.path().join("state.json"), "{}").unwrap();
        Copies::default().init(dir.path());
        assert!(!path.exists());
        assert!(dir.path().join("state.json").exists());
    }
}
