use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use mood_protocol::handshake::Zeroizing;

use crate::error::{AppError, AppResult};

// A key file that is not in this list can be read back through any command that opens a file.
pub const KEY_FILES: [&str; 12] = [
    "linear-key",
    "slack-app-token",
    "slack-bot-token",
    "remote-key",
    "environment-key",
    "push-tokens",
    "suggestions-openai-key",
    "suggestions-anthropic-key",
    "suggestions-openrouter-key",
    "suggestions-mistral-key",
    "suggestions-other-openai-key",
    "suggestions-other-anthropic-key",
];

// The service, account and file are on disk already; renaming one loses the key it names.
#[derive(Clone, Copy)]
#[cfg_attr(
    not(target_os = "macos"),
    allow(dead_code, reason = "only the keychain reads all of it")
)]
pub struct KeyName {
    pub service: &'static str,
    pub account: &'static str,
    pub file: &'static str,
    // How an error calls it. An error never says more about a key than this.
    pub what: &'static str,
}

enum Place {
    #[cfg_attr(not(target_os = "macos"), allow(dead_code, reason = "macOS only"))]
    Keychain,
    File(PathBuf),
}

pub struct KeyStore {
    name: KeyName,
    place: Place,
}

// A dev build or a test data dir (MOOD_CODE_DATA_DIR) keeps its keys beside its data, so neither touches the
// installed app's keychain items.
pub fn store_for(data_dir: &Path, name: KeyName) -> KeyStore {
    if cfg!(target_os = "macos") && crate::app::store::uses_installed_app_data() {
        KeyStore {
            name,
            place: Place::Keychain,
        }
    } else {
        KeyStore::file(data_dir, name)
    }
}

impl KeyStore {
    pub fn file(data_dir: &Path, name: KeyName) -> Self {
        debug_assert!(KEY_FILES.contains(&name.file));
        Self {
            name,
            place: Place::File(data_dir.join(name.file)),
        }
    }

    pub fn read(&self) -> AppResult<Option<Zeroizing<String>>> {
        match &self.place {
            Place::Keychain => keychain::read(self.name),
            Place::File(path) => match std::fs::read_to_string(path) {
                Ok(text) => Ok(Some(Zeroizing::new(text))),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
                Err(error) => Err(error.into()),
            },
        }
    }

    // Asks without reading the key, so the keychain has nothing to ask the user.
    pub fn exists(&self) -> AppResult<bool> {
        match &self.place {
            Place::Keychain => keychain::exists(self.name),
            Place::File(path) => Ok(path.try_exists()?),
        }
    }

    pub fn write(&self, value: &str) -> AppResult<()> {
        match &self.place {
            Place::Keychain => keychain::write(self.name, value),
            Place::File(path) => write_private(path, value.as_bytes()),
        }
    }

    pub fn delete(&self) -> AppResult<()> {
        match &self.place {
            Place::Keychain => keychain::delete(self.name),
            Place::File(path) => match std::fs::remove_file(path) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.into()),
                _ => Ok(()),
            },
        }
    }
}

pub(crate) fn write_private(path: &Path, bytes: &[u8]) -> AppResult<()> {
    let parent = path
        .parent()
        .ok_or_else(|| AppError::msg("The key path has no folder."))?;
    std::fs::create_dir_all(parent)?;
    static NEXT: AtomicU64 = AtomicU64::new(0);
    // Starts with the name of the key file, which is how `guarded` knows it.
    let temp = path.with_extension(format!(
        "{}-{}.tmp",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let written = write_new(&temp, bytes).and_then(|()| std::fs::rename(&temp, path));
    if written.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    Ok(written?)
}

fn write_new(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()
}

#[cfg(target_os = "macos")]
mod keychain {
    use mood_protocol::handshake::Zeroizing;
    use security_framework::item::{ItemClass, ItemSearchOptions};
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };

    use super::KeyName;
    use crate::error::{AppError, AppResult};

    // errSecItemNotFound
    const NOT_FOUND: i32 = -25300;

    pub fn read(name: KeyName) -> AppResult<Option<Zeroizing<String>>> {
        match get_generic_password(name.service, name.account) {
            Ok(bytes) => {
                let bytes = Zeroizing::new(bytes);
                Ok(Some(Zeroizing::new(
                    String::from_utf8_lossy(&bytes).into_owned(),
                )))
            }
            Err(error) if error.code() == NOT_FOUND => Ok(None),
            Err(error) => Err(AppError::msg(format!(
                "Could not read {} from the keychain: {error}",
                name.what
            ))),
        }
    }

    pub fn exists(name: KeyName) -> AppResult<bool> {
        let found = ItemSearchOptions::new()
            .class(ItemClass::generic_password())
            .service(name.service)
            .account(name.account)
            .load_attributes(true)
            .search();
        match found {
            Ok(items) => Ok(!items.is_empty()),
            Err(error) if error.code() == NOT_FOUND => Ok(false),
            Err(error) => Err(AppError::msg(format!(
                "Could not look for {} in the keychain: {error}",
                name.what
            ))),
        }
    }

    pub fn write(name: KeyName, value: &str) -> AppResult<()> {
        set_generic_password(name.service, name.account, value.as_bytes()).map_err(|error| {
            AppError::msg(format!(
                "Could not save {} in the keychain: {error}",
                name.what
            ))
        })
    }

    pub fn delete(name: KeyName) -> AppResult<()> {
        match delete_generic_password(name.service, name.account) {
            Err(error) if error.code() != NOT_FOUND => Err(AppError::msg(format!(
                "Could not delete {} from the keychain: {error}",
                name.what
            ))),
            _ => Ok(()),
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod keychain {
    use mood_protocol::handshake::Zeroizing;

    use super::KeyName;
    use crate::error::{AppError, AppResult};

    fn only_on_macos<T>() -> AppResult<T> {
        Err(AppError::msg("The keychain is only used on macOS."))
    }

    pub fn read(_name: KeyName) -> AppResult<Option<Zeroizing<String>>> {
        only_on_macos()
    }

    pub fn exists(_name: KeyName) -> AppResult<bool> {
        only_on_macos()
    }

    pub fn write(_name: KeyName, _value: &str) -> AppResult<()> {
        only_on_macos()
    }

    pub fn delete(_name: KeyName) -> AppResult<()> {
        only_on_macos()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAME: KeyName = KeyName {
        service: "Mood Code test",
        account: "test",
        file: "linear-key",
        what: "the test key",
    };

    #[test]
    fn a_file_key_is_private_and_can_be_replaced_and_deleted() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::file(dir.path(), NAME);
        assert!(store.read().unwrap().is_none());
        store.write("first").unwrap();
        store.write("second").unwrap();
        assert_eq!(store.read().unwrap().unwrap().as_str(), "second");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(dir.path().join(NAME.file))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        store.delete().unwrap();
        store.delete().unwrap();
        assert!(store.read().unwrap().is_none());
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn writes_at_the_same_time_leave_one_whole_key() {
        let dir = tempfile::tempdir().unwrap();
        std::thread::scope(|scope| {
            for letter in ["a", "b", "c", "d", "e", "f", "g", "h"] {
                let store = KeyStore::file(dir.path(), NAME);
                scope.spawn(move || {
                    for _ in 0..20 {
                        store.write(&letter.repeat(400)).unwrap();
                    }
                });
            }
        });
        let key = std::fs::read_to_string(dir.path().join(NAME.file)).unwrap();
        assert_eq!(key, key[..1].repeat(400));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
