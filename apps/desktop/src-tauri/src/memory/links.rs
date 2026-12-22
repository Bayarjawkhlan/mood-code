use std::collections::HashMap;
use std::ops::Range;

use unicode_normalization::UnicodeNormalization;

const TARGET_CAP: usize = 512;
const FILE_EXTENSIONS: [&str; 20] = [
    "png",
    "jpg",
    "jpeg",
    "gif",
    "svg",
    "webp",
    "avif",
    "bmp",
    "pdf",
    "mp3",
    "wav",
    "m4a",
    "ogg",
    "mp4",
    "mov",
    "webm",
    "canvas",
    "base",
    "csv",
    "excalidraw",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(super) enum LinkKind {
    Wiki,
    Markdown,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct FoundLink {
    pub kind: LinkKind,
    // As written, percent-decoded for a Markdown link, without the heading and the shown text.
    pub target: String,
    pub shown: String,
    pub span: Range<usize>,
    pub target_span: Range<usize>,
    angled: bool,
}

fn quoted(line: &str) -> &str {
    let mut rest = line.trim_start_matches([' ', '\t']);
    while let Some(inner) = rest.strip_prefix('>') {
        rest = inner.trim_start_matches([' ', '\t']);
    }
    rest
}

fn indent(line: &str) -> usize {
    line.chars()
        .take_while(|c| matches!(c, ' ' | '\t'))
        .map(|c| if c == '\t' { 4 } else { 1 })
        .sum()
}

fn fence(rest: &str) -> Option<(char, usize)> {
    let mark = rest.chars().next().filter(|c| matches!(c, '`' | '~'))?;
    let len = rest.chars().take_while(|c| *c == mark).count();
    (len >= 3 && !(mark == '`' && rest[len..].contains('`'))).then_some((mark, len))
}

fn is_list_item(rest: &str) -> bool {
    if rest.starts_with("- ") || rest.starts_with("* ") || rest.starts_with("+ ") {
        return true;
    }
    let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
    (1..=9).contains(&digits)
        && matches!(
            rest.as_bytes().get(digits..digits + 2),
            Some(b". ") | Some(b") ")
        )
}

// Each backtick run looks up its closing run instead of searching for it, so a hostile note stays linear to parse.
fn inline_code(text: &str, range: Range<usize>, out: &mut Vec<Range<usize>>) {
    let bytes = text.as_bytes();
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut at = range.start;
    while at < range.end {
        if bytes[at] != b'`' {
            at += 1;
            continue;
        }
        let start = at;
        while at < range.end && bytes[at] == b'`' {
            at += 1;
        }
        let escaped = start > range.start && bytes[start - 1] == b'\\';
        let start = start + usize::from(escaped);
        if at > start {
            runs.push((start, at - start));
        }
    }
    let mut closing = vec![None; runs.len()];
    let mut last: HashMap<usize, usize> = HashMap::new();
    for (index, (_, len)) in runs.iter().enumerate().rev() {
        closing[index] = last.insert(*len, index);
    }
    let mut index = 0;
    while index < runs.len() {
        match closing[index] {
            Some(end) => {
                out.push(runs[index].0..runs[end].0 + runs[end].1);
                index = end + 1;
            }
            None => index += 1,
        }
    }
}

fn front_matter_end(text: &str) -> usize {
    text.strip_prefix("---\n")
        .and_then(|rest| rest.find("\n---").map(|end| end + 8))
        .unwrap_or(0)
}

pub(super) fn code_ranges(text: &str) -> Vec<Range<usize>> {
    let mut out = Vec::new();
    let mut at = front_matter_end(text);
    let mut open: Option<(char, usize, usize)> = None;
    let mut paragraph: Option<usize> = None;
    let mut in_list = false;
    for line in text[at..].split_inclusive('\n') {
        let (start, end) = (at, at + line.len());
        at = end;
        let rest = quoted(line).trim_end();
        if let Some((mark, len, from)) = open {
            let closing = rest.chars().take_while(|c| *c == mark).count();
            if closing >= len && rest.chars().all(|c| c == mark) {
                out.push(from..end);
                open = None;
            }
            continue;
        }
        if rest.is_empty() {
            if let Some(from) = paragraph.take() {
                inline_code(text, from..start, &mut out);
            }
            continue;
        }
        if let Some((mark, len)) = fence(rest) {
            if let Some(from) = paragraph.take() {
                inline_code(text, from..start, &mut out);
            }
            open = Some((mark, len, start));
            continue;
        }
        let depth = indent(line);
        if depth >= 4 && paragraph.is_none() && !in_list {
            out.push(start..end);
            continue;
        }
        let item = is_list_item(rest);
        if item {
            in_list = true;
        } else if paragraph.is_none() && depth < 2 {
            in_list = false;
        }
        if (item || rest.starts_with('#'))
            && let Some(from) = paragraph.take()
        {
            inline_code(text, from..start, &mut out);
        }
        paragraph.get_or_insert(start);
    }
    if let Some((_, _, from)) = open {
        out.push(from..text.len());
    }
    if let Some(from) = paragraph {
        inline_code(text, from..text.len(), &mut out);
    }
    out
}

fn wiki_link(text: &str, at: usize) -> Result<FoundLink, usize> {
    let bytes = text.as_bytes();
    let from = at + 2;
    if bytes.get(from) == Some(&b'[') {
        return Err(at + 1);
    }
    let mut end = from;
    loop {
        match (bytes.get(end), bytes.get(end + 1)) {
            (Some(b']'), Some(b']')) => break,
            (Some(b'['), Some(b'[')) => return Err(end),
            (None | Some(b'\n'), _) => return Err(end),
            _ => end += 1,
        }
    }
    let inner = &text[from..end];
    let (link, shown) = match inner.split_once('|') {
        // A table cell writes the separator as `\|`.
        Some((link, shown)) => (link.strip_suffix('\\').unwrap_or(link), shown.trim()),
        None => (inner, inner.trim()),
    };
    let path = link.split('#').next().unwrap_or(link);
    let target = path.trim();
    if target.is_empty() || target.len() > TARGET_CAP {
        return Err(end + 2);
    }
    let start = from + (path.len() - path.trim_start().len());
    Ok(FoundLink {
        kind: LinkKind::Wiki,
        target: target.to_string(),
        shown: shown.to_string(),
        span: at..end + 2,
        target_span: start..start + target.len(),
        angled: false,
    })
}

fn percent_decode(text: &str) -> Option<String> {
    if !text.contains('%') {
        return Some(text.to_string());
    }
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let hex = |index: usize| {
            bytes
                .get(index)
                .and_then(|byte| char::from(*byte).to_digit(16))
        };
        match (bytes[at], hex(at + 1), hex(at + 2)) {
            (b'%', Some(high), Some(low)) => {
                out.push((high * 16 + low) as u8);
                at += 3;
            }
            (byte, _, _) => {
                out.push(byte);
                at += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

fn has_scheme(target: &str) -> bool {
    target
        .find(':')
        .is_some_and(|colon| !target[..colon].contains(['/', '.']))
}

fn markdown_link(text: &str, at: usize, open: usize) -> Option<FoundLink> {
    let bytes = text.as_bytes();
    let mut from = at + 2;
    while bytes.get(from) == Some(&b' ') {
        from += 1;
    }
    let angled = bytes.get(from) == Some(&b'<');
    if angled {
        from += 1;
    }
    let mut end = from;
    let mut depth = 0;
    loop {
        if end - from > TARGET_CAP {
            return None;
        }
        match bytes.get(end)? {
            b'\n' | b'<' => return None,
            b'>' if angled => break,
            b' ' | b'\t' if !angled => break,
            b'(' if !angled => depth += 1,
            b')' if !angled && depth == 0 => break,
            b')' if !angled => depth -= 1,
            _ => {}
        }
        end += 1;
    }
    let whole = &text[from..end];
    let path = whole.split(['#', '?']).next().unwrap_or(whole);
    let target = percent_decode(path)?;
    let is_note = target.len() > 3 && target.to_ascii_lowercase().ends_with(".md");
    if !is_note || target.starts_with('/') || has_scheme(&target) {
        return None;
    }
    // The closing parenthesis is on the same line, or this is not a link.
    let close = text[end..].find([')', '\n']).map(|index| end + index)?;
    (bytes[close] == b')').then(|| FoundLink {
        kind: LinkKind::Markdown,
        target,
        shown: text[open + 1..at].trim().to_string(),
        span: open..close + 1,
        target_span: from..from + path.len(),
        angled,
    })
}

pub(super) fn find_links(text: &str) -> Vec<FoundLink> {
    let bytes = text.as_bytes();
    let code = code_ranges(text);
    let mut code = code.iter().peekable();
    let mut found = Vec::new();
    let mut brackets: Vec<usize> = Vec::new();
    let mut at = 0;
    while at + 1 < bytes.len() {
        while code.peek().is_some_and(|range| range.end <= at) {
            code.next();
        }
        if let Some(range) = code.peek()
            && range.start <= at
        {
            at = range.end;
            continue;
        }
        match (bytes[at], bytes[at + 1]) {
            (b'\\', b'[' | b']' | b'\\') => at += 2,
            (b'\n', _) => {
                brackets.clear();
                at += 1;
            }
            (b'[', b'[') => match wiki_link(text, at) {
                Ok(link) => {
                    at = link.span.end;
                    found.push(link);
                }
                Err(next) => {
                    let next = next.max(at + 1);
                    brackets.push(at);
                    at = next;
                }
            },
            (b'[', _) => {
                brackets.push(at);
                at += 1;
            }
            (b']', b'(') => {
                match brackets
                    .pop()
                    .and_then(|open| markdown_link(text, at, open))
                {
                    Some(link) => {
                        at = link.span.end;
                        found.push(link);
                    }
                    None => at += 2,
                }
            }
            (b']', _) => {
                brackets.pop();
                at += 1;
            }
            _ => at += 1,
        }
    }
    found
}

fn key(path: &str) -> String {
    path.nfc().flat_map(char::to_lowercase).collect()
}

fn dir(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(dir, _)| dir)
}

pub(super) fn stem(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

fn parts(dir: &str) -> impl Iterator<Item = &str> {
    dir.split('/').filter(|part| !part.is_empty())
}

fn distance(a: &str, b: &str) -> usize {
    let shared = parts(a)
        .zip(parts(b))
        .take_while(|(left, right)| left == right)
        .count();
    parts(a).count() + parts(b).count() - 2 * shared
}

fn strip_md(target: &str) -> &str {
    match target.len().checked_sub(3) {
        Some(at) if target.is_char_boundary(at) && target[at..].eq_ignore_ascii_case(".md") => {
            &target[..at]
        }
        _ => target,
    }
}

// None when the path climbs out of the vault or into a hidden folder.
fn join(dir: &str, target: &str) -> Option<String> {
    let mut path: Vec<&str> = parts(dir).collect();
    for part in target.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                path.pop()?;
            }
            part if part.starts_with('.') || part.contains('\\') => return None,
            part => path.push(part),
        }
    }
    (!path.is_empty()).then(|| path.join("/"))
}

fn names_a_file(target: &str) -> bool {
    target.rsplit_once('.').is_some_and(|(_, extension)| {
        FILE_EXTENSIONS.contains(&extension.to_ascii_lowercase().as_str())
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Target {
    Note(String),
    Missing(String),
}

pub(super) struct Names {
    paths: HashMap<String, String>,
    by_name: HashMap<String, Vec<String>>,
}

impl Names {
    pub fn new<'a>(paths: impl Iterator<Item = &'a str>) -> Self {
        let mut names = Self {
            paths: HashMap::new(),
            by_name: HashMap::new(),
        };
        for path in paths {
            names.paths.insert(key(path), path.to_string());
            names
                .by_name
                .entry(key(stem(path)))
                .or_default()
                .push(path.to_string());
        }
        for paths in names.by_name.values_mut() {
            paths.sort_by(|a, b| {
                (a.matches('/').count(), a.as_str()).cmp(&(b.matches('/').count(), b.as_str()))
            });
        }
        names
    }

    fn nearest(&self, from: &str, target: &str) -> Option<&String> {
        let suffix = format!("/{target}");
        self.by_name
            .get(stem(target))?
            .iter()
            .filter(|path| !target.contains('/') || key(path).ends_with(&suffix))
            .min_by_key(|path| distance(dir(from), dir(path)))
    }

    // None for a link that is not a note's: a picture, or a path that leaves the vault.
    pub fn resolve(&self, from: &str, kind: LinkKind, target: &str) -> Option<Target> {
        let path = strip_md(target);
        if kind == LinkKind::Markdown || path.starts_with("./") || path.starts_with("../") {
            let path = join(dir(from), path)?;
            return Some(match self.paths.get(&key(&path)) {
                Some(path) => Target::Note(path.clone()),
                None => Target::Missing(path),
            });
        }
        let path = join("", path)?;
        let wanted = key(&path);
        let found = if wanted.contains('/') {
            self.paths
                .get(&wanted)
                .or_else(|| self.nearest(from, &wanted))
        } else {
            self.nearest(from, &wanted)
        };
        match found {
            Some(path) => Some(Target::Note(path.clone())),
            None if names_a_file(target) => None,
            None => Some(Target::Missing(path)),
        }
    }
}

fn relative(from: &str, to: &str) -> String {
    let base: Vec<&str> = parts(from).collect();
    let target: Vec<&str> = parts(to).collect();
    let shared = base
        .iter()
        .zip(&target)
        .take_while(|(left, right)| left == right)
        .count();
    let mut path = vec![".."; base.len() - shared];
    path.extend(&target[shared..]);
    path.join("/")
}

fn percent_encode(path: &str) -> String {
    let mut out = String::with_capacity(path.len());
    for c in path.chars() {
        if matches!(c, ' ' | '(' | ')' | '<' | '>' | '%' | '#' | '?') {
            out.push_str(&format!("%{:02X}", u32::from(c)));
        } else {
            out.push(c);
        }
    }
    out
}

pub(super) struct Rename<'a> {
    pub from: &'a str,
    pub to: &'a str,
    pub before: &'a Names,
    pub after: &'a Names,
}

impl Rename<'_> {
    fn moved<'a>(&'a self, path: &'a str) -> &'a str {
        if path == self.from { self.to } else { path }
    }

    fn written(&self, at: &str, link: &FoundLink, to: &str) -> String {
        match link.kind {
            LinkKind::Wiki => {
                let suffix = &link.target[strip_md(&link.target).len()..];
                let name = stem(to);
                let short = !link.target.contains('/')
                    && self.after.resolve(at, LinkKind::Wiki, name)
                        == Some(Target::Note(to.to_string()));
                format!("{}{suffix}", if short { name } else { to })
            }
            LinkKind::Markdown => {
                let path = relative(dir(at), to);
                let dotted = link.target.starts_with("./") && !path.starts_with("..");
                let path = format!("{}{path}.md", if dotted { "./" } else { "" });
                if link.angled {
                    path
                } else {
                    percent_encode(&path)
                }
            }
        }
    }

    // `at` is the path of the note holding `text` before the rename. None when no link needs a change.
    pub fn apply(&self, at: &str, text: &str) -> Option<String> {
        let now = self.moved(at);
        let mut out = String::new();
        let mut copied = 0;
        for link in find_links(text) {
            let Some(Target::Note(path)) = self.before.resolve(at, link.kind, &link.target) else {
                continue;
            };
            let wanted = self.moved(&path);
            if self.after.resolve(now, link.kind, &link.target)
                == Some(Target::Note(wanted.to_string()))
            {
                continue;
            }
            out.push_str(&text[copied..link.target_span.start]);
            out.push_str(&self.written(now, &link, wanted));
            copied = link.target_span.end;
        }
        if copied == 0 {
            return None;
        }
        out.push_str(&text[copied..]);
        Some(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn targets(text: &str) -> Vec<String> {
        find_links(text)
            .into_iter()
            .map(|link| link.target)
            .collect()
    }

    #[test]
    fn every_link_form_is_found() {
        assert_eq!(
            targets(
                "[[me/preferences]] [[notes/x|shown]] [[notes/y#Part]] [[z#Part|shown]] ![[embed]] \
                 [a](../notes/b.md) [c](<my note.md>) [d](d%20e.md#part) [f](g.md \"title\")"
            ),
            [
                "me/preferences",
                "notes/x",
                "notes/y",
                "z",
                "embed",
                "../notes/b.md",
                "my note.md",
                "d e.md",
                "g.md"
            ]
        );
        let links = find_links("See [[notes/x|the note]] and [here](a/b.md).");
        assert_eq!(links[0].shown, "the note");
        assert_eq!(links[1].shown, "here");
        assert_eq!(targets("| [[a\\|b]] |"), ["a"]);
    }

    #[test]
    fn things_that_only_look_like_links_are_left_out() {
        for text in [
            "[[]] [[#Heading]] [[ | x]] \\[[no]] [[open\nend]]",
            "[a](https://x.dev/a.md) [b](/abs/a.md) [c](mailto:a.md) [d](a.txt) [e](a.md",
            "[no] (a.md) ](a.md)",
        ] {
            assert!(targets(text).is_empty(), "{text}: {:?}", targets(text));
        }
        assert_eq!(targets("[[[a]]] and [[b [[c]]"), ["a", "c"]);
    }

    #[test]
    fn links_in_code_do_not_count() {
        let text = "[[a]]\n\n```md\n[[no]]\n```\n\n`[[no]]` ``a ` [[no]]`` [[b]]\n\n    [[no]]\n\n- item\n\n    \
                    [[c]]\n\n~~~\n[[no]]\n```\n~~~\n[[d]]\n\n> ```\n> [[no]]\n> ```\n\nA ` alone [[e]]\n\n- `x\n- [[f]] `\n\n```\n[[no]]";
        assert_eq!(targets(text), ["a", "b", "c", "d", "e", "f"]);
    }

    #[test]
    fn hostile_text_is_parsed_in_linear_time() {
        let started = std::time::Instant::now();
        for piece in [
            "[[", "[", "](", "`", "[a](", "[[a", "` ``", "[a](<", "\\", "> ",
        ] {
            find_links(&piece.repeat(400_000 / piece.len()));
        }
        let runs: String = (1..900).map(|n| format!("{} ", "`".repeat(n))).collect();
        find_links(&runs);
        assert!(
            started.elapsed() < std::time::Duration::from_secs(10),
            "{:?}",
            started.elapsed()
        );
    }

    fn names() -> Names {
        Names::new(
            [
                "index",
                "me/index",
                "me/preferences",
                "app/overview",
                "app/notes/release",
                "site/notes/release",
                "site/overview",
                "deep/a/b/release",
                "notes/Über uns",
            ]
            .into_iter(),
        )
    }

    fn note(path: &str) -> Option<Target> {
        Some(Target::Note(path.into()))
    }

    #[test]
    fn names_resolve_to_the_nearest_note() {
        let names = names();
        let wiki = |from: &str, target: &str| names.resolve(from, LinkKind::Wiki, target);
        assert_eq!(wiki("me/x", "app/notes/release"), note("app/notes/release"));
        assert_eq!(
            wiki("me/x", "App/Notes/Release.md"),
            note("app/notes/release")
        );
        assert_eq!(wiki("app/overview", "release"), note("app/notes/release"));
        assert_eq!(wiki("site/overview", "release"), note("site/notes/release"));
        assert_eq!(wiki("me/x", "release"), note("app/notes/release"));
        assert_eq!(wiki("me/x", "notes/release"), note("app/notes/release"));
        assert_eq!(wiki("me/x", "b/release"), note("deep/a/b/release"));
        assert_eq!(wiki("me/preferences", "index"), note("me/index"));
        assert_eq!(wiki("me/x", "U\u{308}ber uns"), note("notes/Über uns"));
        assert_eq!(wiki("me/x", "../app/overview"), note("app/overview"));
        assert_eq!(wiki("me/x", "gone"), Some(Target::Missing("gone".into())));
        assert_eq!(wiki("me/x", "v0.2"), Some(Target::Missing("v0.2".into())));
    }

    #[test]
    fn links_never_leave_the_vault() {
        let names = names();
        for target in ["../../etc/passwd.md", "../../../x.md", ".git/config.md"] {
            assert_eq!(names.resolve("me/x", LinkKind::Markdown, target), None);
            assert_eq!(names.resolve("me/x", LinkKind::Wiki, target), None);
        }
        assert_eq!(names.resolve("me/x", LinkKind::Wiki, "photo.png"), None);
        assert_eq!(
            names.resolve("app/notes/x", LinkKind::Markdown, "../overview.md"),
            note("app/overview")
        );
        assert_eq!(
            names.resolve("app/notes/x", LinkKind::Markdown, "overview.md"),
            Some(Target::Missing("app/notes/overview".into()))
        );
    }

    fn renamed(paths: &[&str], from: &str, to: &str, at: &str, text: &str) -> Option<String> {
        let before = Names::new(paths.iter().copied());
        let after = Names::new(
            paths
                .iter()
                .map(|path| if *path == from { to } else { *path }),
        );
        Rename {
            from,
            to,
            before: &before,
            after: &after,
        }
        .apply(at, text)
    }

    #[test]
    fn a_rename_changes_only_the_targets() {
        let paths = ["app/notes/old", "app/notes/x", "me/x"];
        let text = "---\nup: \"[[old]]\"\n---\n#  Odd   spacing\r\n[[app/notes/old]], [[ old |Old one]], [[old#Part]],\t\
                    [m](./old.md#part \"t\") `[[old]]` [[app/notes/old.md]] [[me/x]]  \n";
        assert_eq!(
            renamed(
                &paths,
                "app/notes/old",
                "app/notes/new",
                "app/notes/x",
                text
            )
            .unwrap(),
            text.replace("up: \"[[old]]", "up: \"[[new]]")
                .replace("[[app/notes/old", "[[app/notes/new")
                .replace("[[ old |", "[[ new |")
                .replace("[[old#", "[[new#")
                .replace("./old.md", "./new.md")
        );
        assert_eq!(
            renamed(
                &paths,
                "app/notes/old",
                "app/notes/new",
                "me/x",
                "[[me/x]] [[gone]]"
            ),
            None
        );
    }

    #[test]
    fn a_move_keeps_links_pointing_at_the_same_notes() {
        let paths = ["app/notes/a", "app/notes/b", "site/notes/b", "me/c"];
        assert_eq!(
            renamed(
                &paths,
                "app/notes/a",
                "site/notes/a",
                "app/notes/a",
                "[[b]] [b](b.md) [[a]] [c](../../me/c.md)"
            )
            .unwrap(),
            "[[app/notes/b]] [b](../../app/notes/b.md) [[a]] [c](../../me/c.md)"
        );
        assert_eq!(
            renamed(
                &paths,
                "app/notes/a",
                "me/my (new) a",
                "me/c",
                "[x](../app/notes/a.md) [y](<../app/notes/a.md>) [[a]]"
            )
            .unwrap(),
            "[x](my%20%28new%29%20a.md) [y](<my (new) a.md>) [[my (new) a]]"
        );
        // Someone else's `[[b]]` meant the far note; the renamed one must not capture it.
        assert_eq!(
            renamed(&["me/c", "me/a", "app/b"], "me/a", "me/b", "me/c", "[[b]]").unwrap(),
            "[[app/b]]"
        );
    }
}
