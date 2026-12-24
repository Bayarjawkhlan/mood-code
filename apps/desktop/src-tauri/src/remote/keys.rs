use mood_protocol::handshake::{StaticSecret, Zeroizing, decode, encode, random_secret};

use crate::error::{AppError, AppResult};
use crate::system::keys::{KeyName, KeyStore};

const SERVICE: &str = "Mood Code remote";

pub const SERVER_KEY: KeyName = KeyName {
    service: SERVICE,
    account: "desktop-key",
    file: "remote-key",
    what: "the pairing key",
};
pub const CLIENT_KEY: KeyName = KeyName {
    service: SERVICE,
    account: "environment-key",
    file: "environment-key",
    what: "the pairing key",
};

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
    match store.read()? {
        Some(text) => parse(&text),
        None => replace(store),
    }
}

pub fn replace(store: &KeyStore) -> AppResult<StaticSecret> {
    let secret = random()?;
    let bytes = Zeroizing::new(secret.to_bytes());
    store.write(&Zeroizing::new(encode(&bytes[..])))?;
    Ok(secret)
}

#[cfg(test)]
mod tests {
    use super::*;
    use mood_protocol::handshake::PublicKey;

    #[test]
    fn a_key_survives_a_reload_until_it_is_replaced() {
        let dir = tempfile::tempdir().unwrap();
        let store = KeyStore::file(dir.path(), SERVER_KEY);
        let first = load_or_create(&store).unwrap();
        let again = load_or_create(&store).unwrap();
        assert_eq!(PublicKey::from(&first), PublicKey::from(&again));
        let replaced = replace(&store).unwrap();
        assert_ne!(PublicKey::from(&first), PublicKey::from(&replaced));
    }
}
