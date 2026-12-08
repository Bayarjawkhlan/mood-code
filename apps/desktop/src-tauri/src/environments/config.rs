use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::ssh::SshTarget;
use crate::error::{AppError, AppResult};
use crate::workspace::fs::write_atomic;

pub const FILE: &str = "environments.json";
pub const VERSION: u32 = 1;
const MAX_NAME_CHARS: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Via {
    #[default]
    Link,
    Ssh,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedEnvironment {
    pub id: String,
    pub name: String,
    pub machine_name: String,
    pub addresses: Vec<String>,
    pub port: u16,
    pub remote_key: String,
    pub device_id: String,
    #[serde(default)]
    pub via: Via,
    // Set when `via` is SSH: `port` is then the server's port on the other machine, reached through a tunnel.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ssh: Option<SshTarget>,
    pub added_at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct EnvironmentsConfig {
    pub version: u32,
    pub environments: Vec<SavedEnvironment>,
}

impl Default for EnvironmentsConfig {
    fn default() -> Self {
        Self {
            version: VERSION,
            environments: Vec::new(),
        }
    }
}

impl EnvironmentsConfig {
    pub fn get(&self, id: &str) -> Option<&SavedEnvironment> {
        self.environments
            .iter()
            .find(|environment| environment.id == id)
    }
}

pub fn parse(bytes: &[u8]) -> AppResult<EnvironmentsConfig> {
    let config: EnvironmentsConfig = serde_json::from_slice(bytes)?;
    if config.version > VERSION {
        return Err(AppError::msg(
            "environments.json was written by a newer Mood Code; update the app to change environments",
        ));
    }
    Ok(config)
}

fn path(data_dir: &Path) -> PathBuf {
    data_dir.join(FILE)
}

// A missing file is no environments; an unreadable one is set aside so the app still starts.
pub fn load(data_dir: &Path) -> EnvironmentsConfig {
    let file = path(data_dir);
    let bytes = match std::fs::read(&file) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return EnvironmentsConfig::default();
        }
        Err(error) => {
            eprintln!("environments.json could not be read: {error}");
            return EnvironmentsConfig::default();
        }
    };
    match parse(&bytes) {
        Ok(config) => config,
        Err(error) => {
            let backup = data_dir.join(format!("{FILE}.bad-{}", crate::remote::now_millis()));
            if let Err(rename) = std::fs::rename(&file, &backup) {
                eprintln!("environments.json could not be read ({error}) or set aside ({rename})");
            } else {
                eprintln!(
                    "environments.json could not be read ({error}); moved it to {}",
                    backup.display()
                );
            }
            EnvironmentsConfig::default()
        }
    }
}

pub fn save(data_dir: &Path, config: &EnvironmentsConfig) -> AppResult<()> {
    std::fs::create_dir_all(data_dir)?;
    write_atomic(&path(data_dir), &serde_json::to_vec_pretty(config)?)
}

pub fn clean_name(name: &str) -> AppResult<String> {
    let cleaned: String = name
        .chars()
        .filter(|char| !char.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(MAX_NAME_CHARS)
        .collect();
    if cleaned.is_empty() {
        return Err(AppError::msg("Give the environment a name."));
    }
    Ok(cleaned)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_empty_object_reads_as_no_environments() {
        let config = parse(b"{}").unwrap();
        assert_eq!(config, EnvironmentsConfig::default());
    }

    #[test]
    fn a_saved_file_reads_back_and_a_newer_one_is_refused() {
        let raw = br#"{"version":1,"environments":[{"id":"e1","name":"Studio","machineName":"Studio",
            "addresses":["192.168.1.9"],"port":47321,"remoteKey":"AAAA","deviceId":"d1","addedAt":5,"later":1}]}"#;
        let config = parse(raw).unwrap();
        let environment = config.get("e1").unwrap();
        assert_eq!(environment.via, Via::Link);
        assert_eq!(environment.port, 47321);
        assert_eq!(
            parse(&serde_json::to_vec(&config).unwrap()).unwrap(),
            config
        );
        assert!(parse(br#"{"version":2}"#).is_err());
        assert!(parse(b"not json").is_err());
    }

    #[test]
    fn an_ssh_environment_keeps_its_target() {
        let raw = br#"{"version":1,"environments":[{"id":"e2","name":"Pi","machineName":"pi","addresses":[],
            "port":47321,"remoteKey":"AAAA","deviceId":"d2","via":"ssh","ssh":{"host":"pi","user":"me","port":2222},
            "addedAt":5}]}"#;
        let config = parse(raw).unwrap();
        let environment = config.get("e2").unwrap();
        assert_eq!(environment.via, Via::Ssh);
        let ssh = environment.ssh.as_ref().unwrap();
        assert_eq!(
            (ssh.host.as_str(), ssh.user.as_deref(), ssh.port),
            ("pi", Some("me"), Some(2222))
        );
        assert_eq!(
            parse(&serde_json::to_vec(&config).unwrap()).unwrap(),
            config
        );
    }

    #[test]
    fn names_are_trimmed_and_never_empty() {
        assert_eq!(clean_name("  Studio\n").unwrap(), "Studio");
        assert!(clean_name(" \t ").is_err());
        assert_eq!(clean_name(&"x".repeat(100)).unwrap().len(), MAX_NAME_CHARS);
    }
}
