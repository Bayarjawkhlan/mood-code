use std::collections::HashMap;
use std::ops::Range;
use std::path::Path;

use serde::Deserialize;

use crate::error::{AppResult, blocking};
use crate::workspace::edits::{MAX_EDIT_BYTES, OpenText, text_map};
use crate::workspace::pattern::{Found, Position};
use crate::workspace::search::{MAX_MATCHES, SearchFile, to_match};
use crate::workspace::text::{read_text, version_of};

// Zero-based lines and UTF-16 columns, as a language server gives them.
#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
pub struct Place {
    pub line: usize,
    pub character: usize,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
pub struct PlaceRange {
    pub start: Place,
    pub end: Place,
}

#[derive(Debug, Deserialize)]
pub struct FilePlaces {
    path: String,
    ranges: Vec<PlaceRange>,
}

pub fn byte_at(text: &str, line_starts: &[usize], place: Place) -> usize {
    let Some(start) = line_starts.get(place.line).copied() else {
        return text.len();
    };
    let end = line_starts
        .get(place.line + 1)
        .map_or(text.len(), |next| next - 1);
    let mut units = 0;
    for (at, letter) in text[start..end].char_indices() {
        if units >= place.character {
            return start + at;
        }
        units += letter.len_utf16();
    }
    end
}

pub fn line_starts(text: &str) -> Vec<usize> {
    std::iter::once(0)
        .chain(memchr::memchr_iter(b'\n', text.as_bytes()).map(|at| at + 1))
        .collect()
}

fn places_in(text: &str, ranges: &[PlaceRange]) -> Vec<Range<usize>> {
    let line_starts = line_starts(text);
    let mut sorted = ranges.to_vec();
    sorted.sort_unstable();
    sorted.dedup();
    sorted
        .into_iter()
        .map(|range| {
            let start = byte_at(text, &line_starts, range.start);
            start..byte_at(text, &line_starts, range.end).max(start)
        })
        .collect()
}

fn read_places(files: Vec<FilePlaces>, texts: &HashMap<String, String>) -> Vec<SearchFile> {
    let mut left = MAX_MATCHES;
    files
        .into_iter()
        .filter_map(|FilePlaces { path, ranges }| {
            let (text, version) = match texts.get(&path) {
                Some(text) => (text.clone(), version_of(text.as_bytes())),
                None => read_text(Path::new(&path), MAX_EDIT_BYTES)
                    .map(|file| (file.text, file.version))
                    .ok()?,
            };
            let mut position = Position::new(&text);
            let matches: Vec<_> = places_in(&text, &ranges)
                .into_iter()
                .take(left)
                .map(|range| {
                    let found = Found {
                        range,
                        replacement: None,
                    };
                    to_match(&text, &found, &mut position)
                })
                .collect();
            left -= matches.len();
            (!matches.is_empty()).then_some(SearchFile {
                path,
                version,
                count: matches.len(),
                matches,
                caution: None,
                locked: None,
            })
        })
        .collect()
}

#[tauri::command]
pub async fn places_read(
    files: Vec<FilePlaces>,
    texts: Vec<OpenText>,
) -> AppResult<Vec<SearchFile>> {
    blocking(move || Ok(read_places(files, &text_map(texts)))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn range(line: usize, from: usize, to: usize) -> PlaceRange {
        PlaceRange {
            start: Place {
                line,
                character: from,
            },
            end: Place {
                line,
                character: to,
            },
        }
    }

    #[test]
    fn places_become_rows_in_order() {
        let text = "const a = 1\n  // 😀 a\nuse(a)\n";
        let files = vec![FilePlaces {
            path: "/p/a.ts".into(),
            ranges: vec![
                range(2, 4, 5),
                range(0, 6, 7),
                range(1, 8, 9),
                range(2, 4, 5),
            ],
        }];
        let texts = HashMap::from([("/p/a.ts".to_owned(), text.to_owned())]);
        let [file] = read_places(files, &texts).try_into().unwrap();
        let rows: Vec<_> = file
            .matches
            .iter()
            .map(|hit| (hit.line, hit.column, hit.preview()))
            .collect();
        assert_eq!(
            rows,
            [
                (1, 6, "const a = 1".to_owned()),
                (2, 8, "// 😀 a".to_owned()),
                (3, 4, "use(a)".to_owned()),
            ]
        );
    }

    #[test]
    fn places_past_the_end_stay_in_the_text() {
        assert_eq!(
            places_in("ab\nc", &[range(0, 1, 99)]).first(),
            Some(&(1..2))
        );
        assert_eq!(places_in("ab\nc", &[range(9, 1, 2)]).first(), Some(&(4..4)));
        assert!(
            read_places(
                vec![FilePlaces {
                    path: "/nowhere/at/all.ts".into(),
                    ranges: vec![range(0, 0, 1)]
                }],
                &HashMap::new()
            )
            .is_empty()
        );
    }
}
