use std::collections::HashMap;
use std::sync::Mutex;

// Above every local pty id, so a phone's terminal id says on its own whether the shell runs on an environment.
pub const FIRST_RELAYED: u32 = 1 << 31;
// Bounds the table if an environment keeps opening shells that never exit while phones are connected.
const MAX_RELAYED: usize = 256;

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct RelayTarget {
    pub environment_id: String,
    pub terminal_id: String,
}

#[derive(Default)]
struct Table {
    next: u32,
    by_target: HashMap<RelayTarget, u32>,
    by_id: HashMap<u32, RelayTarget>,
}

#[derive(Default)]
pub struct Relays(Mutex<Table>);

impl Relays {
    pub fn id_for(&self, target: RelayTarget) -> Option<u32> {
        let mut table = self.0.lock().ok()?;
        if let Some(id) = table.by_target.get(&target) {
            return Some(*id);
        }
        if table.by_id.len() >= MAX_RELAYED {
            return None;
        }
        let id = FIRST_RELAYED + table.next % FIRST_RELAYED;
        table.next = table.next.wrapping_add(1);
        table.by_target.insert(target.clone(), id);
        table.by_id.insert(id, target);
        Some(id)
    }

    pub fn target(&self, id: u32) -> Option<RelayTarget> {
        self.0.lock().ok()?.by_id.get(&id).cloned()
    }

    pub fn remove(&self, target: &RelayTarget) -> Option<u32> {
        let mut table = self.0.lock().ok()?;
        let id = table.by_target.remove(target)?;
        table.by_id.remove(&id);
        Some(id)
    }

    pub fn remove_environment(&self, environment_id: &str) -> Vec<u32> {
        let Ok(mut table) = self.0.lock() else {
            return Vec::new();
        };
        let gone: Vec<RelayTarget> = table
            .by_target
            .keys()
            .filter(|target| target.environment_id == environment_id)
            .cloned()
            .collect();
        gone.iter()
            .filter_map(|target| {
                let id = table.by_target.remove(target)?;
                table.by_id.remove(&id);
                Some(id)
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(environment: &str, terminal: &str) -> RelayTarget {
        RelayTarget {
            environment_id: environment.into(),
            terminal_id: terminal.into(),
        }
    }

    #[test]
    fn a_remote_terminal_keeps_one_id_above_local_ones() {
        let relays = Relays::default();
        let first = relays.id_for(target("env", "3")).unwrap();
        assert!(first >= FIRST_RELAYED);
        assert_eq!(relays.id_for(target("env", "3")), Some(first));
        let other = relays.id_for(target("other", "3")).unwrap();
        assert_ne!(first, other);
        assert_eq!(relays.target(first), Some(target("env", "3")));
        assert_eq!(relays.remove(&target("env", "3")), Some(first));
        assert_eq!(relays.target(first), None);
    }

    #[test]
    fn an_environment_going_offline_drops_only_its_terminals() {
        let relays = Relays::default();
        let gone = relays.id_for(target("env", "1")).unwrap();
        let kept = relays.id_for(target("other", "1")).unwrap();
        assert_eq!(relays.remove_environment("env"), vec![gone]);
        assert!(relays.target(gone).is_none());
        assert!(relays.target(kept).is_some());
    }

    #[test]
    fn the_table_is_bounded() {
        let relays = Relays::default();
        for index in 0..MAX_RELAYED {
            assert!(relays.id_for(target("env", &index.to_string())).is_some());
        }
        assert_eq!(relays.id_for(target("env", "one more")), None);
    }
}
