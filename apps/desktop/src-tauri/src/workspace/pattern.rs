use std::ops::Range;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

// One attempt of a backtracking pattern ends here, about a quarter of a second in, so Stop is always answered.
const BACKTRACK_LIMIT: usize = 5_000_000;
const TIME_PER_TEXT: Duration = Duration::from_secs(3);
// After this many candidates that run over a line break, reading line by line is cheaper than trying again.
const MAX_OVERRUNS: usize = 8;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct FindQuery {
    pub pattern: String,
    pub match_case: bool,
    pub whole_word: bool,
    pub is_regex: bool,
    pub preserve_case: bool,
    pub replacement: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, thiserror::Error)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Problem {
    #[error("Invalid regular expression: {message}")]
    Pattern { message: String },
    #[error("There is no group {group} in the pattern.")]
    UnknownGroup { group: String, groups: usize },
    #[error("Invalid glob \"{glob}\": {message}")]
    Glob { glob: String, message: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Halt {
    Cancelled,
    TooSlow,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Found {
    pub range: Range<usize>,
    pub replacement: Option<String>,
}

enum Engine {
    Plain(regex::Regex),
    Fancy(Box<fancy_regex::Regex>),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Case {
    Upper,
    Lower,
}

#[derive(Debug, PartialEq, Eq)]
enum Piece {
    Text(String),
    Group(usize),
    Next(Case),
    Run(Case),
    End,
}

struct Template {
    pieces: Vec<Piece>,
    sets_case: bool,
    has_groups: bool,
}

pub struct Finder {
    engine: Engine,
    crosses_lines: bool,
    names_an_end: bool,
    preserve_case: bool,
    template: Option<Template>,
}

struct Stop<'a> {
    cancel: &'a AtomicBool,
    deadline: Instant,
}

impl Stop<'_> {
    fn check(&self) -> Result<(), Halt> {
        if self.cancel.load(Ordering::Relaxed) {
            return Err(Halt::Cancelled);
        }
        if Instant::now() >= self.deadline {
            return Err(Halt::TooSlow);
        }
        Ok(())
    }
}

struct Escapes<'a>(std::str::Chars<'a>);

// A backslash and the character after it are one item, so `\\n` is never read as a line break.
impl Iterator for Escapes<'_> {
    type Item = (bool, char);

    fn next(&mut self) -> Option<Self::Item> {
        match self.0.next()? {
            '\\' => match self.0.next() {
                Some(escaped) => Some((true, escaped)),
                None => Some((false, '\\')),
            },
            plain => Some((false, plain)),
        }
    }
}

// Text is searched with every line break as `\n`, so a pattern written for `\r\n` has to say the same.
fn one_line_break(pattern: &str) -> String {
    let mut items = Escapes(pattern.chars()).peekable();
    let mut out = String::with_capacity(pattern.len());
    while let Some((escaped, item)) = items.next() {
        let is_return = item == if escaped { 'r' } else { '\r' };
        if is_return && matches!(items.peek(), Some((true, 'n') | (false, '\n'))) {
            continue;
        }
        if escaped {
            out.push('\\');
        }
        out.push(item);
    }
    out
}

fn sets_dot_all(pattern: &str) -> bool {
    pattern.match_indices("(?").any(|(at, _)| {
        let flags = &pattern[at + 2..];
        let Some(end) = flags.find([':', ')']) else {
            return false;
        };
        let on = flags[..end].split('-').next().unwrap_or_default();
        flags[..end]
            .chars()
            .all(|flag| flag == '-' || flag.is_ascii_alphabetic())
            && on.contains('s')
    })
}

// As in VS Code, a match stays on its line unless the pattern asks for more: `\s+$` must not eat blank lines.
fn asks_for_lines(pattern: &str) -> bool {
    let mut previous = None;
    for item in Escapes(pattern.chars()) {
        match item {
            (true, 'n' | 'R' | 'A' | 'z' | 'Z' | 'G') | (false, '\n') => return true,
            (true, class @ ('s' | 'S' | 'd' | 'D' | 'w' | 'W')) => {
                let opposite = if class.is_ascii_lowercase() {
                    class.to_ascii_uppercase()
                } else {
                    class.to_ascii_lowercase()
                };
                if previous == Some((true, opposite)) {
                    return true;
                }
            }
            _ => {}
        }
        previous = Some(item);
    }
    sets_dot_all(pattern)
}

fn names_an_end(pattern: &str) -> bool {
    Escapes(pattern.chars()).any(|item| matches!(item, (true, 'A' | 'z' | 'Z' | 'G')))
}

fn reason_of(error: &regex::Error) -> String {
    let text = error.to_string();
    text.lines()
        .rev()
        .find_map(|line| line.trim().strip_prefix("error:"))
        .unwrap_or(&text)
        .trim()
        .to_owned()
}

fn build_engine(pattern: &str, query: &FindQuery) -> Result<Engine, Problem> {
    let plain = if query.whole_word {
        format!(r"\b{{start-half}}(?:{pattern})\b{{end-half}}")
    } else {
        pattern.to_owned()
    };
    let error = match regex::RegexBuilder::new(&plain)
        .case_insensitive(!query.match_case)
        .multi_line(true)
        .build()
    {
        Ok(regex) => return Ok(Engine::Plain(regex)),
        Err(error) => reason_of(&error),
    };
    let fancy = if query.whole_word {
        format!(r"(?<!\w)(?:{pattern})(?!\w)")
    } else {
        pattern.to_owned()
    };
    fancy_regex::RegexBuilder::new(&fancy)
        .case_insensitive(!query.match_case)
        .multi_line(true)
        .backtrack_limit(BACKTRACK_LIMIT)
        .build()
        .map(|regex| Engine::Fancy(Box::new(regex)))
        .map_err(|fancy| Problem::Pattern {
            message: if error.contains("not supported") {
                fancy.to_string()
            } else {
                error
            },
        })
}

impl Engine {
    fn groups(&self) -> usize {
        let all = match self {
            Self::Plain(regex) => regex.captures_len(),
            Self::Fancy(regex) => regex.captures_len(),
        };
        all.saturating_sub(1)
    }

    fn group_named(&self, name: &str) -> Option<usize> {
        match self {
            Self::Plain(regex) => regex.capture_names().position(|group| group == Some(name)),
            Self::Fancy(regex) => regex.capture_names().position(|group| group == Some(name)),
        }
    }

    fn find(&self, text: &str, at: usize) -> Result<Option<Range<usize>>, Halt> {
        match self {
            Self::Plain(regex) => Ok(regex.find_at(text, at).map(|found| found.range())),
            Self::Fancy(regex) => regex
                .find_from_pos(text, at)
                .map(|found| found.map(|found| found.range()))
                .map_err(|_| Halt::TooSlow),
        }
    }

    fn groups_at<'t>(&self, text: &'t str, at: usize) -> Result<Vec<Option<&'t str>>, Halt> {
        match self {
            Self::Plain(regex) => Ok(regex.captures_at(text, at).map_or_else(Vec::new, |groups| {
                groups
                    .iter()
                    .map(|group| group.map(|group| group.as_str()))
                    .collect()
            })),
            Self::Fancy(regex) => Ok(regex
                .captures_from_pos(text, at)
                .map_err(|_| Halt::TooSlow)?
                .map_or_else(Vec::new, |groups| {
                    groups
                        .iter()
                        .map(|group| group.map(|group| group.as_str()))
                        .collect()
                })),
        }
    }
}

fn push_literal(pieces: &mut Vec<Piece>, text: &str) {
    if let Some(Piece::Text(last)) = pieces.last_mut() {
        last.push_str(text);
    } else if !text.is_empty() {
        pieces.push(Piece::Text(text.to_owned()));
    }
}

// `$12` is group 12 when there is one, else group 1 followed by a 2, as in JavaScript.
fn numbered_group(digits: &str, groups: usize) -> Option<(usize, usize)> {
    (1..=digits.len()).rev().find_map(|length| {
        let number = digits[..length].parse().ok()?;
        (number <= groups).then_some((number, length))
    })
}

fn parse_template(source: &str, engine: &Engine) -> Result<Template, Problem> {
    let groups = engine.groups();
    let unknown = |group: &str| Problem::UnknownGroup {
        group: group.to_owned(),
        groups,
    };
    let mut pieces = Vec::new();
    let mut rest = source;
    while let Some(at) = rest.find(['$', '\\']) {
        push_literal(&mut pieces, &rest[..at]);
        let is_group = rest[at..].starts_with('$');
        let tail = &rest[at + 1..];
        let Some(next) = tail.chars().next() else {
            push_literal(&mut pieces, &rest[at..]);
            rest = "";
            break;
        };
        rest = &tail[next.len_utf8()..];
        if !is_group {
            match next {
                'n' => push_literal(&mut pieces, "\n"),
                't' => push_literal(&mut pieces, "\t"),
                // A line break takes the file's own ending when it is written.
                'r' => {}
                '\\' => push_literal(&mut pieces, "\\"),
                '$' => push_literal(&mut pieces, "$"),
                'u' => pieces.push(Piece::Next(Case::Upper)),
                'l' => pieces.push(Piece::Next(Case::Lower)),
                'U' => pieces.push(Piece::Run(Case::Upper)),
                'L' => pieces.push(Piece::Run(Case::Lower)),
                'E' => pieces.push(Piece::End),
                other => push_literal(&mut pieces, &format!("\\{other}")),
            }
            continue;
        }
        match next {
            '$' => push_literal(&mut pieces, "$"),
            '&' => pieces.push(Piece::Group(0)),
            '0'..='9' => {
                let digits =
                    tail.len() - tail.trim_start_matches(|c: char| c.is_ascii_digit()).len();
                let (group, length) = numbered_group(&tail[..digits], groups)
                    .ok_or_else(|| unknown(&tail[..digits]))?;
                pieces.push(Piece::Group(group));
                rest = &tail[length..];
            }
            '{' | '<' => {
                let close = if next == '{' { '}' } else { '>' };
                match rest.find(close) {
                    Some(end) if end > 0 => {
                        let name = &rest[..end];
                        let group = match name.parse::<usize>() {
                            Ok(number) => (number <= groups).then_some(number),
                            Err(_) => engine.group_named(name),
                        };
                        pieces.push(Piece::Group(group.ok_or_else(|| unknown(name))?));
                        rest = &rest[end + 1..];
                    }
                    _ => push_literal(&mut pieces, &format!("${next}")),
                }
            }
            other => push_literal(&mut pieces, &format!("${other}")),
        }
    }
    push_literal(&mut pieces, rest);
    Ok(Template {
        sets_case: pieces
            .iter()
            .any(|piece| matches!(piece, Piece::Next(_) | Piece::Run(_))),
        has_groups: pieces.iter().any(|piece| matches!(piece, Piece::Group(_))),
        pieces,
    })
}

fn push_char(out: &mut String, letter: char, case: Option<Case>) {
    match case {
        Some(Case::Upper) => out.extend(letter.to_uppercase()),
        Some(Case::Lower) => out.extend(letter.to_lowercase()),
        None => out.push(letter),
    }
}

impl Template {
    fn literal(text: &str) -> Self {
        Self {
            pieces: vec![Piece::Text(text.replace("\r\n", "\n"))],
            sets_case: false,
            has_groups: false,
        }
    }

    fn expand(&self, groups: &[Option<&str>]) -> String {
        let mut out = String::new();
        let mut run = None;
        let mut next = None;
        for piece in &self.pieces {
            let text = match piece {
                Piece::Text(text) => text.as_str(),
                Piece::Group(group) => groups.get(*group).copied().flatten().unwrap_or_default(),
                Piece::Next(case) => {
                    next = Some(*case);
                    continue;
                }
                Piece::Run(case) => {
                    run = Some(*case);
                    continue;
                }
                Piece::End => {
                    run = None;
                    next = None;
                    continue;
                }
            };
            if run.is_none() && next.is_none() {
                out.push_str(text);
                continue;
            }
            for letter in text.chars() {
                push_char(&mut out, letter, next.take().or(run));
            }
        }
        out
    }
}

fn first_letter_as(text: &str, case: Case) -> String {
    let mut letters = text.chars();
    let mut out = String::with_capacity(text.len());
    if let Some(first) = letters.next() {
        push_char(&mut out, first, Some(case));
    }
    out.push_str(letters.as_str());
    out
}

fn with_case_of(found: &str, replacement: &str) -> String {
    let separators: Vec<char> = ['-', '_']
        .into_iter()
        .filter(|separator| {
            let parts = found.split(*separator).count();
            parts > 1 && parts == replacement.split(*separator).count()
        })
        .collect();
    if let [separator] = separators[..] {
        return found
            .split(separator)
            .zip(replacement.split(separator))
            .map(|(part, replacement)| with_case_of(part, replacement))
            .collect::<Vec<_>>()
            .join(&separator.to_string());
    }
    let has_upper = found.chars().any(char::is_uppercase);
    let has_lower = found.chars().any(char::is_lowercase);
    match (has_upper, has_lower) {
        (false, false) => replacement.to_owned(),
        (true, false) => replacement.to_uppercase(),
        (false, true) => replacement.to_lowercase(),
        (true, true) => match found.chars().next() {
            Some(first) if first.is_uppercase() => first_letter_as(replacement, Case::Upper),
            Some(first) if first.is_lowercase() => first_letter_as(replacement, Case::Lower),
            _ => replacement.to_owned(),
        },
    }
}

fn next_boundary(text: &str, at: usize) -> usize {
    text[at..]
        .chars()
        .next()
        .map_or(at + 1, |letter| at + letter.len_utf8())
}

fn line_around(text: &str, at: usize) -> Range<usize> {
    let start = memchr::memrchr(b'\n', &text.as_bytes()[..at]).map_or(0, |found| found + 1);
    let end = memchr::memchr(b'\n', &text.as_bytes()[at..]).map_or(text.len(), |found| at + found);
    start..end
}

impl Finder {
    pub fn new(query: &FindQuery) -> Result<Self, Problem> {
        let pattern = if query.is_regex {
            one_line_break(&query.pattern)
        } else {
            regex::escape(&query.pattern.replace("\r\n", "\n"))
        };
        let crosses_lines = if query.is_regex {
            asks_for_lines(&pattern)
        } else {
            pattern.contains('\n')
        };
        let engine = build_engine(&pattern, query)?;
        let template = match &query.replacement {
            Some(replacement) if query.is_regex => Some(parse_template(replacement, &engine)?),
            Some(replacement) => Some(Template::literal(replacement)),
            None => None,
        };
        Ok(Self {
            engine,
            crosses_lines,
            names_an_end: query.is_regex && names_an_end(&pattern),
            preserve_case: query.preserve_case,
            template,
        })
    }

    // `text` must have `\n` as its only line break, as `workspace::text` reads it.
    pub fn each(
        &self,
        text: &str,
        cancel: &AtomicBool,
        on_found: &mut dyn FnMut(Found) -> bool,
    ) -> Result<(), Halt> {
        if text.is_empty() && !self.names_an_end {
            return Ok(());
        }
        let stop = Stop {
            cancel,
            deadline: Instant::now() + TIME_PER_TEXT,
        };
        if self.crosses_lines {
            return self.in_text(text, 0, None, &stop, on_found).map(|_| ());
        }
        match self.engine {
            Engine::Plain(_) => self.in_text(text, 0, None, &stop, on_found).map(|_| ()),
            // A look-around must not see past its line, so each line is a text of its own.
            Engine::Fancy(_) => self.by_line(text, 0, &stop, on_found),
        }
    }

    pub fn all(&self, text: &str, cancel: &AtomicBool) -> Result<Vec<Found>, Halt> {
        let mut found = Vec::new();
        self.each(text, cancel, &mut |hit| {
            found.push(hit);
            true
        })?;
        Ok(found)
    }

    fn by_line(
        &self,
        text: &str,
        from: usize,
        stop: &Stop<'_>,
        on_found: &mut dyn FnMut(Found) -> bool,
    ) -> Result<(), Halt> {
        let mut start = from;
        while start < text.len() {
            let line = start..line_around(text, start).end;
            let is_wanted = self.in_line(text, line.clone(), line.start, None, stop, on_found)?;
            if !is_wanted {
                return Ok(());
            }
            start = line.end + 1;
        }
        Ok(())
    }

    fn in_line(
        &self,
        text: &str,
        line: Range<usize>,
        from: usize,
        last_end: Option<usize>,
        stop: &Stop<'_>,
        on_found: &mut dyn FnMut(Found) -> bool,
    ) -> Result<bool, Halt> {
        let offset = line.start;
        let last_end = last_end.and_then(|end| end.checked_sub(offset));
        self.in_text(&text[line], from - offset, last_end, stop, &mut |found| {
            on_found(Found {
                range: found.range.start + offset..found.range.end + offset,
                ..found
            })
        })
    }

    fn in_text(
        &self,
        text: &str,
        from: usize,
        mut last_end: Option<usize>,
        stop: &Stop<'_>,
        on_found: &mut dyn FnMut(Found) -> bool,
    ) -> Result<bool, Halt> {
        let mut at = from;
        let mut overruns = 0;
        while at <= text.len() {
            stop.check()?;
            let Some(range) = self.engine.find(text, at)? else {
                break;
            };
            if !self.crosses_lines && text[range.clone()].contains('\n') {
                let line = line_around(text, range.start);
                let end = line.end;
                overruns += 1;
                // The match on this line alone is what counts, and the ones after it on the same line.
                if !self.in_line(text, line, range.start, last_end, stop, on_found)? {
                    return Ok(false);
                }
                if overruns > MAX_OVERRUNS {
                    if end < text.len() {
                        self.by_line(text, end + 1, stop, on_found)?;
                    }
                    return Ok(true);
                }
                at = end + 1;
                last_end = None;
                continue;
            }
            let is_repeat = range.is_empty() && last_end == Some(range.end);
            // What follows the last line break is a line only when it holds text, as for sed, grep and perl.
            let is_phantom = range.is_empty()
                && range.end == text.len()
                && text.ends_with('\n')
                && !self.names_an_end;
            if range.end < at || is_repeat || is_phantom {
                at = next_boundary(text, at.max(range.end));
                continue;
            }
            let replacement = self.replacement(text, at, &range)?;
            at = if range.is_empty() {
                next_boundary(text, range.end)
            } else {
                range.end
            };
            last_end = Some(range.end);
            if !on_found(Found { range, replacement }) {
                return Ok(false);
            }
        }
        Ok(true)
    }

    fn replacement(
        &self,
        text: &str,
        at: usize,
        range: &Range<usize>,
    ) -> Result<Option<String>, Halt> {
        let Some(template) = &self.template else {
            return Ok(None);
        };
        // The groups come from the same place in the whole text, so look-arounds see what the match saw.
        let groups = if template.has_groups {
            self.engine.groups_at(text, at)?
        } else {
            Vec::new()
        };
        let expanded = template.expand(&groups);
        Ok(Some(if self.preserve_case && !template.sets_case {
            with_case_of(&text[range.clone()], &expanded)
        } else {
            expanded
        }))
    }
}

// A text's length and columns in UTF-16 units, the offsets JavaScript strings and CodeMirror use.
pub fn utf16_len(text: &str) -> usize {
    if text.is_ascii() {
        text.len()
    } else {
        text.encode_utf16().count()
    }
}

// Walks forward only, so a text with many matches is measured once.
pub struct Position<'a> {
    text: &'a str,
    byte: usize,
    pub units: usize,
    pub line: usize,
    pub line_start: usize,
    line_start_units: usize,
}

impl<'a> Position<'a> {
    pub fn new(text: &'a str) -> Self {
        Self {
            text,
            byte: 0,
            units: 0,
            line: 1,
            line_start: 0,
            line_start_units: 0,
        }
    }

    pub fn advance(&mut self, to: usize) {
        while let Some(found) = memchr::memchr(b'\n', &self.text.as_bytes()[self.byte..to]) {
            let next = self.byte + found + 1;
            self.units += utf16_len(&self.text[self.byte..next]);
            self.byte = next;
            self.line += 1;
            self.line_start = next;
            self.line_start_units = self.units;
        }
        self.units += utf16_len(&self.text[self.byte..to]);
        self.byte = to;
    }

    pub fn column(&self) -> usize {
        self.units - self.line_start_units
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::text::{decode, encode};

    static LIVE: AtomicBool = AtomicBool::new(false);

    fn literal(pattern: &str, replacement: &str) -> FindQuery {
        FindQuery {
            pattern: pattern.into(),
            match_case: true,
            replacement: Some(replacement.into()),
            ..FindQuery::default()
        }
    }

    fn regex(pattern: &str, replacement: &str) -> FindQuery {
        FindQuery {
            is_regex: true,
            ..literal(pattern, replacement)
        }
    }

    fn replaced(query: &FindQuery, source: &str) -> String {
        let (text, format) = decode(source.as_bytes()).unwrap();
        let mut out = String::new();
        let mut copied = 0;
        let finder = Finder::new(query).unwrap();
        for found in finder.all(&text, &LIVE).unwrap() {
            out.push_str(&text[copied..found.range.start]);
            out.push_str(&found.replacement.unwrap());
            copied = found.range.end;
        }
        out.push_str(&text[copied..]);
        String::from_utf8(encode(&out, format, Some(source.as_bytes()))).unwrap()
    }

    fn hits(query: &FindQuery, text: &str) -> Vec<(usize, usize)> {
        let finder = Finder::new(query).unwrap();
        let found = finder.all(text, &LIVE).unwrap();
        found
            .iter()
            .map(|found| (found.range.start, found.range.end))
            .collect()
    }

    #[test]
    fn regex_replacements() {
        for (pattern, replacement, source, expected) in [
            (r"(\w+)=(\w+)", "$2=$1", "a=b, c=d", "b=a, d=c"),
            (r"(?<key>\w+):", "${key} ->", "one: two:", "one -> two ->"),
            (r"(?<key>\w+):", "$<key>;", "one:", "one;"),
            (r"\d+", "<$0>", "a1b22", "a<1>b<22>"),
            (r"\d+", "<$&>", "a1", "a<1>"),
            (r"(a)", "$12", "a", "a2"),
            (r"(a)", "${1}2", "a", "a2"),
            (r"(a)", "$1b", "a", "ab"),
            (r"a", "$$1 $ $x \\$2", "a", "$1 $ $x $2"),
            (r"a", r"\\ \d", "a", r"\ \d"),
            (r", ", r"\n\t", "a, b", "a\n\tb"),
            (r"(a)|(b)", "[$1$2]", "ab", "[a][b]"),
            (r"(\w+) (\w+)", r"\U$1\E $2", "get name", "GET name"),
            (r"get_(\w)(\w*)", r"get\u$1$2", "get_name", "getName"),
            (r"(\w+)", r"\u\L$1", "hELLO wORLD", "Hello World"),
            (r"(\w+)", r"\l$1", "Hello", "hello"),
            (r"(\w+)", r"\Lx-ABC-\E$1", "Hi", "x-abc-Hi"),
            (r"(\w+)", r"\u$1", "éa ßb", "Éa SSb"),
            (r"foo(?=bar)", "X", "foobar foobaz", "Xbar foobaz"),
            (r"(?<!\$)foo", "X", "$foo foo", "$foo X"),
            (r"(?<!\s)foo", "X", "foo\nfoo foo", "X\nX foo"),
            (r"(\w)\1", "<$1>", "aabbc", "<a><b>c"),
            (r"^", "// ", "a\n\nb\n", "// a\n// \n// b\n"),
            (r"^", "// ", "a\nb", "// a\n// b"),
            (r"^", "// ", "", ""),
            (r"$", ";", "a\r\nb\r\n", "a;\r\nb;\r\n"),
            (r"$", ";", "a\nb\r\nc\rd", "a;\nb;\r\nc;\rd;"),
            (r"x*", "-", "axb", "-a-b-"),
            (r"x*", "-", "x\n", "-\n"),
            (r"x*", "-", "é😀", "-é-😀-"),
            (r"x|\s*", "-", "x\ny", "-\n-y-"),
            (r"\s+$", "", "a  \n\n\nb \n", "a\n\n\nb\n"),
            (r"\s+$", "", "a  \r\n\r\nb \r\n", "a\r\n\r\nb\r\n"),
            (r"[^,]+", "x", "a b,c\nd,e\n", "x,x\nx,x\n"),
            (r"a.b", "x", "a\nb a-b", "a\nb x"),
            (r"a[\s\S]b", "x", "a\nb a-b", "x x"),
            (r"(?s)a.b", "x", "a\nb", "x"),
            (r"\n{2,}", r"\n", "a\n\n\nb\n", "a\nb\n"),
            (r"\r\n", " ", "a\r\nb\nc", "a b c"),
            (r"\r?\n", " ", "a\r\nb\nc", "a b c"),
            (r"a\nb", "a\nX\nb", "a\r\nb\r\n", "a\r\nX\r\nb\r\n"),
            (r"\z", "end", "a\n", "a\nend"),
            (r"\Aa", "b", "a\na\n", "b\na\n"),
            (r"a", "a", "a\r\n", "a\r\n"),
        ] {
            assert_eq!(
                replaced(&regex(pattern, replacement), source),
                expected,
                "{pattern} -> {replacement} in {source:?}"
            );
        }
    }

    #[test]
    fn plain_text_takes_everything_as_it_is() {
        for (pattern, replacement, source, expected) in [
            ("a.b", "$1", "a.b axb", "$1 axb"),
            ("(", r"\n", "f(", r"f\n"),
            ("aa", "b", "aaa", "ba"),
            ("a\nb", "c\nd", "a\r\nb\r\nz\r\n", "c\r\nd\r\nz\r\n"),
            ("e\u{301}", "e", "cafe\u{301} café", "cafe café"),
            ("😀", "🎉🎉", "a😀b😀", "a🎉🎉b🎉🎉"),
        ] {
            assert_eq!(
                replaced(&literal(pattern, replacement), source),
                expected,
                "{pattern} -> {replacement} in {source:?}"
            );
        }
    }

    #[test]
    fn whole_words_and_case() {
        let mut query = literal("foo", "x");
        query.whole_word = true;
        assert_eq!(
            replaced(&query, "foo food $foo foo_ foo"),
            "x food $x foo_ x"
        );
        query.pattern = "$foo".into();
        assert_eq!(replaced(&query, "$foo a$foo $food"), "x a$foo $food");
        query.is_regex = true;
        query.pattern = r"fo+|bar(?!d)".into();
        assert_eq!(replaced(&query, "foo fool bar bars"), "x fool x bars");
        query.match_case = false;
        query.is_regex = false;
        query.whole_word = false;
        query.pattern = "straSSe É".into();
        assert_eq!(replaced(&query, "Strasse é"), "x");
    }

    #[test]
    fn preserve_case_follows_the_match() {
        for (found, replacement, expected) in [
            ("foo", "Bar", "bar"),
            ("FOO", "bar", "BAR"),
            ("Foo", "bar", "Bar"),
            ("fooBar", "BazQux", "bazQux"),
            ("foo-Bar", "one-two", "one-Two"),
            ("FOO_Bar", "one_two", "ONE_Two"),
            ("foo-bar_x", "One-Two_Y", "one-two_y"),
            ("123", "abc", "abc"),
            ("Éa", "ob", "Ob"),
        ] {
            assert_eq!(with_case_of(found, replacement), expected, "{found}");
        }
        let mut query = literal("foo", "bar");
        query.match_case = false;
        query.preserve_case = true;
        assert_eq!(replaced(&query, "foo Foo FOO"), "bar Bar BAR");
        let mut query = regex("(f)oo", r"\U$1$0");
        query.preserve_case = true;
        assert_eq!(replaced(&query, "foo"), "FFOO");
    }

    #[test]
    fn a_group_that_does_not_exist_is_a_problem() {
        let problem = |query: &FindQuery| Finder::new(query).err();
        let unknown = |group: &str, groups| {
            Some(Problem::UnknownGroup {
                group: group.into(),
                groups,
            })
        };
        assert_eq!(problem(&regex("(a)", "$2")), unknown("2", 1));
        assert_eq!(problem(&regex("a", "$1")), unknown("1", 0));
        assert_eq!(problem(&regex("(?<a>a)", "${b}")), unknown("b", 1));
        assert_eq!(problem(&regex(r"(?<a>a)\1", "${b}")), unknown("b", 1));
        assert_eq!(problem(&regex("a", "${} ${")), None);
        assert_eq!(problem(&literal("a", "$1")), None);
        for (pattern, message) in [
            ("a(", "unclosed group"),
            (
                "[z-a]",
                "invalid character class range, the start must be <= the end",
            ),
        ] {
            let message = message.to_owned();
            assert_eq!(
                problem(&regex(pattern, "")),
                Some(Problem::Pattern { message })
            );
        }
        assert!(problem(&regex("(?=a", "")).is_some());
    }

    #[test]
    fn a_pattern_that_never_ends_is_stopped() {
        let finder = Finder::new(&regex(r"^(\w+\s?)*\1$", "x")).unwrap();
        let text = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!\n".repeat(50);
        let started = Instant::now();
        assert_eq!(finder.all(&text, &LIVE), Err(Halt::TooSlow));
        assert!(started.elapsed() < Duration::from_secs(10));
        let cancelled = AtomicBool::new(true);
        assert_eq!(finder.all(&text, &cancelled), Err(Halt::Cancelled));
    }

    #[test]
    fn many_candidates_over_line_breaks_give_the_same_matches() {
        let text = "a b  \n\n  c\n".repeat(30);
        let by_line: Vec<(usize, usize)> = {
            let mut all = Vec::new();
            let mut start = 0;
            for line in text.lines() {
                for (from, to) in hits(&regex(r"\s+", ""), line) {
                    all.push((from + start, to + start));
                }
                start += line.len() + 1;
            }
            all
        };
        assert_eq!(hits(&regex(r"\s+", ""), &text), by_line);
    }

    #[test]
    fn positions_count_in_utf16() {
        let text = "a😀b\né😀c";
        let mut position = Position::new(text);
        position.advance(text.find('b').unwrap());
        assert_eq!(
            (position.line, position.column(), position.units),
            (1, 3, 3)
        );
        position.advance(text.find('c').unwrap());
        assert_eq!(
            (position.line, position.column(), position.units),
            (2, 3, 8)
        );
    }
}
