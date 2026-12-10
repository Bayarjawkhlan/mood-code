use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::agents::AgentKind;
use crate::error::{AppError, AppResult};

use super::{claude, codex, gemini, opencode};

const CACHE_FILE: &str = "usage-cache.json";
// Bump when a parser changes what it reads, so every file is read again.
const CACHE_VERSION: u32 = 1;
// The widest range is 90 days; a day more covers the local-midnight start of its first day.
pub const KEEP_MS: i64 = 91 * 24 * 60 * 60 * 1000;
const MAX_DEPTH: usize = 6;

#[derive(Serialize, Deserialize, Default, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    // Input read at the full price: neither written to nor read from the cache.
    pub input: u64,
    pub cache_write: u64,
    // The part of `cache_write` kept for an hour, which Anthropic prices higher.
    pub cache_write_1h: u64,
    pub cache_read: u64,
    // Includes reasoning tokens.
    pub output: u64,
}

impl Tokens {
    pub fn processed(&self) -> u64 {
        self.input + self.cache_write + self.cache_read + self.output
    }

    pub fn add(&mut self, other: &Tokens) {
        self.input += other.input;
        self.cache_write += other.cache_write;
        self.cache_write_1h += other.cache_write_1h;
        self.cache_read += other.cache_read;
        self.output += other.output;
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Record {
    // Unix milliseconds.
    pub at: i64,
    pub model: String,
    pub session: String,
    // Counts a message once when a resumed or forked session copies it into another file.
    pub key: Option<u64>,
    pub tokens: Tokens,
}

// FNV-1a: stable across Rust releases, unlike `DefaultHasher`, so keys in the cache file stay comparable.
pub fn key_of(parts: &[&str]) -> u64 {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for (index, part) in parts.iter().enumerate() {
        if index > 0 {
            hash ^= u64::from(b':');
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
        for byte in part.bytes() {
            hash ^= u64::from(byte);
            hash = hash.wrapping_mul(0x0100_0000_01b3);
        }
    }
    hash
}

// Lines can be megabytes long (tool results, pasted files), so one buffer is reused for all of them.
pub fn for_each_line(mut reader: impl std::io::BufRead, mut each: impl FnMut(&[u8])) {
    let mut buffer = Vec::new();
    loop {
        buffer.clear();
        match reader.read_until(b'\n', &mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(_) => each(&buffer),
        }
    }
}

pub fn parse_time(text: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(text)
        .ok()
        .map(|time| time.timestamp_millis())
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Format {
    Claude,
    Codex,
    Gemini,
    OpenCode,
}

impl Format {
    pub fn provider(self) -> AgentKind {
        match self {
            Self::Claude => AgentKind::Claude,
            Self::Codex => AgentKind::Codex,
            Self::Gemini => AgentKind::Gemini,
            Self::OpenCode => AgentKind::OpenCode,
        }
    }
}

// One record as stored: time, model index, session index, key, tokens. Tuples keep the cache file small.
type Row = (i64, u32, u32, Option<u64>, [u64; 5]);

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct FileEntry {
    format: Format,
    size: u64,
    modified: i64,
    models: Vec<String>,
    sessions: Vec<String>,
    rows: Vec<Row>,
}

pub struct View<'a> {
    pub at: i64,
    pub model: &'a str,
    pub session: &'a str,
    pub key: Option<u64>,
    pub tokens: Tokens,
}

impl FileEntry {
    fn new(file: &Found, records: Vec<Record>) -> Self {
        let mut models: Vec<String> = Vec::new();
        let mut sessions: Vec<String> = Vec::new();
        let intern = |list: &mut Vec<String>, value: String| -> u32 {
            let index = list
                .iter()
                .position(|known| *known == value)
                .unwrap_or_else(|| {
                    list.push(value);
                    list.len() - 1
                });
            u32::try_from(index).unwrap_or(u32::MAX)
        };
        let rows = records
            .into_iter()
            .map(|record| {
                let tokens = record.tokens;
                (
                    record.at,
                    intern(&mut models, record.model),
                    intern(&mut sessions, record.session),
                    record.key,
                    [
                        tokens.input,
                        tokens.cache_write,
                        tokens.cache_write_1h,
                        tokens.cache_read,
                        tokens.output,
                    ],
                )
            })
            .collect();
        Self {
            format: file.format,
            size: file.size,
            modified: file.modified,
            models,
            sessions,
            rows,
        }
    }

    pub fn provider(&self) -> AgentKind {
        self.format.provider()
    }

    #[cfg(test)]
    pub fn for_test(format: Format, records: Vec<Record>) -> Self {
        let file = Found {
            path: PathBuf::new(),
            format,
            size: 0,
            modified: 0,
        };
        Self::new(&file, records)
    }

    pub fn records(&self) -> impl Iterator<Item = View<'_>> {
        self.rows
            .iter()
            .filter_map(|(at, model, session, key, tokens)| {
                Some(View {
                    at: *at,
                    model: self.models.get(*model as usize)?,
                    session: self.sessions.get(*session as usize)?,
                    key: *key,
                    tokens: Tokens {
                        input: tokens[0],
                        cache_write: tokens[1],
                        cache_write_1h: tokens[2],
                        cache_read: tokens[3],
                        output: tokens[4],
                    },
                })
            })
    }
}

#[derive(Serialize, Deserialize)]
pub struct Index {
    version: u32,
    // Sorted by path, so the same copy of a duplicated message wins on every scan.
    pub files: BTreeMap<PathBuf, FileEntry>,
    #[serde(skip)]
    pub scanned_at: i64,
}

impl Default for Index {
    fn default() -> Self {
        Self {
            version: CACHE_VERSION,
            files: BTreeMap::new(),
            scanned_at: 0,
        }
    }
}

#[derive(Default, Clone)]
pub struct UsageLogs(pub Arc<Mutex<Option<Index>>>);

#[derive(Debug, Clone, PartialEq)]
pub struct Source {
    pub format: Format,
    pub path: PathBuf,
}

#[derive(Debug, Clone)]
struct Found {
    path: PathBuf,
    format: Format,
    size: u64,
    modified: i64,
}

pub struct Scanned {
    #[cfg_attr(
        not(test),
        allow(
            dead_code,
            reason = "tests check that a refresh reads only changed files"
        )
    )]
    pub read: usize,
    pub changed: bool,
}

// Reads only files that are new or whose size or modified time changed since the last scan; drops files that
// are gone or older than the widest range.
pub fn refresh(index: &mut Index, sources: &[Source], now: i64) -> Scanned {
    let since = now - KEEP_MS;
    let mut found: Vec<Found> = Vec::new();
    for source in sources {
        discover(source, since, &mut found);
    }
    found.sort_by(|a, b| a.path.cmp(&b.path));
    found.dedup_by(|a, b| a.path == b.path);

    let stale: Vec<Found> = found
        .iter()
        .filter(|file| {
            index.files.get(&file.path).is_none_or(|entry| {
                entry.size != file.size
                    || entry.modified != file.modified
                    || entry.format != file.format
            })
        })
        .cloned()
        .collect();
    let before = index.files.len();
    let keep: HashMap<&Path, ()> = found.iter().map(|file| (file.path.as_path(), ())).collect();
    index
        .files
        .retain(|path, _| keep.contains_key(path.as_path()));
    let removed = before != index.files.len();

    let parsed = parse_all(stale, since);
    let read = parsed.len();
    for (path, entry) in parsed {
        index.files.insert(path, entry);
    }
    Scanned {
        read,
        changed: removed || read > 0,
    }
}

fn parse_all(files: Vec<Found>, since: i64) -> Vec<(PathBuf, FileEntry)> {
    let workers = std::thread::available_parallelism()
        .map_or(4, usize::from)
        .clamp(1, 8)
        .min(files.len().max(1));
    let next = AtomicUsize::new(0);
    let results = Mutex::new(Vec::with_capacity(files.len()));
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    let index = next.fetch_add(1, Ordering::Relaxed);
                    let Some(file) = files.get(index) else { break };
                    if let Some(records) = parse_file(file, since)
                        && let Ok(mut done) = results.lock()
                    {
                        done.push((file.path.clone(), FileEntry::new(file, records)));
                    }
                }
            });
        }
    });
    results.into_inner().unwrap_or_default()
}

// A file that cannot be read is left out, so one bad log never hides the rest. It is not remembered as empty:
// the next scan reads it again, which matters for a database copied while its owner was writing.
fn parse_file(file: &Found, since: i64) -> Option<Vec<Record>> {
    match read_file(file, since) {
        Ok(records) => Some(
            records
                .into_iter()
                .filter(|record| record.at >= since && record.tokens.processed() > 0)
                .collect(),
        ),
        Err(error) => {
            eprintln!("Could not read usage from {}: {error}", file.path.display());
            None
        }
    }
}

fn read_file(file: &Found, since: i64) -> std::io::Result<Vec<Record>> {
    if file.format == Format::OpenCode {
        return opencode::read(&file.path, since);
    }
    let reader = std::io::BufReader::with_capacity(1 << 16, std::fs::File::open(&file.path)?);
    let fallback = file
        .path
        .file_stem()
        .map(|stem| stem.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(match file.format {
        Format::Claude => claude::parse(reader, &fallback, since),
        Format::Codex => codex::parse(reader, &fallback, since),
        Format::Gemini => gemini::parse(reader, &fallback, since),
        Format::OpenCode => Vec::new(),
    })
}

fn modified_millis(metadata: &std::fs::Metadata) -> i64 {
    metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |elapsed| {
            i64::try_from(elapsed.as_millis()).unwrap_or(i64::MAX)
        })
}

fn discover(source: &Source, since: i64, found: &mut Vec<Found>) {
    match source.format {
        Format::OpenCode => {
            // SQLite in WAL mode writes new rows to `-wal` first, so the pair is the file's signature.
            let Ok(db) = std::fs::metadata(&source.path) else {
                return;
            };
            let wal = std::fs::metadata(wal_path(&source.path)).ok();
            let modified = modified_millis(&db).max(wal.as_ref().map_or(0, modified_millis));
            if modified < since {
                return;
            }
            found.push(Found {
                path: source.path.clone(),
                format: source.format,
                size: db.len() + wal.map_or(0, |wal| wal.len()),
                modified,
            });
        }
        format => walk(&source.path, format, since, 0, found),
    }
}

pub fn wal_path(db: &Path) -> PathBuf {
    let mut name = db.as_os_str().to_owned();
    name.push("-wal");
    PathBuf::from(name)
}

fn walk(dir: &Path, format: Format, since: i64, depth: usize, found: &mut Vec<Found>) {
    if depth > MAX_DEPTH {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if kind.is_dir() {
            walk(&path, format, since, depth + 1, found);
            continue;
        }
        if !kind.is_file() || path.extension().is_none_or(|ext| ext != "jsonl") {
            continue;
        }
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        let modified = modified_millis(&metadata);
        // Lines are appended as they happen, so a file last written before the range holds nothing in it.
        if modified < since {
            continue;
        }
        found.push(Found {
            path,
            format,
            size: metadata.len(),
            modified,
        });
    }
}

pub fn load(data_dir: &Path) -> Index {
    std::fs::read(data_dir.join(CACHE_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Index>(&bytes).ok())
        .filter(|index| index.version == CACHE_VERSION)
        .unwrap_or_default()
}

pub fn save(data_dir: &Path, index: &Index) -> AppResult<()> {
    std::fs::create_dir_all(data_dir)?;
    let bytes = serde_json::to_vec(index)
        .map_err(|error| AppError::msg(format!("Could not save the usage cache: {error}")))?;
    crate::workspace::fs::write_atomic(&data_dir.join(CACHE_FILE), &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DAY: i64 = 24 * 60 * 60 * 1000;

    fn claude_line(id: &str, request: &str, timestamp: &str, output: u64) -> String {
        format!(
            r#"{{"type":"assistant","timestamp":"{timestamp}","sessionId":"s1","requestId":"{request}","message":{{"id":"{id}","model":"claude-opus-5-5","usage":{{"input_tokens":2,"cache_creation_input_tokens":10,"cache_read_input_tokens":100,"output_tokens":{output}}}}}}}"#
        )
    }

    fn now() -> i64 {
        parse_time("2026-12-08T12:00:00Z").expect("time")
    }

    fn total_output(index: &Index) -> u64 {
        index
            .files
            .values()
            .flat_map(FileEntry::records)
            .map(|record| record.tokens.output)
            .sum()
    }

    #[test]
    fn keys_are_stable_and_separate_their_parts() {
        assert_eq!(key_of(&["msg_1", "req_1"]), key_of(&["msg_1", "req_1"]));
        assert_ne!(key_of(&["msg_1", "req_1"]), key_of(&["msg_1r", "eq_1"]));
        assert_eq!(key_of(&[""]), 0xcbf2_9ce4_8422_2325);
    }

    #[test]
    fn a_refresh_reads_only_new_or_changed_files() {
        let dir = tempfile::tempdir().expect("temp dir");
        let project = dir.path().join("projects/p");
        std::fs::create_dir_all(&project).expect("mkdir");
        let first = project.join("a.jsonl");
        let second = project.join("b.jsonl");
        std::fs::write(
            &first,
            claude_line("m1", "r1", "2026-12-08T10:00:00Z", 5) + "\n",
        )
        .expect("write");
        std::fs::write(
            &second,
            claude_line("m2", "r2", "2026-12-08T10:00:00Z", 7) + "\n",
        )
        .expect("write");
        let sources = [Source {
            format: Format::Claude,
            path: dir.path().join("projects"),
        }];
        let file_now = std::time::SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_millis() as i64)
            .expect("clock");

        let mut index = Index::default();
        let scanned = refresh(&mut index, &sources, file_now);
        assert_eq!(scanned.read, 2);
        assert_eq!(total_output(&index), 12);

        let again = refresh(&mut index, &sources, file_now);
        assert_eq!(again.read, 0);
        assert!(!again.changed);

        let appended = format!(
            "{}\n{}\n",
            claude_line("m1", "r1", "2026-12-08T10:00:00Z", 5),
            claude_line("m3", "r3", "2026-12-08T11:00:00Z", 30)
        );
        std::fs::write(&first, appended).expect("append");
        let changed = refresh(&mut index, &sources, file_now);
        assert_eq!(changed.read, 1);
        assert_eq!(total_output(&index), 42);

        std::fs::remove_file(&second).expect("remove");
        let removed = refresh(&mut index, &sources, file_now);
        assert_eq!(removed.read, 0);
        assert!(removed.changed);
        assert_eq!(total_output(&index), 35);
    }

    #[test]
    fn records_older_than_the_widest_range_are_dropped() {
        let dir = tempfile::tempdir().expect("temp dir");
        let file = dir.path().join("old.jsonl");
        std::fs::write(
            &file,
            format!(
                "{}\n{}\n",
                claude_line("m1", "r1", "2026-08-01T00:00:00Z", 5),
                claude_line("m2", "r2", "2026-12-01T00:00:00Z", 7)
            ),
        )
        .expect("write");
        let found = Found {
            path: file,
            format: Format::Claude,
            size: 0,
            modified: now(),
        };
        let records = parse_file(&found, now() - 91 * DAY).expect("read");
        assert_eq!(records.len(), 1);
        assert_eq!(records[0].tokens.output, 7);
    }

    #[test]
    fn a_file_that_cannot_be_read_is_not_remembered_as_empty() {
        let found = Found {
            path: PathBuf::from("/nonexistent/mood-code/x.jsonl"),
            format: Format::Claude,
            size: 1,
            modified: now(),
        };
        assert!(parse_all(vec![found], 0).is_empty());
    }

    #[test]
    fn the_cache_round_trips_through_its_file() {
        let dir = tempfile::tempdir().expect("temp dir");
        let found = Found {
            path: dir.path().join("x.jsonl"),
            format: Format::Codex,
            size: 10,
            modified: 20,
        };
        let record = Record {
            at: 30,
            model: "gpt-6-luna".into(),
            session: "s".into(),
            key: Some(u64::MAX),
            tokens: Tokens {
                input: 1,
                cache_write: 2,
                cache_write_1h: 0,
                cache_read: 3,
                output: 4,
            },
        };
        let mut index = load(dir.path());
        index
            .files
            .insert(found.path.clone(), FileEntry::new(&found, vec![record]));
        save(dir.path(), &index).expect("save");

        let loaded = load(dir.path());
        let entry = loaded.files.get(&found.path).expect("entry");
        assert_eq!(entry.size, 10);
        assert_eq!(entry.provider(), AgentKind::Codex);
        let view = entry.records().next().expect("record");
        assert_eq!(
            (view.at, view.model, view.session, view.key),
            (30, "gpt-6-luna", "s", Some(u64::MAX))
        );
        assert_eq!(view.tokens.processed(), 10);
    }

    #[test]
    fn a_cache_from_another_version_is_discarded() {
        let dir = tempfile::tempdir().expect("temp dir");
        std::fs::write(dir.path().join(CACHE_FILE), r#"{"version":0,"files":{}}"#).expect("write");
        assert_eq!(load(dir.path()).version, CACHE_VERSION);
        std::fs::write(dir.path().join(CACHE_FILE), "not json").expect("write");
        assert!(load(dir.path()).files.is_empty());
    }
}
