use std::collections::{HashMap, HashSet};
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::app::store::data_dir;
use crate::error::{AppError, AppResult, blocking};
use crate::workspace::file_ops::{DoneOp, FileOp, path_after, place_of, plan_ops, run_op, undo_op};
use crate::workspace::fs::{MovedPath, temp_beside};
use crate::workspace::pattern::Position;
use crate::workspace::spelling::Spellings;
use crate::workspace::text::{
    Expected, Format, LineEnding, LocalPlace, Place, TextFile, Unreadable, WriteOutcome,
    decode_characters, encode, read_text, version_of, write_with,
};

pub const MAX_EDIT_BYTES: u64 = 20 * 1024 * 1024;
const KEPT_FOR: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const KEPT_PER_FOLDER: usize = 20;
const MAX_THREADS: usize = 8;

// Byte offsets in a text whose line breaks are all `\n`, as `workspace::text` reads it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Splice {
    pub start: usize,
    pub end: usize,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileEdits {
    pub path: String,
    pub version: String,
    pub splices: Vec<Splice>,
}

// Text in an editor that is not saved yet. It is changed there, never on disk.
#[derive(Debug, Clone, Deserialize)]
pub struct OpenText {
    pub path: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Refusal {
    Changed,
    Missing,
    ReadOnly,
    Outside,
    HardLink,
    Git,
    // Part of an installed package, which the next install would put back.
    Package,
    TooLarge,
    Binary,
    Encoding,
    Slow,
    Stopped,
    Invalid,
    // Something else has the name a new or moved file would get.
    Exists,
    // It would be deleted, with text in an editor that is saved nowhere.
    Unsaved,
    Failed { message: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LeftFile {
    pub path: String,
    pub reason: Refusal,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Label {
    pub kind: String,
    pub from: String,
    pub to: String,
}

// UTF-16 offsets in the text, all measured before the first edit, as a CodeMirror change set takes them.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UnitEdit {
    pub from: usize,
    pub to: usize,
    pub insert: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct OpenEdits {
    pub path: String,
    pub edits: Vec<UnitEdit>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WrittenFile {
    pub path: String,
    pub version: String,
    pub changes: usize,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Report {
    // What `undo` takes; none when nothing was changed.
    pub id: Option<String>,
    pub written: Vec<WrittenFile>,
    pub open: Vec<OpenEdits>,
    pub left: Vec<LeftFile>,
    #[serde(default)]
    pub moved: Vec<MovedPath>,
    #[serde(default)]
    pub created: Vec<String>,
    #[serde(default)]
    pub deleted: Vec<String>,
}

// `open` names files by the place they have once `moved` is done.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct UndoReport {
    pub restored: Vec<String>,
    pub open: Vec<OpenEdits>,
    pub left: Vec<LeftFile>,
    #[serde(default)]
    pub moved: Vec<MovedPath>,
    #[serde(default)]
    pub deleted: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RecentEdit {
    pub id: String,
    pub at: u64,
    pub label: Label,
    pub files: usize,
    pub changes: usize,
}

struct Ready {
    path: String,
    real: PathBuf,
    before: TextFile,
    after: String,
    splices: Vec<Splice>,
}

#[derive(Default)]
pub struct Plan {
    files: Vec<Ready>,
    open: Vec<Ready>,
    left: Vec<LeftFile>,
    ops: Vec<FileOp>,
    unsaved: HashMap<String, String>,
}

impl Plan {
    pub fn with_ops(mut self, ops: Vec<FileOp>, texts: HashMap<String, String>) -> Self {
        self.ops = ops;
        self.unsaved = texts;
        self
    }
}

#[derive(Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Way {
    Splices { splices: Vec<Splice> },
    // A mixed file's line endings cannot be worked out from the changed text, so its text is kept as it was.
    Whole { text: String },
    Open { splices: Vec<Splice> },
}

#[derive(Serialize, Deserialize)]
struct Record {
    path: String,
    format: Format,
    before: String,
    after: String,
    changes: usize,
    back: Way,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    id: String,
    at: u64,
    root: String,
    label: Label,
    files: Vec<Record>,
    #[serde(default)]
    ops: Vec<DoneOp>,
}

impl From<Unreadable> for Refusal {
    fn from(error: Unreadable) -> Self {
        match error {
            Unreadable::NotAFile | Unreadable::Binary => Self::Binary,
            Unreadable::TooLarge { .. } => Self::TooLarge,
            Unreadable::UnknownEncoding => Self::Encoding,
            Unreadable::Io(error) if error.kind() == std::io::ErrorKind::NotFound => Self::Missing,
            Unreadable::Io(error) => Self::Failed {
                message: error.to_string(),
            },
        }
    }
}

pub fn in_parallel<T: Sync, R: Send>(items: &[T], work: impl Fn(&T) -> R + Sync) -> Vec<R> {
    let threads = std::thread::available_parallelism()
        .map_or(1, std::num::NonZero::get)
        .min(MAX_THREADS)
        .min(items.len());
    if threads <= 1 {
        return items.iter().map(work).collect();
    }
    let next = AtomicUsize::new(0);
    let done = Mutex::new(Vec::with_capacity(items.len()));
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| {
                loop {
                    let at = next.fetch_add(1, Ordering::Relaxed);
                    let Some(item) = items.get(at) else { break };
                    let result = work(item);
                    if let Ok(mut done) = done.lock() {
                        done.push((at, result));
                    }
                }
            });
        }
    });
    let mut done = done.into_inner().unwrap_or_default();
    done.sort_by_key(|(at, _)| *at);
    done.into_iter().map(|(_, result)| result).collect()
}

#[cfg(unix)]
pub fn is_writable(path: &Path) -> bool {
    rustix::fs::access(path, rustix::fs::Access::WRITE_OK).is_ok()
}

#[cfg(not(unix))]
pub fn is_writable(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|meta| !meta.permissions().readonly())
}

pub fn is_in_git(path: &Path) -> bool {
    path.components()
        .any(|part| matches!(part, Component::Normal(name) if name.eq_ignore_ascii_case(".git")))
}

pub fn is_in_package(path: &Path) -> bool {
    path.components()
        .any(|part| matches!(part, Component::Normal(name) if name == "node_modules"))
}

#[cfg(unix)]
fn has_other_names(path: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    std::fs::metadata(path).is_ok_and(|meta| meta.nlink() > 1)
}

#[cfg(not(unix))]
fn has_other_names(_path: &Path) -> bool {
    false
}

// `root` must be canonical. A link counts as the file it leads to, whose real place is the answer.
pub fn check_place(root: &Path, path: &Path) -> Result<PathBuf, Refusal> {
    let real = path.canonicalize().map_err(|_| Refusal::Missing)?;
    let inside = real.strip_prefix(root).map_err(|_| Refusal::Outside)?;
    if is_in_git(inside) {
        return Err(Refusal::Git);
    }
    if !is_writable(&real) {
        return Err(Refusal::ReadOnly);
    }
    // Its other name may be outside the project, as in a package store.
    if has_other_names(&real) {
        return Err(Refusal::HardLink);
    }
    Ok(real)
}

// Changing text in an editor writes nothing, so a file that is read-only or gone from disk may still be changed there.
pub fn check_open_place(root: &Path, path: &Path) -> Result<(), Refusal> {
    match check_place(root, path) {
        Err(refusal @ (Refusal::Outside | Refusal::Git)) => Err(refusal),
        _ => Ok(()),
    }
}

pub fn canonical_root(root: &Path) -> AppResult<PathBuf> {
    root.canonicalize()
        .map_err(|_| AppError::msg(format!("Folder not found: {}", root.display())))
}

pub fn spliced(text: &str, splices: &[Splice]) -> Option<String> {
    let mut out = String::with_capacity(text.len());
    let mut copied = 0;
    for splice in splices {
        if splice.end < splice.start {
            return None;
        }
        out.push_str(text.get(copied..splice.start)?);
        text.get(splice.start..splice.end)?;
        out.push_str(&splice.text);
        copied = splice.end;
    }
    out.push_str(text.get(copied..)?);
    Some(out)
}

fn reversed(text: &str, splices: &[Splice]) -> Vec<Splice> {
    let mut shift = 0isize;
    splices
        .iter()
        .map(|splice| {
            let start = splice.start.saturating_add_signed(shift);
            shift += splice.text.len().cast_signed() - (splice.end - splice.start).cast_signed();
            Splice {
                start,
                end: start + splice.text.len(),
                text: text[splice.start..splice.end].to_owned(),
            }
        })
        .collect()
}

pub fn in_units(text: &str, splices: &[Splice]) -> Vec<UnitEdit> {
    let mut position = Position::new(text);
    splices
        .iter()
        .map(|splice| {
            position.advance(splice.start);
            let from = position.units;
            position.advance(splice.end);
            UnitEdit {
                from,
                to: position.units,
                insert: splice.text.clone(),
            }
        })
        .collect()
}

fn byte_at(text: &str, from_byte: usize, units: usize) -> Option<usize> {
    if units == 0 {
        return Some(from_byte);
    }
    let mut counted = 0;
    for (at, letter) in text[from_byte..].char_indices() {
        if counted == units {
            return Some(from_byte + at);
        }
        counted += letter.len_utf16();
    }
    (counted == units).then_some(text.len())
}

pub fn from_units(text: &str, edits: &[UnitEdit]) -> Option<Vec<Splice>> {
    let mut sorted: Vec<&UnitEdit> = edits.iter().collect();
    sorted.sort_by_key(|edit| edit.from);
    let (mut byte, mut units) = (0, 0);
    sorted
        .into_iter()
        .map(|edit| {
            let start = byte_at(text, byte, edit.from.checked_sub(units)?)?;
            let end = byte_at(text, start, edit.to.checked_sub(edit.from)?)?;
            (byte, units) = (end, edit.to);
            Some(Splice {
                start,
                end,
                text: edit.insert.replace("\r\n", "\n"),
            })
        })
        .collect()
}

pub fn text_map(texts: Vec<OpenText>) -> HashMap<String, String> {
    texts
        .into_iter()
        .map(|open| (open.path, open.text))
        .collect()
}

fn prepare(
    before: TextFile,
    file: &FileEdits,
    path: String,
    real: PathBuf,
) -> Result<Ready, Refusal> {
    if before.version != file.version {
        return Err(Refusal::Changed);
    }
    let after = spliced(&before.text, &file.splices).ok_or(Refusal::Invalid)?;
    Ok(Ready {
        path,
        real,
        before,
        after,
        splices: file.splices.clone(),
    })
}

pub fn open_file(text: &str) -> TextFile {
    TextFile {
        text: text.to_owned(),
        format: Format {
            encoding: crate::workspace::text::Encoding::Utf8,
            line_ending: LineEnding::Lf,
        },
        version: version_of(text.as_bytes()),
    }
}

// Reads every file and makes every new text; nothing is written here.
pub fn plan(root: &Path, files: &[FileEdits], texts: &HashMap<String, String>) -> AppResult<Plan> {
    let root = canonical_root(root)?;
    let spellings = Spellings::new(texts);
    let ready = in_parallel(files, |file| {
        let path = spellings.of(&file.path);
        if let Some(text) = texts.get(&path) {
            check_open_place(&root, Path::new(&path))?;
            let place = PathBuf::from(&path);
            return prepare(open_file(text), file, path, place).map(|ready| (true, ready));
        }
        let real = check_place(&root, Path::new(&path))?;
        prepare(read_text(&real, MAX_EDIT_BYTES)?, file, path, real).map(|ready| (false, ready))
    });
    let mut plan = Plan::default();
    let mut places = HashSet::new();
    for (file, result) in files.iter().zip(ready) {
        match result {
            // Two lists of edits for one file, named in two ways, would be written over each other.
            Ok((_, ready)) if !places.insert(ready.real.clone()) => plan.left.push(LeftFile {
                path: file.path.clone(),
                reason: Refusal::Changed,
            }),
            Ok((_, ready)) if ready.splices.is_empty() => {}
            Ok((true, ready)) => plan.open.push(ready),
            Ok((false, ready)) => plan.files.push(ready),
            Err(reason) => plan.left.push(LeftFile {
                path: file.path.clone(),
                reason,
            }),
        }
    }
    Ok(plan)
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| {
            u64::try_from(since.as_millis()).unwrap_or(u64::MAX)
        })
}

fn record_of(ready: &Ready, is_open: bool) -> Result<Record, Refusal> {
    let back = reversed(&ready.before.text, &ready.splices);
    let format = ready.before.format;
    let (after, back) = if is_open {
        (
            version_of(ready.after.as_bytes()),
            Way::Open { splices: back },
        )
    } else if format.line_ending == LineEnding::Mixed {
        let bytes = crate::system::guarded::read(&ready.real).map_err(Unreadable::from)?;
        let (text, _) = decode_characters(&bytes)?;
        let after = version_of(&encode(&ready.after, format, Some(&bytes)));
        (after, Way::Whole { text })
    } else {
        let after = version_of(&encode(&ready.after, format, None));
        (after, Way::Splices { splices: back })
    };
    Ok(Record {
        path: ready.path.clone(),
        format,
        before: ready.before.version.clone(),
        after,
        changes: ready.splices.len(),
        back,
    })
}

fn entry_path(journal: &Path, id: &str) -> PathBuf {
    journal.join(format!("{id}.json"))
}

// The records hold text of the changed files, a password in an `.env` among them, so no other user may read them.
fn save_entry(journal: &Path, entry: &Entry) -> AppResult<()> {
    std::fs::create_dir_all(journal)?;
    let path = entry_path(journal, &entry.id);
    let temp = temp_beside(&path)?;
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        std::fs::set_permissions(journal, std::fs::Permissions::from_mode(0o700))?;
        options.mode(0o600);
    }
    let bytes = serde_json::to_vec(entry)?;
    let saved = options.open(&temp).and_then(|mut file| {
        file.write_all(&bytes)?;
        file.sync_all()?;
        std::fs::rename(&temp, &path)?;
        // The new name has to be there too before the first file changes.
        #[cfg(unix)]
        File::open(journal)?.sync_all()?;
        Ok(())
    });
    if saved.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    Ok(saved?)
}

fn read_entries(journal: &Path) -> Vec<Entry> {
    let Ok(listing) = std::fs::read_dir(journal) else {
        return Vec::new();
    };
    let mut entries: Vec<Entry> = listing
        .filter_map(Result::ok)
        .filter(|item| item.path().extension().is_some_and(|kind| kind == "json"))
        .filter_map(|item| serde_json::from_slice(&std::fs::read(item.path()).ok()?).ok())
        .collect();
    entries.sort_by_key(|entry| std::cmp::Reverse(entry.at));
    entries
}

fn prune(journal: &Path) -> Vec<Entry> {
    let oldest = now_ms().saturating_sub(u64::try_from(KEPT_FOR.as_millis()).unwrap_or(u64::MAX));
    let mut kept: HashMap<String, usize> = HashMap::new();
    let (keep, drop): (Vec<Entry>, Vec<Entry>) =
        read_entries(journal).into_iter().partition(|entry| {
            let count = kept.entry(entry.root.clone()).or_default();
            *count += 1;
            *count <= KEPT_PER_FOLDER && entry.at >= oldest
        });
    for entry in drop {
        let _ = std::fs::remove_file(entry_path(journal, &entry.id));
    }
    keep
}

// A file of a batch, at its real place. A link that took the place meanwhile is not followed.
struct BatchPlace {
    target: PathBuf,
    place: LocalPlace,
}

impl BatchPlace {
    fn new(target: PathBuf) -> std::io::Result<Self> {
        Ok(Self {
            place: LocalPlace::new(target.clone())?,
            target,
        })
    }
}

impl Place for BatchPlace {
    fn open(&self) -> std::io::Result<File> {
        let mut options = OpenOptions::new();
        options.read(true).write(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::custom_flags(&mut options, libc::O_NOFOLLOW);
        options.open(&self.target)
    }

    fn create_temp(&self) -> std::io::Result<File> {
        self.place.create_temp()
    }

    fn rename_temp(&self) -> std::io::Result<()> {
        self.place.rename_temp()
    }

    fn remove_temp(&self) {
        self.place.remove_temp();
    }

    // Waiting for the disk after each file takes most of the time, so here only the order is kept: the text is there
    // before the rename. `settle` waits once, after the last file.
    fn sync(&self, temp: &File) -> std::io::Result<()> {
        #[cfg(target_os = "macos")]
        {
            use std::os::fd::AsRawFd;
            // SAFETY: the descriptor is open, and this call takes no further argument.
            if unsafe { libc::fcntl(temp.as_raw_fd(), libc::F_BARRIERFSYNC) } == 0 {
                return Ok(());
            }
        }
        temp.sync_all()
    }
}

fn settle(last: Option<&Path>) {
    if let Some(Ok(file)) = last.map(File::open) {
        let _ = file.sync_all();
    }
}

fn write_batched(
    real: PathBuf,
    text: &str,
    format: Format,
    version: String,
) -> Result<String, Refusal> {
    let expected = Expected::Version { version };
    written(
        BatchPlace::new(real).and_then(|place| {
            write_with(&place, &expected, |on_disk| encode(text, format, on_disk))
        }),
    )
}

// The place is looked at once more: the file may have become a link since the plan, with the same text behind it.
fn write_ready(root: &Path, ready: &Ready) -> Result<String, Refusal> {
    let real = check_place(root, Path::new(&ready.path))?;
    if real != ready.real {
        return Err(Refusal::Changed);
    }
    let version = ready.before.version.clone();
    write_batched(real, &ready.after, ready.before.format, version)
}

fn written(outcome: std::io::Result<WriteOutcome>) -> Result<String, Refusal> {
    match outcome {
        Ok(WriteOutcome::Written { version }) => Ok(version),
        Ok(WriteOutcome::Changed) => Err(Refusal::Changed),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Err(Refusal::Missing),
        Err(error) => Err(Refusal::Failed {
            message: error.to_string(),
        }),
    }
}

// The journal is on disk before the first file changes, so a crash halfway can still be undone.
pub fn apply(
    root: &Path,
    plan: Plan,
    label: Label,
    journal: &Path,
    cancel: &AtomicBool,
    on_written: &(dyn Fn(usize) + Sync),
) -> AppResult<Report> {
    let mut left = plan.left;
    let mut ready = Vec::new();
    let mut records = Vec::new();
    let recorded = in_parallel(&plan.files, |file| record_of(file, false));
    for (file, record) in plan.files.into_iter().zip(recorded) {
        match record {
            Ok(record) => {
                ready.push(file);
                records.push(record);
            }
            Err(reason) => left.push(LeftFile {
                path: file.path,
                reason,
            }),
        }
    }
    let open_records: Vec<Record> = plan
        .open
        .iter()
        .filter_map(|file| record_of(file, true).ok())
        .collect();
    let real_root = canonical_root(root)?;
    let ops = match plan_ops(&real_root, &plan.ops, &plan.unsaved) {
        Ok(ops) => ops,
        Err(refused) => {
            left.extend(refused);
            return Ok(Report {
                left,
                ..Report::default()
            });
        }
    };
    if ready.is_empty() && open_records.is_empty() && ops.is_empty() {
        return Ok(Report {
            left,
            ..Report::default()
        });
    }

    let mut entry = Entry {
        id: uuid::Uuid::new_v4().to_string(),
        at: now_ms(),
        root: root.to_string_lossy().into_owned(),
        label,
        files: records.into_iter().chain(open_records).collect(),
        ops,
    };
    save_entry(journal, &entry)?;

    let count = AtomicUsize::new(0);
    let results = in_parallel(&ready, |file| {
        if cancel.load(Ordering::Relaxed) {
            return Err(Refusal::Stopped);
        }
        let result = write_ready(&real_root, file);
        on_written(count.fetch_add(1, Ordering::Relaxed) + 1);
        result
    });

    let last = ready
        .iter()
        .zip(&results)
        .rfind(|(_, result)| result.is_ok());
    settle(last.map(|(file, _)| file.real.as_path()));

    let mut done = Vec::new();
    let mut kept = Vec::new();
    let mut files = std::mem::take(&mut entry.files).into_iter();
    for (file, result) in ready.iter().zip(results) {
        let Some(mut record) = files.next() else {
            break;
        };
        match result {
            Ok(version) => {
                record.after.clone_from(&version);
                done.push(WrittenFile {
                    path: file.path.clone(),
                    version,
                    changes: record.changes,
                });
                kept.push(record);
            }
            Err(reason) => {
                // It may have been cut off halfway through the file.
                if matches!(reason, Refusal::Failed { .. }) {
                    kept.push(record);
                }
                left.push(LeftFile {
                    path: file.path.clone(),
                    reason,
                });
            }
        }
    }
    kept.extend(files);
    entry.files = kept;

    let mut report = Report::default();
    let mut done_ops = Vec::new();
    for (op, done) in plan.ops.iter().zip(std::mem::take(&mut entry.ops)) {
        if let Err(reason) = run_op(&real_root, op) {
            left.push(LeftFile {
                path: place_of(op).to_owned(),
                reason,
            });
            continue;
        }
        match op {
            FileOp::Create { path, .. } => report.created.push(path.clone()),
            FileOp::Move { from, to } => report.moved.push(MovedPath {
                from: from.clone(),
                to: to.clone(),
            }),
            FileOp::Delete { path, .. } => report.deleted.push(path.clone()),
        }
        done_ops.push(done);
    }
    entry.ops = done_ops;
    let id = if entry.is_over() {
        let _ = std::fs::remove_file(entry_path(journal, &entry.id));
        None
    } else {
        // The first copy still undoes everything when this one cannot be written.
        let _ = save_entry(journal, &entry);
        Some(entry.id)
    };
    prune(journal);
    Ok(Report {
        id,
        written: done,
        open: plan
            .open
            .iter()
            .map(|file| OpenEdits {
                path: file.path.clone(),
                edits: in_units(&file.before.text, &file.splices),
            })
            .collect(),
        left,
        ..report
    })
}

impl Entry {
    fn is_over(&self) -> bool {
        self.files.is_empty() && self.ops.is_empty()
    }
}

enum Undone {
    Restored,
    InEditor(OpenEdits),
}

fn undo_on_disk(record: &Record, root: &Path) -> Result<Undone, Refusal> {
    let path = Path::new(&record.path);
    let real = check_place(root, path)?;
    let now = read_text(&real, u64::MAX)?;
    let is_open = matches!(record.back, Way::Open { .. });
    let version = if is_open {
        version_of(now.text.as_bytes())
    } else {
        now.version.clone()
    };
    if version == record.before {
        return Ok(Undone::Restored);
    }
    if version != record.after {
        return Err(Refusal::Changed);
    }
    let (text, format) = match &record.back {
        // The change may have taken every line break with it, so the ending comes from before it.
        Way::Splices { splices } => (
            spliced(&now.text, splices).ok_or(Refusal::Invalid)?,
            record.format,
        ),
        Way::Open { splices } => (
            spliced(&now.text, splices).ok_or(Refusal::Invalid)?,
            now.format,
        ),
        // `Lf` writes the text as it is, and this one still has its own line endings.
        Way::Whole { text } => (
            text.clone(),
            Format {
                line_ending: LineEnding::Lf,
                ..record.format
            },
        ),
    };
    write_batched(real, &text, format, now.version).map(|_| Undone::Restored)
}

fn undo_in_editor(record: &Record, text: &str) -> Result<Undone, Refusal> {
    let Way::Open { splices } = &record.back else {
        return Err(Refusal::Changed);
    };
    let version = version_of(text.as_bytes());
    if version == record.before {
        return Ok(Undone::Restored);
    }
    if version != record.after {
        return Err(Refusal::Changed);
    }
    Ok(Undone::InEditor(OpenEdits {
        path: record.path.clone(),
        edits: in_units(text, splices),
    }))
}

fn read_entry(journal: &Path, id: &str) -> AppResult<Entry> {
    uuid::Uuid::parse_str(id).map_err(|_| AppError::msg("That change can no longer be undone."))?;
    let bytes = std::fs::read(entry_path(journal, id))
        .map_err(|_| AppError::msg("That change can no longer be undone."))?;
    Ok(serde_json::from_slice(&bytes)?)
}

pub fn undo(journal: &Path, id: &str, texts: &HashMap<String, String>) -> AppResult<UndoReport> {
    let mut entry = read_entry(journal, id)?;
    let root = canonical_root(Path::new(&entry.root))?;
    let mut report = UndoReport::default();
    let mut texts = texts.clone();
    let mut kept_ops = Vec::new();
    // The edits were made before the files moved, so the files go back first.
    for op in std::mem::take(&mut entry.ops).into_iter().rev() {
        if let Err(reason) = undo_op(&root, &op) {
            report.left.push(LeftFile {
                path: op.path().to_owned(),
                reason,
            });
            kept_ops.push(op);
            continue;
        }
        match &op {
            DoneOp::Create { path, .. } => report.deleted.push(path.clone()),
            DoneOp::Delete { path, .. } => report.restored.push(path.clone()),
            DoneOp::Move { .. } => {}
        }
        if let Some(back) = op.moved_back() {
            texts = texts
                .into_iter()
                .map(|(path, text)| (path_after(&path, &back).unwrap_or(path), text))
                .collect();
            report.moved.push(back);
        }
    }
    kept_ops.reverse();
    entry.ops = kept_ops;
    let spellings = Spellings::new(&texts);
    for record in &mut entry.files {
        record.path = spellings.of(&record.path);
    }
    let results = in_parallel(&entry.files, |record| match texts.get(&record.path) {
        Some(text) => undo_in_editor(record, text),
        None => undo_on_disk(record, &root),
    });
    let last = entry
        .files
        .iter()
        .zip(&results)
        .rfind(|(_, result)| matches!(result, Ok(Undone::Restored)));
    settle(last.map(|(record, _)| Path::new(&record.path)));
    let mut again = Vec::new();
    for (record, result) in std::mem::take(&mut entry.files).into_iter().zip(results) {
        match result {
            Ok(Undone::Restored) => report.restored.push(record.path),
            // The editor may still refuse it, so the record goes with `forget`.
            Ok(Undone::InEditor(open)) => {
                report.open.push(open);
                again.push(record);
            }
            Err(reason) => {
                report.left.push(LeftFile {
                    path: record.path.clone(),
                    reason,
                });
                again.push(record);
            }
        }
    }
    entry.files = again;
    keep_rest(journal, &entry)?;
    Ok(report)
}

fn keep_rest(journal: &Path, entry: &Entry) -> AppResult<()> {
    if entry.is_over() {
        let _ = std::fs::remove_file(entry_path(journal, &entry.id));
        return Ok(());
    }
    save_entry(journal, entry)
}

// The editor reports the open files it changed back, or never changed at all.
pub fn forget(journal: &Path, id: &str, paths: &[String]) -> AppResult<()> {
    let mut entry = read_entry(journal, id)?;
    entry
        .files
        .retain(|record| !matches!(record.back, Way::Open { .. }) || !paths.contains(&record.path));
    keep_rest(journal, &entry)
}

pub fn init(app: &AppHandle) {
    let Ok(journal) = journal_dir(app) else {
        return;
    };
    std::thread::spawn(move || prune(&journal));
}

pub fn recent(journal: &Path, root: &Path) -> Vec<RecentEdit> {
    prune(journal)
        .into_iter()
        .filter(|entry| Path::new(&entry.root) == root)
        .map(|entry| RecentEdit {
            id: entry.id,
            at: entry.at,
            label: entry.label,
            files: entry.files.len() + entry.ops.len(),
            changes: entry.files.iter().map(|record| record.changes).sum(),
        })
        .collect()
}

pub fn journal_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(data_dir(app)?.join("edits"))
}

#[derive(Debug, Deserialize)]
pub struct FileUnitEdits {
    path: String,
    version: String,
    edits: Vec<UnitEdit>,
}

// Offsets are only known to fit once the text they were measured in is read, so that text is read here too.
fn to_file_edits(
    files: Vec<FileUnitEdits>,
    texts: &HashMap<String, String>,
) -> (Vec<FileEdits>, Vec<LeftFile>) {
    let results = in_parallel(&files, |file| {
        let splices = match texts.get(&file.path) {
            Some(text) => from_units(text, &file.edits),
            None => {
                let now = read_text(Path::new(&file.path), MAX_EDIT_BYTES)?;
                if now.version != file.version {
                    return Err(Refusal::Changed);
                }
                from_units(&now.text, &file.edits)
            }
        };
        splices.ok_or(Refusal::Invalid)
    });
    let mut edits = Vec::new();
    let mut left = Vec::new();
    for (file, result) in files.into_iter().zip(results) {
        match result {
            Ok(splices) => edits.push(FileEdits {
                path: file.path,
                version: file.version,
                splices,
            }),
            Err(reason) => left.push(LeftFile {
                path: file.path,
                reason,
            }),
        }
    }
    (edits, left)
}

#[tauri::command]
pub async fn edits_apply(
    app: AppHandle,
    root: String,
    label: Label,
    files: Vec<FileUnitEdits>,
    ops: Vec<FileOp>,
    texts: Vec<OpenText>,
) -> AppResult<Report> {
    blocking(move || {
        let root = Path::new(&root);
        let texts = text_map(texts);
        let (files, left) = to_file_edits(files, &texts);
        let plan = plan(root, &files, &texts)?.with_ops(ops, texts);
        let journal = journal_dir(&app)?;
        let mut report = apply(
            root,
            plan,
            label,
            &journal,
            &AtomicBool::new(false),
            &|_| {},
        )?;
        report.left.extend(left);
        Ok(report)
    })
    .await
}

#[tauri::command]
pub async fn edits_undo(app: AppHandle, id: String, texts: Vec<OpenText>) -> AppResult<UndoReport> {
    blocking(move || undo(&journal_dir(&app)?, &id, &text_map(texts))).await
}

#[tauri::command]
pub async fn edits_forget(app: AppHandle, id: String, paths: Vec<String>) -> AppResult<()> {
    blocking(move || forget(&journal_dir(&app)?, &id, &paths)).await
}

#[tauri::command]
pub async fn edits_recent(app: AppHandle, root: String) -> AppResult<Vec<RecentEdit>> {
    blocking(move || Ok(recent(&journal_dir(&app)?, Path::new(&root)))).await
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    static LIVE: AtomicBool = AtomicBool::new(false);

    fn label() -> Label {
        Label {
            kind: "rename".into(),
            from: "a".into(),
            to: "b".into(),
        }
    }

    struct Folder {
        dir: tempfile::TempDir,
        journal: PathBuf,
    }

    impl Folder {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            fs::create_dir(dir.path().join("project")).unwrap();
            let journal = dir.path().join("data/edits");
            Self { dir, journal }
        }

        fn root(&self) -> PathBuf {
            self.dir.path().join("project")
        }

        fn write(&self, name: &str, bytes: impl AsRef<[u8]>) -> String {
            let path = self.root().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, bytes).unwrap();
            path.to_string_lossy().into_owned()
        }

        fn apply(&self, files: &[FileEdits], texts: &HashMap<String, String>) -> Report {
            let plan = plan(&self.root(), files, texts).unwrap();
            self.apply_plan(plan)
        }

        fn apply_plan(&self, plan: Plan) -> Report {
            apply(&self.root(), plan, label(), &self.journal, &LIVE, &|_| {}).unwrap()
        }

        fn undo(&self, id: &str, texts: &HashMap<String, String>) -> UndoReport {
            undo(&self.journal, id, texts).unwrap()
        }
    }

    fn edit(path: &str, start: usize, end: usize, text: &str) -> FileEdits {
        FileEdits {
            path: path.into(),
            version: version_of(&fs::read(path).unwrap_or_default()),
            splices: vec![Splice {
                start,
                end,
                text: text.into(),
            }],
        }
    }

    fn left(path: &str, reason: Refusal) -> LeftFile {
        LeftFile {
            path: path.into(),
            reason,
        }
    }

    #[test]
    fn writes_in_each_format_and_undoes_byte_for_byte() {
        let folder = Folder::new();
        let utf16: Vec<u8> = [0xFF, 0xFE]
            .into_iter()
            .chain("a\r\nb".encode_utf16().flat_map(u16::to_le_bytes))
            .collect();
        let sources: Vec<(&str, Vec<u8>)> = vec![
            ("lf", b"a\nb\n".to_vec()),
            ("crlf", b"a\r\nb".to_vec()),
            ("mixed", b"a\r\nb\nc\rd\r\n".to_vec()),
            ("bom", b"\xEF\xBB\xBFa\nb".to_vec()),
            ("utf16", utf16),
        ];
        let paths: Vec<String> = sources
            .iter()
            .map(|(name, bytes)| folder.write(name, bytes))
            .collect();
        let files: Vec<FileEdits> = paths.iter().map(|path| edit(path, 0, 2, "x\ny ")).collect();
        let report = folder.apply(&files, &HashMap::new());
        assert_eq!((report.written.len(), report.left.len()), (5, 0));
        assert_eq!(fs::read(&paths[1]).unwrap(), b"x\r\ny b");
        assert!(fs::read(&paths[3]).unwrap().starts_with(b"\xEF\xBB\xBFx\n"));
        assert!(
            fs::read(&paths[4])
                .unwrap()
                .starts_with(&[0xFF, 0xFE, b'x', 0])
        );

        let undone = folder.undo(&report.id.unwrap(), &HashMap::new());
        assert_eq!((undone.restored.len(), undone.left.len()), (5, 0));
        for ((_, bytes), path) in sources.iter().zip(&paths) {
            assert_eq!(&fs::read(path).unwrap(), bytes, "{path}");
        }
    }

    #[test]
    fn a_file_changed_after_the_plan_is_never_written() {
        let folder = Folder::new();
        let (one, two) = (folder.write("one", "aaa"), folder.write("two", "aaa"));
        let files = [edit(&one, 0, 1, "b"), edit(&two, 0, 1, "b")];
        let plan = plan(&folder.root(), &files, &HashMap::new()).unwrap();
        fs::write(&two, "an agent was here").unwrap();
        let report = folder.apply_plan(plan);
        assert_eq!(report.left, [left(&two, Refusal::Changed)]);
        assert_eq!(fs::read_to_string(&one).unwrap(), "baa");
        assert_eq!(fs::read_to_string(&two).unwrap(), "an agent was here");

        fs::write(&one, "an agent was here too").unwrap();
        let undone = folder.undo(&report.id.unwrap(), &HashMap::new());
        assert_eq!(undone.left, [left(&one, Refusal::Changed)]);
        assert_eq!(fs::read_to_string(&one).unwrap(), "an agent was here too");
        assert_eq!(recent(&folder.journal, &folder.root())[0].files, 1);
    }

    #[test]
    fn what_undo_could_not_put_back_stays_undoable() {
        let folder = Folder::new();
        let none = HashMap::new();
        let path = folder.write("one", "aaa");
        let first = folder.apply(&[edit(&path, 0, 1, "b")], &none).id.unwrap();
        let second = folder.apply(&[edit(&path, 1, 2, "c")], &none).id.unwrap();
        assert_eq!(
            folder.undo(&first, &none).left,
            [left(&path, Refusal::Changed)]
        );
        let typed = HashMap::from([(path.clone(), "bca and more".to_owned())]);
        assert_eq!(
            folder.undo(&second, &typed).left,
            [left(&path, Refusal::Changed)]
        );
        assert_eq!(
            folder.undo(&second, &none).restored,
            std::slice::from_ref(&path)
        );
        assert_eq!(
            folder.undo(&first, &none).restored,
            std::slice::from_ref(&path)
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "aaa");
        assert!(recent(&folder.journal, &folder.root()).is_empty());
    }

    #[test]
    fn a_crash_halfway_can_be_undone() {
        let folder = Folder::new();
        let (one, two) = (folder.write("one", "aaa"), folder.write("two", "aaa"));
        let files = [edit(&one, 0, 1, "b"), edit(&two, 0, 1, "b")];
        let plan = plan(&folder.root(), &files, &HashMap::new()).unwrap();
        let entry = Entry {
            id: uuid::Uuid::new_v4().to_string(),
            at: now_ms(),
            root: folder.root().to_string_lossy().into_owned(),
            label: label(),
            ops: vec![],
            files: plan
                .files
                .iter()
                .map(|file| record_of(file, false).unwrap())
                .collect(),
        };
        save_entry(&folder.journal, &entry).unwrap();
        write_ready(&canonical_root(&folder.root()).unwrap(), &plan.files[0]).unwrap();
        assert_eq!(fs::read_to_string(&one).unwrap(), "baa");

        assert_eq!(folder.undo(&entry.id, &HashMap::new()).restored.len(), 2);
        assert_eq!(fs::read_to_string(&one).unwrap(), "aaa");
        assert_eq!(fs::read_to_string(&two).unwrap(), "aaa");
    }

    #[cfg(unix)]
    #[test]
    fn a_file_with_two_names_is_never_written_twice_or_past_its_tab() {
        let folder = Folder::new();
        let path = folder.write("one", "a b");
        let link = folder.write("two", "");
        fs::remove_file(&link).unwrap();
        std::os::unix::fs::symlink(&path, &link).unwrap();
        let edits = [edit(&path, 0, 1, "x"), edit(&link, 2, 3, "y")];
        let edits = edits.map(|file| FileEdits {
            version: version_of(b"a b"),
            ..file
        });
        let report = folder.apply(&edits, &HashMap::new());
        assert_eq!((report.written.len(), report.left.len()), (1, 1));
        assert_eq!(fs::read_to_string(&path).unwrap(), "x b");

        let texts = HashMap::from([(link, "unsaved".to_owned())]);
        let version = version_of(b"x b");
        let file = FileEdits {
            version,
            ..edit(&path, 0, 1, "z")
        };
        let report = folder.apply(&[file], &texts);
        assert_eq!(report.written, []);
        assert_eq!(report.left[0].reason, Refusal::Changed);
        assert_eq!(fs::read_to_string(&path).unwrap(), "x b");
    }

    #[test]
    fn unsaved_text_is_changed_in_the_editor_only() {
        let folder = Folder::new();
        let path = folder.write("one", "on disk");
        let texts = HashMap::from([(path.clone(), "😀 a b".to_owned())]);
        let file = FileEdits {
            version: version_of("😀 a b".as_bytes()),
            ..edit(&path, 5, 6, "xyz")
        };
        let report = folder.apply(&[file], &texts);
        let insert = "xyz".to_owned();
        let edits = vec![UnitEdit {
            from: 3,
            to: 4,
            insert,
        }];
        assert_eq!(
            report.open,
            [OpenEdits {
                path: path.clone(),
                edits
            }]
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "on disk");
        let id = report.id.unwrap();

        let changed = HashMap::from([(path.clone(), "😀 xyz b".to_owned())]);
        // An editor that could not take it back in time may ask again.
        folder.undo(&id, &changed);
        let undone = folder.undo(&id, &changed);
        let insert = "a".to_owned();
        let edits = vec![UnitEdit {
            from: 3,
            to: 6,
            insert,
        }];
        assert_eq!(
            undone.open,
            [OpenEdits {
                path: path.clone(),
                edits
            }]
        );
        forget(&folder.journal, &id, &[path]).unwrap();
        assert!(recent(&folder.journal, &folder.root()).is_empty());
    }

    #[test]
    fn unsaved_text_saved_after_the_change_is_undone_on_disk() {
        let folder = Folder::new();
        let path = folder.write("one", "a\r\n");
        let texts = HashMap::from([(path.clone(), "a c\n".to_owned())]);
        let file = FileEdits {
            version: version_of(b"a c\n"),
            ..edit(&path, 0, 1, "b")
        };
        let id = folder.apply(&[file], &texts).id.unwrap();
        fs::write(&path, "b c\r\n").unwrap();
        assert_eq!(
            folder.undo(&id, &HashMap::new()).restored,
            std::slice::from_ref(&path)
        );
        assert_eq!(fs::read(&path).unwrap(), b"a c\r\n");
    }

    #[cfg(unix)]
    #[test]
    fn what_may_not_change_is_named() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let folder = Folder::new();
        let outside = folder.dir.path().join("outside");
        fs::write(&outside, "aaa").unwrap();
        let link = folder.root().join("link").to_string_lossy().into_owned();
        symlink(&outside, &link).unwrap();
        let git = folder.write(".git/config", "aaa");
        let fixed = folder.write("fixed", "aaa");
        fs::set_permissions(&fixed, fs::Permissions::from_mode(0o444)).unwrap();
        let binary = folder.write("binary", b"\0\0ab\0c");
        let gone = folder.root().join("gone").to_string_lossy().into_owned();
        let short = folder.write("short", "é");
        let up = folder
            .root()
            .join("../outside")
            .to_string_lossy()
            .into_owned();
        let files =
            [&link, &git, &fixed, &binary, &gone, &short, &up].map(|path| edit(path, 0, 1, "b"));
        let report = folder.apply(&files, &HashMap::new());
        assert_eq!(report.id, None);
        assert_eq!(
            report.left,
            [
                left(&link, Refusal::Outside),
                left(&git, Refusal::Git),
                left(&fixed, Refusal::ReadOnly),
                left(&binary, Refusal::Binary),
                left(&gone, Refusal::Missing),
                left(&short, Refusal::Invalid),
                left(&up, Refusal::Outside),
            ]
        );
        assert_eq!(fs::read_to_string(&outside).unwrap(), "aaa");
    }

    #[cfg(unix)]
    #[test]
    fn a_file_with_a_second_name_is_left_alone() {
        let folder = Folder::new();
        let path = folder.write("package/index.js", "aaa");
        let store = folder.root().join("../store");
        fs::hard_link(&path, &store).unwrap();
        let report = folder.apply(&[edit(&path, 0, 1, "b")], &HashMap::new());
        assert_eq!(report.left, [left(&path, Refusal::HardLink)]);
        assert_eq!(fs::read_to_string(&store).unwrap(), "aaa");
    }

    #[cfg(unix)]
    #[test]
    fn a_link_that_took_the_place_of_a_file_is_not_followed() {
        let folder = Folder::new();
        let path = folder.write("one", "aaa");
        let inside = folder.write("two", "aaa");
        let outside = folder.root().join("../outside.txt");
        fs::write(&outside, "aaa").unwrap();
        for target in [Path::new(&inside), &outside] {
            let _ = fs::remove_file(&path);
            fs::write(&path, "aaa").unwrap();
            let plan = plan(&folder.root(), &[edit(&path, 0, 1, "b")], &HashMap::new()).unwrap();
            fs::remove_file(&path).unwrap();
            std::os::unix::fs::symlink(target, &path).unwrap();
            assert_eq!(folder.apply_plan(plan).left.len(), 1);
            assert_eq!(fs::read_to_string(target).unwrap(), "aaa");
        }
    }

    #[cfg(unix)]
    #[test]
    fn only_the_user_can_read_the_journal() {
        use std::os::unix::fs::PermissionsExt;
        let folder = Folder::new();
        let path = folder.write(".env", "KEY=secret");
        fs::create_dir_all(&folder.journal).unwrap();
        fs::set_permissions(&folder.journal, fs::Permissions::from_mode(0o755)).unwrap();
        let report = folder.apply(&[edit(&path, 0, 3, "NAME")], &HashMap::new());
        let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&folder.journal), 0o700);
        let entry = entry_path(&folder.journal, &report.id.unwrap());
        assert_eq!(mode(&entry), 0o600);
    }

    #[cfg(unix)]
    #[test]
    fn a_write_that_fails_leaves_the_rest_undoable() {
        use std::os::unix::fs::PermissionsExt;
        let folder = Folder::new();
        let (one, two) = (folder.write("one", "aaa"), folder.write("two", "aaa"));
        let files = [edit(&one, 0, 1, "b"), edit(&two, 0, 1, "b")];
        let plan = plan(&folder.root(), &files, &HashMap::new()).unwrap();
        fs::set_permissions(&two, fs::Permissions::from_mode(0o444)).unwrap();
        let report = folder.apply_plan(plan);
        assert_eq!(report.left, [left(&two, Refusal::ReadOnly)]);
        assert_eq!(report.written.len(), 1);
        folder.undo(&report.id.unwrap(), &HashMap::new());
        assert_eq!(fs::read_to_string(&one).unwrap(), "aaa");
    }

    #[test]
    fn the_journal_keeps_twenty_per_folder_for_a_week() {
        let folder = Folder::new();
        let path = folder.write("one", "a");
        for round in 0..KEPT_PER_FOLDER + 3 {
            folder.apply(
                &[edit(&path, 0, 1, &round.to_string()[..1])],
                &HashMap::new(),
            );
        }
        let kept = recent(&folder.journal, &folder.root());
        assert_eq!(kept.len(), KEPT_PER_FOLDER);
        assert!(kept[0].at >= kept[1].at);
        assert!(recent(&folder.journal, Path::new("/elsewhere")).is_empty());

        let mut entry = read_entries(&folder.journal).remove(0);
        entry.at = 1;
        save_entry(&folder.journal, &entry).unwrap();
        assert_eq!(
            recent(&folder.journal, &folder.root()).len(),
            KEPT_PER_FOLDER - 1
        );
        assert!(undo(&folder.journal, "../../x", &HashMap::new()).is_err());
    }

    #[test]
    fn unit_edits_land_on_characters() {
        let text = "a😀b\n";
        let unit = |from, to, insert: &str| UnitEdit {
            from,
            to,
            insert: insert.into(),
        };
        let splices = from_units(text, &[unit(4, 5, "!"), unit(1, 3, "x")]).unwrap();
        assert_eq!(spliced(text, &splices).unwrap(), "axb!");
        assert_eq!(in_units(text, &splices), [unit(1, 3, "x"), unit(4, 5, "!")]);
        assert!(from_units(text, &[unit(2, 3, "")]).is_none());
        assert!(from_units(text, &[unit(4, 6, "")]).is_none());
        assert!(from_units(text, &[unit(0, 3, ""), unit(1, 4, "")]).is_none());
    }
}
