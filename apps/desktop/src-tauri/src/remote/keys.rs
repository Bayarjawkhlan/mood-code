use std::io::Write;
use std::path::{Path, PathBuf};

use mood_protocol::handshake::{StaticSecret, decode, encode, random_secret};

use crate::error::{AppError, AppResult};

const KEY_FILE: &str = "remote-key";

pub enum KeyStore {
    #[cfg_attr(not(target_os = "macos"), allow(dead_code, reason = "macOS only"))]
    Keychain,
    File(PathBuf),
}

// A test data dir (MOOD_CODE_DATA_DIR) keeps its key beside it, so test runs never touch the user's keychain item.
pub fn store_for(data_dir: &Path) -> KeyStore {
    if cfg!(target_os = "macos") && !crate::app::store::data_dir_overridden() {
        KeyStore::Keychain
    } else {
        KeyStore::File(data_dir.join(KEY_FILE))
    }
}

fn random() -> AppResult<StaticSecret> {
    random_secret()
        .map_err(|error| AppError::msg(format!("Could not create the pairing key: {error}")))
}

fn parse(text: &str) -> AppResult<StaticSecret> {
    decode::<32>(text.trim())
        .map(StaticSecret::from)
        .map_err(|error| AppError::msg(format!("The stored pairing key is damaged: {error}")))
}

pub fn load_or_create(store: &KeyStore) -> AppResult<StaticSecret> {
    match read(store)? {
        Some(text) => parse(&text),
        None => replace(store),
    }
}

pub fn replace(store: &KeyStore) -> AppResult<StaticSecret> {
    let secret = random()?;
    write(store, &encode(&secret.to_bytes()))?;
    Ok(secret)
}

fn read(store: &KeyStore) -> AppResult<Option<String>> {
    match store {
        KeyStore::Keychain => keychain::read(),
        KeyStore::File(path) => match std::fs::read_to_string(path) {
            Ok(text) => Ok(Some(text)),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error.into()),
        },
    }
}

fn write(store: &KeyStore, value: &str) -> AppResult<()> {
    match store {
        KeyStore::Keychain => keychain::write(value),
        KeyStore::File(path) => write_private(path, value.as_bytes()),
    }
}

fn write_private(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::msg("The key path has no folder."))?;
    std::fs::create_dir_all(parent)?;
    let temp = path.with_extension(format!("{}.tmp", std::process::id()));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&temp)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    std::fs::rename(&temp, path)?;
    Ok(())
}

#[cfg(target_os = "macos")]
mod keychain {
    use crate::error::{AppError, AppResult};

    const SERVICE: &str = "Mood Code remote";
    const ACCOUNT: &str = "desktop-key";
    // errSecItemNotFound
    const NOT_FOUND: i32 = -25300;

    pub fn read() -> AppResult<Option<String>> {
        match security_framework::passwords::get_generic_password(SERVICE, ACCOUNT) {
            Ok(bytes) => Ok(Some(String::from_utf8_lossy(&bytes).into_owned())),
            Err(error) if error.code() == NOT_FOUND => Ok(None),
            Err(error) => Err(AppError::msg(format!(
                "Could not read the pairing key from the keychain: {error}"
            ))),
        }
    }

    pub fn write(value: &str) -> AppResult<()> {
        security_framework::passwords::set_generic_password(SERVICE, ACCOUNT, value.as_bytes())
            .map_err(|error| {
                AppError::msg(format!(
                    "Could not save the pairing key in the keychain: {error}"
                ))
            })
    }
}

#[cfg(not(target_os = "macos"))]
mod keychain {
    use crate::error::{AppError, AppResult};

    pub fn read() -> AppResult<Option<String>> {
        Err(AppError::msg("The keychain is only used on macOS."))
    }

    pub fn write(_value: &str) -> AppResult<()> {
        Err(AppError::msg("The keychain is only used on macOS."))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mood_protocol::handshake::PublicKey;

    #[test]
    fn a_file_key_is_private_and_survives_a_reload() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::File(dir.path().join(KEY_FILE));
        let first = load_or_create(&store).unwrap();
        let again = load_or_create(&store).unwrap();
        assert_eq!(PublicKey::from(&first), PublicKey::from(&again));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.path().join(KEY_FILE))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        let replaced = replace(&store).unwrap();
        assert_ne!(PublicKey::from(&first), PublicKey::from(&replaced));
    }
}
