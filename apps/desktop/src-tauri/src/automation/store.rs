use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::github::cursor::RepoCursor;
use super::github::events::Happening;
use super::rules::{RuleKind, StandingRule};
use crate::error::AppResult;
use crate::workspace::fs::write_atomic;

const FILE_VERSION: u32 = 1;
// Kept after they are handled so a run can be tried again with the same event.
const HANDLED_KEPT: usize = 200;
const WAITING_KEPT: usize = 1_000;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum EventSource {
    Github { happening: Box<Happening> },
    WebCall { text: Option<String> },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StoredEvent {
    pub id: String,
    pub schedule_id: String,
    pub trigger_id: String,
    pub received_at: i64,
    // The page has written it into a run or a skipped line of History.
    pub handled: bool,
    // A test run's made-up values.
    #[serde(default)]
    pub sample: bool,
    pub source: EventSource,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct WebCalls {
    pub port: Option<u16>,
    // Automation → SHA-256 of its token, in hex. The token itself is shown once and never saved.
    pub tokens: BTreeMap<String, String>,
    // Automation → Unix ms of its calls in the last hour.
    pub calls: BTreeMap<String, Vec<i64>>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AutomationFile {
    version: u32,
    pub repos: BTreeMap<String, RepoCursor>,
    pub events: Vec<StoredEvent>,
    pub web_calls: WebCalls,
    pub rules: BTreeMap<String, Vec<StandingRule>>,
}

impl AutomationFile {
    // An unreadable file is set aside: its tokens and rules stop working rather than being guessed at.
    pub fn load(path: &Path) -> Self {
        let Ok(bytes) = std::fs::read(path) else {
            return Self::default();
        };
        serde_json::from_slice(&bytes).unwrap_or_else(|error| {
            eprintln!("The automations file could not be read and starts over: {error}");
            let _ = std::fs::rename(path, path.with_extension("broken.json"));
            Self::default()
        })
    }

    pub fn save(&mut self, path: &Path) -> AppResult<()> {
        self.version = FILE_VERSION;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        write_atomic(path, &serde_json::to_vec_pretty(self)?)
    }

    pub fn push_event(&mut self, event: StoredEvent) {
        self.events.push(event);
        for (handled, kept) in [(true, HANDLED_KEPT), (false, WAITING_KEPT)] {
            let count = self
                .events
                .iter()
                .filter(|event| event.handled == handled)
                .count();
            let mut excess = count.saturating_sub(kept);
            self.events.retain(|event| {
                let drop = excess > 0 && event.handled == handled;
                if drop {
                    excess -= 1;
                }
                !drop
            });
        }
    }

    pub fn forget(&mut self, schedule_id: &str) {
        self.events.retain(|event| event.schedule_id != schedule_id);
        self.web_calls.tokens.remove(schedule_id);
        self.web_calls.calls.remove(schedule_id);
        self.rules.remove(schedule_id);
    }

    pub fn add_rule(&mut self, schedule_id: &str, rule: RuleKind, now: i64) {
        let rules = self.rules.entry(schedule_id.to_string()).or_default();
        if !rules.iter().any(|known| known.rule == rule) {
            rules.push(StandingRule {
                id: uuid::Uuid::new_v4().to_string(),
                created_at: now,
                rule,
            });
        }
    }
}

pub fn file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("automations.json")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(id: &str, handled: bool) -> StoredEvent {
        StoredEvent {
            id: id.into(),
            schedule_id: "s1".into(),
            trigger_id: "t1".into(),
            received_at: 1,
            handled,
            sample: false,
            source: EventSource::WebCall { text: None },
        }
    }

    fn files(tool: &str) -> RuleKind {
        RuleKind::Files { tool: tool.into() }
    }

    #[test]
    fn the_file_survives_a_restart_and_a_broken_one_is_set_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = file_path(dir.path());
        let mut file = AutomationFile::default();
        file.push_event(event("e1", false));
        file.add_rule("s1", files("Edit"), 5);
        file.web_calls.tokens.insert("s1".into(), "ab".into());
        file.save(&path).unwrap();
        assert_eq!(AutomationFile::load(&path), file);
        std::fs::write(&path, "{broken").unwrap();
        assert_eq!(AutomationFile::load(&path), AutomationFile::default());
        assert!(dir.path().join("automations.broken.json").exists());
    }

    #[test]
    fn handled_events_are_bounded_and_waiting_ones_stay() {
        let mut file = AutomationFile::default();
        file.push_event(event("waiting", false));
        for n in 0..HANDLED_KEPT + 5 {
            file.push_event(event(&n.to_string(), true));
        }
        assert_eq!(file.events.len(), HANDLED_KEPT + 1);
        assert_eq!(file.events[0].id, "waiting");
        assert_eq!(file.events[1].id, "5");
    }

    #[test]
    fn rules_belong_to_one_automation_and_go_with_it() {
        let mut file = AutomationFile::default();
        file.add_rule("s1", files("Edit"), 1);
        file.add_rule("s1", files("Edit"), 2);
        file.add_rule("s2", files("Edit"), 3);
        assert_eq!(file.rules["s1"].len(), 1);
        file.push_event(event("e1", false));
        file.forget("s1");
        assert!(file.events.is_empty());
        assert_eq!(file.rules.keys().collect::<Vec<_>>(), ["s2"]);
    }
}
