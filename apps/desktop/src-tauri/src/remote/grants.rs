use std::path::{Path, PathBuf};

use mood_protocol::handshake::{PAIR_SECRET_BYTES, PairSecret, TokenId};
use serde::Serialize;

use crate::workspace::fs::write_atomic;

// Another desktop that reached this one over SSH writes a grant here; the SSH login already proved it is this user.
pub const GRANTS_DIR: &str = "ssh-grants";
// Read over SSH to learn the port and key without asking the server; removed when the server stops.
pub const LISTENING_FILE: &str = "listening.json";
// A grant is written seconds before it is used; one older than this was never meant for now.
const MAX_GRANT_SECS: u64 = 10 * 60;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Listening {
    pub pid: u32,
    pub port: u16,
    pub key: String,
    pub name: String,
    pub version: String,
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn unhex<const N: usize>(text: &str) -> Option<[u8; N]> {
    if text.len() != N * 2 || !text.is_ascii() {
        return None;
    }
    let mut out = [0u8; N];
    for (index, slot) in out.iter_mut().enumerate() {
        *slot = u8::from_str_radix(&text[index * 2..index * 2 + 2], 16).ok()?;
    }
    Some(out)
}

pub fn grant_path(data_dir: &Path, token_id: &TokenId) -> PathBuf {
    data_dir.join(GRANTS_DIR).join(hex(token_id))
}

// `<secret hex> <expires, unix seconds>`; the client's shell script writes it with umask 077.
fn parse_grant(text: &str, now_secs: u64) -> Option<PairSecret> {
    let mut parts = text.split_whitespace();
    let secret = unhex::<PAIR_SECRET_BYTES>(parts.next()?)?;
    let expires: u64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || expires <= now_secs || expires > now_secs + MAX_GRANT_SECS {
        return None;
    }
    Some(PairSecret::new(secret))
}

#[cfg(unix)]
fn owned_by_us(metadata: &std::fs::Metadata) -> bool {
    use std::os::unix::fs::MetadataExt;
    // SAFETY: geteuid has no preconditions and cannot fail.
    metadata.uid() == unsafe { libc::geteuid() } && metadata.mode() & 0o022 == 0
}

#[cfg(not(unix))]
fn owned_by_us(_metadata: &std::fs::Metadata) -> bool {
    true
}

// Single use: the file is removed before it is trusted, so a grant never pairs twice.
pub fn redeem(data_dir: &Path, token_id: &TokenId, now_secs: u64) -> Option<PairSecret> {
    let path = grant_path(data_dir, token_id);
    let metadata = path.symlink_metadata().ok()?;
    let text = std::fs::read_to_string(&path);
    let _ = std::fs::remove_file(&path);
    if !metadata.is_file() || !owned_by_us(&metadata) {
        return None;
    }
    parse_grant(&text.ok()?, now_secs)
}

pub fn write_listening(data_dir: &Path, listening: &Listening) {
    let written = serde_json::to_vec(listening)
        .map_err(crate::error::AppError::from)
        .and_then(|bytes| write_atomic(&data_dir.join(LISTENING_FILE), &bytes));
    if let Err(error) = written {
        eprintln!("Could not write {LISTENING_FILE}: {error}");
    }
}

pub fn remove_listening(data_dir: &Path) {
    let _ = std::fs::remove_file(data_dir.join(LISTENING_FILE));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grant(dir: &Path, token: &TokenId, text: &str) {
        std::fs::create_dir_all(dir.join(GRANTS_DIR)).unwrap();
        std::fs::write(grant_path(dir, token), text).unwrap();
    }

    #[test]
    fn a_grant_pairs_once_and_only_before_it_expires() {
        let dir = tempfile::tempdir().unwrap();
        let token = [7u8; 16];
        let secret = hex(&[9u8; 32]);
        grant(dir.path(), &token, &format!("{secret} 1300\n"));
        assert_eq!(*redeem(dir.path(), &token, 1000).unwrap(), [9u8; 32]);
        assert!(redeem(dir.path(), &token, 1000).is_none());

        grant(dir.path(), &token, &format!("{secret} 1300"));
        assert!(redeem(dir.path(), &token, 1300).is_none());
        assert!(!grant_path(dir.path(), &token).exists());
        grant(dir.path(), &token, &format!("{secret} 99999"));
        assert!(redeem(dir.path(), &token, 1000).is_none());
        assert!(redeem(dir.path(), &[1u8; 16], 1000).is_none());
    }

    #[test]
    fn damaged_grants_are_refused() {
        for text in [
            "",
            "zz 1300",
            "abcd 1300",
            &format!("{} soon", hex(&[1; 32])),
            &format!("{} 1300 x", hex(&[1; 32])),
        ] {
            assert!(parse_grant(text, 1000).is_none(), "{text}");
        }
        assert_eq!(unhex::<2>("0aFF"), Some([10, 255]));
    }

    #[cfg(unix)]
    #[test]
    fn a_grant_others_could_write_is_refused() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let token = [3u8; 16];
        grant(dir.path(), &token, &format!("{} 1300", hex(&[9u8; 32])));
        std::fs::set_permissions(
            grant_path(dir.path(), &token),
            std::fs::Permissions::from_mode(0o666),
        )
        .unwrap();
        assert!(redeem(dir.path(), &token, 1000).is_none());
    }
}
