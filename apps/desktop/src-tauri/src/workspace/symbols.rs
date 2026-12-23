use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::SystemTime;

use ignore::{WalkBuilder, WalkState};
use regex::Regex;
use serde::Serialize;
use tauri::State;

use crate::error::{AppError, AppResult, blocking};
use crate::workspace::edits::{OpenText, text_map};
use crate::workspace::fs::is_hidden;
use crate::workspace::pattern::utf16_len;
use crate::workspace::text::read_text;

const MAX_FILE_BYTES: u64 = 1024 * 1024;
const MAX_LINE_BYTES: usize = 1_000;
const MAX_HITS: usize = 200;
const MAX_ROOTS: usize = 3;

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SymbolKind {
    Class,
    Interface,
    Enum,
    Type,
    Module,
    Function,
    Method,
    Variable,
    // Only a place that holds others: a Rust `impl` block.
    Implementation,
}

use SymbolKind::{
    Class, Enum, Function, Implementation, Interface, Method, Module, Type, Variable,
};

// Lines count from 1, columns are UTF-16 code units from 0.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Symbol {
    pub name: String,
    pub kind: SymbolKind,
    pub line: usize,
    pub column: usize,
    pub length: usize,
    pub end_line: usize,
    pub depth: usize,
    pub container: Option<String>,
}

#[derive(Clone, Copy)]
struct Comments {
    line: &'static [&'static str],
    blocks: &'static [(&'static str, &'static str)],
    has_templates: bool,
    has_char_quotes: bool,
}

const SLASHES: Comments = Comments {
    line: &["//"],
    blocks: &[("/*", "*/")],
    has_templates: false,
    has_char_quotes: true,
};
const HASHES: Comments = Comments {
    line: &["#"],
    blocks: &[],
    has_templates: false,
    has_char_quotes: true,
};

struct Rule {
    kind: SymbolKind,
    // Names declared inside something else are its own business: a local variable.
    is_top_only: bool,
    pattern: Regex,
}

struct Language {
    comments: Comments,
    rules: Vec<Rule>,
}

type Source = (SymbolKind, bool, &'static str);

fn language(comments: Comments, sources: &[Source]) -> Language {
    let rules = sources
        .iter()
        .filter_map(|(kind, is_top_only, source)| {
            Some(Rule {
                kind: *kind,
                is_top_only: *is_top_only,
                pattern: Regex::new(source).ok()?,
            })
        })
        .collect();
    Language { comments, rules }
}

macro_rules! script {
    ($rest:literal) => {
        concat!(
            r"^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?",
            $rest
        )
    };
}

const SCRIPT: &[Source] = &[
    (Class, false, script!(r"class\s+(?P<n>[\w$]+)")),
    (Interface, false, script!(r"interface\s+(?P<n>[\w$]+)")),
    (Enum, false, script!(r"(?:const\s+)?enum\s+(?P<n>[\w$]+)")),
    (Type, false, script!(r"type\s+(?P<n>[\w$]+)\s*[=<]")),
    (
        Module,
        false,
        script!(r"(?:namespace|module)\s+(?P<n>[\w$.]+)\s*\{"),
    ),
    (
        Function,
        false,
        script!(r"(?:async\s+)?function\s*\*?\s*(?P<n>[\w$]+)"),
    ),
    (
        Function,
        false,
        r"^\s*(?:export\s+)?(?:const|let|var)\s+(?P<n>[\w$]+)\s*(?::.*?)?=\s*(?:async\s*)?(?:function\b|[\w$]+\s*=>|(?:<[^>]*>?)?\(.*=>|(?:<.*>)?\($|<$|\([^)]*$)",
    ),
    (
        Variable,
        true,
        r"^(?:export\s+)?(?:declare\s+)?(?:const|let|var)\s+(?P<n>[\w$]+)",
    ),
    (
        Method,
        false,
        r"^\s+(?:(?:public|private|protected|static|async|get|set|override|abstract)\s+)*\*?(?P<n>#?[\w$]+)\s*(?:<[^>]*>)?\([^()]*(?:\([^()]*\)[^()]*)*\)\s*(?::[^=]+)?\{\s*$",
    ),
    (
        Method,
        false,
        r"^\s+(?:(?:public|private|protected|static|override|abstract)\s+)+(?:async\s+)?(?P<n>#?[\w$]+)\s*(?:<[^>]*>)?\(",
    ),
];

const PYTHON: &[Source] = &[
    (Class, false, r"^\s*class\s+(?P<n>\w+)"),
    (Function, false, r"^\s*(?:async\s+)?def\s+(?P<n>\w+)"),
    (Variable, true, r"^(?P<n>[A-Za-z_]\w*)\s*(?::[^=]+)?=[^=]"),
];

macro_rules! rust {
    ($rest:literal) => {
        concat!(r"^\s*(?:pub(?:\([^)]*\))?\s+)?", $rest)
    };
}

const RUST: &[Source] = &[
    (
        Function,
        false,
        rust!(
            r"(?:default\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?(?:extern\s+)?fn\s+(?P<n>\w+)"
        ),
    ),
    (Class, false, rust!(r"(?:struct|union)\s+(?P<n>\w+)")),
    (Enum, false, rust!(r"enum\s+(?P<n>\w+)")),
    (
        Interface,
        false,
        rust!(r"(?:unsafe\s+)?(?:auto\s+)?trait\s+(?P<n>\w+)"),
    ),
    (Type, false, rust!(r"type\s+(?P<n>\w+)")),
    (Module, false, rust!(r"mod\s+(?P<n>\w+)")),
    (
        Variable,
        false,
        rust!(r"(?:const|static)\s+(?:mut\s+)?(?P<n>\w+)\s*:"),
    ),
    (Function, false, r"^\s*macro_rules!\s*(?P<n>\w+)"),
    (
        Implementation,
        false,
        r"^\s*(?:unsafe\s+)?impl\b(?:\s*<.*?>)?\s+(?:.*\bfor\s+)?&?(?P<n>[\w:]+)",
    ),
];

const GO: &[Source] = &[
    (
        Method,
        false,
        r"^func\s+\(\s*(?:\w+\s+)?\*?(?P<c>\w+)[^)]*\)\s*(?P<n>\w+)",
    ),
    (Function, false, r"^func\s+(?P<n>\w+)"),
    (Class, false, r"^type\s+(?P<n>\w+)(?:\[.*\])?\s+struct\b"),
    (
        Interface,
        false,
        r"^type\s+(?P<n>\w+)(?:\[.*\])?\s+interface\b",
    ),
    (Type, false, r"^type\s+(?P<n>\w+)"),
    (Variable, true, r"^(?:const|var)\s+(?P<n>\w+)"),
];

macro_rules! typed {
    ($rest:literal) => {
        concat!(
            r"^\s*(?:@[\w.]+(?:\([^)]*\))?\s+)*(?:(?:public|private|protected|internal|fileprivate|static|final|abstract|sealed|open|data|partial|override|readonly|async|virtual|unsafe|inline|suspend|operator|infix|tailrec|external|companion|inner|value|annotation|case|implicit|synchronized|native|mutating|nonmutating|indirect|convenience|required|base|mixin)\s+)*",
            $rest
        )
    };
}

const TYPED: &[Source] = &[
    (Enum, false, typed!(r"enum\s+(?:class\s+)?(?P<n>\w+)")),
    (
        Function,
        false,
        typed!(r"(?:class\s+)?(?:fun|func|def)\s+(?:<[^>]*>\s*)?(?:[\w<>?]+\.)*(?P<n>\w+)"),
    ),
    (
        Class,
        false,
        typed!(r"(?:class|record|object|struct|actor|extension|mixin)\s+(?P<n>\w+)"),
    ),
    (
        Interface,
        false,
        typed!(r"@?(?:interface|trait|protocol)\s+(?P<n>\w+)"),
    ),
    (Type, false, typed!(r"(?:typealias|typedef)\s+(?P<n>\w+)")),
    (Module, false, r"^\s*namespace\s+(?P<n>[\w.]+)"),
    (
        Method,
        false,
        typed!(r"(?:[\w.$?]+(?:<.*>)?(?:\[\])*\??\s+)+(?P<n>\w+)\s*\([^;=]*$"),
    ),
];

const C: &[Source] = &[
    (
        Class,
        false,
        r"^\s*(?:template\s*<.*>\s*)?(?:typedef\s+)?(?:class|struct|union)\s+(?P<n>\w+)\s*(?:final\s*)?(?::[^;]*)?(?:\{.*)?$",
    ),
    (
        Enum,
        false,
        r"^\s*(?:typedef\s+)?enum\s+(?:class\s+|struct\s+)?(?P<n>\w+)",
    ),
    (
        Module,
        false,
        r"^\s*(?:inline\s+)?namespace\s+(?P<n>[\w:]+)",
    ),
    (Variable, false, r"^\s*#\s*define\s+(?P<n>\w+)"),
    (
        Method,
        true,
        r"^(?:[\w:*&<>,\[\]]+\s+)*[*&]*(?:\w+::)*(?P<c>\w+)::(?P<n>~?\w+)\s*\([^;]*$",
    ),
    (
        Function,
        true,
        r"^(?:[\w:*&<>,\[\]]+\s+)+[*&]*(?P<n>\w+)\s*\([^;]*$",
    ),
];

const PHP: &[Source] = &[
    (
        Class,
        false,
        r"^\s*(?:(?:abstract|final|readonly)\s+)*class\s+(?P<n>\w+)",
    ),
    (Interface, false, r"^\s*(?:interface|trait)\s+(?P<n>\w+)"),
    (Enum, false, r"^\s*enum\s+(?P<n>\w+)"),
    (
        Function,
        false,
        r"^\s*(?:(?:abstract|final|public|private|protected|static)\s+)*function\s+&?(?P<n>\w+)",
    ),
];

const RUBY: &[Source] = &[
    (Class, false, r"^\s*class\s+(?:\w+::)*(?P<n>[A-Z]\w*)"),
    (Module, false, r"^\s*module\s+(?:\w+::)*(?P<n>[A-Z]\w*)"),
    (Function, false, r"^\s*def\s+(?:self\.)?(?P<n>\w+[?!=]?)"),
];

const ELIXIR: &[Source] = &[
    (Module, false, r"^\s*def(?:module|protocol)\s+(?P<n>[\w.]+)"),
    (
        Function,
        false,
        r"^\s*def(?:p|macro|macrop|guard)?\s+(?P<n>\w+[?!]?)",
    ),
];

const LUA: &[Source] = &[(
    Function,
    false,
    r"^\s*(?:local\s+)?function\s+(?P<n>[\w.:]+)",
)];

const SHELL: &[Source] = &[
    (Function, false, r"^\s*function\s+(?P<n>[\w:-]+)"),
    (Function, false, r"^\s*(?P<n>[\w:-]+)\s*\(\s*\)"),
];

const ZIG: &[Source] = &[
    (
        Class,
        false,
        r"^\s*(?:pub\s+)?const\s+(?P<n>\w+)\s*=\s*(?:extern\s+|packed\s+)?(?:struct|enum|union)\b",
    ),
    (
        Function,
        false,
        r"^\s*(?:(?:pub|export|inline|extern)\s+)*fn\s+(?P<n>\w+)",
    ),
];

const SCHEMA: &[Source] = &[
    (
        Class,
        false,
        r"^\s*(?:extend\s+)?(?:message|type|input|model|service|union)\s+(?P<n>\w+)",
    ),
    (Enum, false, r"^\s*enum\s+(?P<n>\w+)"),
    (Interface, false, r"^\s*interface\s+(?P<n>\w+)"),
    (Method, false, r"^\s*rpc\s+(?P<n>\w+)"),
];

const SQL: &[Source] = &[
    (
        Class,
        false,
        r"(?i)^\s*create\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+)?(?:materialized\s+)?(?:table|view)\s+(?:if\s+not\s+exists\s+)?(?:\w+\.)?(?P<n>\w+)",
    ),
    (
        Function,
        false,
        r"(?i)^\s*create\s+(?:or\s+replace\s+)?(?:function|procedure|trigger)\s+(?:\w+\.)?(?P<n>\w+)",
    ),
];

static LANGUAGES: LazyLock<HashMap<&'static str, Arc<Language>>> = LazyLock::new(|| {
    let script = Comments {
        has_templates: true,
        ..SLASHES
    };
    let quoted = Comments {
        blocks: &[("\"\"\"", "\"\"\""), ("'''", "'''")],
        ..HASHES
    };
    let rust = Comments {
        has_char_quotes: false,
        ..SLASHES
    };
    let php = Comments {
        line: &["//", "#"],
        ..SLASHES
    };
    let lua = Comments {
        line: &["--"],
        blocks: &[("--[[", "]]"), ("[[", "]]")],
        ..HASHES
    };
    let sql = Comments {
        line: &["--"],
        blocks: &[("/*", "*/")],
        ..HASHES
    };
    let schema = Comments {
        line: &["//", "#"],
        blocks: &[("/*", "*/"), ("\"\"\"", "\"\"\"")],
        ..HASHES
    };
    let families: [(&[&str], Comments, &[Source]); 14] = [
        (
            &[
                "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "vue", "svelte", "astro",
            ],
            script,
            SCRIPT,
        ),
        (&["py", "pyi"], quoted, PYTHON),
        (&["rs"], rust, RUST),
        (
            &["go"],
            Comments {
                has_templates: false,
                ..SLASHES
            },
            GO,
        ),
        (
            &[
                "java", "kt", "kts", "cs", "scala", "sc", "dart", "swift", "groovy", "gradle",
            ],
            SLASHES,
            TYPED,
        ),
        (
            &[
                "c", "h", "cc", "cpp", "cxx", "hh", "hpp", "hxx", "m", "mm", "ino",
            ],
            SLASHES,
            C,
        ),
        (&["php"], php, PHP),
        (&["rb", "rake", "gemspec"], HASHES, RUBY),
        (&["ex", "exs"], quoted, ELIXIR),
        (&["lua"], lua, LUA),
        (&["sh", "bash", "zsh", "bats"], HASHES, SHELL),
        (&["zig"], SLASHES, ZIG),
        (&["proto", "graphql", "gql", "prisma"], schema, SCHEMA),
        (&["sql"], sql, SQL),
    ];
    let mut languages = HashMap::new();
    for (extensions, comments, sources) in families {
        let shared = Arc::new(language(comments, sources));
        for extension in extensions {
            languages.insert(*extension, Arc::clone(&shared));
        }
    }
    languages
});

fn language_of(path: &Path) -> Option<&'static Arc<Language>> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    LANGUAGES.get(extension.as_str())
}

// Words that stand where a declared name could: `else if (…) {` reads like a method called `if`.
const KEYWORDS: [&str; 24] = [
    "if", "for", "while", "switch", "catch", "function", "return", "with", "do", "else", "try",
    "new", "throw", "await", "using", "lock", "foreach", "when", "match", "loop", "defined",
    "sizeof", "elseif", "in",
];
const STATEMENTS: [&str; 10] = [
    "return ", "new ", "throw ", "else", "await ", "case ", "yield ", "go ", "defer ", "in ",
];

enum Mode {
    Until(&'static str),
    Template,
    // Code inside `${…}`, with the brackets open in it.
    Expression(usize),
}

// Comments and strings become blanks of the same length, so what is left can be read line by line.
struct Mask {
    comments: Comments,
    modes: Vec<Mode>,
    text: String,
}

impl Mask {
    fn blank(&mut self, bytes: usize) {
        self.text.extend(std::iter::repeat_n(' ', bytes));
    }

    fn is_regex_start(&self) -> bool {
        self.comments.has_templates
            && self
                .text
                .trim_end()
                .chars()
                .next_back()
                .is_none_or(|last| "(,=:[!&|?{};+".contains(last))
    }

    fn quoted_len(rest: &str, quote: char) -> usize {
        let mut chars = rest.char_indices().skip(1);
        while let Some((at, letter)) = chars.next() {
            if letter == '\\' {
                chars.next();
            } else if letter == quote {
                return at + letter.len_utf8();
            }
        }
        rest.len()
    }

    fn step(&mut self, rest: &str) -> usize {
        let Some(first) = rest.chars().next() else {
            return 0;
        };
        match self.modes.last_mut() {
            Some(Mode::Until(end)) => {
                let end = *end;
                let len = rest.find(end).map_or(rest.len(), |at| {
                    self.modes.pop();
                    at + end.len()
                });
                self.blank(len);
                return len;
            }
            Some(Mode::Template) => {
                let len = if rest.starts_with("${") {
                    self.modes.push(Mode::Expression(0));
                    2
                } else if first == '`' {
                    self.modes.pop();
                    1
                } else if first == '\\' {
                    1 + rest[1..].chars().next().map_or(0, char::len_utf8)
                } else {
                    first.len_utf8()
                };
                self.blank(len);
                return len;
            }
            Some(Mode::Expression(depth)) => match first {
                '{' => *depth += 1,
                '}' if *depth == 0 => {
                    self.modes.pop();
                    self.blank(1);
                    return 1;
                }
                '}' => *depth -= 1,
                _ => {}
            },
            None => {}
        }
        for (start, end) in self.comments.blocks {
            if rest.starts_with(start) {
                self.modes.push(Mode::Until(end));
                self.blank(start.len());
                return start.len();
            }
        }
        if self.comments.line.iter().any(|mark| rest.starts_with(mark)) {
            self.blank(rest.len());
            return rest.len();
        }
        if first == '`' && self.comments.has_templates {
            self.modes.push(Mode::Template);
            self.blank(1);
            return 1;
        }
        let is_quote = first == '"' || (first == '\'' && self.comments.has_char_quotes);
        if is_quote || (first == '/' && self.is_regex_start()) {
            let len = Self::quoted_len(rest, first);
            self.blank(len);
            return len;
        }
        self.text.push(first);
        first.len_utf8()
    }

    fn line(&mut self, line: &str) -> &str {
        self.text.clear();
        let mut at = 0;
        while at < line.len() {
            at += self.step(&line[at..]);
        }
        &self.text
    }
}

fn indent_of(line: &str) -> usize {
    line.chars()
        .take_while(|letter| letter.is_whitespace())
        .map(|letter| if letter == '\t' { 4 } else { 1 })
        .sum()
}

struct Hit<'a> {
    kind: SymbolKind,
    name: &'a str,
    at: usize,
    container: Option<&'a str>,
}

fn declared<'a>(language: &Language, line: &'a str, indent: usize) -> Option<Hit<'a>> {
    let trimmed = line.trim_start();
    if STATEMENTS.iter().any(|word| trimmed.starts_with(word)) {
        return None;
    }
    language.rules.iter().find_map(|rule| {
        if rule.is_top_only && indent > 0 {
            return None;
        }
        let captures = rule.pattern.captures(line)?;
        let name = captures.name("n")?;
        if KEYWORDS.contains(&name.as_str()) {
            return None;
        }
        Some(Hit {
            kind: rule.kind,
            name: name.as_str(),
            at: name.start(),
            container: captures.name("c").map(|container| container.as_str()),
        })
    })
}

// A line that carries on with what stands above it at the same indentation: `) -> Result {`, `where`, `{`.
fn continues(trimmed: &str) -> bool {
    trimmed.starts_with(['{', ')', ']', '>', ':', '=', '#', '@']) || trimmed.starts_with("where")
}

fn closes(trimmed: &str) -> bool {
    trimmed.starts_with('}') || trimmed == "end" || trimmed.starts_with("end ")
}

fn scan(language: &Language, text: &str) -> Vec<Symbol> {
    let mut mask = Mask {
        comments: language.comments,
        modes: Vec::new(),
        text: String::new(),
    };
    let mut symbols: Vec<Symbol> = Vec::new();
    let mut open: Vec<(usize, usize)> = Vec::new();
    let mut last_line = 0;
    for (index, raw) in text.split('\n').enumerate() {
        let number = index + 1;
        let raw = raw.strip_suffix('\r').unwrap_or(raw);
        let was_inside = !matches!(mask.modes.last(), None | Some(Mode::Expression(_)));
        let line = mask.line(raw);
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let indent = indent_of(line);
        if !was_inside && !continues(trimmed) {
            while let Some(&(at, own)) = open.last() {
                if own < indent {
                    break;
                }
                let end = if own == indent && closes(trimmed) {
                    number
                } else {
                    last_line
                };
                if let Some(symbol) = symbols.get_mut(at) {
                    symbol.end_line = end.max(symbol.line);
                }
                open.pop();
            }
        }
        last_line = number;
        if was_inside || line.len() > MAX_LINE_BYTES {
            continue;
        }
        let Some(hit) = declared(language, line, indent) else {
            continue;
        };
        let parent = open.last().and_then(|(at, _)| symbols.get(*at));
        let is_member = hit.kind == Function
            && parent.is_some_and(|parent| {
                matches!(parent.kind, Class | Interface | Implementation | Enum)
            });
        let symbol = Symbol {
            kind: if is_member { Method } else { hit.kind },
            line: number,
            column: raw.get(..hit.at).map_or(hit.at, utf16_len),
            length: utf16_len(hit.name),
            end_line: number,
            depth: open.len(),
            container: hit
                .container
                .map(str::to_owned)
                .or_else(|| parent.map(|parent| parent.name.clone())),
            name: hit.name.to_owned(),
        };
        open.push((symbols.len(), indent));
        symbols.push(symbol);
    }
    for (at, _) in open {
        if let Some(symbol) = symbols.get_mut(at) {
            symbol.end_line = last_line.max(symbol.line);
        }
    }
    symbols
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SymbolHit {
    pub path: String,
    #[serde(flatten)]
    pub symbol: Symbol,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SymbolHits {
    pub hits: Vec<SymbolHit>,
    // Every match, also those the list leaves out.
    pub total: usize,
}

struct Indexed {
    modified: Option<SystemTime>,
    size: u64,
    symbols: Vec<Symbol>,
}

#[derive(Default)]
struct Index {
    is_filled: bool,
    files: HashMap<PathBuf, Indexed>,
}

fn is_minified(path: &Path) -> bool {
    path.file_stem()
        .is_some_and(|stem| stem.to_string_lossy().ends_with(".min"))
}

impl Index {
    fn refresh(&mut self, root: &Path) {
        let known = &self.files;
        let found: Mutex<Vec<(PathBuf, Option<Indexed>)>> = Mutex::default();
        WalkBuilder::new(root)
            .hidden(false)
            .require_git(false)
            .filter_entry(|entry| !is_hidden(entry.file_name()))
            .build_parallel()
            .run(|| {
                Box::new(|entry| {
                    let Ok(entry) = entry else {
                        return WalkState::Continue;
                    };
                    let path = entry.path();
                    let Some(language) = language_of(path) else {
                        return WalkState::Continue;
                    };
                    let is_file = entry.file_type().is_some_and(|kind| kind.is_file());
                    let Some(metadata) = is_file.then(|| entry.metadata().ok()).flatten() else {
                        return WalkState::Continue;
                    };
                    if metadata.len() > MAX_FILE_BYTES || is_minified(path) {
                        return WalkState::Continue;
                    }
                    let modified = metadata.modified().ok();
                    let is_same = modified.is_some()
                        && known.get(path).is_some_and(|before| {
                            before.modified == modified && before.size == metadata.len()
                        });
                    let indexed = if is_same {
                        None
                    } else {
                        let Ok(file) = read_text(path, MAX_FILE_BYTES) else {
                            return WalkState::Continue;
                        };
                        Some(Indexed {
                            modified,
                            size: metadata.len(),
                            symbols: scan(language, &file.text),
                        })
                    };
                    if let Ok(mut found) = found.lock() {
                        found.push((path.to_path_buf(), indexed));
                    }
                    WalkState::Continue
                })
            });
        let found = found.into_inner().unwrap_or_default();
        let kept: HashSet<PathBuf> = found.iter().map(|(path, _)| path.clone()).collect();
        self.files.retain(|path, _| kept.contains(path));
        for (path, indexed) in found {
            if let Some(indexed) = indexed {
                self.files.insert(path, indexed);
            }
        }
        self.is_filled = true;
    }

    fn search(&self, root: &Path, query: &Query, texts: &HashMap<String, String>) -> SymbolHits {
        let unsaved: HashMap<&Path, Vec<Symbol>> = texts
            .iter()
            .filter(|(path, _)| Path::new(path).starts_with(root))
            .filter_map(|(path, text)| {
                let path = Path::new(path.as_str());
                Some((path, scan(language_of(path)?, text)))
            })
            .collect();
        let saved = self
            .files
            .iter()
            .filter(|(path, _)| !unsaved.contains_key(path.as_path()))
            .map(|(path, file)| (path.as_path(), &file.symbols));
        let mut found: Vec<(i64, &Path, &Symbol)> = saved
            .chain(unsaved.iter().map(|(path, symbols)| (*path, symbols)))
            .flat_map(|(path, symbols)| {
                symbols
                    .iter()
                    .filter(|symbol| symbol.kind != Implementation)
                    .filter_map(move |symbol| Some((query.score(symbol)?, path, symbol)))
            })
            .collect();
        let total = found.len();
        found.sort_unstable_by(|a, b| {
            b.0.cmp(&a.0)
                .then_with(|| a.1.cmp(b.1))
                .then_with(|| a.2.line.cmp(&b.2.line))
        });
        let hits = found
            .into_iter()
            .take(MAX_HITS)
            .map(|(_, path, symbol)| SymbolHit {
                path: path.to_string_lossy().into_owned(),
                symbol: symbol.clone(),
            })
            .collect();
        SymbolHits { hits, total }
    }
}

struct Query {
    text: String,
    lower: Vec<char>,
    is_exact: bool,
}

fn is_word_start(before: Option<char>, letter: char) -> bool {
    before.is_none_or(|before| {
        !before.is_alphanumeric() || (letter.is_uppercase() && !before.is_uppercase())
    })
}

impl Query {
    fn new(text: &str, is_exact: bool) -> Self {
        Self {
            lower: text
                .chars()
                .filter(|letter| !letter.is_whitespace())
                .flat_map(char::to_lowercase)
                .collect(),
            text: text.trim().to_owned(),
            is_exact,
        }
    }

    // Letters in order, best where they start words or follow each other.
    fn score(&self, symbol: &Symbol) -> Option<i64> {
        let name = symbol.name.as_str();
        if self.is_exact {
            return (name == self.text).then_some(0);
        }
        let mut wanted = self.lower.iter();
        let mut next = wanted.next();
        let mut score = 0;
        let mut run = 0;
        let mut before = None;
        for letter in name.chars() {
            let Some(target) = next else { break };
            if letter.to_lowercase().next() == Some(*target) {
                run += 1;
                score += run * 4 + if is_word_start(before, letter) { 12 } else { 0 };
                next = wanted.next();
            } else {
                run = 0;
            }
            before = Some(letter);
        }
        if next.is_some() {
            return None;
        }
        let length = i64::try_from(name.len()).unwrap_or(i64::MAX);
        let is_whole = name.eq_ignore_ascii_case(&self.text);
        let is_type = matches!(symbol.kind, Class | Interface | Enum | Type | Module);
        let extra = i64::from(is_whole) * 500 + i64::from(is_type) * 6
            - i64::from(symbol.kind == Variable) * 3;
        Some(score + extra - length)
    }
}

// The last projects asked for, newest last.
type Roots = VecDeque<(String, Arc<Mutex<Index>>)>;

#[derive(Default)]
pub struct SymbolIndexes(Mutex<Roots>);

impl SymbolIndexes {
    fn of(&self, root: &str) -> AppResult<Arc<Mutex<Index>>> {
        let mut roots = self.0.lock().map_err(|_| unavailable())?;
        let known = roots.iter().position(|(path, _)| path == root);
        let entry = known
            .and_then(|at| roots.remove(at))
            .unwrap_or_else(|| (root.to_owned(), Arc::default()));
        let index = Arc::clone(&entry.1);
        roots.push_back(entry);
        while roots.len() > MAX_ROOTS {
            roots.pop_front();
        }
        Ok(index)
    }
}

fn unavailable() -> AppError {
    AppError::msg("The list of symbols is unavailable.")
}

#[tauri::command]
pub async fn symbols_search(
    state: State<'_, SymbolIndexes>,
    root: String,
    query: String,
    is_exact: bool,
    // Look at the files on disk again first; without it only the list from before is searched.
    is_fresh: bool,
    texts: Vec<OpenText>,
) -> AppResult<SymbolHits> {
    let index = state.of(&root)?;
    blocking(move || {
        let mut index = index.lock().map_err(|_| unavailable())?;
        let root = Path::new(&root);
        if is_fresh || !index.is_filled {
            index.refresh(root);
        }
        Ok(index.search(root, &Query::new(&query, is_exact), &text_map(texts)))
    })
    .await
}

#[tauri::command]
pub async fn symbols_in_text(path: String, text: String) -> AppResult<Vec<Symbol>> {
    blocking(move || {
        Ok(language_of(Path::new(&path))
            .map(|language| scan(language, &text))
            .unwrap_or_default())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(file: &str, text: &str) -> Vec<String> {
        scan(language_of(Path::new(file)).unwrap(), text)
            .into_iter()
            .map(|symbol| {
                let kind = format!("{:?}", symbol.kind).to_lowercase();
                format!(
                    "{}{kind} {} {}-{}",
                    "  ".repeat(symbol.depth),
                    symbol.name,
                    symbol.line,
                    symbol.end_line
                )
            })
            .collect()
    }

    #[test]
    fn every_pattern_compiles() {
        for sources in [
            SCRIPT, PYTHON, RUST, GO, TYPED, C, PHP, RUBY, ELIXIR, LUA, SHELL, ZIG, SCHEMA, SQL,
        ] {
            assert_eq!(language(SLASHES, sources).rules.len(), sources.len());
        }
    }

    #[test]
    fn typescript() {
        let text = r#"import { x } from 'y'
export const LIMIT = 3
/* class NotThis {} */
const text = `
class NorThis {}
${items.map((item) => { return `}` })}
`
export default class Cart extends Base {
  #items = []
  constructor(private readonly api: Api) {
  }
  async add(item: Item): Promise<void> {
    if (item) {
      this.#items.push(item)
    }
  }
}
export type Price = { value: number }
const handleClick = async (event: MouseEvent) => {
  const local = 1
  describe('x', () => {
  })
}
function* walk<T>(tree: T) {}
const quote = /['"`]/
interface After { a: string }
"#;
        assert_eq!(
            names("a.tsx", text),
            [
                "variable LIMIT 2-2",
                "variable text 4-6",
                "class Cart 8-17",
                "  method constructor 10-11",
                "  method add 12-16",
                "type Price 18-18",
                "function handleClick 19-23",
                "function walk 24-24",
                "variable quote 25-25",
                "interface After 26-26",
            ]
        );
    }

    #[test]
    fn rust_and_python() {
        let rust = "pub(crate) struct Cart<'a> {\n    name: &'a str,\n}\n\nimpl<'a> Cart<'a> {\n    pub async fn add(\n        &self,\n    ) -> bool {\n        true\n    }\n}\n\n#[cfg(test)]\nmod tests {}\n";
        assert_eq!(
            names("a.rs", rust),
            [
                "class Cart 1-3",
                "implementation Cart 5-11",
                "  method add 6-10",
                "module tests 14-14",
            ]
        );
        let python = "LIMIT = 3\nclass Cart:\n    \"\"\"def no(): pass\n    \"\"\"\n    def add(self):\n        def inner():\n            pass\n\nasync def main(): pass\n";
        assert_eq!(
            names("a.py", python),
            [
                "variable LIMIT 1-1",
                "class Cart 2-7",
                "  method add 5-7",
                "    function inner 6-7",
                "function main 9-9",
            ]
        );
    }

    #[test]
    fn other_languages() {
        assert_eq!(
            names(
                "a.go",
                "type Cart struct {\n}\nfunc (c *Cart) Add(x int) error {\n\treturn fmt.Errorf(\"x\")\n}\nfunc main() {}\n"
            ),
            ["class Cart 1-2", "method Add 3-5", "function main 6-6"]
        );
        assert_eq!(
            names(
                "A.java",
                "public class A {\n  private final int n = 1;\n  public List<String> names(int a) {\n    if (a > 1) {\n      return go(a, new B() {\n      });\n    } else if (a < 1) {\n    }\n  }\n}\n"
            ),
            ["class A 1-10", "  method names 3-9"]
        );
        assert_eq!(
            names(
                "a.swift",
                "final class A {\n  class func make() -> A {\n  }\n}\nenum B { case c }\n"
            ),
            ["class A 1-4", "  method make 2-3", "enum B 5-5"]
        );
        assert_eq!(
            names(
                "a.cpp",
                "namespace shop {\n}\nint Cart::add(int a)\n{\n  add(1);\n}\nstatic int main(void) {\n}\nint later(void);\n"
            ),
            ["module shop 1-2", "method add 3-6", "function main 7-8"]
        );
        assert_eq!(
            names(
                "a.rb",
                "module Shop\n  class Cart\n    def add?(x)\n    end\n  end\nend\n"
            ),
            ["module Shop 1-6", "  class Cart 2-5", "    method add? 3-4"]
        );
    }

    #[test]
    fn columns_are_utf16() {
        let found = scan(
            language_of(Path::new("a.ts")).unwrap(),
            "/* 😀 */ function ab() {}",
        );
        assert_eq!((found[0].column, found[0].length), (18, 2));
    }

    #[test]
    fn best_matches_come_first() {
        let symbol = |name: &str, kind| Symbol {
            name: name.into(),
            kind,
            line: 1,
            column: 0,
            length: 0,
            end_line: 1,
            depth: 0,
            container: None,
        };
        let rank = |query: &str, names: &[&'static str]| {
            let query = Query::new(query, false);
            let mut scored: Vec<_> = names
                .iter()
                .filter_map(|name| Some((query.score(&symbol(name, Function))?, *name)))
                .collect();
            scored.sort_unstable_by(|a, b| b.cmp(a));
            scored.into_iter().map(|(_, name)| name).collect::<Vec<_>>()
        };
        assert_eq!(
            rank(
                "cart",
                &["discard", "addToCart", "cart", "CartList", "chart"]
            ),
            ["cart", "CartList", "addToCart", "chart"]
        );
        assert_eq!(rank("gUN", &["getUserName", "gun"]), ["gun", "getUserName"]);
        assert!(
            Query::new("add", true)
                .score(&symbol("Add", Function))
                .is_none()
        );
    }

    #[test]
    fn the_index_follows_the_disk_and_unsaved_text() {
        let dir = std::env::temp_dir().join(format!("mood-symbols-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("dist")).unwrap();
        std::fs::write(dir.join(".gitignore"), "dist\n").unwrap();
        std::fs::write(dir.join("a.ts"), "function first() {}\n").unwrap();
        std::fs::write(dir.join("dist/b.ts"), "function built() {}\n").unwrap();
        let mut index = Index::default();
        let all = |index: &Index, texts: &HashMap<String, String>| {
            index
                .search(&dir, &Query::new("", false), texts)
                .hits
                .into_iter()
                .map(|hit| hit.symbol.name)
                .collect::<Vec<_>>()
        };
        index.refresh(&dir);
        assert_eq!(all(&index, &HashMap::new()), ["first"]);
        std::fs::write(dir.join("a.ts"), "function second() {}\n").unwrap();
        std::fs::write(dir.join("c.ts"), "function third() {}\n").unwrap();
        index.refresh(&dir);
        assert_eq!(all(&index, &HashMap::new()), ["third", "second"]);
        let typed = HashMap::from([(
            dir.join("a.ts").to_string_lossy().into_owned(),
            "function typed() {}".to_owned(),
        )]);
        assert_eq!(all(&index, &typed), ["typed", "third"]);
        std::fs::remove_file(dir.join("c.ts")).unwrap();
        index.refresh(&dir);
        assert_eq!(all(&index, &HashMap::new()), ["second"]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
