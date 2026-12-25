use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::Service;
use crate::app::store::{check_not_blocked, read_own_file};
use crate::error::AppResult;
use crate::workspace::fs::write_atomic;

const FILE: &str = "connections.json";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Account {
    pub name: String,
    pub workspace: String,
}

// What is known about a connection. The key is never part of it, and neither is anything that repeats a key.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Record {
    pub account: Account,
    pub last_contact_at: Option<i64>,
    pub refused_at: Option<i64>,
    // Its key was found without a readable record. Nothing is saved for it until its account is known again.
    #[serde(skip)]
    pub is_found: bool,
    #[serde(flatten)]
    rest: Map<String, Value>,
}

impl Record {
    pub fn new(account: Account, now: i64) -> Self {
        Self {
            account,
            last_contact_at: Some(now),
            ..Self::default()
        }
    }

    pub fn found() -> Self {
        Self {
            is_found: true,
            ..Self::default()
        }
    }
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Records {
    known: BTreeMap<&'static str, Record>,
    // The file as it was read, by name. What this version cannot read goes back as it is.
    raw: Map<String, Value>,
    blocked: Option<String>,
}

fn path(data_dir: &Path) -> PathBuf {
    data_dir.join(FILE)
}

impl Records {
    pub fn get(&self, service: Service) -> Option<&Record> {
        self.known.get(service.id())
    }

    pub fn get_mut(&mut self, service: Service) -> Option<&mut Record> {
        self.known.get_mut(service.id())
    }

    pub fn set(&mut self, service: Service, record: Record) {
        self.known.insert(service.id(), record);
    }

    pub fn remove(&mut self, service: Service) {
        self.known.remove(service.id());
        self.raw.remove(service.id());
    }

    pub fn load(data_dir: &Path) -> Self {
        // It has no version: entries a newer app wrote are kept in `raw`.
        let file = read_own_file::<Map<String, Value>>(&path(data_dir), u32::MAX);
        let raw = file.value.unwrap_or_default();
        let known = Service::ALL
            .iter()
            .filter_map(|service| {
                let record = Record::deserialize(raw.get(service.id())?);
                record
                    .inspect_err(|error| {
                        eprintln!("One entry of connections.json could not be read: {error}");
                    })
                    .ok()
                    .map(|record| (service.id(), record))
            })
            .collect();
        Self {
            known,
            raw,
            blocked: file.blocked,
        }
    }

    pub fn save(&self, data_dir: &Path) -> AppResult<()> {
        check_not_blocked(self.blocked.as_ref())?;
        std::fs::create_dir_all(data_dir)?;
        let mut all = self.raw.clone();
        for (id, record) in self.known.iter().filter(|(_, record)| !record.is_found) {
            all.insert((*id).to_string(), serde_json::to_value(record)?);
        }
        write_atomic(&path(data_dir), &serde_json::to_vec_pretty(&all)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app::store::was_set_aside;

    #[test]
    fn what_a_newer_version_wrote_survives_a_save() {
        let dir = tempfile::tempdir().unwrap();
        let newer = r#"{"linear":{"account":{"name":"Ada","workspace":"Acme"},"later":1},"slack":{"app":"A1"}}"#;
        std::fs::write(path(dir.path()), newer).unwrap();
        let mut records = Records::load(dir.path());
        records.get_mut(Service::Linear).unwrap().refused_at = Some(5);
        records.save(dir.path()).unwrap();
        let saved: Value =
            serde_json::from_slice(&std::fs::read(path(dir.path())).unwrap()).unwrap();
        assert_eq!(saved["linear"]["later"], 1);
        assert_eq!(saved["linear"]["refusedAt"], 5);
        assert_eq!(saved["slack"]["app"], "A1");
    }

    #[test]
    fn a_damaged_entry_costs_no_other_and_is_written_back() {
        let dir = tempfile::tempdir().unwrap();
        let load = |text: &str| {
            std::fs::write(path(dir.path()), text).unwrap();
            Records::load(dir.path())
        };
        let mut records = load(r#"{"linear":{"account":{"name":"Ada"}},"slack":7}"#);
        assert_eq!(records.get(Service::Linear).unwrap().account.name, "Ada");
        records.get_mut(Service::Linear).unwrap().refused_at = Some(5);
        records.save(dir.path()).unwrap();
        let saved = || -> Value {
            serde_json::from_slice(&std::fs::read(path(dir.path())).unwrap()).unwrap()
        };
        assert_eq!(saved()["slack"], 7);

        let mut records = load(r#"{"linear":{"account":"Ada"},"slack":7}"#);
        assert_eq!(records.get(Service::Linear), None);
        records.set(Service::Linear, Record::found());
        records.save(dir.path()).unwrap();
        assert_eq!(saved()["linear"]["account"], "Ada");
        records.remove(Service::Linear);
        records.save(dir.path()).unwrap();
        assert_eq!(saved(), serde_json::json!({ "slack": 7 }));
    }

    #[test]
    fn a_broken_file_is_set_aside() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(path(dir.path()), "{broken").unwrap();
        assert_eq!(Records::load(dir.path()), Records::default());
        assert!(was_set_aside(dir.path(), FILE));
    }
}
