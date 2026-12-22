use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::PathBuf;
use std::sync::{Arc, LazyLock};
use std::time::SystemTime;

use serde::Serialize;

use super::links::{LinkKind, Names, Target, find_links, stem};
use super::vault::{Vault, is_index, is_users, line_label, line_target, note_body, note_title};
use crate::error::{AppError, AppResult};

pub(super) const FILE_CAP: u64 = 1024 * 1024;
const RELATED_CAP: usize = 4;
const TEXT_WORDS_CAP: usize = 20_000;
const REASON_WORDS: usize = 3;
const LINES_PER_NOTE: usize = 5;
const CONTEXT_CHARS: usize = 120;

// A tag, title or word shared by more notes than this says nothing about any two of them.
const RARE_SHARE: usize = 8;
const RARE_MIN: usize = 3;
const RARE_MAX: usize = 20;

const TAG_SCORE: f64 = 1.0;
const MENTION_SCORE: f64 = 1.6;
const WORD_SCORE: f64 = 0.55;
const SAME_FOLDER_SCORE: f64 = 0.15;
const WORDS_NEEDED: usize = 2;
const WORDS_NEEDED_ACROSS_FOLDERS: usize = 3;

const STOP_WORDS: &str = "a about after again agent agents all also an and any are as at be because been before both \
but by can could did do does done each every for from get gets has have how if in into is it its just keep keeps like \
made make makes many may memory more most must need needs never new no not note notes now of off on one only or other \
our out over own per project projects same set sets should since so some still such than that the their them then \
there these they this those through to too two under until up use used user uses using was way we were what when where \
which while who why will with without work works would yes you your \
aber alle als am auch auf aus bei bin bis das dass dem den der des die ein eine einem einen einer für hat ich im ist \
kein keine man mehr mit nach nicht noch nur oder ohne sein sich sie sind so über um und uns von vor war was wenn wer wie \
wir wird zu zum zur";

static STOP: LazyLock<HashSet<&'static str>> =
    LazyLock::new(|| STOP_WORDS.split_whitespace().collect());

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GraphNote {
    pub path: String,
    pub title: String,
    pub label: String,
    pub folder: String,
    pub tags: Vec<String>,
    pub updated_at: i64,
    pub is_index: bool,
    pub is_yours: bool,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LineKind {
    Link,
    Related,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Reason {
    Tags { tags: Vec<String> },
    Mention { by: String },
    Words { words: Vec<String> },
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct GraphLine {
    pub from: String,
    pub to: String,
    pub kind: LineKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<Reason>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq, Default)]
pub struct VaultGraph {
    pub notes: Vec<GraphNote>,
    pub lines: Vec<GraphLine>,
    // Paths some note links to that no note has.
    pub missing: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Mentioned {
    pub before: String,
    pub text: String,
    pub after: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
pub struct Backlink {
    pub path: String,
    pub title: String,
    pub lines: Vec<Mentioned>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Suggestion {
    pub path: String,
    pub label: String,
    pub reason: Reason,
}

#[derive(Debug)]
struct Parsed {
    stamp: (Option<SystemTime>, u64),
    title: String,
    tags: Vec<String>,
    is_yours: bool,
    links: Vec<(LinkKind, String)>,
    index_lines: Vec<(String, String)>,
    words: Vec<u64>,
}

type Files = BTreeMap<String, Arc<Parsed>>;

#[derive(Default)]
pub struct GraphCache {
    root: PathBuf,
    files: Files,
    graph: Option<Arc<VaultGraph>>,
}

fn hash(word: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    word.hash(&mut hasher);
    hasher.finish()
}

fn words(text: &str) -> impl Iterator<Item = String> + '_ {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_lowercase)
}

fn singular(word: &str) -> String {
    let ascii = word.is_ascii() && word.len() > 4;
    match word {
        _ if ascii && word.ends_with("ies") => format!("{}y", &word[..word.len() - 3]),
        _ if ascii && word.ends_with('s') && !word.ends_with("ss") && !word.ends_with("us") => {
            word[..word.len() - 1].to_string()
        }
        _ => word.to_string(),
    }
}

fn telling_words(text: &str) -> BTreeSet<String> {
    words(text)
        .filter(|word| {
            word.chars().count() > 2
                && !word.chars().all(|c| c.is_ascii_digit())
                && !STOP.contains(word.as_str())
        })
        .map(|word| singular(&word))
        .collect()
}

fn clean_tag(raw: &str) -> Option<String> {
    let tag = raw
        .trim()
        .trim_matches(['"', '\'', '[', ']'])
        .trim_start_matches('#')
        .trim();
    (!tag.is_empty() && tag.len() <= 64).then(|| tag.to_lowercase())
}

fn front_tags(text: &str) -> Vec<String> {
    let Some(front) = text
        .strip_prefix("---\n")
        .and_then(|rest| rest.find("\n---").map(|end| &rest[..end]))
    else {
        return Vec::new();
    };
    let mut raw = Vec::new();
    let mut listing = false;
    for line in front.lines() {
        if listing && let Some(item) = line.trim_start().strip_prefix("- ") {
            raw.push(item);
            continue;
        }
        listing = false;
        let Some((name, value)) = line.split_once(':') else {
            continue;
        };
        if !matches!(name.trim(), "tags" | "tag") {
            continue;
        }
        if value.trim().is_empty() {
            listing = true;
        } else if value.contains(',') || value.contains('[') {
            raw.extend(value.split(','));
        } else {
            raw.extend(value.split_whitespace());
        }
    }
    let mut tags: Vec<String> = Vec::new();
    for tag in raw.into_iter().filter_map(clean_tag) {
        if !tags.contains(&tag) {
            tags.push(tag);
        }
    }
    tags
}

fn parse(rel: &str, text: &str, stamp: (Option<SystemTime>, u64)) -> Parsed {
    let index_lines = if is_index(rel) {
        text.lines()
            .filter_map(|line| {
                Some((
                    line_target(line)?.to_string(),
                    line_label(line)?.to_string(),
                ))
            })
            .collect()
    } else {
        Vec::new()
    };
    let mut links: Vec<(LinkKind, String)> = Vec::new();
    let mut seen = HashSet::new();
    // The path in a link is not the note's own words, and its folder often is another note's title.
    let mut own_words = String::with_capacity(text.len());
    let mut copied = 0;
    for link in find_links(text) {
        own_words.push_str(&text[copied..link.target_span.start]);
        copied = link.target_span.end;
        if seen.insert((link.kind, link.target.clone())) {
            links.push((link.kind, link.target));
        }
    }
    own_words.push_str(&text[copied..]);
    Parsed {
        stamp,
        title: note_title(text).unwrap_or_else(|| stem(rel).to_string()),
        tags: front_tags(text),
        is_yours: is_users(text),
        links,
        index_lines,
        words: words(note_body(&own_words))
            .take(TEXT_WORDS_CAP)
            .map(|word| hash(&word))
            .collect(),
    }
}

struct Entry<'a> {
    path: &'a str,
    folder: &'a str,
    label: &'a str,
    parsed: &'a Parsed,
}

fn folder_of(path: &str) -> &str {
    path.split_once('/').map_or("", |(folder, _)| folder)
}

fn entries<'a>(vault: &Vault, files: &'a Files) -> Vec<Entry<'a>> {
    let mut anywhere: HashMap<&str, &str> = HashMap::new();
    let mut listed: HashMap<(&str, &str), &str> = HashMap::new();
    for (index, parsed) in files {
        for (target, label) in &parsed.index_lines {
            anywhere.entry(target).or_insert(label);
            listed.entry((index, target)).or_insert(label);
        }
    }
    files
        .iter()
        .map(|(path, parsed)| {
            let own = vault.index_of(path).ok().and_then(|index| {
                listed
                    .get(&(index.trim_end_matches(".md"), path.as_str()))
                    .copied()
            });
            Entry {
                path,
                folder: folder_of(path),
                label: own
                    .or_else(|| anywhere.get(path.as_str()).copied())
                    .filter(|label| !label.is_empty())
                    .unwrap_or(&parsed.title),
                parsed,
            }
        })
        .collect()
}

struct Pair {
    a: usize,
    b: usize,
    score: f64,
    reason: Reason,
}

#[derive(Default)]
struct Shared<'a> {
    tags: Vec<(f64, &'a str)>,
    words: Vec<(f64, &'a str)>,
    mention: Option<(f64, usize)>,
}

fn best(mut shared: Vec<(f64, &str)>) -> Vec<String> {
    shared.sort_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(b.1)));
    shared
        .into_iter()
        .take(REASON_WORDS)
        .map(|(_, text)| text.to_string())
        .collect()
}

struct Title {
    index: usize,
    rest: Vec<u64>,
}

// Titles are found by their first two words, so a text is read once whatever the number of notes.
fn mentions(notes: &[Entry]) -> Vec<(usize, usize)> {
    let titles: Vec<Vec<String>> = notes
        .iter()
        .map(|note| words(&note.parsed.title).collect())
        .collect();
    let mut uses: HashMap<&[String], usize> = HashMap::new();
    for title in &titles {
        *uses.entry(title).or_default() += 1;
    }
    let mut pairs: HashMap<(u64, u64), Vec<Title>> = HashMap::new();
    let mut singles: HashMap<u64, usize> = HashMap::new();
    for (index, title) in titles.iter().enumerate() {
        let telling = title
            .iter()
            .filter(|word| word.chars().count() > 2 && !STOP.contains(word.as_str()))
            .count();
        if uses.get(title.as_slice()) != Some(&1) || telling == 0 {
            continue;
        }
        let hashed: Vec<u64> = title.iter().map(|word| hash(word)).collect();
        match hashed.as_slice() {
            [only] if title[0].chars().count() > 4 => {
                singles.insert(*only, index);
            }
            [first, second, rest @ ..] => {
                pairs.entry((*first, *second)).or_default().push(Title {
                    index,
                    rest: rest.to_vec(),
                });
            }
            _ => {}
        }
    }
    let mut found = BTreeSet::new();
    for (by, note) in notes.iter().enumerate() {
        let text = &note.parsed.words;
        for (at, word) in text.iter().enumerate() {
            if let Some(named) = singles.get(word) {
                found.insert((by, *named));
            }
            let Some(second) = text.get(at + 1) else {
                continue;
            };
            for title in pairs.get(&(*word, *second)).into_iter().flatten() {
                if text[at + 2..].starts_with(&title.rest) {
                    found.insert((by, title.index));
                }
            }
        }
    }
    found
        .into_iter()
        .filter(|(by, named)| by != named)
        .collect()
}

// Every pair of notes worth a line, best first. `linked` pairs already have one.
fn related(notes: &[Entry], linked: &HashSet<(usize, usize)>) -> Vec<Pair> {
    let limit = (notes.len() / RARE_SHARE).clamp(RARE_MIN, RARE_MAX);
    let rarity = |uses: usize| {
        let total = (notes.len().max(2)) as f64;
        (total / uses as f64).ln().max(0.0) / total.ln()
    };
    let mut by_tag: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (index, note) in notes.iter().enumerate() {
        for tag in &note.parsed.tags {
            by_tag.entry(tag).or_default().push(index);
        }
    }
    // The words of a project's name are in most of its titles and only say that both notes are its.
    let common: BTreeSet<String> = by_tag
        .iter()
        .filter(|(_, uses)| uses.len() > limit)
        .map(|(tag, _)| *tag)
        .chain(notes.iter().map(|note| note.folder))
        .flat_map(telling_words)
        .collect();
    let tokens: Vec<BTreeSet<String>> = notes
        .iter()
        .map(|note| {
            let words = telling_words(&format!("{} {}", note.parsed.title, note.label));
            words.difference(&common).cloned().collect()
        })
        .collect();
    let mut by_word: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (index, tokens) in tokens.iter().enumerate() {
        for word in tokens {
            by_word.entry(word).or_default().push(index);
        }
    }
    let mut shared: HashMap<(usize, usize), Shared> = HashMap::new();
    let rare = |uses: &Vec<usize>| (2..=limit).contains(&uses.len());
    for (tag, uses) in by_tag.iter().filter(|(_, uses)| rare(uses)) {
        for (at, a) in uses.iter().enumerate() {
            for b in &uses[at + 1..] {
                let pair = shared.entry((*a, *b)).or_default();
                pair.tags.push((rarity(uses.len()), tag));
            }
        }
    }
    for (word, uses) in by_word.iter().filter(|(_, uses)| rare(uses)) {
        for (at, a) in uses.iter().enumerate() {
            for b in &uses[at + 1..] {
                let pair = shared.entry((*a, *b)).or_default();
                pair.words.push((rarity(uses.len()), word));
            }
        }
    }
    let mentions = mentions(notes);
    let mut named_by: HashMap<usize, usize> = HashMap::new();
    for (_, named) in &mentions {
        *named_by.entry(*named).or_default() += 1;
    }
    for (by, named) in mentions {
        let uses = named_by[&named];
        if uses <= limit {
            let pair = shared.entry((by.min(named), by.max(named))).or_default();
            pair.mention.get_or_insert((rarity(uses), by));
        }
    }
    let mut pairs: Vec<Pair> = shared
        .into_iter()
        .filter(|(pair, _)| !linked.contains(pair))
        .filter_map(|((a, b), shared)| {
            let near = notes[a].folder == notes[b].folder;
            let needed = if near {
                WORDS_NEEDED
            } else {
                WORDS_NEEDED_ACROSS_FOLDERS
            };
            let tags: f64 = shared
                .tags
                .iter()
                .map(|(rarity, _)| TAG_SCORE + rarity)
                .sum();
            let mention = shared
                .mention
                .map_or(0.0, |(rarity, _)| MENTION_SCORE + rarity);
            let words: f64 = shared
                .words
                .iter()
                .map(|(rarity, _)| WORD_SCORE * (1.0 + rarity))
                .sum();
            let enough = shared.words.len() >= needed;
            if tags == 0.0 && mention == 0.0 && !enough {
                return None;
            }
            let reason = match shared.mention {
                Some((_, by)) if mention >= tags && (mention >= words || !enough) => {
                    Reason::Mention {
                        by: notes[by].path.to_string(),
                    }
                }
                _ if enough && words > tags => Reason::Words {
                    words: best(shared.words),
                },
                _ => Reason::Tags {
                    tags: best(shared.tags),
                },
            };
            let score = tags + mention + words + if near { SAME_FOLDER_SCORE } else { 0.0 };
            Some(Pair {
                a,
                b,
                score,
                reason,
            })
        })
        .collect();
    pairs.sort_by(|x, y| {
        y.score
            .total_cmp(&x.score)
            .then((x.a, x.b).cmp(&(y.a, y.b)))
    });
    pairs
}

struct Linked {
    lines: Vec<GraphLine>,
    missing: Vec<String>,
    pairs: HashSet<(String, String)>,
}

fn linked(files: &Files) -> Linked {
    let names = Names::new(files.keys().map(String::as_str));
    let mut lines = Vec::new();
    let mut missing: BTreeMap<String, String> = BTreeMap::new();
    let mut pairs = HashSet::new();
    for (path, parsed) in files {
        for (kind, target) in &parsed.links {
            let to = match names.resolve(path, *kind, target) {
                Some(Target::Note(to)) => to,
                Some(Target::Missing(to)) => missing.entry(to.to_lowercase()).or_insert(to).clone(),
                None => continue,
            };
            if &to != path && pairs.insert(ordered(path, &to)) {
                lines.push(GraphLine {
                    from: path.clone(),
                    to,
                    kind: LineKind::Link,
                    reason: None,
                });
            }
        }
    }
    Linked {
        lines,
        missing: missing.into_values().collect(),
        pairs,
    }
}

fn ordered(a: &str, b: &str) -> (String, String) {
    if a < b {
        (a.to_string(), b.to_string())
    } else {
        (b.to_string(), a.to_string())
    }
}

fn linked_indexes(notes: &[Entry], pairs: &HashSet<(String, String)>) -> HashSet<(usize, usize)> {
    let at: HashMap<&str, usize> = notes
        .iter()
        .enumerate()
        .map(|(index, note)| (note.path, index))
        .collect();
    pairs
        .iter()
        .filter_map(|(a, b)| {
            let (a, b) = (*at.get(a.as_str())?, *at.get(b.as_str())?);
            Some((a.min(b), a.max(b)))
        })
        .collect()
}

fn build(vault: &Vault, files: &Files) -> VaultGraph {
    let Linked {
        mut lines,
        missing,
        pairs,
    } = linked(files);
    let all = entries(vault, files);
    let notes = all
        .iter()
        .map(|note| GraphNote {
            path: note.path.to_string(),
            title: note.parsed.title.clone(),
            label: note.label.to_string(),
            folder: note.folder.to_string(),
            tags: note.parsed.tags.clone(),
            updated_at: millis(note.parsed.stamp.0),
            is_index: is_index(note.path),
            is_yours: note.parsed.is_yours,
        })
        .collect();
    let real: Vec<Entry> = all
        .into_iter()
        .filter(|note| !is_index(note.path))
        .collect();
    let mut degree = vec![0; real.len()];
    for pair in related(&real, &linked_indexes(&real, &pairs)) {
        if degree[pair.a] >= RELATED_CAP || degree[pair.b] >= RELATED_CAP {
            continue;
        }
        degree[pair.a] += 1;
        degree[pair.b] += 1;
        lines.push(GraphLine {
            from: real[pair.a].path.to_string(),
            to: real[pair.b].path.to_string(),
            kind: LineKind::Related,
            reason: Some(pair.reason),
        });
    }
    VaultGraph {
        notes,
        lines,
        missing,
    }
}

fn millis(time: Option<SystemTime>) -> i64 {
    time.and_then(|time| time.duration_since(SystemTime::UNIX_EPOCH).ok())
        .and_then(|since| i64::try_from(since.as_millis()).ok())
        .unwrap_or(0)
}

fn head(text: &str, max: usize) -> String {
    match text.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.to_string(),
    }
}

fn tail(text: &str, max: usize) -> String {
    let count = text.chars().count();
    match text.char_indices().nth(count.saturating_sub(max)) {
        Some((start, _)) if start > 0 => format!("…{}", text[start..].trim_start()),
        _ => text.to_string(),
    }
}

fn words_of(reason: &Reason, path: &str) -> String {
    match reason {
        Reason::Tags { tags } => format!("both tagged {}", tags.join(", ")),
        Reason::Mention { by } if by == path => "names it in its text".into(),
        Reason::Mention { .. } => "named in its text".into(),
        Reason::Words { words } => format!("both about {}", words.join(", ")),
    }
}

impl Suggestion {
    pub fn line(&self) -> String {
        format!(
            "- [[{}]]: {} ({})",
            self.path,
            self.label,
            words_of(&self.reason, &self.path)
        )
    }
}

impl Vault {
    fn scan(&self, cache: &mut GraphCache) {
        if cache.root != self.root() {
            *cache = GraphCache {
                root: self.root().to_path_buf(),
                ..GraphCache::default()
            };
        }
        let mut files = Files::new();
        let mut changed = false;
        for rel in self.markdown() {
            let Ok(metadata) = std::fs::symlink_metadata(self.root().join(format!("{rel}.md")))
            else {
                continue;
            };
            if !metadata.is_file() || metadata.len() > FILE_CAP {
                continue;
            }
            let stamp = (metadata.modified().ok(), metadata.len());
            if let Some(parsed) = cache.files.get(&rel)
                && parsed.stamp == stamp
                && stamp.0.is_some()
            {
                files.insert(rel, parsed.clone());
                continue;
            }
            let Some(text) = self.note_text(&rel) else {
                continue;
            };
            changed = true;
            let parsed = Arc::new(parse(&rel, &text, stamp));
            files.insert(rel, parsed);
        }
        if changed || files.len() != cache.files.len() {
            cache.graph = None;
        }
        cache.files = files;
    }

    pub fn graph(&self, cache: &mut GraphCache) -> Arc<VaultGraph> {
        self.scan(cache);
        let files = &cache.files;
        cache
            .graph
            .get_or_insert_with(|| Arc::new(build(self, files)))
            .clone()
    }

    pub fn resolve(
        &self,
        cache: &mut GraphCache,
        from: &str,
        target: &str,
        wiki: bool,
    ) -> Option<String> {
        self.scan(cache);
        let kind = if wiki {
            LinkKind::Wiki
        } else {
            LinkKind::Markdown
        };
        let names = Names::new(cache.files.keys().map(String::as_str));
        match names.resolve(from, kind, target.split('#').next().unwrap_or(target))? {
            Target::Note(path) => Some(path),
            Target::Missing(_) => None,
        }
    }

    // Index files are left out: every note's folder index links to it, which says nothing.
    pub fn backlinks(&self, cache: &mut GraphCache, raw: &str) -> AppResult<Vec<Backlink>> {
        let to = self.rel(raw)?;
        self.scan(cache);
        let names = Names::new(cache.files.keys().map(String::as_str));
        let points_here = |from: &str, kind: LinkKind, target: &str| matches!(names.resolve(from, kind, target), Some(Target::Note(path)) if path == to);
        Ok(cache
            .files
            .iter()
            .filter(|(path, _)| !is_index(path) && **path != to)
            .filter(|(path, parsed)| {
                parsed
                    .links
                    .iter()
                    .any(|(kind, target)| points_here(path, *kind, target))
            })
            .filter_map(|(path, parsed)| {
                let text = self.note_text(path)?;
                let lines = find_links(&text)
                    .into_iter()
                    .filter(|link| points_here(path, link.kind, &link.target))
                    .take(LINES_PER_NOTE)
                    .map(|link| {
                        let start = text[..link.span.start].rfind('\n').map_or(0, |at| at + 1);
                        let end = text[link.span.end..]
                            .find('\n')
                            .map_or(text.len(), |at| link.span.end + at);
                        let before = text[start..link.span.start].trim_start();
                        let before = before.strip_prefix("- ").unwrap_or(before);
                        Mentioned {
                            before: tail(before, CONTEXT_CHARS),
                            text: link.shown,
                            after: head(text[link.span.end..end].trim_end(), CONTEXT_CHARS),
                        }
                    })
                    .collect();
                Some(Backlink {
                    path: path.clone(),
                    title: parsed.title.clone(),
                    lines,
                })
            })
            .collect())
    }

    pub fn likely_related(&self, raw: &str) -> AppResult<Vec<Suggestion>> {
        let path = self.rel(raw)?;
        let mut cache = GraphCache::default();
        self.scan(&mut cache);
        let notes: Vec<Entry> = entries(self, &cache.files)
            .into_iter()
            .filter(|note| !is_index(note.path))
            .collect();
        let at = notes
            .iter()
            .position(|note| note.path == path)
            .ok_or_else(|| AppError::msg(format!("{path} is not in the memory vault")))?;
        let pairs = linked(&cache.files).pairs;
        Ok(related(&notes, &linked_indexes(&notes, &pairs))
            .into_iter()
            .filter(|pair| pair.a == at || pair.b == at)
            .take(RELATED_CAP)
            .map(|pair| {
                let other = &notes[if pair.a == at { pair.b } else { pair.a }];
                Suggestion {
                    path: other.path.to_string(),
                    label: other.label.to_string(),
                    reason: pair.reason,
                }
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::super::vault::{ProjectRef, Scope};
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path().join("vault"));
        (dir, vault)
    }

    fn write(vault: &Vault, path: &str, text: &str) {
        let file = vault.root().join(format!("{path}.md"));
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    fn graph(vault: &Vault) -> Arc<VaultGraph> {
        vault.graph(&mut GraphCache::default())
    }

    fn lines(graph: &VaultGraph, kind: LineKind) -> Vec<(&str, &str)> {
        graph
            .lines
            .iter()
            .filter(|line| line.kind == kind)
            .map(|line| (line.from.as_str(), line.to.as_str()))
            .collect()
    }

    #[test]
    fn notes_links_and_missing_notes_make_the_graph() {
        let (_dir, vault) = vault();
        let project = ProjectRef::from_path("App", "/p/app").unwrap();
        let added = vault
            .add(
                &Scope::Project(project),
                None,
                "Use pnpm",
                "pnpm only",
                "See [[me/taste]].",
                "2026-12-01",
            )
            .unwrap();
        write(
            &vault,
            "me/taste",
            "---\ntags: [style, \"#Prose\"]\nby: user\n---\n# Taste\n\n[[2026-12-01-use-pnpm]] and [[gone]], [[Gone]].\n",
        );
        let graph = graph(&vault);
        let note = graph
            .notes
            .iter()
            .find(|note| note.path == added.path)
            .unwrap();
        assert_eq!(
            (note.label.as_str(), note.folder.as_str()),
            ("pnpm only", "app")
        );
        assert!(note.updated_at > 0 && !note.is_yours && !note.is_index);
        let taste = graph
            .notes
            .iter()
            .find(|note| note.path == "me/taste")
            .unwrap();
        assert_eq!(taste.tags, ["style", "prose"]);
        assert!(taste.is_yours);
        assert!(
            graph
                .notes
                .iter()
                .any(|note| note.path == "app/notes/index" && note.is_index)
        );
        let links = lines(&graph, LineKind::Link);
        assert_eq!(
            links
                .iter()
                .filter(|(from, to)| { ordered(from, to) == ordered(&added.path, "me/taste") })
                .count(),
            1
        );
        assert_eq!(graph.missing, ["gone"]);
        assert!(links.contains(&("me/taste", "gone")));
        let wire = serde_json::to_value(&*graph).unwrap();
        assert!(wire["notes"][0]["updatedAt"].is_number());
        assert_eq!(wire["lines"][0]["kind"], "link");
        assert!(wire["lines"][0].get("reason").is_none());
    }

    #[test]
    fn tags_are_read_in_every_front_matter_form() {
        for front in [
            "tags: [a, 'b c']",
            "tags:\n  - a\n  - \"b c\"",
            "tags:\n- a\n- b c\ndate: 2026-12-01",
            "tag: a, #b c",
        ] {
            assert_eq!(
                front_tags(&format!("---\n{front}\n---\n# X\n")),
                ["a", "b c"],
                "{front}"
            );
        }
        assert_eq!(front_tags("---\ntags: a b\n---\n"), ["a", "b"]);
        assert!(front_tags("# No front matter\ntags: a\n").is_empty());
    }

    // Enough unrelated notes that a tag or word on two of them is rare.
    fn filler(vault: &Vault) {
        for n in 0..30 {
            write(
                vault,
                &format!("notes/filler-{n}"),
                &format!("---\ntags: [common]\n---\n# Zzz{n}\n\nPlain.\n"),
            );
        }
    }

    #[test]
    fn a_rare_tag_a_named_title_or_shared_words_relate_two_notes() {
        let (_dir, vault) = vault();
        filler(&vault);
        write(
            &vault,
            "app/notes/a",
            "---\ntags: [release, common]\n---\n# Signing\n",
        );
        write(
            &vault,
            "site/notes/b",
            "---\ntags: [release, common]\n---\n# Deploys\n",
        );
        write(&vault, "app/notes/c", "# Quota windows\n");
        write(
            &vault,
            "app/notes/d",
            "# Retries\n\nThe quota  windows, reset at noon.\n",
        );
        write(&vault, "app/notes/e", "# Terminal font rendering\n");
        write(&vault, "app/notes/f", "# Blurry rendering of terminals\n");
        write(&vault, "site/notes/g", "# Font of a terminal\n");
        write(&vault, "app/notes/h", "# Tides\n\n[[harbor/notes/x]]\n");
        write(&vault, "harbor/overview", "# Harbor\n");
        let graph = graph(&vault);
        let reason = |a: &str, b: &str| {
            graph
                .lines
                .iter()
                .find(|line| ordered(&line.from, &line.to) == ordered(a, b))
                .and_then(|line| line.reason.clone())
        };
        assert_eq!(
            reason("app/notes/a", "site/notes/b"),
            Some(Reason::Tags {
                tags: vec!["release".into()]
            })
        );
        assert_eq!(
            reason("app/notes/c", "app/notes/d"),
            Some(Reason::Mention {
                by: "app/notes/d".into()
            })
        );
        assert_eq!(
            reason("app/notes/e", "app/notes/f"),
            Some(Reason::Words {
                words: vec!["rendering".into(), "terminal".into()]
            })
        );
        assert_eq!(reason("app/notes/e", "site/notes/g"), None);
        assert_eq!(reason("app/notes/h", "harbor/overview"), None);
        assert!(
            !graph
                .lines
                .iter()
                .any(|line| line.from.contains("filler") && line.to.contains("filler"))
        );
    }

    #[test]
    fn linked_notes_are_not_also_related_and_index_files_never_are() {
        let (_dir, vault) = vault();
        filler(&vault);
        write(&vault, "me/a", "---\ntags: [rare]\n---\n# A\n\n[[b]]\n");
        write(&vault, "me/b", "---\ntags: [rare]\n---\n# B\n");
        write(&vault, "me/index", "---\ntags: [rare]\n---\n# Me\n");
        let graph = graph(&vault);
        assert_eq!(lines(&graph, LineKind::Link), [("me/a", "me/b")]);
        assert!(lines(&graph, LineKind::Related).is_empty());
    }

    #[test]
    fn a_note_has_at_most_four_related_notes() {
        let (_dir, vault) = vault();
        for n in 0..80 {
            let tag = if n < 10 { "hub" } else { "common" };
            write(
                &vault,
                &format!("notes/{n}"),
                &format!("---\ntags: [{tag}]\n---\n# Zzz{n}\n"),
            );
        }
        let graph = graph(&vault);
        let related = lines(&graph, LineKind::Related);
        assert!(!related.is_empty());
        for n in 0..10 {
            let path = format!("notes/{n}");
            let count = related
                .iter()
                .filter(|(from, to)| *from == path || *to == path)
                .count();
            assert!((1..=RELATED_CAP).contains(&count), "{path}: {count}");
        }
    }

    #[test]
    fn only_changed_files_are_read_again() {
        let (_dir, vault) = vault();
        write(&vault, "me/a", "# A\n\n[[b]]\n");
        write(&vault, "me/b", "# B\n");
        let mut cache = GraphCache::default();
        let first = vault.graph(&mut cache);
        let kept = cache.files["me/b"].clone();
        assert!(Arc::ptr_eq(&first, &vault.graph(&mut cache)));
        write(&vault, "me/a", "# A, longer\n");
        let second = vault.graph(&mut cache);
        assert!(lines(&second, LineKind::Link).is_empty());
        assert!(Arc::ptr_eq(&kept, &cache.files["me/b"]));
        std::fs::remove_file(vault.root().join("me/b.md")).unwrap();
        assert_eq!(vault.graph(&mut cache).notes.len(), 1);
        write(&vault, "me/big", &"x".repeat(FILE_CAP as usize + 1));
        assert_eq!(vault.graph(&mut cache).notes.len(), 1);
        let (_other_dir, other) = self::vault();
        assert!(other.graph(&mut cache).notes.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_not_followed() {
        let (dir, vault) = vault();
        let outside = dir.path().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.md"), "# Secret\n").unwrap();
        write(
            &vault,
            "me/a",
            "# A\n\n[[secret]] [s](link/secret.md) [o](../../outside/secret.md)\n",
        );
        std::os::unix::fs::symlink(&outside, vault.root().join("me/link")).unwrap();
        std::os::unix::fs::symlink(outside.join("secret.md"), vault.root().join("me/s.md"))
            .unwrap();
        let graph = graph(&vault);
        assert_eq!(graph.notes.len(), 1);
        assert_eq!(graph.missing, ["me/link/secret", "secret"]);
        assert_eq!(
            vault.resolve(&mut GraphCache::default(), "me/a", "link/secret.md", false),
            None
        );
    }

    #[test]
    fn backlinks_carry_the_line_around_each_link() {
        let (_dir, vault) = vault();
        write(&vault, "me/a", "# A\n");
        write(&vault, "me/index", "- [[me/a]]: A\n");
        write(
            &vault,
            "notes/b",
            "# B\n\n- Before [[me/a|the note]] after.\nMore\n`[[me/a]]`\n[here](../me/a.md)\n",
        );
        let links = vault.backlinks(&mut GraphCache::default(), "me/a").unwrap();
        assert_eq!(links.len(), 1);
        assert_eq!(
            (links[0].path.as_str(), links[0].title.as_str()),
            ("notes/b", "B")
        );
        assert_eq!(
            links[0].lines,
            [
                Mentioned {
                    before: "Before ".into(),
                    text: "the note".into(),
                    after: " after.".into()
                },
                Mentioned {
                    before: String::new(),
                    text: "here".into(),
                    after: String::new()
                }
            ]
        );
        assert!(vault.backlinks(&mut GraphCache::default(), "../x").is_err());
    }

    #[test]
    fn a_link_opens_the_note_it_names() {
        let (_dir, vault) = vault();
        write(&vault, "app/overview", "# App\n");
        write(&vault, "app/notes/x", "# X\n");
        let resolve = |target: &str, wiki: bool| {
            vault.resolve(&mut GraphCache::default(), "app/notes/x", target, wiki)
        };
        assert_eq!(
            resolve("overview#Part", true).as_deref(),
            Some("app/overview")
        );
        assert_eq!(
            resolve("../overview.md#part", false).as_deref(),
            Some("app/overview")
        );
        assert_eq!(resolve("nope", true), None);
    }

    #[test]
    fn suggestions_name_related_notes_that_are_not_linked_yet() {
        let (_dir, vault) = vault();
        filler(&vault);
        write(&vault, "me/a", "---\ntags: [release]\n---\n# A\n\n[[c]]\n");
        write(&vault, "me/b", "---\ntags: [release]\n---\n# Bee\n");
        write(&vault, "me/c", "---\ntags: [release]\n---\n# Cee\n");
        let found = vault.likely_related("me/a").unwrap();
        assert_eq!(
            found.iter().map(Suggestion::line).collect::<Vec<_>>(),
            ["- [[me/b]]: Bee (both tagged release)"]
        );
        assert!(vault.likely_related("me/nope").is_err());
    }
}
