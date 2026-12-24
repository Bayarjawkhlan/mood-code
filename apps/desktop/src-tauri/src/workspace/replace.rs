use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

use crate::error::{AppError, AppResult, blocking};
use crate::workspace::edits::{
    FileEdits, Label, LeftFile, MAX_EDIT_BYTES, OpenText, Refusal, Report, Splice, UnitEdit, apply,
    in_parallel, in_units, journal_dir, plan, spliced, text_map,
};
use crate::workspace::pattern::{FindQuery, Finder, Found, Halt, Position, Problem};
use crate::workspace::search::{Searches, replace_key};
use crate::workspace::text::{read_text, version_of};

const MAX_MARKED: usize = 20_000;

// Matches are named by their place in the file, which holds for as long as the file has this version.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Pick {
    pub path: String,
    pub version: String,
    #[serde(default)]
    pub only: Option<Vec<usize>>,
    #[serde(default)]
    pub skip: Vec<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ReplaceOutcome {
    Done { report: Report },
    Problem { problem: Problem },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PreviewOutcome {
    Done { before: String, after: String },
    Refused { reason: Refusal },
    Problem { problem: Problem },
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum TextOutcome {
    // Start and end of each match in turn, in UTF-16 units.
    Marks { marks: Vec<usize>, more: bool },
    Edits { edits: Vec<UnitEdit> },
    Slow,
    Problem { problem: Problem },
}

impl From<Halt> for Refusal {
    fn from(halt: Halt) -> Self {
        match halt {
            Halt::Cancelled => Self::Stopped,
            Halt::TooSlow => Self::Slow,
        }
    }
}

fn splice_of(text: &str, found: Found) -> Option<Splice> {
    let replacement = found.replacement?;
    (text[found.range.clone()] != replacement).then_some(Splice {
        start: found.range.start,
        end: found.range.end,
        text: replacement,
    })
}

impl Pick {
    fn edits(
        &self,
        finder: &Finder,
        texts: &HashMap<String, String>,
        cancel: &AtomicBool,
    ) -> Result<(String, FileEdits), Refusal> {
        let (text, version) = match texts.get(&self.path) {
            Some(text) => (text.clone(), version_of(text.as_bytes())),
            None => {
                let file = read_text(Path::new(&self.path), MAX_EDIT_BYTES)?;
                (file.text, file.version)
            }
        };
        if version != self.version {
            return Err(Refusal::Changed);
        }
        let only: Option<HashSet<usize>> = self
            .only
            .as_ref()
            .map(|only| only.iter().copied().collect());
        let skip: HashSet<usize> = self.skip.iter().copied().collect();
        let mut splices = Vec::new();
        let mut at = 0;
        finder.each(&text, cancel, &mut |found| {
            if only.as_ref().is_none_or(|only| only.contains(&at)) && !skip.contains(&at) {
                splices.extend(splice_of(&text, found));
            }
            at += 1;
            true
        })?;
        let edits = FileEdits {
            path: self.path.clone(),
            version,
            splices,
        };
        Ok((text, edits))
    }
}

pub fn replace_in_files(
    root: &Path,
    query: &FindQuery,
    picks: &[Pick],
    texts: &HashMap<String, String>,
    journal: &Path,
    cancel: &AtomicBool,
    on_written: &(dyn Fn(usize) + Sync),
) -> AppResult<ReplaceOutcome> {
    let finder = match Finder::new(query) {
        Ok(finder) => finder,
        Err(problem) => return Ok(ReplaceOutcome::Problem { problem }),
    };
    let found = in_parallel(picks, |pick| {
        pick.edits(&finder, texts, cancel).map(|(_, edits)| edits)
    });
    let mut files = Vec::new();
    let mut left = Vec::new();
    for (pick, result) in picks.iter().zip(found) {
        match result {
            Ok(edits) => files.push(edits),
            Err(reason) => left.push(LeftFile {
                path: pick.path.clone(),
                reason,
            }),
        }
    }
    let plan = plan(root, &files, texts)?;
    if cancel.load(Ordering::Relaxed) {
        return Err(AppError::msg("Stopped. Nothing was changed."));
    }
    let label = Label {
        kind: "replace".into(),
        from: query.pattern.clone(),
        to: query.replacement.clone().unwrap_or_default(),
    };
    let mut report = apply(root, plan, label, journal, cancel, on_written)?;
    report.left.extend(left);
    Ok(ReplaceOutcome::Done { report })
}

pub fn preview(query: &FindQuery, pick: &Pick, texts: &HashMap<String, String>) -> PreviewOutcome {
    let finder = match Finder::new(query) {
        Ok(finder) => finder,
        Err(problem) => return PreviewOutcome::Problem { problem },
    };
    match pick.edits(&finder, texts, &AtomicBool::new(false)) {
        Ok((before, edits)) => match spliced(&before, &edits.splices) {
            Some(after) => PreviewOutcome::Done { before, after },
            None => PreviewOutcome::Refused {
                reason: Refusal::Invalid,
            },
        },
        Err(reason) => PreviewOutcome::Refused { reason },
    }
}

fn is_within(within: &[[usize; 2]], from: usize, to: usize) -> bool {
    within.is_empty()
        || within
            .iter()
            .any(|[start, end]| *start <= from && to <= *end)
}

fn marks_in(
    query: &FindQuery,
    text: &str,
    within: &[[usize; 2]],
    cancel: &AtomicBool,
) -> TextOutcome {
    let finder = match Finder::new(query) {
        Ok(finder) => finder,
        Err(problem) => return TextOutcome::Problem { problem },
    };
    let mut marks = Vec::new();
    let mut position = Position::new(text);
    let result = finder.each(text, cancel, &mut |found| {
        position.advance(found.range.start);
        let from = position.units;
        position.advance(found.range.end);
        if is_within(within, from, position.units) {
            marks.extend([from, position.units]);
        }
        marks.len() <= 2 * MAX_MARKED
    });
    if result.is_err() {
        return TextOutcome::Slow;
    }
    let more = marks.len() > 2 * MAX_MARKED;
    marks.truncate(2 * MAX_MARKED);
    TextOutcome::Marks { marks, more }
}

fn edits_in(
    query: &FindQuery,
    text: &str,
    within: &[[usize; 2]],
    cancel: &AtomicBool,
) -> TextOutcome {
    let finder = match Finder::new(query) {
        Ok(finder) => finder,
        Err(problem) => return TextOutcome::Problem { problem },
    };
    let Ok(found) = finder.all(text, cancel) else {
        return TextOutcome::Slow;
    };
    let splices: Vec<Splice> = found
        .into_iter()
        .filter_map(|found| splice_of(text, found))
        .collect();
    let mut edits = in_units(text, &splices);
    edits.retain(|edit| is_within(within, edit.from, edit.to));
    TextOutcome::Edits { edits }
}

#[tauri::command]
#[allow(
    clippy::too_many_arguments,
    reason = "a Tauri command's arguments are its wire format"
)]
pub async fn replace_start(
    app: AppHandle,
    window: tauri::Window,
    state: State<'_, Searches>,
    lane: Option<String>,
    id: u32,
    root: String,
    query: FindQuery,
    picks: Vec<Pick>,
    texts: Vec<OpenText>,
    on_progress: Channel<usize>,
) -> AppResult<ReplaceOutcome> {
    let key = replace_key(window.label(), lane.as_deref(), id);
    let token = state.start(key.clone())?;
    let result = blocking(move || {
        replace_in_files(
            Path::new(&root),
            &query,
            &picks,
            &text_map(texts),
            &journal_dir(&app)?,
            &token,
            &|written| {
                let _ = on_progress.send(written);
            },
        )
    })
    .await;
    state.finish(&key);
    result
}

#[tauri::command]
pub async fn replace_preview(
    query: FindQuery,
    pick: Pick,
    texts: Vec<OpenText>,
) -> AppResult<PreviewOutcome> {
    blocking(move || Ok(preview(&query, &pick, &text_map(texts)))).await
}

// The find bar asks here instead of matching in JavaScript, so a file and the project never disagree about a pattern.
#[tauri::command]
pub async fn replace_cancel(
    window: tauri::Window,
    state: State<'_, Searches>,
    lane: Option<String>,
    id: u32,
) -> AppResult<()> {
    state.cancel(&replace_key(window.label(), lane.as_deref(), id))
}

#[tauri::command]
pub async fn find_in_text(
    window: tauri::Window,
    state: State<'_, Searches>,
    bar: u32,
    id: u32,
    query: FindQuery,
    text: String,
    within: Vec<[usize; 2]>,
) -> AppResult<TextOutcome> {
    let key = (format!("{}#find{bar}", window.label()), id);
    let token = state.start(key.clone())?;
    let result = blocking(move || Ok(marks_in(&query, &text, &within, &token))).await;
    state.finish(&key);
    result
}

#[tauri::command]
pub async fn replace_in_text(
    query: FindQuery,
    text: String,
    within: Vec<[usize; 2]>,
) -> AppResult<TextOutcome> {
    blocking(move || Ok(edits_in(&query, &text, &within, &AtomicBool::new(false)))).await
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::Mutex;

    use super::*;
    use crate::workspace::edits::undo;
    use crate::workspace::search::{
        SearchFile, SearchOutcome, SearchQuery, search_key, search_tree,
    };
    use crate::workspace::text::decode;

    static LIVE: AtomicBool = AtomicBool::new(false);

    struct Dice(u64);

    impl Dice {
        fn roll(&mut self, sides: usize) -> usize {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            usize::try_from(self.0 % sides as u64).unwrap()
        }

        fn text(&mut self) -> String {
            const PARTS: [&str; 20] = [
                "foo",
                "Foo",
                "FOO",
                "foofoo",
                "x",
                "xx",
                " ",
                "  ",
                "\t",
                "a=b",
                "😀",
                "👩‍👩‍👧",
                "é",
                "e\u{301}",
                "ß",
                "İ",
                "\u{2028}",
                "$1",
                "\n",
                "\n\n",
            ];
            (0..self.roll(40))
                .map(|_| PARTS[self.roll(PARTS.len())])
                .collect()
        }

        fn file(&mut self) -> Vec<u8> {
            let text = self.text();
            match self.roll(7) {
                0 => text.replace('\n', "\r\n").into_bytes(),
                1 => {
                    let mut mixed = String::new();
                    for letter in text.chars() {
                        match (letter, self.roll(3)) {
                            ('\n', 0) => mixed.push_str("\r\n"),
                            ('\n', 1) => mixed.push('\r'),
                            _ => mixed.push(letter),
                        }
                    }
                    mixed.into_bytes()
                }
                2 => [b"\xEF\xBB\xBF", text.as_bytes()].concat(),
                3 | 4 => {
                    let is_big = self.roll(2) == 0;
                    let bom: [u8; 2] = if is_big { [0xFE, 0xFF] } else { [0xFF, 0xFE] };
                    let unit = if is_big {
                        u16::to_be_bytes
                    } else {
                        u16::to_le_bytes
                    };
                    let text = text.replace('\n', "\r\n");
                    bom.into_iter()
                        .chain(text.encode_utf16().flat_map(unit))
                        .collect()
                }
                _ => text.into_bytes(),
            }
        }
    }

    // What the list shows, applied by hand with the offsets an editor would use.
    fn as_shown(bytes: &[u8], file: &SearchFile, skip: &[usize]) -> String {
        let (text, _) = decode(bytes).unwrap();
        let units: Vec<u16> = text.encode_utf16().collect();
        let mut starts = vec![0];
        for (at, unit) in units.iter().enumerate() {
            if *unit == u16::from(b'\n') {
                starts.push(at + 1);
            }
        }
        let mut out = Vec::new();
        let mut copied = 0;
        for (at, found) in file.matches.iter().enumerate() {
            let from = starts[found.line - 1] + found.column;
            let to = from + found.length;
            assert_eq!(
                String::from_utf16(&units[from..to])
                    .unwrap()
                    .replace('\n', "↵"),
                found.text
            );
            if skip.contains(&at) {
                continue;
            }
            out.extend_from_slice(&units[copied..from]);
            let replacement = found.replacement.as_ref().unwrap().replace('↵', "\n");
            out.extend(replacement.encode_utf16());
            copied = to;
        }
        out.extend_from_slice(&units[copied..]);
        String::from_utf16(&out).unwrap()
    }

    fn in_the_find_bar(query: &FindQuery, bytes: &[u8]) -> (Vec<String>, String) {
        let (text, _) = decode(bytes).unwrap();
        let units: Vec<u16> = text.encode_utf16().collect();
        let cut = |from: usize, to: usize| String::from_utf16(&units[from..to]).unwrap();
        let TextOutcome::Marks { marks, .. } = marks_in(query, &text, &[], &LIVE) else {
            panic!("no marks")
        };
        let TextOutcome::Edits { edits } = edits_in(query, &text, &[], &LIVE) else {
            panic!("no edits")
        };
        let mut out = String::new();
        let mut copied = 0;
        for edit in edits {
            out += &(cut(copied, edit.from) + &edit.insert);
            copied = edit.to;
        }
        let found = marks.chunks(2).map(|at| cut(at[0], at[1])).collect();
        (found, out + &cut(copied, units.len()))
    }

    #[test]
    fn what_is_shown_is_what_is_written_and_undo_brings_back_every_byte() {
        let queries: [(&str, &str, bool, bool); 18] = [
            ("foo", "bar", false, false),
            ("foo", "foofoo", false, true),
            ("foofoo", "x", false, false),
            ("😀", "é😀", false, false),
            ("^", "// ", true, false),
            ("$", ";", true, false),
            ("x*", "-", true, false),
            ("", "", true, false),
            (r"\s+$", "", true, false),
            (r"\s*", "_", true, false),
            (r"(\w)(\w)", r"$2\u$1", true, false),
            (r"(\w)\1", "<$1>", true, false),
            (r"(?<!x)foo(?!\s)", r"\U$0", true, false),
            (r"\n", " ", true, false),
            (r"\n+", r"\n", true, false),
            (r"(foo)\s+(\w+)", r"$2\n$1", true, false),
            (r"[^\s]+", "$0$0", true, false),
            (r"\z", "end", true, false),
        ];
        let mut dice = Dice(0x9E37_79B9_7F4A_7C15);
        for round in 0..3 {
            for (pattern, replacement, is_regex, preserve_case) in queries {
                let dir = tempfile::tempdir().unwrap();
                let root = dir.path().join("project");
                fs::create_dir(&root).unwrap();
                let files: HashMap<String, Vec<u8>> = (0..4)
                    .map(|at| {
                        let path = root.join(format!("{at}.txt"));
                        let bytes = dice.file();
                        fs::write(&path, &bytes).unwrap();
                        (path.to_string_lossy().into_owned(), bytes)
                    })
                    .collect();
                let query = SearchQuery {
                    find: FindQuery {
                        pattern: pattern.into(),
                        replacement: Some(replacement.into()),
                        is_regex,
                        preserve_case,
                        match_case: round % 2 == 0,
                        ..FindQuery::default()
                    },
                    ..SearchQuery::default()
                };
                let shown = Mutex::new(Vec::new());
                let none = HashMap::new();
                let outcome = search_tree(&root, &query, &none, &LIVE, &|file| {
                    shown.lock().unwrap().push(file);
                });
                let SearchOutcome::Done { summary } = outcome.unwrap() else {
                    panic!("{pattern}")
                };
                assert_eq!(summary.left_out, [], "{pattern}");
                let shown = shown.into_inner().unwrap();
                let picks: Vec<Pick> = shown
                    .iter()
                    .map(|file| Pick {
                        path: file.path.clone(),
                        version: file.version.clone(),
                        only: None,
                        skip: (0..file.count).filter(|_| dice.roll(4) == 0).collect(),
                    })
                    .collect();
                for file in &shown {
                    let bytes = &files[&file.path];
                    let (found, replaced) = in_the_find_bar(&query.find, bytes);
                    let listed = file.matches.iter().map(|found| found.text.clone());
                    let found: Vec<_> = found.iter().map(|text| text.replace('\n', "↵")).collect();
                    assert_eq!(found, listed.collect::<Vec<_>>(), "{pattern}");
                    assert_eq!(replaced, as_shown(bytes, file, &[]), "{pattern}");
                }
                let journal = dir.path().join("journal");
                let outcome =
                    replace_in_files(&root, &query.find, &picks, &none, &journal, &LIVE, &|_| {})
                        .unwrap();
                let ReplaceOutcome::Done { report } = outcome else {
                    panic!("{pattern}")
                };
                assert_eq!(report.left, [], "{pattern}");
                for (file, pick) in shown.iter().zip(&picks) {
                    let bytes = fs::read(&file.path).unwrap();
                    let expected = as_shown(&files[&file.path], file, &pick.skip);
                    let (written, _) = decode(&bytes).unwrap();
                    assert_eq!(written, expected, "{pattern} -> {replacement}");
                }
                if let Some(id) = report.id {
                    assert_eq!(undo(&journal, &id, &none).unwrap().left, []);
                }
                for (path, bytes) in &files {
                    assert_eq!(
                        &fs::read(path).unwrap(),
                        bytes,
                        "{pattern} -> {replacement}"
                    );
                }
            }
        }
    }

    #[test]
    fn nothing_but_its_own_cancel_stops_a_replacement() {
        let running = Searches::default();
        let token = running.start(replace_key("main", None, 1)).unwrap();
        running.start(search_key("main", None, 2)).unwrap();
        running.start(replace_key("main", None, 3)).unwrap();
        running.cancel(&search_key("main", None, 1)).unwrap();
        assert!(!token.load(Ordering::Relaxed));
        running.cancel(&replace_key("main", None, 1)).unwrap();
        assert!(token.load(Ordering::Relaxed));
    }

    #[test]
    fn marks_and_edits_in_an_open_text_are_utf16() {
        let query = FindQuery {
            pattern: "b".into(),
            replacement: Some("cc".into()),
            ..FindQuery::default()
        };
        let text = "😀b\nb";
        let found = |within: &[[usize; 2]]| marks_in(&query, text, within, &LIVE);
        let more = false;
        let marks = vec![2, 3, 4, 5];
        assert_eq!(found(&[]), TextOutcome::Marks { marks, more });
        let marks = vec![4, 5];
        assert_eq!(found(&[[3, 5]]), TextOutcome::Marks { marks, more });
        let insert = "cc".to_owned();
        assert_eq!(
            edits_in(&query, text, &[[4, 5]], &LIVE),
            TextOutcome::Edits {
                edits: vec![UnitEdit {
                    from: 4,
                    to: 5,
                    insert
                }]
            }
        );
    }
}
