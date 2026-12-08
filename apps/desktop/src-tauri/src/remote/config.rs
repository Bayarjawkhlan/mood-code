use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::workspace::fs::write_atomic;

pub const FILE: &str = "remote.json";
pub const VERSION: u32 = 1;
pub const DEFAULT_PORT: u16 = 47321;
const MAX_CUSTOM_ADDRESSES: usize = 8;
const MAX_ADDRESS_LEN: usize = 253;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ListenMode {
    #[default]
    All,
    Tailscale,
    // Reached only through an SSH tunnel from another desktop.
    Localhost,
}

// Set by which pairing the device redeemed, never by what it claims; devices saved before desktops are phones.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DeviceKind {
    #[default]
    Phone,
    Desktop,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedDevice {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub public_key: String,
    pub paired_at: u64,
    #[serde(default)]
    pub last_seen_at: Option<u64>,
    #[serde(default)]
    pub kind: DeviceKind,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RemoteConfig {
    pub version: u32,
    pub enabled: bool,
    pub port: u16,
    pub listen: ListenMode,
    pub custom_addresses: Vec<String>,
    pub devices: Vec<PairedDevice>,
}

impl Default for RemoteConfig {
    fn default() -> Self {
        Self {
            version: VERSION,
            enabled: false,
            port: DEFAULT_PORT,
            listen: ListenMode::All,
            custom_addresses: Vec::new(),
            devices: Vec::new(),
        }
    }
}

impl RemoteConfig {
    pub fn device(&self, id: &str) -> Option<&PairedDevice> {
        self.devices.iter().find(|device| device.id == id)
    }
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigPatch {
    pub enabled: Option<bool>,
    pub port: Option<u16>,
    pub listen: Option<ListenMode>,
    pub custom_addresses: Option<Vec<String>>,
}

pub fn parse(bytes: &[u8]) -> AppResult<RemoteConfig> {
    let config: RemoteConfig = serde_json::from_slice(bytes)?;
    if config.version > VERSION {
        return Err(AppError::msg(
            "remote.json was written by a newer Mood Code; update the app to change mobile connections",
        ));
    }
    Ok(config)
}

pub fn path(data_dir: &Path) -> PathBuf {
    data_dir.join(FILE)
}

// A missing file is the default; an unreadable one is set aside so the app still starts, with the server off.
pub fn load(data_dir: &Path) -> RemoteConfig {
    let file = path(data_dir);
    let bytes = match std::fs::read(&file) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return RemoteConfig::default();
        }
        Err(error) => {
            eprintln!("remote.json could not be read: {error}");
            return RemoteConfig::default();
        }
    };
    match parse(&bytes) {
        Ok(config) => config,
        Err(error) => {
            let backup = data_dir.join(format!("{FILE}.bad-{}", super::now_millis()));
            if let Err(rename) = std::fs::rename(&file, &backup) {
                eprintln!("remote.json could not be read ({error}) or set aside ({rename})");
            } else {
                eprintln!(
                    "remote.json could not be read ({error}); moved it to {}",
                    backup.display()
                );
            }
            RemoteConfig::default()
        }
    }
}

pub fn save(data_dir: &Path, config: &RemoteConfig) -> AppResult<()> {
    std::fs::create_dir_all(data_dir)?;
    write_atomic(&path(data_dir), &serde_json::to_vec_pretty(config)?)
}

fn clean_address(raw: &str) -> AppResult<Option<String>> {
    let address = raw.trim().trim_end_matches('.').to_ascii_lowercase();
    if address.is_empty() {
        return Ok(None);
    }
    let valid = address.len() <= MAX_ADDRESS_LEN
        && address.chars().all(|char| {
            char.is_ascii_alphanumeric() || matches!(char, '.' | '-' | ':' | '[' | ']')
        });
    if !valid {
        return Err(AppError::msg(format!(
            "\"{raw}\" is not a host name or IP address."
        )));
    }
    Ok(Some(address))
}

pub fn apply(config: &mut RemoteConfig, patch: ConfigPatch) -> AppResult<()> {
    if let Some(port) = patch.port {
        if port < 1024 {
            return Err(AppError::msg("Pick a port from 1024 to 65535."));
        }
        config.port = port;
    }
    if let Some(addresses) = patch.custom_addresses {
        let mut cleaned: Vec<String> = Vec::new();
        for address in addresses {
            if let Some(address) = clean_address(&address)?
                && !cleaned.contains(&address)
            {
                cleaned.push(address);
            }
        }
        if cleaned.len() > MAX_CUSTOM_ADDRESSES {
            return Err(AppError::msg(format!(
                "Add at most {MAX_CUSTOM_ADDRESSES} custom addresses."
            )));
        }
        config.custom_addresses = cleaned;
    }
    if let Some(enabled) = patch.enabled {
        config.enabled = enabled;
    }
    if let Some(listen) = patch.listen {
        config.listen = listen;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_empty_object_reads_as_the_defaults() {
        let config = parse(b"{}").unwrap();
        assert_eq!(config, RemoteConfig::default());
        assert!(!config.enabled);
        assert_eq!(config.port, DEFAULT_PORT);
    }

    #[test]
    fn a_saved_file_reads_back() {
        let raw = br#"{"version":1,"enabled":true,"port":50000,"listen":"tailscale","customAddresses":["home.example.com"],
            "requireConfirm":false,"devices":[{"id":"d1","name":"Pixel","platform":"android","publicKey":"AAAA",
            "pairedAt":5,"lastSeenAt":null}],"later":"ignored"}"#;
        let config = parse(raw).unwrap();
        assert!(config.enabled);
        assert_eq!(config.port, 50000);
        assert_eq!(config.listen, ListenMode::Tailscale);
        assert_eq!(config.device("d1").unwrap().name, "Pixel");
        assert_eq!(config.device("d1").unwrap().kind, DeviceKind::Phone);
        let again = parse(&serde_json::to_vec(&config).unwrap()).unwrap();
        assert_eq!(again, config);
    }

    #[test]
    fn a_newer_version_is_refused() {
        assert!(parse(br#"{"version":2}"#).is_err());
        assert!(parse(b"not json").is_err());
    }

    #[test]
    fn patches_check_the_port_and_clean_addresses() {
        let mut config = RemoteConfig::default();
        assert!(
            apply(
                &mut config,
                ConfigPatch {
                    port: Some(80),
                    ..ConfigPatch::default()
                }
            )
            .is_err()
        );
        apply(
            &mut config,
            ConfigPatch {
                enabled: Some(true),
                custom_addresses: Some(vec![
                    " Home.Example.com. ".into(),
                    "home.example.com".into(),
                    "".into(),
                    "203.0.113.7".into(),
                ]),
                ..ConfigPatch::default()
            },
        )
        .unwrap();
        assert!(config.enabled);
        assert_eq!(
            config.custom_addresses,
            vec!["home.example.com", "203.0.113.7"]
        );
        let bad = ConfigPatch {
            custom_addresses: Some(vec!["http://x/".into()]),
            ..ConfigPatch::default()
        };
        assert!(apply(&mut config, bad).is_err());
    }
}
