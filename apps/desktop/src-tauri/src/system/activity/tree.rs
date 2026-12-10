use std::collections::{HashMap, HashSet};

use serde::Serialize;

// Deeper than any real process chain; it only bounds a walk through a corrupt parent table.
const MAX_DEPTH: usize = 256;

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Owner {
    App,
    Thread {
        thread_id: String,
    },
    Server {
        label: String,
        thread_ids: Vec<String>,
    },
    Terminal {
        terminal_id: u32,
        window: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Root {
    pub pid: u32,
    // Set when the pid was cached: a live process with another start time reused the pid and is not this root.
    pub start: Option<u64>,
    pub owner: Owner,
}

impl Root {
    fn is(&self, proc: &Proc) -> bool {
        self.pid == proc.pid && self.start.is_none_or(|start| start == proc.start)
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Proc {
    pub pid: u32,
    pub parent: Option<u32>,
    pub start: u64,
    pub name: String,
    pub cpu: f32,
    pub memory: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RootUsage {
    pub owner: Owner,
    pub pid: u32,
    pub cpu: f32,
    pub memory: u64,
    pub processes: u32,
}

pub struct Table<'a> {
    by_pid: HashMap<u32, &'a Proc>,
}

impl<'a> Table<'a> {
    pub fn new(procs: &'a [Proc]) -> Self {
        Self {
            by_pid: procs.iter().map(|proc| (proc.pid, proc)).collect(),
        }
    }

    pub fn get(&self, pid: u32) -> Option<&'a Proc> {
        self.by_pid.get(&pid).copied()
    }

    // A parent that started after its child is a reused pid (Windows keeps stale parent ids), not the real parent.
    fn parent(&self, proc: &Proc) -> Option<&'a Proc> {
        let parent = self.get(proc.parent?)?;
        (parent.pid != proc.pid && parent.start <= proc.start).then_some(parent)
    }

    pub fn nearest_root<'r>(&self, pid: u32, roots: &'r [Root]) -> Option<&'r Root> {
        let by_pid: HashMap<u32, &Root> = roots.iter().map(|root| (root.pid, root)).collect();
        self.nearest_in(pid, &by_pid)
    }

    fn nearest_in<'r>(&self, pid: u32, roots: &HashMap<u32, &'r Root>) -> Option<&'r Root> {
        let mut current = self.get(pid)?;
        for _ in 0..MAX_DEPTH {
            if let Some(root) = roots.get(&current.pid).filter(|root| root.is(current)) {
                return Some(root);
            }
            current = self.parent(current)?;
        }
        None
    }

    pub fn subtree(&self, pid: u32) -> Vec<u32> {
        let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
        for proc in self.by_pid.values() {
            if let Some(parent) = self.parent(proc) {
                children.entry(parent.pid).or_default().push(proc.pid);
            }
        }
        let mut seen = HashSet::new();
        let mut queue = vec![pid];
        let mut out = Vec::new();
        while let Some(next) = queue.pop() {
            if !seen.insert(next) || self.get(next).is_none() {
                continue;
            }
            out.push(next);
            if let Some(kids) = children.get(&next) {
                queue.extend(kids);
            }
        }
        out
    }
}

// Every process counts toward the nearest root above it, so a root nested in another's tree keeps its own processes.
pub fn measure(procs: &[Proc], roots: &[Root]) -> Vec<RootUsage> {
    let table = Table::new(procs);
    let by_pid: HashMap<u32, &Root> = roots.iter().map(|root| (root.pid, root)).collect();
    let mut usage: Vec<RootUsage> = roots
        .iter()
        .filter(|root| table.get(root.pid).is_some_and(|proc| root.is(proc)))
        .map(|root| RootUsage {
            owner: root.owner.clone(),
            pid: root.pid,
            cpu: 0.0,
            memory: 0,
            processes: 0,
        })
        .collect();
    let index: HashMap<u32, usize> = usage
        .iter()
        .enumerate()
        .map(|(index, row)| (row.pid, index))
        .collect();
    for proc in procs {
        let Some(root) = table.nearest_in(proc.pid, &by_pid) else {
            continue;
        };
        if let Some(row) = index.get(&root.pid).and_then(|&at| usage.get_mut(at)) {
            row.cpu += proc.cpu;
            row.memory += proc.memory;
            row.processes += 1;
        }
    }
    usage
}

// Memory and process count of a process and everything under it; `None` once it is gone.
pub fn tree_memory(table: &Table<'_>, pid: u32) -> Option<(u64, u32)> {
    table.get(pid)?;
    let pids = table.subtree(pid);
    let memory = pids
        .iter()
        .filter_map(|pid| table.get(*pid))
        .map(|proc| proc.memory)
        .sum();
    Some((memory, u32::try_from(pids.len()).unwrap_or(u32::MAX)))
}

// Only a process under one of Mood Code's own agents, servers or terminals; never the app itself or anything else.
pub fn stoppable(table: &Table<'_>, pid: u32, roots: &[Root]) -> bool {
    table
        .nearest_root(pid, roots)
        .is_some_and(|root| root.owner != Owner::App)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn proc(pid: u32, parent: Option<u32>, memory: u64) -> Proc {
        Proc {
            pid,
            parent,
            start: u64::from(pid),
            name: format!("p{pid}"),
            cpu: 1.0,
            memory,
        }
    }

    fn thread(pid: u32, id: &str) -> Root {
        Root {
            pid,
            start: None,
            owner: Owner::Thread {
                thread_id: id.to_string(),
            },
        }
    }

    fn app(pid: u32) -> Root {
        Root {
            pid,
            start: None,
            owner: Owner::App,
        }
    }

    // 1 launchd, 10 app, 20 agent → 21 shell → 22 dev server, 30 terminal → 31 job, 40 unrelated.
    fn table() -> Vec<Proc> {
        vec![
            proc(1, None, 1),
            proc(10, Some(1), 100),
            proc(20, Some(10), 200),
            proc(21, Some(20), 10),
            proc(22, Some(21), 1000),
            proc(30, Some(10), 30),
            proc(31, Some(30), 300),
            proc(40, Some(1), 4000),
            proc(11, Some(10), 5),
        ]
    }

    fn roots() -> Vec<Root> {
        vec![
            thread(20, "t1"),
            Root {
                pid: 30,
                start: None,
                owner: Owner::Terminal {
                    terminal_id: 1,
                    window: None,
                },
            },
            app(10),
        ]
    }

    #[test]
    fn each_root_sums_its_whole_tree_and_the_app_keeps_the_rest() {
        let usage = measure(&table(), &roots());
        let memory: Vec<(u32, u64, u32)> = usage
            .iter()
            .map(|row| (row.pid, row.memory, row.processes))
            .collect();
        assert_eq!(memory, vec![(20, 1210, 3), (30, 330, 2), (10, 105, 2)]);
    }

    #[test]
    fn a_gone_root_has_no_row() {
        let mut roots = roots();
        roots.push(thread(99, "gone"));
        assert!(measure(&table(), &roots).iter().all(|row| row.pid != 99));
    }

    #[test]
    fn a_nested_root_keeps_its_own_processes() {
        let mut roots = roots();
        roots.push(thread(22, "inner"));
        let usage = measure(&table(), &roots);
        let of = |pid| {
            usage
                .iter()
                .find(|row| row.pid == pid)
                .map(|row| row.memory)
        };
        assert_eq!(of(20), Some(210));
        assert_eq!(of(22), Some(1000));
    }

    #[test]
    fn a_reused_parent_pid_is_not_a_parent() {
        let mut procs = table();
        // Pid 50 claims parent 20, but 20 started after it: the real parent is gone and its pid was reused.
        procs.push(Proc {
            start: 5,
            ..proc(50, Some(20), 7)
        });
        let usage = measure(&procs, &roots());
        assert_eq!(usage[0].memory, 1210);
        let table = Table::new(&procs);
        assert!(!table.subtree(20).contains(&50));
    }

    #[test]
    fn tree_memory_sums_a_process_and_its_descendants() {
        let procs = table();
        let table = Table::new(&procs);
        assert_eq!(tree_memory(&table, 20), Some((1210, 3)));
        assert_eq!(tree_memory(&table, 22), Some((1000, 1)));
        assert_eq!(tree_memory(&table, 99), None);
    }

    #[test]
    fn subtree_lists_the_root_and_every_descendant() {
        let procs = table();
        let table = Table::new(&procs);
        let mut pids = table.subtree(20);
        pids.sort_unstable();
        assert_eq!(pids, vec![20, 21, 22]);
        assert!(table.subtree(99).is_empty());
    }

    #[test]
    fn a_parent_cycle_ends() {
        let procs = vec![
            Proc {
                start: 0,
                ..proc(5, Some(6), 1)
            },
            Proc {
                start: 0,
                ..proc(6, Some(5), 1)
            },
        ];
        let table = Table::new(&procs);
        assert!(table.nearest_root(5, &[app(10)]).is_none());
        assert_eq!(table.subtree(5).len(), 2);
    }

    #[test]
    fn stop_reaches_only_processes_under_mood_codes_own_roots() {
        let procs = table();
        let table = Table::new(&procs);
        let roots = roots();
        assert!(stoppable(&table, 20, &roots));
        assert!(stoppable(&table, 22, &roots));
        assert!(stoppable(&table, 31, &roots));
        assert!(!stoppable(&table, 10, &roots), "the app itself");
        assert!(!stoppable(&table, 11, &roots), "the app's own helpers");
        assert!(!stoppable(&table, 40, &roots), "another app");
        assert!(!stoppable(&table, 1, &roots), "launchd");
        assert!(!stoppable(&table, 12345, &roots), "an unknown pid");
    }

    #[test]
    fn a_cached_root_whose_pid_was_reused_is_refused() {
        let mut procs = table();
        // Thread t2's agent was pid 60, started at 60; it died and an unrelated program now runs as pid 60.
        procs.push(Proc {
            start: 900,
            ..proc(60, Some(1), 7)
        });
        procs.push(Proc {
            start: 901,
            ..proc(61, Some(60), 7)
        });
        let table = Table::new(&procs);
        let mut roots = roots();
        roots.push(Root {
            start: Some(60),
            ..thread(60, "t2")
        });
        assert!(!stoppable(&table, 60, &roots), "the reused pid");
        assert!(!stoppable(&table, 61, &roots), "its child");
        assert!(measure(&procs, &roots).iter().all(|row| row.pid != 60));
        if let Some(root) = roots.last_mut() {
            root.start = Some(900);
        }
        assert!(
            stoppable(&table, 61, &roots),
            "the same process still matches"
        );
    }
}
