use std::collections::HashSet;
use std::io::Read;
use std::sync::LazyLock;

use regex::Regex;
use serde::Deserialize;
use unicode_normalization::UnicodeNormalization;

static ENGLISH: LazyLock<HashSet<String>> = LazyLock::new(|| {
    let packed = include_bytes!("../../resources/voice/english-words.txt.gz");
    let mut text = String::new();
    if let Err(error) = flate2::read::GzDecoder::new(&packed[..]).read_to_string(&mut text) {
        eprintln!("Could not read the English word list: {error}");
    }
    text.lines().map(str::to_owned).collect()
});

// "codec", "repo" and other words of the trade that the English list does not have.
static DEVELOPER: LazyLock<HashSet<String>> = LazyLock::new(|| {
    include_str!("../../resources/voice/developer-words.txt")
        .lines()
        .flat_map(forms)
        .collect()
});

fn forms(word: &str) -> Vec<String> {
    let mut stems = vec![word.to_owned()];
    if let Some(stem) = word.strip_suffix(['e', 'y']) {
        stems.extend([stem.to_owned(), format!("{stem}i")]);
    }
    if let Some(last) = word.chars().last() {
        stems.push(format!("{word}{last}"));
    }
    std::iter::once(word.to_owned())
        .chain(
            stems
                .iter()
                .flat_map(|stem| ["s", "es", "ed", "ing"].map(|ending| format!("{stem}{ending}"))),
        )
        .collect()
}

fn is_ordinary(word: &str) -> bool {
    is_english(word) || DEVELOPER.contains(&word.to_lowercase())
}

fn is_english(word: &str) -> bool {
    let lower = word.to_lowercase();
    if ENGLISH.contains(&lower) {
        return true;
    }
    let mut letters = lower.chars();
    letters.next().is_some_and(|first| {
        ENGLISH.contains(&format!("{}{}", first.to_uppercase(), letters.as_str()))
    })
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Term {
    pub term: String,
    pub sounds_like: Vec<String>,
}

#[derive(Clone, Debug, PartialEq)]
struct Token {
    lead: String,
    core: String,
    trail: String,
}

impl Token {
    fn parse(word: &str) -> Self {
        let start = word.find(char::is_alphanumeric).unwrap_or(word.len());
        let end = word
            .rfind(char::is_alphanumeric)
            .and_then(|at| Some(at + word[at..].chars().next()?.len_utf8()))
            .unwrap_or(start);
        Self {
            lead: word[..start].to_owned(),
            core: word[start..end].to_owned(),
            trail: word[end..].to_owned(),
        }
    }

    fn ends_sentence(&self) -> bool {
        self.trail.contains(['.', '!', '?'])
    }

    // Paths, addresses and names with an @ are left as they are.
    fn is_code(&self) -> bool {
        self.lead.contains(['@', '/', '\\', '#', '`'])
            || self.core.contains(['@', '/', '\\', '_', ':', '`'])
    }
}

fn parse(text: &str) -> Vec<Token> {
    text.split_whitespace().map(Token::parse).collect()
}

fn write(tokens: &[Token]) -> String {
    tokens
        .iter()
        .map(|token| format!("{}{}{}", token.lead, token.core, token.trail))
        .collect::<Vec<_>>()
        .join(" ")
}

fn capitalised(word: &str) -> String {
    let mut letters = word.chars();
    letters
        .next()
        .map(|first| first.to_uppercase().chain(letters).collect())
        .unwrap_or_default()
}

fn regex(pattern: &str) -> Option<Regex> {
    Regex::new(&format!("(?i)^(?:{pattern})$")).ok()
}

// "um" is a word in German ("um drei Uhr") and Portuguese, so only English text loses it.
static ENGLISH_FILLERS: LazyLock<Option<Regex>> =
    LazyLock::new(|| regex("u+m+|u+h+m*|e+r+m+|h+m+"));
static GERMAN_FILLERS: LazyLock<Option<Regex>> =
    LazyLock::new(|| regex("ä+h*m+|ä+h+|ö+h*m+|ö+h+|u+h+m+|h+m+"));
static OTHER_FILLERS: LazyLock<Option<Regex>> = LazyLock::new(|| regex("u+h+m+|ä+h+m+|h+m+"));

// Words that nobody doubles on purpose. "it it", "in in" and "ist ist" are often right:
// "When I ran it it failed", "Log in in a new tab", "Was wichtig ist ist das Datum".
const ENGLISH_STUTTERS: &[&str] = &["i", "a", "an", "the", "and", "we", "my"];
const GERMAN_STUTTERS: &[&str] = &["ich", "wir", "eine"];
const PRONOUNS: &[&str] = &["i", "we", "ich", "wir"];

fn is_filler(token: &Token, language: Option<&str>) -> bool {
    let fillers = match language {
        Some("en") => &*ENGLISH_FILLERS,
        Some("de") => &*GERMAN_FILLERS,
        _ => &*OTHER_FILLERS,
    };
    let is_acronym = token.core.len() > 1 && token.core.chars().all(char::is_uppercase);
    !is_acronym
        && fillers
            .as_ref()
            .is_some_and(|fillers| fillers.is_match(&token.core))
}

fn is_stutter(out: &[Token], token: &Token, language: Option<&str>) -> bool {
    let stutters = match language {
        Some("en") => ENGLISH_STUTTERS,
        Some("de") => GERMAN_STUTTERS,
        _ => return false,
    };
    let Some((before, earlier)) = out.split_last() else {
        return false;
    };
    let word = token.core.to_lowercase();
    if !stutters.contains(&word.as_str()) || !token.lead.is_empty() {
        return false;
    }
    let starts_sentence = earlier.last().is_none_or(Token::ends_sentence);
    // "Vitamin A a day" and "with option A, a button appears".
    let is_same =
        before.core == token.core || (starts_sentence && before.core.to_lowercase() == token.core);
    match before.trail.as_str() {
        "" => is_same,
        // "So do I, I think" is meant.
        "," => {
            let starts_clause = earlier.last().is_none_or(|word| !word.trail.is_empty());
            is_same && (starts_clause || !PRONOUNS.contains(&word.as_str()))
        }
        _ => false,
    }
}

pub fn without_fillers(text: &str, language: Option<&str>) -> String {
    let mut out: Vec<Token> = Vec::new();
    let mut starts_sentence = false;
    for mut token in parse(text) {
        if is_filler(&token, language) {
            let is_first = token.core.starts_with(char::is_uppercase);
            starts_sentence |= is_first;
            if let Some(before) = out.last_mut()
                && !before.ends_sentence()
            {
                let comma = before.trail.trim_end_matches([',', '-', '–', '—']).len();
                before.trail.truncate(comma);
                // "um..." is a pause, not the end of the sentence.
                if token.ends_sentence() && !token.trail.contains("..") {
                    before.trail.push_str(&token.trail);
                }
            }
            continue;
        }
        if std::mem::take(&mut starts_sentence) && token.core.chars().all(char::is_lowercase) {
            token.core = capitalised(&token.core);
        }
        if is_stutter(&out, &token, language)
            && let Some(before) = out.last_mut()
        {
            before.trail = token.trail;
            continue;
        }
        out.push(token);
    }
    write(&out)
}

fn letters(text: &str) -> String {
    text.chars()
        .filter(|letter| letter.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

// Spellings that sound the same in English get the same key: "tauri", "tori" and "torey" are "tori".
fn sound(word: &str) -> String {
    const GROUPS: &[(&str, &str)] = &[
        ("tch", "C"),
        ("sch", "sk"),
        ("chr", "kr"),
        ("ch", "C"),
        ("sh", "S"),
        ("ph", "f"),
        ("ck", "k"),
        ("qu", "kw"),
        ("dg", "j"),
        ("ce", "se"),
        ("ci", "si"),
        ("cy", "si"),
        ("th", "t"),
        ("au", "o"),
        ("aw", "o"),
        ("oa", "o"),
        ("ou", "o"),
        ("ow", "o"),
        ("oo", "u"),
        ("ue", "u"),
        ("ew", "u"),
        ("ee", "i"),
        ("ea", "i"),
        ("ie", "i"),
        ("ey", "i"),
        ("ai", "e"),
        ("ay", "e"),
        ("ei", "e"),
    ];
    let plain: String = word
        .nfd()
        .filter(char::is_ascii_alphanumeric)
        .collect::<String>()
        .to_ascii_lowercase();
    let mut key = String::new();
    let mut rest = plain.as_str();
    while let Some(first) = rest.chars().next() {
        let is_start = rest.len() == plain.len();
        let after = rest[1..].chars().next();
        let is_vowel = |letter: char| "aeiouy".contains(letter);
        let (taken, heard) = if is_start && (rest.starts_with("kn") || rest.starts_with("wr")) {
            (1, "")
        } else if rest.len() >= 2
            && ["er", "ir", "ur"].contains(&&rest[..2])
            && !rest[2..].starts_with(is_vowel)
        {
            (2, "a")
        } else if let Some((group, heard)) =
            GROUPS.iter().find(|(group, _)| rest.starts_with(group))
        {
            (group.len(), *heard)
        } else {
            match first {
                'e' if rest.len() == 1 && plain.len() > 3 => (1, ""),
                'd' if rest.len() == 1 => (1, "t"),
                'h' if !is_start => (1, ""),
                'c' | 'q' => (1, "k"),
                'x' => (1, "ks"),
                'z' => (1, "s"),
                'y' if !(is_start && after.is_some_and(is_vowel)) => (1, "i"),
                _ => (1, &rest[..1]),
            }
        };
        for letter in heard.chars() {
            if !key.ends_with(letter) {
                key.push(letter);
            }
        }
        rest = &rest[taken..];
    }
    key
}

fn sounds_alike(heard: &str, wanted: &str) -> bool {
    if heard == wanted {
        return true;
    }
    if heard.len() != wanted.len() || wanted.len() < 8 {
        return false;
    }
    let mut different = heard.chars().zip(wanted.chars()).filter(|(a, b)| a != b);
    let is_vowel = |letter: char| "aeiou".contains(letter);
    different
        .next()
        .is_none_or(|(a, b)| is_vowel(a) && is_vowel(b))
        && different.next().is_none()
}

struct Entry {
    term: String,
    // "React" and "Go" are also ordinary words, so only "sounds like" words turn into them.
    is_ordinary: bool,
    is_project: bool,
    own: String,
    heard_as: Vec<String>,
    sounds: Vec<String>,
}

const SHORTEST_BY_SOUND: usize = 4;
const LONGEST_RUN: usize = 6;
const LONGEST_PROMPT: usize = 600;

impl Entry {
    fn new(term: &str, sounds_like: &[String]) -> Option<Self> {
        let term: String = term
            .chars()
            .filter(|letter| !letter.is_control())
            .collect::<String>()
            .trim()
            .to_owned();
        let own = letters(&term);
        if own.is_empty() {
            return None;
        }
        let heard_as: Vec<String> = sounds_like
            .iter()
            .map(|words| letters(words))
            .filter(|words| !words.is_empty())
            .collect();
        let sounds = std::iter::once(&own)
            .chain(&heard_as)
            .filter(|word| word.len() >= SHORTEST_BY_SOUND)
            .filter(|word| word.chars().all(char::is_alphabetic))
            .map(|word| sound(word))
            .collect();
        let rest_is_lowercase = !term.chars().skip(1).any(char::is_uppercase);
        Some(Self {
            is_ordinary: rest_is_lowercase && is_english(&term),
            is_project: false,
            own,
            heard_as,
            sounds,
            term,
        })
    }

    // A project called "web" or "landing-page" must not change what somebody says about one.
    fn project(name: &str) -> Option<Self> {
        let entry = Self::new(name, &[])?;
        let is_special = entry.own.len() >= SHORTEST_BY_SOUND
            && name_parts(&entry.term)
                .iter()
                .any(|part| part.len() > 1 && !is_ordinary(part));
        is_special.then_some(Self {
            is_ordinary: false,
            is_project: true,
            ..entry
        })
    }
}

fn name_parts(name: &str) -> Vec<String> {
    let mut parts = vec![String::new()];
    let mut was_lowercase = false;
    for letter in name.chars() {
        if !letter.is_alphabetic() || (was_lowercase && letter.is_uppercase()) {
            parts.push(String::new());
        }
        if letter.is_alphabetic()
            && let Some(part) = parts.last_mut()
        {
            part.push(letter);
        }
        was_lowercase = letter.is_lowercase();
    }
    parts
}

#[derive(Default)]
pub struct Dictionary {
    entries: Vec<Entry>,
}

impl Dictionary {
    pub fn new(terms: &[Term], projects: &[String]) -> Self {
        let mut entries: Vec<Entry> = Vec::new();
        let own = terms
            .iter()
            .filter_map(|term| Entry::new(&term.term, &term.sounds_like));
        let projects = projects.iter().filter_map(|name| Entry::project(name));
        for entry in own.chain(projects) {
            if !entries.iter().any(|known| known.own == entry.own) {
                entries.push(entry);
            }
        }
        Self { entries }
    }

    // What Whisper reads before it listens. Its own limit is 224 tokens.
    pub fn prompt(&self) -> Option<String> {
        let mut words = String::new();
        for entry in &self.entries {
            if words.len() + entry.term.len() > LONGEST_PROMPT {
                break;
            }
            if !words.is_empty() {
                words.push_str(", ");
            }
            words.push_str(&entry.term);
        }
        (!words.is_empty()).then(|| format!("Glossary: {words}."))
    }

    pub fn correct(&self, text: &str, language: Option<&str>) -> String {
        if self.entries.is_empty() {
            return text.to_owned();
        }
        let tokens = parse(text);
        let has_english_sounds = match language {
            Some(code) => code == "en",
            None => {
                let known = tokens
                    .iter()
                    .filter(|token| is_ordinary(&token.core))
                    .count();
                known * 2 >= tokens.len()
            }
        };
        let mut out = Vec::with_capacity(tokens.len());
        let mut at = 0;
        while at < tokens.len() {
            let runs = (1..=LONGEST_RUN.min(tokens.len() - at)).rev();
            let found = runs.clone().find_map(|len| {
                let run = Run::new(&tokens[at..at + len])?;
                Some((len, self.written_as(&run)?.replace(&run)))
            });
            let found = found.or_else(|| {
                if !has_english_sounds {
                    return None;
                }
                runs.clone().find_map(|len| {
                    let run = Run::new(&tokens[at..at + len])?;
                    Some((len, self.sounding_like(&run)?.replace(&run)))
                })
            });
            match found {
                Some((len, token)) => {
                    out.push(token);
                    at += len;
                }
                None => {
                    out.push(tokens[at].clone());
                    at += 1;
                }
            }
        }
        write(&out)
    }

    fn written_as(&self, run: &Run) -> Option<&Entry> {
        // "My todo app" is not the project "todoapp".
        let is_plain_speech =
            run.tokens.len() > 1 && run.tokens.iter().all(|token| is_ordinary(&token.core));
        self.entries.iter().find(|entry| {
            entry.heard_as.contains(&run.letters)
                || (entry.own == run.letters
                    && !entry.is_ordinary
                    && !(entry.is_project && is_plain_speech))
        })
    }

    fn sounding_like(&self, run: &Run) -> Option<&Entry> {
        let is_candidate = run.letters.len() >= SHORTEST_BY_SOUND
            && run.letters.chars().all(char::is_alphabetic)
            && run.tokens.iter().any(|token| !is_ordinary(&token.core))
            && run.tokens.iter().all(|token| {
                let shape: Vec<char> = token.core.chars().collect();
                shape.len() > 1 && !shape[1..].iter().any(|letter| letter.is_uppercase())
            })
            && !self.entries.iter().any(|entry| entry.own == run.letters);
        if !is_candidate {
            return None;
        }
        let heard = sound(&run.letters);
        self.entries.iter().find(|entry| {
            entry.sounds.iter().any(|wanted| {
                if run.tokens.len() == 1 {
                    sounds_alike(&heard, wanted)
                } else {
                    heard == *wanted
                }
            })
        })
    }
}

struct Run<'a> {
    tokens: &'a [Token],
    letters: String,
    // The end of "Tauri's", put back after the change.
    ending: &'a str,
}

impl<'a> Run<'a> {
    fn new(tokens: &'a [Token]) -> Option<Self> {
        let (last, others) = tokens.split_last()?;
        let is_joined = others.iter().all(|token| token.trail.is_empty())
            && tokens.iter().skip(1).all(|token| token.lead.is_empty());
        if !is_joined
            || tokens
                .iter()
                .any(|token| token.core.is_empty() || token.is_code())
        {
            return None;
        }
        let ending = ["'s", "’s"]
            .iter()
            .find(|ending| last.core.ends_with(**ending))
            .map_or("", |ending| &last.core[last.core.len() - ending.len()..]);
        let words: String = tokens.iter().map(|token| token.core.as_str()).collect();
        Some(Self {
            tokens,
            letters: letters(&words[..words.len() - ending.len()]),
            ending,
        })
    }
}

impl Entry {
    fn replace(&self, run: &Run) -> Token {
        Token {
            lead: run
                .tokens
                .first()
                .map(|token| token.lead.clone())
                .unwrap_or_default(),
            core: format!("{}{}", self.term, run.ending),
            trail: run
                .tokens
                .last()
                .map(|token| token.trail.clone())
                .unwrap_or_default(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn term(term: &str, sounds_like: &[&str]) -> Term {
        Term {
            term: term.to_owned(),
            sounds_like: sounds_like.iter().map(|&word| word.to_owned()).collect(),
        }
    }

    fn code_terms() -> Dictionary {
        Dictionary::new(
            &[
                term("Tauri", &[]),
                term("useEffect", &[]),
                term("TypeScript", &[]),
                term("Zustand", &["zoo stand"]),
                term("Supabase", &[]),
                term("Kubernetes", &[]),
                term("Vite", &[]),
                term("React", &[]),
                term("Rust", &[]),
                term("Go", &[]),
                term("pnpm", &["p n p m"]),
                term("Next.js", &[]),
                term("Claude Code", &["cloud code"]),
            ],
            &["mood-code".to_owned(), "web".to_owned(), "Ardia".to_owned()],
        )
    }

    fn assert_corrects(dictionary: &Dictionary, cases: &[(&str, &str)]) {
        for (heard, wanted) in cases {
            assert_eq!(dictionary.correct(heard, Some("en")), *wanted);
        }
    }

    #[test]
    fn a_sounds_like_word_becomes_the_term() {
        let dictionary = Dictionary::new(&[term("Tauri", &["tory"])], &[]);
        assert_corrects(
            &dictionary,
            &[
                ("Open the tory config.", "Open the Tauri config."),
                (
                    "Is Tory's config, (tory), right?",
                    "Is Tauri's config, (Tauri), right?",
                ),
                (
                    "That is a story about history.",
                    "That is a story about history.",
                ),
            ],
        );
        let phrase = Dictionary::new(&[term("Tauri config", &["tory config"])], &[]);
        assert_corrects(
            &phrase,
            &[
                ("Open the tory config.", "Open the Tauri config."),
                (
                    "The Tory party has a config.",
                    "The Tory party has a config.",
                ),
            ],
        );
    }

    #[test]
    fn without_a_sounds_like_word_an_ordinary_word_stays() {
        let dictionary = Dictionary::new(&[term("Tauri", &[])], &[]);
        assert_corrects(
            &dictionary,
            &[
                ("The Tory party has a story.", "The Tory party has a story."),
                ("Open the torey config.", "Open the Tauri config."),
            ],
        );
    }

    #[test]
    fn code_terms_get_their_casing_and_joining_back() {
        assert_corrects(
            &code_terms(),
            &[
                ("Put it in a use effect.", "Put it in a useEffect."),
                ("Use Effect runs twice.", "useEffect runs twice."),
                (
                    "Rewrite it in type script, please.",
                    "Rewrite it in TypeScript, please.",
                ),
                ("The Typescript build fails.", "The TypeScript build fails."),
                ("Next JS and next.js", "Next.js and Next.js"),
                ("Run P N P M install", "Run pnpm install"),
                ("Ardias and Ardia's window", "Ardias and Ardia's window"),
                ("the ardia window", "the Ardia window"),
                ("Ask cloud code", "Ask Claude Code"),
                ("A Zoo stand store", "A Zustand store"),
            ],
        );
    }

    #[test]
    fn words_the_model_made_up_are_corrected_by_sound() {
        assert_corrects(
            &code_terms(),
            &[
                ("Store it in superbase.", "Store it in Supabase."),
                ("Superbase is down.", "Supabase is down."),
                ("Deploy to cubernetes.", "Deploy to Kubernetes."),
                ("Deploy to kubernetis.", "Deploy to Kubernetes."),
                ("The veet server", "The Vite server"),
                ("A zustant store", "A Zustand store"),
            ],
        );
    }

    #[test]
    fn a_name_the_model_wrote_with_a_capital_is_corrected_and_a_known_name_stays() {
        let dictionary = Dictionary::new(&[term("Supabase", &[]), term("Borys", &[])], &[]);
        assert_corrects(
            &dictionary,
            &[
                ("Store it in Superbase.", "Store it in Supabase."),
                ("Ask Boris, then Superbase.", "Ask Boris, then Supabase."),
            ],
        );
    }

    #[test]
    fn project_names_made_of_ordinary_words_do_not_change_speech() {
        let projects = [
            "landing-page",
            "my-app",
            "todo-app",
            "todoapp",
            "web-app",
            "next-app",
            "code-review",
            "test-project",
            "designSystem",
            "DesignSystem",
            "new_project",
            "Notes App",
            "front-end",
            "open-source",
            "data-base",
            "mood-code",
            "api-v2",
        ]
        .map(str::to_owned);
        let dictionary = Dictionary::new(&[], &projects);
        for text in [
            "Update the landing page and open my app.",
            "Start a code review of the design system.",
            "The todo app and the web app are open source.",
            "Make a new project with a data base and a front end.",
            "Test project, next app, notes app, mood code.",
        ] {
            assert_eq!(dictionary.correct(text, Some("en")), text);
        }
        assert_eq!(dictionary.prompt().unwrap(), "Glossary: todoapp.");
        let special = Dictionary::new(&[], &["ardia-app".to_owned()]);
        assert_eq!(
            special.correct("Open Ardia app.", Some("en")),
            "Open ardia-app."
        );
    }

    #[test]
    fn a_term_that_is_an_ordinary_word_does_not_change_speech() {
        let same = [
            "How do users react to the web when they go there?",
            "There is rust on the vita of the feet of the tower.",
            "We use the effect of the next jazz band.",
            "I use effects, and after use, effect follows.",
            "The cloud, code and all, is down.",
        ];
        for text in same {
            assert_eq!(code_terms().correct(text, Some("en")), text);
        }
    }

    #[test]
    fn no_ordinary_english_word_is_taken_for_a_term() {
        let dictionaries = [
            code_terms(),
            Dictionary::new(
                &[
                    "Codex", "Redis", "Vitest", "Expo", "Lexi", "Zod", "Reggie", "Repoe",
                ]
                .map(|word| term(word, &[])),
                &[],
            ),
        ];
        let changed: Vec<_> = ENGLISH
            .iter()
            .chain(DEVELOPER.iter())
            .filter(|word| {
                dictionaries
                    .iter()
                    .any(|dictionary| dictionary.correct(word, Some("en")) != **word)
            })
            .collect();
        // "typescript" is also an old word for a typed page.
        assert_eq!(changed, ["typescript"]);
    }

    #[test]
    fn words_of_the_trade_stay() {
        let dictionary = Dictionary::new(&[term("Codex", &[]), term("Repoe", &[])], &[]);
        for text in [
            "These codecs and codec, repos and the repo.",
            "Refactoring the regexes while tokenizing.",
        ] {
            assert_eq!(dictionary.correct(text, Some("en")), text);
        }
        let own = Dictionary::new(&[term("webhook", &[])], &[]);
        assert_eq!(own.correct("Add a web hook.", Some("en")), "Add a webhook.");
        assert!(is_ordinary("Refactored") && is_ordinary("debouncing"));
    }

    #[test]
    fn german_text_only_changes_by_spelling() {
        let dictionary = code_terms();
        for text in [
            "Die Torie ist teuer.",
            "Er bezahlt die Miete mit Vit und Witz.",
        ] {
            assert_eq!(dictionary.correct(text, Some("de")), text);
            assert_eq!(dictionary.correct(text, None), text);
        }
        assert_eq!(
            dictionary.correct("Schreib das in Typescript.", Some("de")),
            "Schreib das in TypeScript."
        );
    }

    #[test]
    fn paths_and_addresses_stay() {
        for text in ["Open src/tauri/typescript.", "Mail me@typescript."] {
            assert_eq!(code_terms().correct(text, Some("en")), text);
        }
    }

    #[test]
    fn the_prompt_lists_the_terms_and_has_a_limit() {
        assert_eq!(Dictionary::default().prompt(), None);
        let dictionary = Dictionary::new(
            &[term("Tauri\0", &[]), term(" ", &[])],
            &["ardia-app".into()],
        );
        assert_eq!(dictionary.prompt().unwrap(), "Glossary: Tauri, ardia-app.");
        let many: Vec<Term> = (0..500).map(|n| term(&format!("term{n}"), &[])).collect();
        assert!(Dictionary::new(&many, &[]).prompt().unwrap().len() < 700);
    }

    #[test]
    fn english_fillers_and_stutters_go() {
        for (heard, wanted) in [
            ("Um, I think so.", "I think so."),
            ("So, um, open the file.", "So open the file."),
            ("I, uh, want the the button.", "I want the button."),
            ("Uh the button is hmm broken, uhm.", "The button is broken."),
            ("I, I want this.", "I want this."),
            ("Hmm. That is odd.", "That is odd."),
            ("Open it, erm... now", "Open it now"),
            ("Um.", ""),
            ("The the the end", "The end"),
        ] {
            assert_eq!(without_fillers(heard, Some("en")), wanted);
        }
    }

    #[test]
    fn meant_words_stay() {
        for text in [
            "I know that that is what he had had.",
            "No, no, wait, wait.",
            "Say one one two two.",
            "It is very very big. Big problems.",
            "Uh-huh, the drum hums and errs.",
            "The UM department, plan B b.",
            "Say 5 5 5.",
            "It has a long long int and a dot dot slash.",
            "Bora Bora, Walla Walla and Duran Duran.",
            "Log in in a new tab.",
            "When I ran it it failed.",
            "What it is is a bug, and I gave her her key.",
            "Which one do do blocks use?",
            "Vitamin A a day. With option A, a button appears.",
            "So do I, I think.",
        ] {
            assert_eq!(without_fillers(text, Some("en")), text);
        }
        for text in [
            "Was wichtig ist ist das Datum.",
            "Mach das Licht zu, zu hell.",
        ] {
            assert_eq!(without_fillers(text, Some("de")), text);
        }
    }

    #[test]
    fn other_languages_keep_doubled_words() {
        for (text, language) in [
            ("Nous nous levons et vous vous souvenez.", Some("fr")),
            ("Nous nous levons et vous vous souvenez.", None),
            ("Yavaş yavaş gel.", Some("tr")),
            ("A a a, i i.", Some("pl")),
        ] {
            assert_eq!(without_fillers(text, language), text);
        }
    }

    #[test]
    fn german_fillers_go_and_um_stays() {
        for (heard, wanted) in [
            ("Ähm, ich komme um drei.", "Ich komme um drei."),
            ("Das ist, äh, die die Frage.", "Das ist die die Frage."),
            ("Öffne öhm die Datei.", "Öffne die Datei."),
            ("Hm, ich ich weiß.", "Ich weiß."),
        ] {
            assert_eq!(without_fillers(heard, Some("de")), wanted);
        }
        assert_eq!(without_fillers("É um carro.", Some("pt")), "É um carro.");
        assert_eq!(without_fillers("Es geht um.", None), "Es geht um.");
    }
}
