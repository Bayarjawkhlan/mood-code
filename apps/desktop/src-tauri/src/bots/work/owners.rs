use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::Read;
use std::path::Path;
use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::changes::FILE_MAX_BYTES;
use super::object::Format;
use super::rules::is_code;
use crate::memory::{holds_key, is_no_value, named_values};

const FILES_MAX: usize = 500;
// Beyond this only the whole file is known.
const TEXT_MAX_BYTES: usize = 1024 * 1024;
const PARTS_MAX: usize = 50_000;
const DEPTH_MAX: usize = 16;
// Longer ones are kept in pieces, so that a part of one is found too.
const PIECE: usize = 64;
const VALUE_MIN: usize = 6;
const PLAIN_VALUE_MIN: usize = 12;
const LINE_MIN: usize = 24;
const FILE_MIN: usize = 8;
const BASE: u64 = 0x0100_0000_01b3;
const OTHERS_FILES: [&str; 5] = [".git", "node_modules", "target", "vendor", "venv"];

// One piece of a private file. The hash proves a find; `quick` is one that can be moved along a text byte by byte.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
struct Part {
    size: usize,
    quick: u64,
    hash: String,
}

// The owner's ignored files, such as `.env`, known by hashes of what is special in them. An agent can give such a file
// another name or write its values into another file, and no list of ignored files notices.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct Owners {
    // Each file as a whole, by the name Git would give its content.
    files: BTreeSet<String>,
    parts: BTreeSet<Part>,
}

struct SameSize<'a> {
    size: usize,
    by_quick: HashMap<u64, Vec<&'a Part>>,
    // One bit for each hash, as almost no place in a text has one of them.
    maybe: Vec<u64>,
}

fn bit(quick: u64) -> (usize, u64) {
    let at = (quick.wrapping_mul(0x9e37_79b9_7f4a_7c15) >> 46) as usize;
    (at / 64, 1 << (at % 64))
}

// Ready to look through many files.
pub struct Known<'a> {
    owners: &'a Owners,
    format: Format,
    sizes: Vec<SameSize<'a>>,
}

macro_rules! pattern {
    ($name:ident, $text:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| {
            #[allow(clippy::expect_used)]
            Regex::new($text).expect("a fixed pattern")
        });
    };
}

pattern!(
    SETTING,
    r#"^\s*(?:export\s+|set\s+|-\s+)?["']?([A-Za-z_][\w.-]*)["']?\s*(?:=|:(?:\s|$))\s*(.*)$"#
);
pattern!(
    SECRET_NAME,
    r"(?i)pass|pwd|secret|token|key|auth|cred|private|dsn|salt|cookie|session|signing|webhook"
);
// Tools put the values of these into what they build for everybody.
pattern!(
    PUBLIC_NAME,
    r"^(?:NEXT_PUBLIC|VITE|EXPO_PUBLIC|REACT_APP|NUXT_PUBLIC|GATSBY|PUBLIC)_"
);
pattern!(PASSWORD_IN_ADDRESS, r"://[^\s/:@]*:([^\s@]+)@");
pattern!(NETRC, r"\bpassword\s+(\S+)");
pattern!(
    EVERYDAY,
    r"(?i)^(?:[a-z+]*:?/?/?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]).*|https?://[^\s?@#]*|[a-z./@_-]*[:@]?v?\d+(?:\.\d+)+[\w.-]*|change-me)$"
);

fn hash_of(bytes: &[u8]) -> String {
    Sha256::digest(bytes)[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn quick(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0, |hash: u64, byte| {
        hash.wrapping_mul(BASE).wrapping_add(u64::from(*byte) + 1)
    })
}

fn is_special(value: &str, is_named: bool) -> bool {
    if is_no_value(value) {
        return false;
    }
    if is_named {
        return value.len() >= VALUE_MIN && !EVERYDAY.is_match(value) || holds_key(value);
    }
    let has = |kind: fn(char) -> bool| value.chars().any(kind);
    value.len() >= PLAIN_VALUE_MIN
        && has(|char| char.is_ascii_digit())
        && has(char::is_alphabetic)
        && !value.contains(' ')
        && !EVERYDAY.is_match(value)
}

// Without the quotes, or without a note behind it.
fn bare(value: &str) -> &str {
    let value = value.trim();
    let quote = value
        .chars()
        .next()
        .filter(|char| matches!(char, '"' | '\'' | '`'));
    match quote {
        Some(quote) => {
            let rest = &value[1..];
            rest.rfind(quote).map_or(rest, |end| &rest[..end])
        }
        None => {
            let end = value.find(" #").unwrap_or(value.len());
            value[..end].trim_end_matches([',', ';', ' '])
        }
    }
}

impl Owners {
    fn add(&mut self, bytes: &[u8]) {
        // The end of a long one counts with what stands before it, or a short rest would match anything.
        let pieces = bytes.chunks(PIECE).enumerate().map(|(at, piece)| {
            if at > 0 && piece.len() < PIECE {
                &bytes[bytes.len() - PIECE..]
            } else {
                piece
            }
        });
        for piece in pieces {
            if self.parts.len() < PARTS_MAX {
                self.parts.insert(Part {
                    size: piece.len(),
                    quick: quick(piece),
                    hash: hash_of(piece),
                });
            }
        }
    }

    fn add_named(&mut self, line: &str, is_code: bool) {
        for found in PASSWORD_IN_ADDRESS.captures_iter(line) {
            if is_special(&found[1], true) {
                self.add(found[1].as_bytes());
            }
        }
        for named in named_values(line) {
            if (named.is_quoted || !is_code) && is_special(named.value, true) {
                self.add(named.value.as_bytes());
            }
        }
        let parts = line.split(|char: char| char.is_whitespace() || "\"'`,;()=".contains(char));
        for part in parts.filter(|part| holds_key(part)) {
            self.add(part.as_bytes());
        }
    }

    fn add_line(&mut self, line: &str) {
        let line = line.trim();
        if line.is_empty() || line.starts_with(['#', ';']) {
            return;
        }
        if let Some(found) = SETTING.captures(line) {
            let (name, value) = (&found[1], bare(&found[2]));
            let is_public = PUBLIC_NAME.is_match(name) && !holds_key(value);
            if !is_public && is_special(value, SECRET_NAME.is_match(name)) {
                self.add(value.as_bytes());
            }
            if name.len() < LINE_MIN || !value.is_empty() {
                return;
            }
        }
        if line.len() >= LINE_MIN {
            self.add(line.as_bytes());
        }
    }

    pub fn add_file(&mut self, name: &str, bytes: &[u8], format: Format) {
        if bytes.len() >= FILE_MIN {
            self.files.insert(format.id(bytes));
        }
        let bytes = &bytes[..bytes.len().min(TEXT_MAX_BYTES)];
        let is_wide = bytes.starts_with(&[0xff, 0xfe]) || bytes.starts_with(&[0xfe, 0xff]);
        if bytes.contains(&0) && !is_wide {
            for piece in bytes.as_chunks::<PIECE>().0 {
                if piece.iter().collect::<BTreeSet<_>>().len() > PIECE / 4 {
                    self.add(piece);
                }
            }
            return;
        }
        let (text, _, _) = encoding_rs::UTF_8.decode(bytes);
        let whole = text.trim();
        // One value and nothing else, as in a file for a Docker secret.
        if !whole.contains('\n') && !SETTING.is_match(whole) && is_special(whole, true) {
            self.add(whole.as_bytes());
        }
        let is_code = is_code(name);
        for line in text.lines() {
            self.add_named(line, is_code);
            // Lines of a program look like lines of any other.
            if !is_code {
                self.add_line(line);
            }
            if name.ends_with("netrc")
                && let Some(found) = NETRC.captures(line)
            {
                self.add(found[1].as_bytes());
            }
        }
    }

    pub fn join(&mut self, more: Self) {
        self.files.extend(more.files);
        self.parts.extend(more.parts);
    }

    // A sample of the settings is for everybody, and so are the values in it.
    pub fn forget(&mut self, sample: &[u8]) {
        let known: BTreeSet<Part> = {
            let known = self.known(Format::Sha1);
            known.all_in(sample).into_iter().cloned().collect()
        };
        self.parts.retain(|part| !known.contains(part));
    }

    pub fn forget_files<'a>(&mut self, published: impl Iterator<Item = &'a str>) {
        for id in published {
            self.files.remove(id);
        }
    }

    pub fn known(&self, format: Format) -> Known<'_> {
        let mut sizes: BTreeMap<usize, Vec<&Part>> = BTreeMap::new();
        for part in &self.parts {
            sizes.entry(part.size).or_default().push(part);
        }
        let sizes = sizes.into_iter().map(|(size, parts)| {
            let mut same = SameSize {
                size,
                by_quick: HashMap::new(),
                maybe: vec![0; 4096],
            };
            for part in parts {
                let (at, mask) = bit(part.quick);
                same.maybe[at] |= mask;
                same.by_quick.entry(part.quick).or_default().push(part);
            }
            same
        });
        Known {
            owners: self,
            format,
            sizes: sizes.collect(),
        }
    }

    // `paths` are in the owner's own folder, which no agent had a say in, so links are followed here.
    pub fn read(root: &Path, paths: &[String], format: Format) -> Self {
        let mut found = Self::default();
        let mut left = FILES_MAX;
        for path in paths {
            found.add_all(&root.join(path), format, DEPTH_MAX, &mut left);
        }
        found
    }

    fn add_all(&mut self, path: &Path, format: Format, depth: usize, left: &mut usize) {
        let Ok(metadata) = std::fs::metadata(path) else {
            return;
        };
        if metadata.is_dir() && depth > 0 {
            for entry in std::fs::read_dir(path).into_iter().flatten().flatten() {
                let name = entry.file_name();
                if !OTHERS_FILES.iter().any(|others| name == *others) {
                    self.add_all(&entry.path(), format, depth - 1, left);
                }
            }
        }
        if !metadata.is_file() || *left == 0 {
            return;
        }
        *left -= 1;
        let mut bytes = Vec::new();
        let name = path.file_name().unwrap_or_default().to_string_lossy();
        let read = std::fs::File::open(path)
            .and_then(|file| file.take(FILE_MAX_BYTES + 1).read_to_end(&mut bytes));
        if read.is_ok() {
            self.add_file(&name, &bytes, format);
        }
    }
}

impl Known<'_> {
    fn found_in(&self, bytes: &[u8]) -> BTreeSet<&Part> {
        let mut found = BTreeSet::new();
        for same in &self.sizes {
            let size = same.size;
            if bytes.len() < size {
                continue;
            }
            let first = (1..size).fold(1_u64, |power, _| power.wrapping_mul(BASE));
            let mut hash = quick(&bytes[..size]);
            for at in 0..=bytes.len() - size {
                if at > 0 {
                    let gone = (u64::from(bytes[at - 1]) + 1).wrapping_mul(first);
                    let next = u64::from(bytes[at + size - 1]) + 1;
                    hash = hash
                        .wrapping_sub(gone)
                        .wrapping_mul(BASE)
                        .wrapping_add(next);
                }
                let (place, mask) = bit(hash);
                if same.maybe[place] & mask == 0 {
                    continue;
                }
                if let Some(parts) = same.by_quick.get(&hash) {
                    let proof = hash_of(&bytes[at..at + size]);
                    found.extend(parts.iter().filter(|part| part.hash == proof));
                }
            }
        }
        found
    }

    fn all_in(&self, bytes: &[u8]) -> BTreeSet<&Part> {
        let mut found = self.found_in(bytes);
        let (text, encoding, _) = encoding_rs::UTF_8.decode(bytes);
        if encoding != encoding_rs::UTF_8 {
            found.extend(self.found_in(text.as_bytes()));
        }
        found
    }

    pub fn are_in(&self, bytes: &[u8]) -> bool {
        let is_whole =
            !self.owners.files.is_empty() && self.owners.files.contains(&self.format.id(bytes));
        is_whole || !self.all_in(bytes).is_empty()
    }

    // What the file held before is no news to anybody.
    pub fn are_new_in(&self, bytes: &[u8], before: &[u8]) -> bool {
        if self.owners.files.contains(&self.format.id(bytes)) {
            return true;
        }
        let known = self.all_in(before);
        self.all_in(bytes).iter().any(|part| !known.contains(part))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FORMAT: Format = Format::Sha1;

    fn env() -> Owners {
        let mut owners = Owners::default();
        let text = "# ask Ana for the staging password of the shop\n\
                    NODE_ENV=production\nPORT=3000\nDEBUG=true\nHOST=http://localhost:3000/app1\n\
                    API_URL=${BASE}/v1/things\nREGION=europe-west\n\
                    export DB_PASSWORD=\"correcthorse\"\nPLAIN=ab12cd34ef56\n\
                    DATABASE_URL=postgres://app:s3cr3t-x@db.acme.dev/shop\nPIN=000000\n";
        owners.add_file(".env", text.as_bytes(), FORMAT);
        owners
    }

    #[test]
    fn a_value_is_found_wherever_it_is_written() {
        for text in [
            "correcthorse",
            "xcorrecthorsex",
            "const a = 'pre-ab12cd34ef56'",
            "url: mysql://app:s3cr3t-x@other",
        ] {
            assert!(env().known(FORMAT).are_in(text.as_bytes()), "{text}");
        }
        let wide: Vec<u8> = std::iter::once(0xfeff)
            .chain("a correcthorse b".encode_utf16())
            .flat_map(u16::to_le_bytes)
            .collect();
        assert!(env().known(FORMAT).are_in(&wide));
        assert!(
            !env()
                .known(FORMAT)
                .are_new_in(b"b correcthorse", b"correcthorse a")
        );
        assert!(
            env()
                .known(FORMAT)
                .are_new_in(b"correcthorse ab12cd34ef56", b"correcthorse a")
        );
    }

    #[test]
    fn what_every_project_says_is_not_special() {
        for text in [
            "NODE_ENV=production PORT=3000 DEBUG=true",
            "http://localhost:3000/app1 or ${BASE}/v1/things in europe-west",
            "DB_PASSWORD=\nDATABASE_URL=postgres://user:password@localhost/app\n000000",
            "# ask Ana for the staging password of the shop",
        ] {
            assert!(!env().known(FORMAT).are_in(text.as_bytes()), "{text}");
        }
    }

    #[test]
    fn a_sample_and_the_projects_own_files_are_no_secret() {
        let mut owners = env();
        owners.forget(b"DB_PASSWORD=correcthorse\n");
        let whole = b"PORT=3000\nHOST=x\n";
        owners.add_file(".env.local", whole, FORMAT);
        assert!(!owners.known(FORMAT).are_in(b"correcthorse"));
        assert!(owners.known(FORMAT).are_in(b"ab12cd34ef56"));
        assert!(owners.known(FORMAT).are_in(whole));
        owners.forget_files([FORMAT.id(whole).as_str()].into_iter());
        assert!(!owners.known(FORMAT).are_in(whole));
    }

    #[test]
    fn names_that_say_what_they_hold_are_read_in_any_kind_of_file() {
        let mut owners = Owners::default();
        for (name, text) in [
            (".npmrc", "//registry.acme.dev/:_authToken=plumtree-one\n"),
            (".netrc", "machine x login y password plumtree-two\n"),
            (
                "config.local.ts",
                "export const token = 'plumtree-three'\nconst secret = readTheSecret()\n",
            ),
            (
                "a.json",
                "{\n  \"dbPassword\": \"plumtree-four\",\n  \"port\": 3000\n}\n",
            ),
            (
                "b.env",
                "NEXT_PUBLIC_API=https://api2.acme.dev/v1\nVITE_ID=plumtree-five-5\nNODE=v20.11.0-alpine\n",
            ),
            ("c.env", "API_KEY=plumtree-six # of the shop\n"),
        ] {
            owners.add_file(name, text.as_bytes(), FORMAT);
        }
        let known = owners.known(FORMAT);
        for word in ["one", "two", "three", "four", "six"] {
            assert!(
                known.are_in(format!("x plumtree-{word} x").as_bytes()),
                "{word}"
            );
        }
        for text in [
            "const secret = readTheSecret()",
            "https://api2.acme.dev/v1 plumtree-five-5",
            "FROM node:v20.11.0-alpine",
        ] {
            assert!(!known.are_in(text.as_bytes()), "{text}");
        }
    }

    #[test]
    fn notes_keys_and_binary_files_are_known_too() {
        let mut owners = Owners::default();
        let binary: Vec<u8> = (0..=255).chain(0..=255).collect();
        owners.add_file(
            "notes.txt",
            b"The launch is on Friday, tell nobody.\nshort\n",
            FORMAT,
        );
        owners.add_file("db_password", b"hunter2!\n", FORMAT);
        owners.add_file("cert.p12", &binary, FORMAT);
        owners.add_file(
            "index.js",
            b"module.exports = require('./lib/index.js')\n",
            FORMAT,
        );
        assert!(
            owners
                .known(FORMAT)
                .are_in(b"> The launch is on Friday, tell nobody. <")
        );
        assert!(owners.known(FORMAT).are_in(b"x hunter2! x"));
        let mut changed = vec![7];
        changed.extend(&binary);
        assert!(owners.known(FORMAT).are_in(&changed));
        assert!(
            !owners
                .known(FORMAT)
                .are_in(b"short module.exports = require('./lib/index.js')")
        );
    }
}
