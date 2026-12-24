use std::fs::{File, OpenOptions};
use std::io::{self, ErrorKind, Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use similar::{Algorithm, DiffOp};

use super::fs::{save_target, temp_beside};

// Git and most editors call a file binary when its start holds a NUL byte.
const BINARY_SNIFF_BYTES: usize = 8 * 1024;
// Past this the diff of a mixed file answers with a rougher match instead of holding up a save.
const DIFF_TIME: Duration = Duration::from_millis(500);

const UTF8_BOM: &[u8] = b"\xEF\xBB\xBF";
const UTF16_LE_BOM: &[u8] = b"\xFF\xFE";
const UTF16_BE_BOM: &[u8] = b"\xFE\xFF";
const UTF32_LE_BOM: &[u8] = b"\xFF\xFE\0\0";

// UTF-16 always has its byte order mark here: without one a file is `UnknownEncoding`.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Encoding {
    Utf8,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
}

// `Mixed` is anything but all \n or all \r\n, so also a file with old Mac \r endings.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LineEnding {
    Lf,
    Crlf,
    Mixed,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Format {
    pub encoding: Encoding,
    pub line_ending: LineEnding,
}

// `text` always has \n endings and no byte order mark; `format` says what to put back.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    pub text: String,
    pub format: Format,
    pub version: String,
}

impl TextFile {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, Unreadable> {
        let (text, format) = decode(bytes)?;
        Ok(Self {
            text,
            format,
            version: version_of(bytes),
        })
    }
}

#[derive(Debug, thiserror::Error)]
pub enum Unreadable {
    #[error("not a regular file")]
    NotAFile,
    #[error("too large ({size} bytes)")]
    TooLarge { size: u64 },
    #[error("binary file")]
    Binary,
    #[error("unknown encoding")]
    UnknownEncoding,
    #[error(transparent)]
    Io(#[from] io::Error),
}

#[derive(Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Expected {
    Any,
    Missing,
    Version { version: String },
}

impl Expected {
    fn allows(&self, on_disk: Option<&[u8]>) -> bool {
        match self {
            Self::Any => true,
            Self::Missing => on_disk.is_none(),
            Self::Version { version } => on_disk.is_some_and(|bytes| version_of(bytes) == *version),
        }
    }
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum WriteOutcome {
    Written { version: String },
    Changed,
}

pub fn version_of(bytes: &[u8]) -> String {
    let hash: [u8; 32] = Sha256::digest(bytes).into();
    hash[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

pub fn read_text(path: &Path, limit: u64) -> Result<TextFile, Unreadable> {
    TextFile::from_bytes(&read_bytes(path, limit)?)
}

fn read_bytes(path: &Path, limit: u64) -> Result<Vec<u8>, Unreadable> {
    let metadata = std::fs::metadata(path)?;
    // A pipe or a device reports no size and then never stops giving bytes.
    if !metadata.is_file() {
        return Err(Unreadable::NotAFile);
    }
    let size = metadata.len();
    if size > limit {
        return Err(Unreadable::TooLarge { size });
    }
    Ok(crate::system::guarded::read(path)?)
}

// For reading only: nothing here can write these encodings back. A character that does not fit shows as a replacement.
fn text_as(bytes: &[u8], encoding: &str) -> Result<TextFile, Unreadable> {
    let text = if encoding.eq_ignore_ascii_case("iso-8859-1") {
        // The web's tables take Latin-1 for Windows-1252, which differs in 0x80 to 0x9F.
        bytes.iter().map(|byte| char::from(*byte)).collect()
    } else {
        encoding_rs::Encoding::for_label(encoding.as_bytes())
            .ok_or(Unreadable::UnknownEncoding)?
            .decode_with_bom_removal(bytes)
            .0
            .into_owned()
    };
    let (text, line_ending) = normalized(text);
    Ok(TextFile {
        text,
        format: Format {
            encoding: Encoding::Utf8,
            line_ending,
        },
        version: version_of(bytes),
    })
}

pub fn read_text_as(path: &Path, limit: u64, encoding: &str) -> Result<TextFile, Unreadable> {
    text_as(&read_bytes(path, limit)?, encoding)
}

fn cut_to_whole_lines(bytes: &mut Vec<u8>, encoding: Option<&str>) {
    let is_utf16 = bytes.starts_with(UTF16_LE_BOM)
        || bytes.starts_with(UTF16_BE_BOM)
        || encoding.is_some_and(|name| name.to_ascii_lowercase().starts_with("utf-16"));
    if is_utf16 {
        bytes.truncate(bytes.len() & !1);
        let is_break = |pair: &[u8; 2]| matches!(pair, [b'\n', 0] | [0, b'\n']);
        if let Some(last) = bytes.as_chunks().0.iter().rposition(is_break) {
            bytes.truncate(last * 2 + 2);
        }
    } else if let Some(last) = bytes.iter().rposition(|byte| *byte == b'\n') {
        bytes.truncate(last + 1);
    } else if let Err(error) = std::str::from_utf8(bytes)
        && error.error_len().is_none()
    {
        bytes.truncate(error.valid_up_to());
    }
}

pub fn read_start(
    path: &Path,
    length: u64,
    encoding: Option<&str>,
) -> Result<TextFile, Unreadable> {
    let mut bytes = Vec::new();
    crate::system::guarded::open(path)?
        .take(length)
        .read_to_end(&mut bytes)?;
    cut_to_whole_lines(&mut bytes, encoding);
    match encoding {
        Some(encoding) => text_as(&bytes, encoding),
        None => TextFile::from_bytes(&bytes),
    }
}

// In a mixed file the lines that did not change keep the ending they have on disk, found with a line diff against the
// bytes the write replaces; a new line takes the ending of the line above it.
pub fn write_text(
    path: &Path,
    text: &str,
    format: Format,
    expected: &Expected,
) -> io::Result<WriteOutcome> {
    let place = LocalPlace::new(save_target(path)?)?;
    write_with(&place, expected, |on_disk| encode(text, format, on_disk))
}

// The server for other devices writes through an open folder instead of a path (`remote/files.rs`), so a folder swapped
// for a link meanwhile cannot move the write out of the project.
pub trait Place {
    // For reading and writing, so a read-only file is refused; a rename would replace it without a word.
    fn open(&self) -> io::Result<File>;
    fn create_temp(&self) -> io::Result<File>;
    fn rename_temp(&self) -> io::Result<()>;
    fn remove_temp(&self);
    fn sync(&self, temp: &File) -> io::Result<()> {
        temp.sync_all()
    }
}

pub struct LocalPlace {
    target: PathBuf,
    temp: PathBuf,
}

impl LocalPlace {
    pub fn new(target: PathBuf) -> io::Result<Self> {
        Ok(Self {
            temp: temp_beside(&target)?,
            target,
        })
    }
}

impl Place for LocalPlace {
    fn open(&self) -> io::Result<File> {
        OpenOptions::new().read(true).write(true).open(&self.target)
    }

    fn create_temp(&self) -> io::Result<File> {
        if let Some(parent) = self.target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        File::create_new(&self.temp)
    }

    fn rename_temp(&self) -> io::Result<()> {
        std::fs::rename(&self.temp, &self.target)
    }

    fn remove_temp(&self) {
        let _ = std::fs::remove_file(&self.temp);
    }
}

pub fn write_with(
    place: &impl Place,
    expected: &Expected,
    bytes: impl FnOnce(Option<&[u8]>) -> Vec<u8>,
) -> io::Result<WriteOutcome> {
    let mut original = open_existing(place)?;
    let on_disk = original.as_mut().map(read_all).transpose()?;
    if !expected.allows(on_disk.as_deref()) {
        return Ok(WriteOutcome::Changed);
    }
    let bytes = bytes(on_disk.as_deref());
    drop(on_disk);
    let is_written = match original {
        Some(original) => replace(place, original, &bytes, expected)?,
        None => finish(place, place.create_temp()?, &bytes, expected)?,
    };
    Ok(if is_written {
        WriteOutcome::Written {
            version: version_of(&bytes),
        }
    } else {
        WriteOutcome::Changed
    })
}

pub fn decode(bytes: &[u8]) -> Result<(String, Format), Unreadable> {
    let (text, encoding) = decode_characters(bytes)?;
    let (text, line_ending) = normalized(text);
    Ok((
        text,
        Format {
            encoding,
            line_ending,
        },
    ))
}

pub fn encode(text: &str, format: Format, on_disk: Option<&[u8]>) -> Vec<u8> {
    let text = match format.line_ending {
        LineEnding::Lf => text.to_owned(),
        LineEnding::Crlf => text.replace('\n', "\r\n"),
        LineEnding::Mixed => {
            let before = on_disk.and_then(|bytes| decode_characters(bytes).ok());
            with_kept_endings(text, before.as_ref().map_or("", |(before, _)| before))
        }
    };
    let utf16 = |bom: &[u8], unit_bytes: fn(u16) -> [u8; 2]| {
        let mut bytes = bom.to_vec();
        bytes.extend(text.encode_utf16().flat_map(unit_bytes));
        bytes
    };
    match format.encoding {
        Encoding::Utf8 => text.into_bytes(),
        Encoding::Utf8Bom => [UTF8_BOM, text.as_bytes()].concat(),
        Encoding::Utf16Le => utf16(UTF16_LE_BOM, u16::to_le_bytes),
        Encoding::Utf16Be => utf16(UTF16_BE_BOM, u16::to_be_bytes),
    }
}

pub fn decode_characters(bytes: &[u8]) -> Result<(String, Encoding), Unreadable> {
    if bytes.starts_with(UTF32_LE_BOM) {
        return Err(Unreadable::UnknownEncoding);
    }
    if let Some(rest) = bytes.strip_prefix(UTF16_LE_BOM) {
        return Ok((decode_utf16(rest, u16::from_le_bytes)?, Encoding::Utf16Le));
    }
    if let Some(rest) = bytes.strip_prefix(UTF16_BE_BOM) {
        return Ok((decode_utf16(rest, u16::from_be_bytes)?, Encoding::Utf16Be));
    }
    let (rest, encoding) = match bytes.strip_prefix(UTF8_BOM) {
        Some(rest) => (rest, Encoding::Utf8Bom),
        None => (bytes, Encoding::Utf8),
    };
    let start = &rest[..rest.len().min(BINARY_SNIFF_BYTES)];
    if start.contains(&0) {
        return Err(if is_utf16_like(start) {
            Unreadable::UnknownEncoding
        } else {
            Unreadable::Binary
        });
    }
    match std::str::from_utf8(rest) {
        Ok(text) => Ok((text.to_owned(), encoding)),
        Err(_) if has_many_controls(start) => Err(Unreadable::Binary),
        Err(_) => Err(Unreadable::UnknownEncoding),
    }
}

// A half pair or an odd last byte would not survive a save, so such a file does not open for editing.
fn decode_utf16(bytes: &[u8], unit: fn([u8; 2]) -> u16) -> Result<String, Unreadable> {
    let (pairs, rest) = bytes.as_chunks::<2>();
    if !rest.is_empty() {
        return Err(Unreadable::UnknownEncoding);
    }
    char::decode_utf16(pairs.iter().copied().map(unit))
        .collect::<Result<String, _>>()
        .map_err(|_| Unreadable::UnknownEncoding)
}

// Latin letters in UTF-16 put a NUL in every second byte and none in between.
fn is_utf16_like(bytes: &[u8]) -> bool {
    let (pairs, _) = bytes.as_chunks::<2>();
    let zeros = |at: usize| pairs.iter().filter(|pair| pair[at] == 0).count();
    let (first, second) = (zeros(0), zeros(1));
    first.min(second) == 0 && first.max(second) * 2 > pairs.len()
}

fn has_many_controls(bytes: &[u8]) -> bool {
    let controls = bytes
        .iter()
        .filter(|byte| {
            byte.is_ascii_control() && !matches!(byte, b'\t' | b'\n' | b'\r' | 0x0C | 0x1B)
        })
        .count();
    controls * 20 > bytes.len()
}

fn normalized(text: String) -> (String, LineEnding) {
    if !text.contains('\r') {
        return (text, LineEnding::Lf);
    }
    let lines = split_lines(&text);
    let is_windows = lines
        .iter()
        .all(|(_, ending)| matches!(*ending, "\r\n" | ""));
    let mut plain = String::with_capacity(text.len());
    for (line, ending) in &lines {
        plain.push_str(line);
        if !ending.is_empty() {
            plain.push('\n');
        }
    }
    let ending = if is_windows {
        LineEnding::Crlf
    } else {
        LineEnding::Mixed
    };
    (plain, ending)
}

// Each line with its own ending; the last one has none.
fn split_lines(text: &str) -> Vec<(&str, &str)> {
    let mut lines = Vec::new();
    let mut rest = text;
    while let Some(at) = rest.find(['\r', '\n']) {
        let width = if rest[at..].starts_with("\r\n") { 2 } else { 1 };
        lines.push((&rest[..at], &rest[at..at + width]));
        rest = &rest[at + width..];
    }
    lines.push((rest, ""));
    lines
}

fn with_kept_endings(text: &str, before: &str) -> String {
    let before = split_lines(before);
    let old: Vec<&str> = before.iter().map(|(line, _)| *line).collect();
    let new: Vec<&str> = text.split('\n').collect();
    let mut kept: Vec<Option<&str>> = vec![None; new.len()];
    let ops = similar::capture_diff_slices_deadline(
        Algorithm::Patience,
        &old,
        &new,
        Some(Instant::now() + DIFF_TIME),
    );
    for op in ops {
        let (old_index, new_index, len) = match op {
            DiffOp::Equal {
                old_index,
                new_index,
                len,
            } => (old_index, new_index, len),
            DiffOp::Replace {
                old_index,
                old_len,
                new_index,
                new_len,
            } => (old_index, new_index, old_len.min(new_len)),
            DiffOp::Delete { .. } | DiffOp::Insert { .. } => continue,
        };
        for offset in 0..len {
            kept[new_index + offset] =
                Some(before[old_index + offset].1).filter(|ending| !ending.is_empty());
        }
    }
    let mut ending = before
        .first()
        .map(|(_, ending)| *ending)
        .filter(|ending| !ending.is_empty())
        .unwrap_or("\n");
    let mut result = String::with_capacity(text.len() + new.len());
    for (index, line) in new.iter().enumerate() {
        result.push_str(line);
        if index + 1 < new.len() {
            ending = kept[index].unwrap_or(ending);
            result.push_str(ending);
        }
    }
    result
}

fn open_existing(place: &impl Place) -> io::Result<Option<File>> {
    match place.open() {
        Ok(file) => Ok(Some(file)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn read_all(file: &mut File) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    file.rewind()?;
    file.read_to_end(&mut bytes)?;
    Ok(bytes)
}

// Such a failure stays however often the save is tried, unlike a full disk.
fn cannot_replace(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        ErrorKind::PermissionDenied
            | ErrorKind::Unsupported
            | ErrorKind::InvalidInput
            | ErrorKind::InvalidFilename
    )
}

fn create_copy(place: &impl Place, original: &File) -> io::Result<File> {
    let copy = place.create_temp()?;
    copy_attributes(original, &copy).inspect_err(|_| place.remove_temp())?;
    Ok(copy)
}

// Renaming a new file over the old one gives it a new identity, so a file with a second name, or one whose owner and
// attributes cannot be copied, is written in place instead.
fn replace(
    place: &impl Place,
    mut original: File,
    bytes: &[u8],
    expected: &Expected,
) -> io::Result<bool> {
    if !has_other_names(&original)? {
        match create_copy(place, &original) {
            Ok(copy) => return finish(place, copy, bytes, expected),
            Err(error) if !cannot_replace(&error) => return Err(error),
            Err(_) => {}
        }
    }
    let on_disk = read_all(&mut original)?;
    if !expected.allows(Some(&on_disk)) {
        return Ok(false);
    }
    overwrite(&mut original, &on_disk, bytes)?;
    Ok(true)
}

trait InPlace: Write + Seek {
    fn cut(&mut self, length: u64) -> io::Result<()>;
    fn sync(&mut self) -> io::Result<()>;
}

impl InPlace for File {
    fn cut(&mut self, length: u64) -> io::Result<()> {
        self.set_len(length)
    }

    fn sync(&mut self) -> io::Result<()> {
        self.sync_all()
    }
}

fn overwrite(file: &mut impl InPlace, old: &[u8], new: &[u8]) -> io::Result<()> {
    let mut write = |bytes: &[u8]| {
        file.rewind()?;
        file.write_all(bytes)?;
        file.cut(bytes.len() as u64)?;
        file.sync()
    };
    write(new).inspect_err(|_| {
        // The old bytes need no space the file does not have already.
        let _ = write(old);
    })
}

// The version is compared once more after the slow part, so only the rename is between the check and the write.
fn finish(
    place: &impl Place,
    mut temp: File,
    bytes: &[u8],
    expected: &Expected,
) -> io::Result<bool> {
    let written = (|| {
        temp.write_all(bytes)?;
        place.sync(&temp)?;
        if *expected != Expected::Any {
            let on_disk = open_existing(place)?.as_mut().map(read_all).transpose()?;
            if !expected.allows(on_disk.as_deref()) {
                return Ok(false);
            }
        }
        place.rename_temp()?;
        Ok(true)
    })();
    if !matches!(written, Ok(true)) {
        place.remove_temp();
    }
    written
}

#[cfg(unix)]
fn has_other_names(file: &File) -> io::Result<bool> {
    use std::os::unix::fs::MetadataExt;
    Ok(file.metadata()?.nlink() > 1)
}

#[cfg(not(unix))]
fn has_other_names(_file: &File) -> io::Result<bool> {
    Ok(false)
}

#[cfg(unix)]
fn copy_attributes(from: &File, to: &File) -> io::Result<()> {
    use std::os::unix::fs::MetadataExt;
    copy_extended(from, to)?;
    let (old, new) = (from.metadata()?, to.metadata()?);
    if (old.uid(), old.gid()) != (new.uid(), new.gid()) {
        std::os::unix::fs::fchown(to, Some(old.uid()), Some(old.gid()))?;
    }
    // After the owner, whose change clears the set-user-id bit.
    to.set_permissions(old.permissions())
}

#[cfg(not(unix))]
fn copy_attributes(from: &File, to: &File) -> io::Result<()> {
    to.set_permissions(from.metadata()?.permissions())
}

#[cfg(target_os = "macos")]
fn copy_extended(from: &File, to: &File) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    // SAFETY: both descriptors are open, and a null state is allowed for a copy without callbacks.
    let result = unsafe {
        libc::fcopyfile(
            from.as_raw_fd(),
            to.as_raw_fd(),
            std::ptr::null_mut(),
            libc::COPYFILE_XATTR | libc::COPYFILE_ACL,
        )
    };
    if result == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

// The system sets its own attributes (SELinux labels) on the new file, and most users may not copy them.
#[cfg(all(unix, not(target_os = "macos")))]
fn copy_extended(from: &File, to: &File) -> io::Result<()> {
    use xattr::FileExt;
    let names = match from.list_xattr() {
        Ok(names) => names,
        Err(error) if error.kind() == ErrorKind::Unsupported => return Ok(()),
        Err(error) => return Err(error),
    };
    for name in names {
        let Some(value) = from.get_xattr(&name)? else {
            continue;
        };
        let copied = to.set_xattr(&name, &value);
        if name.to_string_lossy().starts_with("user.") {
            copied?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIMIT: u64 = 1024 * 1024;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let path =
                std::env::temp_dir().join(format!("mood-code-text-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn file(&self, name: &str, bytes: &[u8]) -> PathBuf {
            let path = self.0.join(name);
            std::fs::write(&path, bytes).unwrap();
            path
        }

        fn leftovers(&self) -> Vec<String> {
            std::fs::read_dir(&self.0)
                .unwrap()
                .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
                .filter(|name| name.ends_with(".mood-tmp"))
                .collect()
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn utf16(text: &str, bom: &[u8], unit: fn(u16) -> [u8; 2]) -> Vec<u8> {
        let mut bytes = bom.to_vec();
        bytes.extend(text.encode_utf16().flat_map(unit));
        bytes
    }

    fn version(file: &TextFile) -> Expected {
        Expected::Version {
            version: file.version.clone(),
        }
    }

    fn save(path: &Path, text: &str) -> Vec<u8> {
        let file = read_text(path, LIMIT).unwrap();
        let outcome = write_text(path, text, file.format, &version(&file)).unwrap();
        let bytes = std::fs::read(path).unwrap();
        assert_eq!(
            outcome,
            WriteOutcome::Written {
                version: version_of(&bytes)
            }
        );
        bytes
    }

    #[test]
    fn every_format_survives_a_save_byte_for_byte() {
        let dir = TempDir::new("formats");
        let texts = [
            "",
            "\n",
            "\r\n",
            "one line",
            "a\nb\n",
            "a\r\nb\r\n",
            "a\r\nb",
            "a\nb\r\nc\n\r\n\n",
            "old\rmac\r",
            "odd\r\r\nmix\n\r",
            "日本語 🦀\nüß\r\nend",
        ];
        for text in texts {
            let files = [
                (Encoding::Utf8, text.as_bytes().to_vec()),
                (Encoding::Utf8Bom, [UTF8_BOM, text.as_bytes()].concat()),
                (
                    Encoding::Utf16Le,
                    utf16(text, UTF16_LE_BOM, u16::to_le_bytes),
                ),
                (
                    Encoding::Utf16Be,
                    utf16(text, UTF16_BE_BOM, u16::to_be_bytes),
                ),
            ];
            for (encoding, bytes) in files {
                let path = dir.file("file.txt", &bytes);
                let file = read_text(&path, LIMIT).unwrap();
                assert_eq!(file.format.encoding, encoding, "{text:?}");
                assert!(!file.text.contains(['\r', '\u{feff}']), "{text:?}");
                assert_eq!(save(&path, &file.text), bytes, "{text:?} as {encoding:?}");
            }
        }
    }

    #[test]
    fn line_endings_are_named() {
        let ending = |text: &str| decode(text.as_bytes()).unwrap().1.line_ending;
        assert_eq!(ending("a\nb"), LineEnding::Lf);
        assert_eq!(ending("no line break"), LineEnding::Lf);
        assert_eq!(ending("a\r\nb\r\n"), LineEnding::Crlf);
        assert_eq!(ending("a\r\nb\n"), LineEnding::Mixed);
        assert_eq!(ending("a\rb\r"), LineEnding::Mixed);
    }

    #[test]
    fn a_mixed_file_keeps_the_endings_of_untouched_lines() {
        let cases = [
            // Text before, the edit, and what lands on disk.
            ("a\r\nb\nc\r\nd\n", "a\nB\nc\nd\n", "a\r\nB\nc\r\nd\n"),
            (
                "a\r\nb\nc\r\nd\n",
                "a\nnew\nb\nc\nd\n",
                "a\r\nnew\r\nb\nc\r\nd\n",
            ),
            ("a\r\nb\nc\r\nd\n", "b\nc\nd\n", "b\nc\r\nd\n"),
            ("a\r\nb\nc\r\nd", "a\nb\nc\nd\ne", "a\r\nb\nc\r\nd\r\ne"),
            ("a\nb\r\nc\n", "first\na\nb\nc\n", "first\na\nb\r\nc\n"),
            ("old\rmac\r", "old\nnew\nmac\n", "old\rnew\rmac\r"),
            ("a\r\nb\n", "", ""),
        ];
        let dir = TempDir::new("mixed");
        for (before, edit, after) in cases {
            let path = dir.file("mixed.txt", before.as_bytes());
            let bytes = save(&path, edit);
            assert_eq!(
                String::from_utf8(bytes).unwrap(),
                after,
                "{before:?} -> {edit:?}"
            );
        }
    }

    #[test]
    fn a_chosen_ending_applies_to_every_line() {
        let dir = TempDir::new("chosen");
        let path = dir.file("mixed.txt", b"a\r\nb\nc");
        let file = read_text(&path, LIMIT).unwrap();
        let format = Format {
            encoding: Encoding::Utf8Bom,
            line_ending: LineEnding::Crlf,
        };
        write_text(&path, &file.text, format, &version(&file)).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"\xEF\xBB\xBFa\r\nb\r\nc");
    }

    #[test]
    fn unreadable_files_say_why() {
        let dir = TempDir::new("unreadable");
        let read = |bytes: &[u8]| read_text(&dir.file("file", bytes), LIMIT);
        assert!(matches!(
            read(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR"),
            Err(Unreadable::Binary)
        ));
        assert!(matches!(
            read(b"\x01\x02\xff\x03\x04"),
            Err(Unreadable::Binary)
        ));
        // Shift JIS, Latin-1, UTF-16 without a mark, UTF-32, half a surrogate pair, an odd byte.
        for bytes in [
            &b"\x93\xfa\x96\x7b\x8c\xea\n"[..],
            b"caf\xe9\n",
            b"h\0e\0l\0l\0o\0",
            b"\xff\xfe\0\0h\0\0\0",
            b"\xff\xfe\x00\xd8",
            b"\xff\xfeh\0i",
            b"\xef\xbb\xbfcaf\xe9",
        ] {
            assert!(
                matches!(read(bytes), Err(Unreadable::UnknownEncoding)),
                "{bytes:?}"
            );
        }
        let path = dir.file("big", &[b'a'; 11]);
        assert!(matches!(
            read_text(&path, 10),
            Err(Unreadable::TooLarge { size: 11 })
        ));
        assert!(read_text(&path, 11).is_ok());
        assert!(matches!(read_text(&dir.0, 10), Err(Unreadable::NotAFile)));
        assert!(matches!(
            read_text(&dir.0.join("gone"), 10),
            Err(Unreadable::Io(error)) if error.kind() == ErrorKind::NotFound
        ));
    }

    #[test]
    fn the_start_of_a_large_file_ends_with_a_whole_line() {
        let dir = TempDir::new("start");
        let start = |bytes: &[u8], length: u64, encoding: Option<&str>| {
            read_start(&dir.file("file", bytes), length, encoding).map(|file| file.text)
        };
        assert_eq!(
            start(b"one\r\ntwo\r\nthree", 11, None).unwrap(),
            "one\ntwo\n"
        );
        assert_eq!(start("aä".as_bytes(), 2, None).unwrap(), "a");
        assert_eq!(start(b"\xff\xfea\0\n\0b\0c\0", 9, None).unwrap(), "a\n");
        assert_eq!(
            start(b"caf\xe9\nx", 6, Some("iso-8859-1")).unwrap(),
            "café\n"
        );
        assert!(start(b"a\0b", 3, None).is_err());
    }

    #[test]
    fn other_encodings_read_when_named() {
        let dir = TempDir::new("named");
        let read = |bytes: &[u8], encoding: &str| {
            read_text_as(&dir.file("file", bytes), LIMIT, encoding).map(|file| file.text)
        };
        assert_eq!(
            read(b"\x93\xfa\x96\x7b\x8c\xea\r\n", "shift_jis").unwrap(),
            "日本語\n"
        );
        assert_eq!(read(b"caf\xe9 \x80", "iso-8859-1").unwrap(), "café \u{80}");
        assert_eq!(read(b"caf\xe9 \x80", "windows-1252").unwrap(), "café €");
        assert_eq!(read(b"h\0i\0", "utf-16le").unwrap(), "hi");
        assert_eq!(read(b"\xff\xfeh\0", "utf-16le").unwrap(), "h");
        assert!(matches!(
            read(b"x", "klingon"),
            Err(Unreadable::UnknownEncoding)
        ));
    }

    #[test]
    fn a_file_that_changed_is_not_overwritten() {
        let dir = TempDir::new("changed");
        let path = dir.file("file.txt", b"mine\n");
        let file = read_text(&path, LIMIT).unwrap();
        std::fs::write(&path, "theirs\n").unwrap();
        let write =
            |expected: &Expected| write_text(&path, "edited\n", file.format, expected).unwrap();
        assert_eq!(write(&version(&file)), WriteOutcome::Changed);
        assert_eq!(write(&Expected::Missing), WriteOutcome::Changed);
        assert_eq!(std::fs::read(&path).unwrap(), b"theirs\n");
        std::fs::remove_file(&path).unwrap();
        assert_eq!(write(&version(&file)), WriteOutcome::Changed);
        assert!(!path.exists());
        assert!(matches!(
            write(&Expected::Missing),
            WriteOutcome::Written { .. }
        ));
        assert_eq!(std::fs::read(&path).unwrap(), b"edited\n");
        std::fs::write(&path, "theirs again\n").unwrap();
        assert!(matches!(
            write(&Expected::Any),
            WriteOutcome::Written { .. }
        ));
        assert!(dir.leftovers().is_empty());
    }

    struct NoTemp(LocalPlace, ErrorKind);

    impl Place for NoTemp {
        fn open(&self) -> io::Result<File> {
            self.0.open()
        }

        fn create_temp(&self) -> io::Result<File> {
            Err(self.1.into())
        }

        fn rename_temp(&self) -> io::Result<()> {
            self.0.rename_temp()
        }

        fn remove_temp(&self) {
            self.0.remove_temp();
        }
    }

    #[test]
    fn only_a_folder_that_takes_no_new_file_is_written_in_place() {
        let dir = TempDir::new("in-place");
        let path = dir.file("file.txt", b"old\n");
        let write = |kind| {
            let place = NoTemp(LocalPlace::new(path.clone()).unwrap(), kind);
            write_with(&place, &Expected::Any, |_| b"new\n".to_vec())
        };
        let error = write(ErrorKind::StorageFull).unwrap_err();
        assert_eq!(error.kind(), ErrorKind::StorageFull);
        assert_eq!(std::fs::read(&path).unwrap(), b"old\n");
        assert!(write(ErrorKind::PermissionDenied).is_ok());
        assert_eq!(std::fs::read(&path).unwrap(), b"new\n");
    }

    // A disk with room for `limit` bytes.
    struct SmallDisk {
        file: io::Cursor<Vec<u8>>,
        limit: usize,
    }

    impl Write for SmallDisk {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            let room = self.limit - self.file.position() as usize;
            if room == 0 && !bytes.is_empty() {
                return Err(ErrorKind::StorageFull.into());
            }
            self.file.write(&bytes[..bytes.len().min(room)])
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    impl Seek for SmallDisk {
        fn seek(&mut self, to: io::SeekFrom) -> io::Result<u64> {
            self.file.seek(to)
        }
    }

    impl InPlace for SmallDisk {
        fn cut(&mut self, length: u64) -> io::Result<()> {
            self.file.get_mut().truncate(length as usize);
            Ok(())
        }

        fn sync(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn a_write_in_place_that_fails_puts_the_old_text_back() {
        let mut disk = SmallDisk {
            file: io::Cursor::new(b"old text".to_vec()),
            limit: 10,
        };
        let error = overwrite(&mut disk, b"old text", b"a longer new text").unwrap_err();
        assert_eq!(error.kind(), ErrorKind::StorageFull);
        assert_eq!(disk.file.get_ref(), b"old text");
        overwrite(&mut disk, b"old text", b"new").unwrap();
        assert_eq!(disk.file.get_ref(), b"new");
    }

    // The change lands after the first check, while the new text is being written beside the file.
    #[test]
    fn a_change_during_the_write_is_seen_before_the_rename() {
        let dir = TempDir::new("race");
        let path = dir.file("file.txt", b"theirs\n");
        let place = LocalPlace::new(path.clone()).unwrap();
        let temp = place.create_temp().unwrap();
        let expected = Expected::Version {
            version: version_of(b"mine\n"),
        };
        assert!(!finish(&place, temp, b"edited\n", &expected).unwrap());
        assert_eq!(std::fs::read(&path).unwrap(), b"theirs\n");
        assert!(dir.leftovers().is_empty());
    }

    #[test]
    fn a_deleted_file_comes_back_with_its_folder() {
        let dir = TempDir::new("folder");
        let path = dir.0.join("gone/deep/file.txt");
        let format = Format {
            encoding: Encoding::Utf8,
            line_ending: LineEnding::Mixed,
        };
        write_text(&path, "a\nb\n", format, &Expected::Missing).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"a\nb\n");
    }

    #[cfg(unix)]
    #[test]
    fn permissions_links_and_names_are_kept() {
        use std::os::unix::fs::{MetadataExt, PermissionsExt};
        let dir = TempDir::new("links");
        let path = dir.file("run.sh", b"old\n");
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o750)).unwrap();
        save(&path, "new\n");
        assert_eq!(path.metadata().unwrap().mode() & 0o7777, 0o750);

        let link = dir.0.join("link.sh");
        std::os::unix::fs::symlink(&path, &link).unwrap();
        save(&link, "through the link\n");
        assert!(link.is_symlink());
        assert_eq!(std::fs::read(&path).unwrap(), b"through the link\n");

        let other = dir.0.join("other.sh");
        std::fs::hard_link(&path, &other).unwrap();
        let inode = path.metadata().unwrap().ino();
        save(&path, "both\n");
        assert_eq!(path.metadata().unwrap().ino(), inode);
        assert_eq!(std::fs::read(&other).unwrap(), b"both\n");
        assert_eq!(path.metadata().unwrap().mode() & 0o7777, 0o750);

        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o444)).unwrap();
        let file = read_text(&path, LIMIT).unwrap();
        let refused = write_text(&path, "no\n", file.format, &version(&file)).unwrap_err();
        assert_eq!(refused.kind(), ErrorKind::PermissionDenied);
        assert_eq!(std::fs::read(&path).unwrap(), b"both\n");
        assert!(dir.leftovers().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_that_takes_no_new_file_gets_the_text_in_place() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TempDir::new("closed");
        let path = dir.file("file.txt", b"a long first text\n");
        std::fs::set_permissions(&dir.0, std::fs::Permissions::from_mode(0o555)).unwrap();
        let bytes = save(&path, "short\n");
        std::fs::set_permissions(&dir.0, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(bytes, b"short\n");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn extended_attributes_are_kept() {
        let dir = TempDir::new("attributes");
        let path = dir.file("file.txt", b"old\n");
        let run = |args: &[&str]| {
            let output = std::process::Command::new("/usr/bin/xattr")
                .args(args)
                .arg(&path)
                .output()
                .unwrap();
            assert!(output.status.success(), "{args:?}");
            String::from_utf8(output.stdout).unwrap()
        };
        run(&["-w", "com.example.note", "kept"]);
        save(&path, "new\n");
        assert_eq!(run(&["-p", "com.example.note"]).trim(), "kept");
    }
}
