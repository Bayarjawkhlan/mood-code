use std::io::{Error, ErrorKind, Read, Result};

use serde::{Deserialize, Serialize};
use sha1::Sha1;
use sha2::{Digest, Sha256};

const PART: usize = 1024 * 1024;
// Git looks this far for a zero byte before it calls a file binary.
const LOOKED_AT: usize = 8_000;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    Plain,
    Runnable,
    Link,
}

impl Mode {
    pub fn text(self) -> &'static str {
        match self {
            Self::Plain => "100644",
            Self::Runnable => "100755",
            Self::Link => "120000",
        }
    }

    pub fn of(text: &str) -> Option<Self> {
        [Self::Plain, Self::Runnable, Self::Link]
            .into_iter()
            .find(|mode| mode.text() == text)
    }
}

// How a repository names its objects.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Format {
    Sha1,
    Sha256,
}

impl Format {
    pub fn of(commit: &str) -> Option<Self> {
        let is_id = commit
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'));
        match commit.len() {
            40 if is_id => Some(Self::Sha1),
            64 if is_id => Some(Self::Sha256),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::Sha1 => "sha1",
            Self::Sha256 => "sha256",
        }
    }

    pub fn nothing(self) -> String {
        "0".repeat(match self {
            Self::Sha1 => 40,
            Self::Sha256 => 64,
        })
    }

    pub fn id(self, bytes: &[u8]) -> String {
        let head = head(bytes.len() as u64);
        match self {
            Self::Sha1 => hex(&Sha1::new()
                .chain_update(head)
                .chain_update(bytes)
                .finalize()),
            Self::Sha256 => hex(&Sha256::new()
                .chain_update(head)
                .chain_update(bytes)
                .finalize()),
        }
    }

    // For files too large to hold. `size` is what the file said it has; another length is an error.
    pub fn id_of_large(self, file: impl Read, size: u64) -> Result<String> {
        match self {
            Self::Sha1 => stream(Sha1::new(), file, size),
            Self::Sha256 => stream(Sha256::new(), file, size),
        }
    }
}

fn head(size: u64) -> String {
    format!("blob {size}\0")
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn stream<D: Digest>(hash: D, file: impl Read, size: u64) -> Result<String> {
    let mut hash = hash.chain_update(head(size));
    let mut file = file.take(size.saturating_add(1));
    let mut part = vec![0; PART];
    let mut count = 0;
    loop {
        let read = file.read(&mut part)?;
        if read == 0 {
            break;
        }
        count += read as u64;
        hash.update(&part[..read]);
    }
    if count == size {
        return Ok(hex(&hash.finalize()));
    }
    Err(Error::new(
        ErrorKind::InvalidData,
        "a file changed while it was read",
    ))
}

// None when no line ends the Windows way, and for binary files.
pub fn with_unix_lines(bytes: &[u8]) -> Option<Vec<u8>> {
    let is_binary = bytes[..bytes.len().min(LOOKED_AT)].contains(&0);
    if is_binary || !bytes.windows(2).any(|pair| pair == b"\r\n") {
        return None;
    }
    let mut kept = Vec::with_capacity(bytes.len());
    for (at, byte) in bytes.iter().enumerate() {
        if *byte != b'\r' || bytes.get(at + 1) != Some(&b'\n') {
            kept.push(*byte);
        }
    }
    Some(kept)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_a_file_as_git_does() {
        // `printf 'hello\n' | git hash-object --stdin`, in both formats.
        for (format, id) in [
            (Format::Sha1, "ce013625030ba8dba906f756967f9e9ca394464a"),
            (
                Format::Sha256,
                "2cf8d83d9ee29543b34a87727421fdecb7e3f3a183d337639025de576db9ebb4",
            ),
        ] {
            assert_eq!(format.id(b"hello\n"), id);
            assert_eq!(format.id_of_large(&b"hello\n"[..], 6).unwrap(), id);
            assert!(format.id_of_large(&b"hello, more\n"[..], 6).is_err());
            assert_eq!(Format::of(id), Some(format));
        }
        assert_eq!(Format::of("--upload-pack=x"), None);
    }

    #[test]
    fn only_windows_line_ends_of_text_are_changed() {
        assert_eq!(with_unix_lines(b"a\r\nb\rc\n").unwrap(), b"a\nb\rc\n");
        assert_eq!(with_unix_lines(b"a\n"), None);
        assert_eq!(with_unix_lines(b"\0\r\n"), None);
    }
}
