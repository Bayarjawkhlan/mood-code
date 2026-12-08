use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use globset::{GlobBuilder, GlobSet, GlobSetBuilder};
use grep_matcher::Matcher;
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder, Sink, SinkMatch};
use ignore::{WalkBuilder, WalkState};
use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;

use crate::error::{AppError, AppResult, blocking};
use crate::workspace::fs::is_hidden;

pub const MAX_MATCHES: usize = 2_000;
const MAX_FILE_BYTES: u64 = 1024 * 1024;
const PREVIEW_BEFORE: usize = 40;
const PREVIEW_AFTER: usize = 200;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub pattern: String,
    pub match_case: bool,
    pub whole_word: bool,
    pub is_regex: bool,
    pub include: Vec<String>,
    pub exclude: Vec<String>,
}

// Columns and lengths are UTF-16 code units, the offsets CodeMirror and JavaScript strings use.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub line: u32,
    pub column: u32,
    pub length: u32,
    pub preview: String,
    pub preview_column: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFile {
    pub path: String,
    pub matches: Vec<SearchMatch>,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchSummary {
    pub files: usize,
    pub matches: usize,
    pub limited: bool,
    pub cancelled: bool,
}

// Keyed by window label and search id: each window counts its own ids.
type SearchKey = (String, u32);

#[derive(Default)]
pub struct Searches {
    running: Mutex<HashMap<SearchKey, Arc<AtomicBool>>>,
}

impl Searches {
    // Only one search runs at a time per window: starting one cancels the window's others.
    fn start(&self, key: SearchKey) -> AppResult<Arc<AtomicBool>> {
        let mut running = self.lock()?;
        for (_, token) in running.iter().filter(|((label, _), _)| *label == key.0) {
            token.store(true, Ordering::Relaxed);
        }
        let token = Arc::new(AtomicBool::new(false));
        running.insert(key, Arc::clone(&token));
        Ok(token)
    }

    fn finish(&self, key: &SearchKey) {
        if let Ok(mut running) = self.running.lock() {
            running.remove(key);
        }
    }

    fn cancel(&self, key: &SearchKey) -> AppResult<()> {
        if let Some(token) = self.lock()?.get(key) {
            token.store(true, Ordering::Relaxed);
        }
        Ok(())
    }

    fn lock(&self) -> AppResult<std::sync::MutexGuard<'_, HashMap<SearchKey, Arc<AtomicBool>>>> {
        self.running
            .lock()
            .map_err(|_| AppError::msg("Search is unavailable."))
    }
}

fn build_matcher(query: &SearchQuery) -> AppResult<RegexMatcher> {
    RegexMatcherBuilder::new()
        .case_insensitive(!query.match_case)
        .word(query.whole_word)
        .fixed_strings(!query.is_regex)
        .line_terminator(Some(b'\n'))
        .build(&query.pattern)
        .map_err(|error| {
            let text = error.to_string();
            let reason = text
                .lines()
                .rev()
                .find_map(|line| line.trim().strip_prefix("error:"))
                .unwrap_or(&text)
                .trim();
            AppError::msg(format!("Invalid regular expression: {reason}"))
        })
}

// A glob without a slash matches at any depth, like .gitignore; a folder also matches everything inside it.
fn build_globs(globs: &[String]) -> AppResult<Option<GlobSet>> {
    let mut builder = GlobSetBuilder::new();
    let mut count = 0;
    for raw in globs {
        let glob = raw.trim().trim_start_matches("./").trim_matches('/');
        if glob.is_empty() {
            continue;
        }
        let base = if glob.contains('/') {
            glob.to_string()
        } else {
            format!("**/{glob}")
        };
        for pattern in [base.clone(), format!("{base}/**")] {
            let compiled = GlobBuilder::new(&pattern)
                .literal_separator(true)
                .build()
                .map_err(|error| {
                    AppError::msg(format!("Invalid glob \"{raw}\": {}", error.kind()))
                })?;
            builder.add(compiled);
        }
        count += 1;
    }
    if count == 0 {
        return Ok(None);
    }
    builder
        .build()
        .map(Some)
        .map_err(|error| AppError::msg(format!("Invalid glob: {error}")))
}

fn utf16_len(text: &str) -> u32 {
    u32::try_from(text.encode_utf16().count()).unwrap_or(u32::MAX)
}

fn floor_boundary(text: &str, mut index: usize) -> usize {
    while index > 0 && !text.is_char_boundary(index) {
        index -= 1;
    }
    index
}

fn ceil_boundary(text: &str, mut index: usize) -> usize {
    while index < text.len() && !text.is_char_boundary(index) {
        index += 1;
    }
    index
}

fn to_match(line_number: u32, line: &str, start: usize, end: usize, column: u32) -> SearchMatch {
    let preview_start = if start > PREVIEW_BEFORE {
        floor_boundary(line, start - PREVIEW_BEFORE)
    } else {
        let indent = line.len() - line.trim_start().len();
        indent.min(start)
    };
    let preview_end = ceil_boundary(line, end.saturating_add(PREVIEW_AFTER).min(line.len()));
    let prefix = if start > PREVIEW_BEFORE { "…" } else { "" };
    SearchMatch {
        line: line_number,
        column,
        length: utf16_len(&line[start..end]),
        preview: format!("{prefix}{}", &line[preview_start..preview_end]),
        preview_column: utf16_len(prefix) + utf16_len(&line[preview_start..start]),
    }
}

struct FileSink<'a> {
    matcher: &'a RegexMatcher,
    cancel: &'a AtomicBool,
    matches: Vec<SearchMatch>,
    is_binary: bool,
}

impl Sink for FileSink<'_> {
    type Error = std::io::Error;

    fn matched(
        &mut self,
        _searcher: &Searcher,
        found: &SinkMatch<'_>,
    ) -> Result<bool, Self::Error> {
        let line_number = found
            .line_number()
            .and_then(|number| u32::try_from(number).ok())
            .unwrap_or(0);
        let text = String::from_utf8_lossy(found.bytes());
        let line = text.trim_end_matches(['\n', '\r']);
        let mut ranges = Vec::new();
        self.matcher
            .find_iter(line.as_bytes(), |range| {
                if !range.is_empty() {
                    ranges.push((range.start(), range.end()));
                }
                ranges.len() <= MAX_MATCHES
            })
            .map_err(std::io::Error::other)?;
        // Columns advance from the previous match, so a long line with many matches is walked once.
        let (mut counted, mut column) = (0, 0);
        for (start, end) in ranges {
            let start = floor_boundary(line, start).max(counted);
            let end = ceil_boundary(line, end);
            column += utf16_len(&line[counted..start]);
            counted = start;
            self.matches
                .push(to_match(line_number, line, start, end, column));
        }
        Ok(self.matches.len() <= MAX_MATCHES && !self.cancel.load(Ordering::Relaxed))
    }

    fn binary_data(&mut self, _searcher: &Searcher, _offset: u64) -> Result<bool, Self::Error> {
        self.is_binary = true;
        Ok(false)
    }
}

fn relative<'a>(root: &Path, path: &'a Path) -> &'a Path {
    path.strip_prefix(root).unwrap_or(path)
}

pub fn search_tree(
    root: &Path,
    query: &SearchQuery,
    cancel: &AtomicBool,
    on_file: &(dyn Fn(SearchFile) + Sync),
) -> AppResult<SearchSummary> {
    if query.pattern.is_empty() {
        return Ok(SearchSummary::default());
    }
    let matcher = build_matcher(query)?;
    let include = build_globs(&query.include)?;
    let exclude = build_globs(&query.exclude)?;
    if !root.is_dir() {
        return Err(AppError::msg(format!(
            "{} is not a folder.",
            root.display()
        )));
    }

    let total = AtomicUsize::new(0);
    let files = AtomicUsize::new(0);
    let limited = AtomicBool::new(false);
    let filter_root = root.to_path_buf();
    let mut walker = WalkBuilder::new(root);
    walker
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .require_git(false)
        .filter_entry(move |entry| {
            !is_hidden(entry.file_name())
                && exclude
                    .as_ref()
                    .is_none_or(|set| !set.is_match(relative(&filter_root, entry.path())))
        });

    walker.build_parallel().run(|| {
        let matcher = &matcher;
        let include = &include;
        let total = &total;
        let files = &files;
        let limited = &limited;
        let mut searcher = SearcherBuilder::new()
            .line_number(true)
            .binary_detection(BinaryDetection::quit(0))
            .build();
        Box::new(move |entry| {
            if cancel.load(Ordering::Relaxed) || limited.load(Ordering::Relaxed) {
                return WalkState::Quit;
            }
            let Ok(entry) = entry else {
                return WalkState::Continue;
            };
            if !entry.file_type().is_some_and(|kind| kind.is_file()) {
                return WalkState::Continue;
            }
            let path = entry.path();
            if include
                .as_ref()
                .is_some_and(|set| !set.is_match(relative(root, path)))
            {
                return WalkState::Continue;
            }
            if !entry
                .metadata()
                .is_ok_and(|meta| meta.len() <= MAX_FILE_BYTES)
            {
                return WalkState::Continue;
            }
            let mut sink = FileSink {
                matcher,
                cancel,
                matches: Vec::new(),
                is_binary: false,
            };
            if searcher.search_path(matcher, path, &mut sink).is_err()
                || sink.is_binary
                || sink.matches.is_empty()
                || cancel.load(Ordering::Relaxed)
            {
                return WalkState::Continue;
            }
            let mut matches = sink.matches;
            let before = total.fetch_add(matches.len(), Ordering::Relaxed);
            if before >= MAX_MATCHES {
                limited.store(true, Ordering::Relaxed);
                return WalkState::Quit;
            }
            if before + matches.len() > MAX_MATCHES {
                matches.truncate(MAX_MATCHES - before);
                limited.store(true, Ordering::Relaxed);
            }
            files.fetch_add(1, Ordering::Relaxed);
            on_file(SearchFile {
                path: path.to_string_lossy().into_owned(),
                matches,
            });
            if limited.load(Ordering::Relaxed) {
                WalkState::Quit
            } else {
                WalkState::Continue
            }
        })
    });

    Ok(SearchSummary {
        files: files.into_inner(),
        matches: total.into_inner().min(MAX_MATCHES),
        limited: limited.into_inner(),
        cancelled: cancel.load(Ordering::Relaxed),
    })
}

#[tauri::command]
pub async fn search_start(
    window: tauri::Window,
    state: State<'_, Searches>,
    id: u32,
    root: String,
    query: SearchQuery,
    on_result: Channel<SearchFile>,
) -> AppResult<SearchSummary> {
    let key = (window.label().to_owned(), id);
    let token = state.start(key.clone())?;
    let result = blocking(move || {
        search_tree(Path::new(&root), &query, &token, &|file| {
            let _ = on_result.send(file);
        })
    })
    .await;
    state.finish(&key);
    result
}

#[tauri::command]
pub async fn search_cancel(
    window: tauri::Window,
    state: State<'_, Searches>,
    id: u32,
) -> AppResult<()> {
    state.cancel(&(window.label().to_owned(), id))
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn tree() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("src/nested")).unwrap();
        fs::create_dir_all(root.join("build")).unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::write(root.join(".gitignore"), "build/\n*.log\n").unwrap();
        fs::write(
            root.join("src/app.ts"),
            "const useLayout = 1\nuseLayout()\nfoo useLayoutX\n",
        )
        .unwrap();
        fs::write(root.join("src/nested/view.tsx"), "  return UseLayout\n").unwrap();
        fs::write(root.join("build/out.ts"), "useLayout\n").unwrap();
        fs::write(root.join("debug.log"), "useLayout\n").unwrap();
        fs::write(root.join(".git/config"), "useLayout\n").unwrap();
        fs::write(root.join("src/.DS_Store"), "useLayout\n").unwrap();
        fs::write(root.join("image.bin"), b"useLayout\0\x01\x02useLayout").unwrap();
        dir
    }

    fn query(pattern: &str) -> SearchQuery {
        SearchQuery {
            pattern: pattern.into(),
            ..SearchQuery::default()
        }
    }

    fn run(root: &Path, query: &SearchQuery) -> (SearchSummary, Vec<(String, Vec<SearchMatch>)>) {
        let found = Mutex::new(Vec::new());
        let cancel = AtomicBool::new(false);
        let summary = search_tree(root, query, &cancel, &|file| {
            let path = Path::new(&file.path)
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .into_owned();
            found.lock().unwrap().push((path, file.matches));
        })
        .unwrap();
        let mut found = found.into_inner().unwrap();
        found.sort_by(|a, b| a.0.cmp(&b.0));
        (summary, found)
    }

    fn paths(found: &[(String, Vec<SearchMatch>)]) -> Vec<&str> {
        found.iter().map(|(path, _)| path.as_str()).collect()
    }

    #[test]
    fn respects_gitignore_and_skips_git_hidden_and_binary_files() {
        let dir = tree();
        let (summary, found) = run(dir.path(), &query("useLayout"));
        assert_eq!(paths(&found), ["src/app.ts", "src/nested/view.tsx"]);
        assert_eq!(summary.files, 2);
        assert_eq!(summary.matches, 4);
        assert!(!summary.limited && !summary.cancelled);
    }

    #[test]
    fn match_case_and_whole_word_narrow_the_results() {
        let dir = tree();
        let mut options = query("useLayout");
        options.match_case = true;
        let (summary, _) = run(dir.path(), &options);
        assert_eq!(summary.matches, 3);
        options.whole_word = true;
        let (summary, found) = run(dir.path(), &options);
        assert_eq!(summary.matches, 2);
        let lines: Vec<u32> = found[0].1.iter().map(|found| found.line).collect();
        assert_eq!(lines, [1, 2]);
    }

    #[test]
    fn regex_mode_and_invalid_regex() {
        let dir = tree();
        let mut options = query(r"use[A-Z]\w+\(");
        options.is_regex = true;
        options.match_case = true;
        let (_, found) = run(dir.path(), &options);
        assert_eq!(found.len(), 1);
        let hit = &found[0].1[0];
        assert_eq!((hit.line, hit.column, hit.length), (2, 0, 10));

        options.pattern = r"use[A-Z]\w+(".into();
        let cancel = AtomicBool::new(false);
        let error = search_tree(dir.path(), &options, &cancel, &|_| {}).unwrap_err();
        assert_eq!(
            error.to_string(),
            "Invalid regular expression: unclosed group"
        );

        let literal = query("useLayout(");
        let (summary, _) = run(dir.path(), &literal);
        assert_eq!(summary.matches, 1);
    }

    #[test]
    fn columns_are_utf16_and_preview_drops_indent() {
        let dir = tree();
        fs::write(dir.path().join("src/emoji.ts"), "😀 needle é needle\n").unwrap();
        let (_, found) = run(dir.path(), &query("needle"));
        let columns: Vec<u32> = found[0].1.iter().map(|hit| hit.column).collect();
        assert_eq!(columns, [3, 12]);
        let (_, found) = run(dir.path(), &query("UseLayout"));
        let view = found
            .iter()
            .find(|(path, _)| path.ends_with("view.tsx"))
            .unwrap();
        assert_eq!(view.1[0].preview, "return UseLayout");
        assert_eq!(view.1[0].preview_column, 7);
    }

    #[test]
    fn include_and_exclude_globs() {
        let dir = tree();
        let mut options = query("useLayout");
        options.include = vec!["*.tsx".into()];
        let (_, found) = run(dir.path(), &options);
        assert_eq!(paths(&found), ["src/nested/view.tsx"]);
        options.include = vec![];
        options.exclude = vec!["nested".into()];
        let (_, found) = run(dir.path(), &options);
        assert_eq!(paths(&found), ["src/app.ts"]);
        options.exclude = vec!["[".into()];
        let cancel = AtomicBool::new(false);
        assert!(search_tree(dir.path(), &options, &cancel, &|_| {}).is_err());
    }

    #[test]
    fn caps_results_and_cancels() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("many.txt"),
            "hit\n".repeat(MAX_MATCHES + 50),
        )
        .unwrap();
        let (summary, found) = run(dir.path(), &query("hit"));
        assert!(summary.limited);
        assert_eq!(summary.matches, MAX_MATCHES);
        assert_eq!(found[0].1.len(), MAX_MATCHES);

        let cancel = AtomicBool::new(true);
        let summary = search_tree(dir.path(), &query("hit"), &cancel, &|_| {
            panic!("a cancelled search reports nothing")
        })
        .unwrap();
        assert!(summary.cancelled);
        assert_eq!(summary.matches, 0);
    }

    #[test]
    fn starting_a_search_cancels_the_running_one_in_its_window_only() {
        let searches = Searches::default();
        let key = |label: &str, id: u32| (label.to_owned(), id);
        let other = searches.start(key("ide-1", 1)).unwrap();
        let first = searches.start(key("main", 1)).unwrap();
        let second = searches.start(key("main", 2)).unwrap();
        assert!(first.load(Ordering::Relaxed));
        assert!(!second.load(Ordering::Relaxed));
        assert!(!other.load(Ordering::Relaxed));
        searches.cancel(&key("main", 2)).unwrap();
        assert!(second.load(Ordering::Relaxed));
        searches.finish(&key("main", 2));
        searches.cancel(&key("main", 2)).unwrap();
    }
}
