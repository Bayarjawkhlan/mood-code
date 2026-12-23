use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use crate::error::{AppError, AppResult};
use crate::workspace::fs::write_atomic;

const FILE: &str = "user-plugins-loading.json";

#[derive(Default)]
struct Tools {
    // Loading now; each is on disk before its page starts, since a page that never ends its script stops the app too.
    loading: BTreeSet<String>,
    // Were still loading when the app last ended.
    stuck: BTreeSet<String>,
}

pub struct Loading {
    file: PathBuf,
    tools: Mutex<Tools>,
}

fn key(plugin: &str, tool: &str) -> String {
    format!("{plugin}/{tool}")
}

impl Loading {
    pub fn open(data: &std::path::Path) -> Self {
        let file = data.join(FILE);
        let stuck = std::fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            file,
            tools: Mutex::new(Tools {
                loading: BTreeSet::new(),
                stuck,
            }),
        }
    }

    fn lock(&self) -> AppResult<MutexGuard<'_, Tools>> {
        self.tools
            .lock()
            .map_err(|_| AppError::msg("Your plugins are unavailable. Restart Mood Code."))
    }

    fn save(&self, tools: &Tools) -> AppResult<()> {
        if let Some(folder) = self.file.parent() {
            std::fs::create_dir_all(folder)?;
        }
        let all: BTreeSet<&String> = tools.loading.union(&tools.stuck).collect();
        write_atomic(&self.file, &serde_json::to_vec(&all)?)
    }

    // Tells whether the tool was stuck, which it no longer is.
    pub fn start(&self, plugin: &str, tool: &str) -> AppResult<bool> {
        let mut tools = self.lock()?;
        let key = key(plugin, tool);
        let was_stuck = tools.stuck.remove(&key);
        tools.loading.insert(key);
        self.save(&tools)?;
        Ok(was_stuck)
    }

    pub fn end(&self, plugin: &str, tool: &str) -> AppResult<()> {
        let mut tools = self.lock()?;
        if tools.loading.remove(&key(plugin, tool)) {
            self.save(&tools)?;
        }
        Ok(())
    }

    pub fn forget(&self, plugin: &str) -> AppResult<()> {
        let mut tools = self.lock()?;
        let is_other = |key: &String| key.split('/').next() != Some(plugin);
        tools.loading.retain(is_other);
        tools.stuck.retain(is_other);
        self.save(&tools)
    }

    pub fn stuck(&self, plugin: &str) -> Vec<String> {
        self.lock()
            .map(|tools| {
                tools
                    .stuck
                    .iter()
                    .filter_map(|key| key.split_once('/'))
                    .filter(|(id, _)| *id == plugin)
                    .map(|(_, tool)| tool.to_owned())
                    .collect()
            })
            .unwrap_or_default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tool_that_never_answered_is_known_at_the_next_start() {
        let temp = tempfile::tempdir().unwrap();
        let first = Loading::open(temp.path());
        assert!(first.stuck("one").is_empty());
        assert!(!first.start("one", "good").unwrap());
        first.start("one", "loop").unwrap();
        first.start("two", "loop").unwrap();
        first.end("one", "good").unwrap();
        assert!(first.stuck("one").is_empty());

        let second = Loading::open(temp.path());
        assert_eq!(second.stuck("one"), ["loop"]);
        let third = Loading::open(temp.path());
        assert_eq!(third.stuck("one"), ["loop"]);
        assert!(third.start("one", "loop").unwrap());
        assert!(third.stuck("one").is_empty());
        assert_eq!(Loading::open(temp.path()).stuck("one"), ["loop"]);
        third.end("one", "loop").unwrap();
        third.forget("two").unwrap();
        assert!(Loading::open(temp.path()).stuck("one").is_empty());
        assert!(Loading::open(temp.path()).stuck("two").is_empty());
    }

    #[test]
    fn a_broken_file_marks_nothing() {
        let temp = tempfile::tempdir().unwrap();
        std::fs::write(temp.path().join(FILE), "not json").unwrap();
        assert!(Loading::open(temp.path()).stuck("one").is_empty());
    }
}
