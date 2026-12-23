use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppResult, blocking};
use crate::workspace::edits::{
    LeftFile, MAX_EDIT_BYTES, OpenText, Refusal, Splice, UnitEdit, canonical_root,
    check_open_place, check_place, in_parallel, in_units, is_in_package, open_file, spliced,
    text_map,
};
use crate::workspace::file_ops::{FileOp, path_after, places_of, real_place, spot};
use crate::workspace::fs::MovedPath;
use crate::workspace::pattern::{Found, Position};
use crate::workspace::places::{PlaceRange, byte_at, line_starts};
use crate::workspace::search::{Caution, MAX_MATCHES, SearchFile, caution_of, to_match};
use crate::workspace::spelling::Spellings;
use crate::workspace::text::{TextFile, read_text};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RangeEdit {
    range: PlaceRange,
    new_text: String,
}

// A language server's `WorkspaceEdit`, in its order: a path after a rename is the new one.
#[derive(Debug, Clone, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Step {
    Edit {
        path: String,
        edits: Vec<RangeEdit>,
    },
    Create {
        path: String,
        #[serde(default)]
        overwrite: bool,
        #[serde(default)]
        ignore_if_exists: bool,
    },
    Rename {
        from: String,
        to: String,
        #[serde(default)]
        ignore_if_exists: bool,
    },
    Delete {
        path: String,
        #[serde(default)]
        ignore_if_missing: bool,
    },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PreparedEdits {
    pub path: String,
    pub version: String,
    pub edits: Vec<UnitEdit>,
}

// Each match of `files` is the edit at the same place in `edits`. Paths are those of before any rename.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
pub struct Prepared {
    pub files: Vec<SearchFile>,
    pub edits: Vec<PreparedEdits>,
    pub ops: Vec<FileOp>,
    // Steps on whole files that cannot be done. Without them the rest makes no sense.
    pub refused: Vec<LeftFile>,
}

// Edits of one group all count from the same text; the next group counts from what the one before left.
#[derive(Debug)]
struct Edited {
    path: String,
    place: PathBuf,
    is_emptied: bool,
    groups: Vec<(usize, Vec<RangeEdit>)>,
}

impl Edited {
    fn new(path: String) -> Self {
        let place = Path::new(&path)
            .canonicalize()
            .unwrap_or_else(|_| PathBuf::from(&path));
        Self::at(path, place)
    }

    fn at(path: String, place: PathBuf) -> Self {
        Self {
            path,
            place,
            is_emptied: false,
            groups: Vec::new(),
        }
    }

    fn add(&mut self, group: usize, edits: Vec<RangeEdit>) {
        match self.groups.last_mut() {
            Some((last, own)) if *last == group => own.extend(edits),
            _ => self.groups.push((group, edits)),
        }
    }
}

#[derive(Default)]
struct Sorted {
    files: Vec<Edited>,
    created: Vec<Edited>,
    moves: Vec<MovedPath>,
    deleted: Vec<String>,
    touched: Vec<PathBuf>,
    refused: Vec<LeftFile>,
}

impl Sorted {
    fn path_before(&self, path: &str) -> String {
        let mut path = path.to_owned();
        for MovedPath { from, to } in self.moves.iter().rev() {
            let back = MovedPath {
                from: to.clone(),
                to: from.clone(),
            };
            path = path_after(&path, &back).unwrap_or(path);
        }
        path
    }

    fn file(&mut self, path: String) -> &mut Edited {
        let new = Edited::new(path);
        let at = self.files.iter().position(|file| file.place == new.place);
        let at = at.unwrap_or_else(|| {
            self.files.push(new);
            self.files.len() - 1
        });
        &mut self.files[at]
    }

    // An earlier step has made, moved or deleted something there, so the disk no longer tells what is.
    fn is_touched(&self, place: &Path) -> bool {
        self.touched
            .iter()
            .any(|other| place.starts_with(other) || other.starts_with(place))
    }

    fn is_moved_away(&self, path: &str) -> bool {
        let place = Path::new(path);
        self.moves.iter().any(|MovedPath { from, to }| {
            place.starts_with(from) && !place.starts_with(to) && self.path_before(path) == path
        })
    }

    fn refuse(&mut self, path: String, reason: Refusal) {
        self.refused.push(LeftFile { path, reason });
    }
}

fn exists(path: &str) -> bool {
    Path::new(path).symlink_metadata().is_ok()
}

fn sorted(steps: Vec<Step>) -> Sorted {
    let mut all = Sorted::default();
    let mut group = 0;
    for step in steps {
        if !matches!(step, Step::Edit { .. }) {
            group += 1;
        }
        match step {
            Step::Edit { path, edits } => {
                let place = spot(Path::new(&path));
                if let Some(new) = all.created.iter_mut().find(|file| file.place == place) {
                    new.add(group, edits);
                } else if all.is_moved_away(&path) || all.deleted.contains(&path) {
                    all.refuse(path, Refusal::Missing);
                } else {
                    let before = all.path_before(&path);
                    all.file(before).add(group, edits);
                }
            }
            Step::Create {
                path,
                overwrite,
                ignore_if_exists,
            } => {
                let place = spot(Path::new(&path));
                if all.is_touched(&place) {
                    all.refuse(path, Refusal::Invalid);
                } else if !exists(&path) {
                    all.touched.push(place.clone());
                    all.created.push(Edited::at(path, place));
                } else if overwrite {
                    let file = all.file(path);
                    file.is_emptied = true;
                    file.groups.clear();
                } else if !ignore_if_exists {
                    all.refuse(path, Refusal::Exists);
                }
            }
            Step::Rename {
                from,
                to,
                ignore_if_exists,
            } => {
                let places = [spot(Path::new(&from)), spot(Path::new(&to))];
                if places.iter().any(|place| all.is_touched(place)) {
                    all.refuse(from, Refusal::Invalid);
                } else if !(ignore_if_exists && exists(&to)) {
                    all.touched.extend(places);
                    all.moves.push(MovedPath { from, to });
                }
            }
            Step::Delete {
                path,
                ignore_if_missing,
            } => {
                let place = spot(Path::new(&path));
                if all.is_touched(&place) {
                    all.refuse(path, Refusal::Invalid);
                } else if exists(&path) {
                    all.touched.push(place);
                    all.deleted.push(path);
                } else if !ignore_if_missing {
                    all.refuse(path, Refusal::Missing);
                }
            }
        }
    }
    all
}

fn plain(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

// Nothing is guessed: a place the text does not have, or edits that overlap, refuse the whole file.
fn splices_of(text: &str, edits: &[RangeEdit]) -> Result<Vec<Splice>, Refusal> {
    let starts = line_starts(text);
    let mut splices = Vec::with_capacity(edits.len());
    for RangeEdit { range, new_text } in edits {
        let is_past = range.start.line > starts.len()
            || (range.start.line == starts.len() && range.start.character > 0);
        if range.end < range.start || is_past {
            return Err(Refusal::Invalid);
        }
        splices.push(Splice {
            start: byte_at(text, &starts, range.start),
            end: byte_at(text, &starts, range.end),
            text: plain(new_text),
        });
    }
    // Stable, so inserts at one place keep the order the server gave them.
    splices.sort_by_key(|splice| (splice.start, splice.end));
    // The same change twice, as when two parts of a server found it.
    splices.dedup_by(|a, b| a == b && a.end > a.start);
    if splices.windows(2).any(|pair| pair[1].start < pair[0].end) {
        return Err(Refusal::Invalid);
    }
    splices.retain(|splice| text[splice.start..splice.end] != splice.text);
    Ok(splices)
}

// One splice from the first difference to the last.
fn difference(before: &str, after: &str) -> Vec<Splice> {
    if before == after {
        return Vec::new();
    }
    let start: usize = before
        .chars()
        .zip(after.chars())
        .take_while(|(a, b)| a == b)
        .map(|(letter, _)| letter.len_utf8())
        .sum();
    let same_end: usize = before[start..]
        .chars()
        .rev()
        .zip(after[start..].chars().rev())
        .take_while(|(a, b)| a == b)
        .map(|(letter, _)| letter.len_utf8())
        .sum();
    vec![Splice {
        start,
        end: before.len() - same_end,
        text: after[start..after.len() - same_end].to_owned(),
    }]
}

fn applied(text: &str, groups: &[(usize, Vec<RangeEdit>)]) -> Result<String, Refusal> {
    let mut text = text.to_owned();
    for (_, edits) in groups {
        text = spliced(&text, &splices_of(&text, edits)?).ok_or(Refusal::Invalid)?;
    }
    Ok(text)
}

fn all_splices(text: &str, file: &Edited) -> Result<Vec<Splice>, Refusal> {
    match file.groups.as_slice() {
        [(_, edits)] if !file.is_emptied => splices_of(text, edits),
        groups => {
            let start = if file.is_emptied { "" } else { text };
            Ok(difference(text, &applied(start, groups)?))
        }
    }
}

fn is_name(removed: &str, name: &str) -> bool {
    let (removed, name) = (removed.to_lowercase(), name.to_lowercase());
    removed.is_empty() || removed.contains(&name) || name.contains(&removed)
}

fn locked(path: &str, reason: Refusal) -> SearchFile {
    SearchFile {
        path: path.to_owned(),
        version: String::new(),
        count: 0,
        matches: Vec::new(),
        caution: None,
        locked: Some(reason),
    }
}

#[cfg(unix)]
fn changed_ms(path: &Path) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    // Unlike the time of the last write, no tool can set this one back.
    let meta = path.metadata().ok()?;
    u64::try_from(meta.ctime() * 1000 + meta.ctime_nsec() / 1_000_000).ok()
}

#[cfg(not(unix))]
fn changed_ms(path: &Path) -> Option<u64> {
    let since = path.metadata().ok()?.modified().ok()?;
    let since = since.duration_since(std::time::UNIX_EPOCH).ok()?;
    u64::try_from(since.as_millis()).ok()
}

fn read(
    root: &Path,
    path: &str,
    texts: &HashMap<String, String>,
    asked_at: Option<u64>,
) -> Result<(TextFile, Option<Refusal>), Refusal> {
    if let Some(text) = texts.get(path) {
        check_open_place(root, Path::new(path))?;
        return Ok((open_file(text), None));
    }
    let real = match check_place(root, Path::new(path)) {
        Ok(real) => (real, None),
        // It can be shown, only never changed.
        Err(reason @ (Refusal::ReadOnly | Refusal::HardLink)) => {
            (PathBuf::from(path), Some(reason))
        }
        Err(reason) => return Err(reason),
    };
    let now = read_text(&real.0, MAX_EDIT_BYTES)?;
    // The server may have counted its places in the text of before.
    if asked_at.is_some_and(|asked| changed_ms(&real.0).is_none_or(|changed| changed >= asked)) {
        return Err(Refusal::Changed);
    }
    Ok((now, real.1))
}

fn in_package(root: &Path, place: &Path) -> bool {
    place.strip_prefix(root).is_ok_and(is_in_package)
}

fn prepared_file(
    root: &Path,
    file: &Edited,
    texts: &HashMap<String, String>,
    name: Option<&str>,
    asked_at: Option<u64>,
) -> Result<Option<(SearchFile, PreparedEdits)>, Refusal> {
    if in_package(root, &file.place) {
        return Err(Refusal::Package);
    }
    let (now, refusal) = read(root, &file.path, texts, asked_at)?;
    let text = now.text;
    let splices = all_splices(&text, file)?;
    if splices.is_empty() {
        return Ok(None);
    }
    let is_other = name.is_some_and(|name| {
        splices
            .iter()
            .any(|splice| !is_name(&text[splice.start..splice.end], name))
    });
    let mut position = Position::new(&text);
    let matches = splices
        .iter()
        .take(MAX_MATCHES)
        .map(|splice| {
            let found = Found {
                range: splice.start..splice.end,
                replacement: Some(splice.text.clone()),
            };
            to_match(&text, &found, &mut position)
        })
        .collect();
    let row = SearchFile {
        path: file.path.clone(),
        version: now.version.clone(),
        count: splices.len(),
        matches,
        caution: if is_other {
            Some(Caution::NotTheName)
        } else {
            caution_of(Path::new(&file.path), &text)
        },
        locked: refusal,
    };
    let edits = PreparedEdits {
        path: file.path.clone(),
        version: now.version,
        edits: in_units(&text, &splices),
    };
    Ok(Some((row, edits)))
}

// Some servers answer with the real path of a project opened through a link, and unsaved text is known by the other one.
fn as_opened(step: Step, opened: &Path, real: &Path) -> Step {
    let own = |path: String| match Path::new(&path).strip_prefix(real) {
        Ok(rest) if opened != real => opened.join(rest).to_string_lossy().into_owned(),
        _ => path,
    };
    match step {
        Step::Edit { path, edits } => Step::Edit {
            path: own(path),
            edits,
        },
        Step::Create {
            path,
            overwrite,
            ignore_if_exists,
        } => Step::Create {
            path: own(path),
            overwrite,
            ignore_if_exists,
        },
        Step::Rename {
            from,
            to,
            ignore_if_exists,
        } => Step::Rename {
            from: own(from),
            to: own(to),
            ignore_if_exists,
        },
        Step::Delete {
            path,
            ignore_if_missing,
        } => Step::Delete {
            path: own(path),
            ignore_if_missing,
        },
    }
}

pub fn prepare(
    opened: &Path,
    steps: Vec<Step>,
    name: Option<&str>,
    texts: &HashMap<String, String>,
    asked_at: Option<u64>,
) -> AppResult<Prepared> {
    let root = canonical_root(opened)?;
    let steps = steps
        .into_iter()
        .map(|step| as_opened(step, opened, &root))
        .collect();
    let mut all = sorted(steps);
    let spellings = Spellings::new(texts);
    for file in &mut all.files {
        file.path = spellings.of(&file.path);
    }
    let deleted: Vec<PathBuf> = all
        .deleted
        .iter()
        .filter_map(|path| Path::new(path).canonicalize().ok())
        .collect();
    let files: Vec<&Edited> = all
        .files
        .iter()
        .filter(|file| !deleted.contains(&file.place))
        .collect();
    let results = in_parallel(&files, |file| {
        prepared_file(&root, file, texts, name, asked_at)
    });
    let mut prepared = Prepared {
        refused: all.refused,
        ..Prepared::default()
    };
    for (file, result) in files.into_iter().zip(results) {
        match result {
            Ok(Some((row, edits))) => {
                if row.locked.is_none() {
                    prepared.edits.push(edits);
                }
                prepared.files.push(row);
            }
            Ok(None) => {}
            Err(reason) => prepared.files.push(locked(&file.path, reason)),
        }
    }
    for file in all.created {
        match applied("", &file.groups) {
            Ok(text) => prepared.ops.push(FileOp::Create {
                path: file.path,
                text,
            }),
            Err(reason) => prepared.refused.push(LeftFile {
                path: file.path,
                reason,
            }),
        }
    }
    prepared.ops.extend(
        all.moves
            .into_iter()
            .map(|MovedPath { from, to }| FileOp::Move { from, to }),
    );
    for path in all.deleted {
        match check_place(&root, Path::new(&path))
            .and_then(|real| Ok(read_text(&real, MAX_EDIT_BYTES)?))
        {
            Ok(file) => prepared.ops.push(FileOp::Delete {
                path,
                version: file.version,
            }),
            Err(reason) => prepared.refused.push(LeftFile { path, reason }),
        }
    }
    let mut packaged: Vec<LeftFile> = prepared
        .ops
        .iter()
        .flat_map(places_of)
        .filter(|path| real_place(path).is_some_and(|place| in_package(&root, &place)))
        .map(|path| LeftFile {
            path: path.to_string_lossy().into_owned(),
            reason: Refusal::Package,
        })
        .collect();
    prepared.refused.append(&mut packaged);
    if let Err(refused) = crate::workspace::file_ops::plan_ops(&root, &prepared.ops, texts) {
        prepared.refused.extend(refused);
    }
    Ok(prepared)
}

#[tauri::command]
pub async fn edits_prepare(
    root: String,
    steps: Vec<Step>,
    name: Option<String>,
    texts: Vec<OpenText>,
    asked_at: Option<u64>,
) -> AppResult<Prepared> {
    blocking(move || {
        let texts = text_map(texts);
        prepare(Path::new(&root), steps, name.as_deref(), &texts, asked_at)
    })
    .await
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::atomic::AtomicBool;

    use serde_json::json;

    use super::*;
    use crate::workspace::edits::{FileEdits, Label, Report, apply, from_units, plan, undo};

    struct Folder {
        dir: tempfile::TempDir,
    }

    impl Folder {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            fs::create_dir(dir.path().join("project")).unwrap();
            Self { dir }
        }

        fn root(&self) -> PathBuf {
            self.dir.path().join("project")
        }

        fn journal(&self) -> PathBuf {
            self.dir.path().join("edits")
        }

        fn at(&self, name: &str) -> String {
            self.root().join(name).to_string_lossy().into_owned()
        }

        fn write(&self, name: &str, text: impl AsRef<[u8]>) -> String {
            let path = self.root().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, text).unwrap();
            self.at(name)
        }

        fn read(&self, name: &str) -> String {
            fs::read_to_string(self.root().join(name)).unwrap()
        }

        fn prepare(&self, steps: serde_json::Value, name: Option<&str>) -> Prepared {
            let steps = serde_json::from_value(steps).unwrap();
            prepare(&self.root(), steps, name, &HashMap::new(), None).unwrap()
        }

        // As the page does it: what the preview gave goes back with the change.
        fn apply(&self, prepared: &Prepared, texts: &HashMap<String, String>) -> Report {
            let files: Vec<FileEdits> = prepared
                .edits
                .iter()
                .map(|file| {
                    let text = texts.get(&file.path).cloned().unwrap_or_else(|| {
                        read_text(Path::new(&file.path), u64::MAX).unwrap().text
                    });
                    FileEdits {
                        path: file.path.clone(),
                        version: file.version.clone(),
                        splices: from_units(&text, &file.edits).unwrap(),
                    }
                })
                .collect();
            let plan = plan(&self.root(), &files, texts)
                .unwrap()
                .with_ops(prepared.ops.clone(), texts.clone());
            let label = Label {
                kind: "fix".into(),
                from: String::new(),
                to: String::new(),
            };
            let never = AtomicBool::new(false);
            apply(&self.root(), plan, label, &self.journal(), &never, &|_| {}).unwrap()
        }

        fn undo(&self, report: &Report) {
            let id = report.id.as_ref().unwrap();
            let undone = undo(&self.journal(), id, &HashMap::new()).unwrap();
            assert_eq!(undone.left, []);
        }
    }

    fn edit(at: [usize; 4], text: &str) -> serde_json::Value {
        json!({
            "range": {
                "start": { "line": at[0], "character": at[1] },
                "end": { "line": at[2], "character": at[3] }
            },
            "newText": text
        })
    }

    fn edited(text: &str, edits: Vec<serde_json::Value>) -> Result<String, Refusal> {
        let edits: Vec<RangeEdit> = edits
            .into_iter()
            .map(|edit| serde_json::from_value(edit).unwrap())
            .collect();
        splices_of(text, &edits).map(|splices| spliced(text, &splices).unwrap())
    }

    #[test]
    fn ranges_are_utf16_and_every_order_gives_the_same_text() {
        let text = "a 😀 old\nold()\n";
        let edits = vec![edit([1, 0, 1, 3], "new"), edit([0, 5, 0, 8], "new")];
        assert_eq!(edited(text, edits).unwrap(), "a 😀 new\nnew()\n");
        let inserts = vec![
            edit([0, 0, 0, 0], "one\r\n"),
            edit([0, 0, 0, 0], "two\n"),
            edit([0, 0, 0, 1], "A"),
        ];
        assert_eq!(edited("a", inserts).unwrap(), "one\ntwo\nA");
        let whole = vec![edit([0, 0, 99, 0], "all")];
        assert_eq!(edited(text, whole).unwrap(), "all");
        assert_eq!(
            edited("a", vec![edit([1, 0, 1, 0], "\nb")]).unwrap(),
            "a\nb"
        );
    }

    #[test]
    fn edits_that_cannot_be_meant_are_refused() {
        let overlap = vec![edit([0, 0, 0, 3], "x"), edit([0, 2, 0, 4], "y")];
        assert_eq!(edited("abcdef", overlap), Err(Refusal::Invalid));
        let twice = vec![edit([0, 0, 0, 3], "x"), edit([0, 0, 0, 3], "x")];
        assert_eq!(edited("abcdef", twice).unwrap(), "xdef");
        let backwards = vec![edit([0, 3, 0, 1], "x")];
        assert_eq!(edited("abcdef", backwards), Err(Refusal::Invalid));
        let past = vec![edit([7, 2, 7, 4], "x")];
        assert_eq!(edited("abcdef", past), Err(Refusal::Invalid));
    }

    #[test]
    fn a_rename_shows_every_place_and_never_leaves_the_project() {
        let folder = Folder::new();
        let a = folder.write("a.ts", "export const old = 1\r\nold\r\n");
        let stale = folder.write("stale.ts", "// a line more\nuse(old)\n");
        fs::write(folder.dir.path().join("outside.ts"), "old").unwrap();
        let outside = folder.dir.path().join("outside.ts");
        fs::write(folder.dir.path().join("other.ts"), "old").unwrap();
        let dotted = format!("{}/../other.ts", folder.root().display());
        let git = folder.write(".git/config", "old");
        let steps = json!([
            { "type": "edit", "path": a, "edits": [edit([0, 13, 0, 16], "new"), edit([1, 0, 1, 3], "new")] },
            { "type": "edit", "path": stale, "edits": [edit([0, 4, 0, 7], "new")] },
            { "type": "edit", "path": outside, "edits": [edit([0, 0, 0, 3], "new")] },
            { "type": "edit", "path": dotted, "edits": [edit([0, 0, 0, 3], "new")] },
            { "type": "edit", "path": git, "edits": [edit([0, 0, 0, 3], "new")] }
        ]);
        let prepared = folder.prepare(steps, Some("old"));
        let rows: Vec<_> = prepared
            .files
            .iter()
            .map(|file| (file.count, file.caution, file.locked.clone()))
            .collect();
        assert_eq!(
            rows,
            [
                (2, None, None),
                (1, Some(Caution::NotTheName), None),
                (0, None, Some(Refusal::Outside)),
                (0, None, Some(Refusal::Outside)),
                (0, None, Some(Refusal::Git)),
            ]
        );
        assert_eq!(prepared.edits.len(), 2);
        let report = folder.apply(&prepared, &HashMap::new());
        assert_eq!(report.left, []);
        assert_eq!(folder.read("a.ts"), "export const new = 1\r\nnew\r\n");
        assert_eq!(fs::read_to_string(&outside).unwrap(), "old");
        folder.undo(&report);
        assert_eq!(folder.read("a.ts"), "export const old = 1\r\nold\r\n");
    }

    #[test]
    fn files_are_made_moved_and_deleted_and_undo_takes_all_of_it_back() {
        let folder = Folder::new();
        let a = folder.write("a.rs", "mod old;\n");
        let old = folder.write("old/mod.rs", "use super::x;\n");
        folder.write("old/data.bin", b"\x00\x01");
        let gone = folder.write("gone.rs", b"\xEF\xBB\xBFone\r\ntwo\n");
        let steps = json!([
            { "type": "edit", "path": a, "edits": [edit([0, 4, 0, 7], "new")] },
            { "type": "rename", "from": folder.at("old"), "to": folder.at("deep/new") },
            { "type": "edit", "path": folder.at("deep/new/mod.rs"), "edits": [edit([0, 11, 0, 12], "y")] },
            { "type": "edit", "path": a, "edits": [edit([0, 0, 0, 0], "pub ")] },
            { "type": "create", "path": folder.at("made/b.rs") },
            { "type": "edit", "path": folder.at("made/b.rs"), "edits": [edit([0, 0, 0, 0], "fn b() {}\n")] },
            { "type": "delete", "path": gone }
        ]);
        let prepared = folder.prepare(steps, None);
        assert_eq!(prepared.refused, []);
        assert_eq!(prepared.edits[1].path, old);
        let report = folder.apply(&prepared, &HashMap::new());
        assert_eq!(report.left, []);
        assert_eq!(report.moved.len(), 1);
        assert_eq!(folder.read("a.rs"), "pub mod new;\n");
        assert_eq!(folder.read("deep/new/mod.rs"), "use super::y;\n");
        assert_eq!(folder.read("made/b.rs"), "fn b() {}\n");
        assert!(!folder.root().join("old").exists());
        assert!(!folder.root().join("gone.rs").exists());
        folder.undo(&report);
        assert_eq!(folder.read("a.rs"), "mod old;\n");
        assert_eq!(folder.read("old/mod.rs"), "use super::x;\n");
        assert_eq!(
            fs::read(folder.root().join("gone.rs")).unwrap(),
            b"\xEF\xBB\xBFone\r\ntwo\n"
        );
        assert!(!folder.root().join("made").exists());
        assert!(!folder.root().join("deep").exists());
    }

    #[test]
    fn a_step_that_cannot_be_done_stops_everything() {
        let folder = Folder::new();
        let a = folder.write("a.ts", "old");
        folder.write("taken.ts", "mine");
        let outside = folder.dir.path().join("b.ts");
        for step in [
            json!({ "type": "rename", "from": a, "to": folder.at("taken.ts") }),
            json!({ "type": "rename", "from": a, "to": outside }),
            json!({ "type": "rename", "from": folder.root(), "to": folder.at("x/y") }),
            json!({ "type": "create", "path": folder.at("taken.ts") }),
            json!({ "type": "create", "path": outside }),
            json!({ "type": "create", "path": folder.at(".git/hooks/pre-commit") }),
            json!({ "type": "delete", "path": folder.at("nowhere.ts") }),
            json!({ "type": "delete", "path": folder.at("") }),
        ] {
            let edits = json!({ "type": "edit", "path": a, "edits": [edit([0, 0, 0, 3], "new")] });
            let prepared = folder.prepare(json!([edits, step]), None);
            assert_eq!(prepared.refused.len(), 1, "{step}");
            if prepared.ops.is_empty() {
                continue;
            }
            let report = folder.apply(&prepared, &HashMap::new());
            assert_eq!((report.id, report.left.len()), (None, 1), "{step}");
            assert_eq!(folder.read("a.ts"), "old");
        }
        assert_eq!(folder.read("taken.ts"), "mine");
        assert!(!outside.exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_project_opened_through_a_link_keeps_its_own_paths() {
        let folder = Folder::new();
        folder.write("a.ts", "on disk");
        let link = folder.dir.path().join("link");
        std::os::unix::fs::symlink(folder.root(), &link).unwrap();
        let opened = link.join("a.ts").to_string_lossy().into_owned();
        let real = folder.root().canonicalize().unwrap().join("a.ts");
        let steps = json!([{ "type": "edit", "path": real, "edits": [edit([0, 0, 0, 3], "new")] }]);
        let texts = HashMap::from([(opened.clone(), "old unsaved".to_owned())]);
        let steps = serde_json::from_value(steps).unwrap();
        let prepared = prepare(&link, steps, Some("old"), &texts, None).unwrap();
        assert_eq!(prepared.files[0].path, opened);
        assert_eq!(prepared.files[0].matches[0].text, "old");
    }

    #[test]
    fn a_new_name_in_other_letters_is_a_rename() {
        let folder = Folder::new();
        let a = folder.write("readme.md", "x");
        let to = folder.at("README.md");
        let prepared = folder.prepare(json!([{ "type": "rename", "from": a, "to": to }]), None);
        let report = folder.apply(&prepared, &HashMap::new());
        assert_eq!((report.left, report.moved.len()), (vec![], 1));
        assert_eq!(folder.read("README.md"), "x");
    }

    #[test]
    fn unsaved_text_is_changed_in_the_editor_and_follows_a_rename_back() {
        let folder = Folder::new();
        let a = folder.write("a.ts", "on disk");
        let b = folder.at("b.ts");
        let texts = HashMap::from([(a.clone(), "unsaved old".to_owned())]);
        let steps = serde_json::from_value(json!([
            { "type": "edit", "path": a, "edits": [edit([0, 8, 0, 11], "new")] },
            { "type": "rename", "from": a, "to": b }
        ]))
        .unwrap();
        let prepared = prepare(&folder.root(), steps, None, &texts, None).unwrap();
        let report = folder.apply(&prepared, &texts);
        assert_eq!(report.open[0].path, a);
        assert_eq!(folder.read("b.ts"), "on disk");
        let now = HashMap::from([(b.clone(), "unsaved new".to_owned())]);
        let undone = undo(&folder.journal(), report.id.as_ref().unwrap(), &now).unwrap();
        assert_eq!(undone.moved[0].from, b);
        assert_eq!(
            (undone.open[0].path.as_str(), undone.left.len()),
            (a.as_str(), 0)
        );
        assert_eq!(folder.read("a.ts"), "on disk");
    }

    #[cfg(unix)]
    #[test]
    fn one_file_under_two_names_is_changed_once_with_everything() {
        let folder = Folder::new();
        let real = folder.write("real/a.ts", "one two three");
        std::os::unix::fs::symlink(folder.root().join("real"), folder.root().join("link")).unwrap();
        let mut names = vec![folder.at("link/a.ts")];
        let other_case = folder.at("real/A.ts");
        if Path::new(&other_case).exists() {
            names.push(other_case);
        }
        for name in names {
            folder.write("real/a.ts", "one two three");
            let steps = json!([
                { "type": "edit", "path": real, "edits": [edit([0, 0, 0, 3], "1")] },
                { "type": "edit", "path": name, "edits": [edit([0, 8, 0, 13], "3")] }
            ]);
            let prepared = folder.prepare(steps.clone(), None);
            assert_eq!(prepared.edits.len(), 1, "{name}");
            let report = folder.apply(&prepared, &HashMap::new());
            assert_eq!(report.left, []);
            assert_eq!(folder.read("real/a.ts"), "1 two 3");

            // Unsaved text of a tab counts, whatever name the server uses.
            let texts = HashMap::from([(name.clone(), "ONE two three".to_owned())]);
            let steps: Vec<Step> = serde_json::from_value(steps).unwrap();
            let prepared = prepare(&folder.root(), steps, None, &texts, None).unwrap();
            assert_eq!(prepared.edits[0].path, name);
            let report = folder.apply(&prepared, &texts);
            assert_eq!((report.written.len(), report.open.len()), (0, 1));
            assert_eq!(report.open[0].path, name);
        }
    }

    #[test]
    fn steps_that_depend_on_each_other_are_refused_before_anything_is_written() {
        let folder = Folder::new();
        let a = folder.write("a.ts", "old");
        let b = folder.write("b.ts", "b");
        folder.write("old/x.ts", "x");
        let at = |name: &str| folder.at(name);
        let rename = |from: String, to: String| json!({ "type": "rename", "from": from, "to": to });
        let create = |path: String| json!({ "type": "create", "path": path });
        for steps in [
            vec![rename(at("old"), at("new")), create(at("new/x.ts"))],
            vec![create(at("new/x.ts")), rename(at("old"), at("new"))],
            vec![create(at("c.ts")), create(at("c.ts"))],
            vec![create(at("New/c.ts")), create(at("new/C.ts"))],
            vec![create(at("c")), create(at("c/d.ts"))],
            vec![
                rename(b.clone(), at("c.ts")),
                rename(at("c.ts"), at("d.ts")),
            ],
            vec![rename(b.clone(), at("c.ts")), rename(at("old"), at("c.ts"))],
            vec![
                rename(at("old"), at("new")),
                json!({ "type": "delete", "path": at("old/x.ts") }),
            ],
            vec![
                rename(b.clone(), at("c.ts")),
                json!({ "type": "delete", "path": at("c.ts"), "ignoreIfMissing": true }),
            ],
            vec![
                rename(b.clone(), at("c.ts")),
                json!({ "type": "create", "path": b, "overwrite": true }),
            ],
            vec![
                rename(b.clone(), at("c.ts")),
                json!({ "type": "edit", "path": b, "edits": [edit([0, 0, 0, 1], "?")] }),
            ],
            // A folder cannot be made where a file is.
            vec![create(at("b.ts/c.ts"))],
        ] {
            let mut all =
                vec![json!({ "type": "edit", "path": a, "edits": [edit([0, 0, 0, 3], "new")] })];
            all.extend(steps);
            let prepared = folder.prepare(json!(all), None);
            assert!(!prepared.refused.is_empty(), "{all:?}");
        }
    }

    #[test]
    fn an_apply_checks_for_itself_that_no_step_depends_on_another() {
        let folder = Folder::new();
        let a = folder.write("a.ts", "old");
        folder.write("old/x.ts", "x");
        let steps = json!([{ "type": "edit", "path": a, "edits": [edit([0, 0, 0, 3], "new")] }]);
        let mut prepared = folder.prepare(steps, None);
        prepared.ops = vec![
            FileOp::Create {
                path: folder.at("new/x.ts"),
                text: String::new(),
            },
            FileOp::Move {
                from: folder.at("old"),
                to: folder.at("new"),
            },
        ];
        let report = folder.apply(&prepared, &HashMap::new());
        assert_eq!((report.id, report.left.len()), (None, 1));
        assert_eq!(folder.read("a.ts"), "old");
        assert!(!folder.root().join("new").exists());
    }

    #[test]
    fn files_that_only_share_a_new_folder_do_not_depend_on_each_other() {
        let folder = Folder::new();
        let steps = json!([
            { "type": "rename", "from": folder.write("a.ts", "a"), "to": folder.at("new/a.ts") },
            { "type": "rename", "from": folder.write("b.ts", "b"), "to": folder.at("new/b.ts") },
            { "type": "create", "path": folder.at("new/index.ts") }
        ]);
        let prepared = folder.prepare(steps, None);
        assert_eq!(prepared.refused, []);
        let report = folder.apply(&prepared, &HashMap::new());
        assert_eq!((report.left.len(), report.moved.len()), (0, 2));
        folder.undo(&report);
        assert_eq!(folder.read("a.ts"), "a");
        assert!(!folder.root().join("new").exists());
    }

    #[test]
    fn an_installed_package_is_never_changed() {
        let folder = Folder::new();
        let own = folder.write("a.ts", "old");
        let package = folder.write("web/node_modules/lib/index.d.ts", "old");
        let change = vec![edit([0, 0, 0, 3], "new")];
        let steps = json!([
            { "type": "edit", "path": own, "edits": change },
            { "type": "edit", "path": package, "edits": change }
        ]);
        let prepared = folder.prepare(steps, None);
        assert_eq!(prepared.edits.len(), 1);
        assert_eq!(prepared.files[1].locked, Some(Refusal::Package));
        for step in [
            json!({ "type": "rename", "from": own, "to": folder.at("node_modules/a.ts") }),
            json!({ "type": "create", "path": folder.at("web/node_modules/lib/b.ts") }),
            json!({ "type": "delete", "path": package }),
        ] {
            let prepared = folder.prepare(json!([step]), None);
            assert_eq!(prepared.refused[0].reason, Refusal::Package, "{step}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_package_of_the_project_itself_can_change_through_its_link() {
        let folder = Folder::new();
        folder.write("packages/lib/index.ts", "old");
        fs::create_dir(folder.root().join("node_modules")).unwrap();
        let link = folder.root().join("node_modules/lib");
        std::os::unix::fs::symlink(folder.root().join("packages/lib"), link).unwrap();
        let path = folder.at("node_modules/lib/index.ts");
        let steps = json!([{ "type": "edit", "path": path, "edits": [edit([0, 0, 0, 3], "new")] }]);
        assert_eq!(folder.prepare(steps, None).edits.len(), 1);
    }

    #[test]
    fn a_file_written_after_the_server_was_asked_is_left_alone() {
        let folder = Folder::new();
        let path = folder.write("a.ts", "old");
        let changed = changed_ms(Path::new(&path)).unwrap();
        let steps = json!([{ "type": "edit", "path": path, "edits": [edit([0, 0, 0, 3], "new")] }]);
        let steps: Vec<Step> = serde_json::from_value(steps).unwrap();
        let ask = |asked_at, texts: &HashMap<String, String>| {
            let steps = steps.clone();
            prepare(&folder.root(), steps, None, texts, Some(asked_at)).unwrap()
        };
        let none = HashMap::new();
        assert_eq!(ask(changed + 1, &none).edits.len(), 1);
        let late = ask(changed, &none);
        assert_eq!(late.edits, []);
        assert_eq!(late.files[0].locked, Some(Refusal::Changed));
        // Unsaved text is not read from the disk, whatever happened there.
        let texts = HashMap::from([(path.clone(), "old".to_owned())]);
        assert_eq!(ask(changed, &texts).edits.len(), 1);
    }
}
