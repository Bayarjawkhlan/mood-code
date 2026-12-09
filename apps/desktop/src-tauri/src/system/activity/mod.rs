pub mod ports;
pub mod tree;

use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, Signal, System};
use tauri::State;

use crate::agents::SessionHost;
use crate::error::{AppError, AppResult, blocking};
use crate::terminal::Terminals;
use tree::{Owner, Proc, Root, RootUsage, Table};

// sysinfo needs two samples this far apart before a process's CPU share means anything.
const FIRST_SAMPLE_GAP: Duration = Duration::from_millis(250);
const STOP_GRACE: Duration = Duration::from_secs(2);

// Held only while the panel is open; `activity_close` drops it, so nothing is measured while it is closed.
#[derive(Default, Clone)]
pub struct Activity(Arc<Mutex<Option<System>>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySnapshot {
    total_memory: u64,
    rows: Vec<RootUsage>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PortRow {
    port: u16,
    addresses: Vec<String>,
    pid: Option<u32>,
    process: String,
    owner: Option<Owner>,
}

fn app_root() -> Root {
    Root {
        pid: std::process::id(),
        start: None,
        owner: Owner::App,
    }
}

fn start_time(pid: u32) -> Option<u64> {
    let mut system = System::new().ok()?;
    let pid = Pid::from_u32(pid);
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[pid]),
        true,
        ProcessRefreshKind::nothing().without_tasks(),
    );
    system.process(pid).map(sysinfo::Process::start_time)
}

// Reading a new agent's start time touches the process table, so this runs off the async runtime.
fn roots(host: &SessionHost, terminals: Vec<Root>) -> Vec<Root> {
    let mut roots = host.process_roots(start_time);
    roots.extend(terminals);
    roots.push(app_root());
    roots
}

fn procs(system: &System) -> Vec<Proc> {
    system
        .processes()
        .values()
        .filter(|process| process.thread_kind().is_none())
        .map(|process| Proc {
            pid: process.pid().as_u32(),
            parent: process.parent().map(Pid::as_u32),
            start: process.start_time(),
            name: process.name().to_string_lossy().into_owned(),
            cpu: process.cpu_usage(),
            memory: process.memory(),
        })
        .collect()
}

// Memory needs one read, unlike CPU, so this takes no panel state and keeps no process table afterwards.
pub fn trees_memory(pids: &[u32]) -> AppResult<Vec<(u32, u64, u32)>> {
    let mut system = System::new()
        .map_err(|error| AppError::msg(format!("Could not read processes: {error}")))?;
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().without_tasks().with_memory(),
    );
    let procs = procs(&system);
    let table = Table::new(&procs);
    Ok(pids
        .iter()
        .filter_map(|&pid| {
            let (memory, processes) = tree::tree_memory(&table, pid)?;
            Some((pid, memory, processes))
        })
        .collect())
}

fn refresh(system: &mut System, usage: bool) {
    let kind = ProcessRefreshKind::nothing().without_tasks();
    let kind = if usage {
        kind.with_cpu().with_memory()
    } else {
        kind
    };
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
}

fn with_system<T>(activity: &Activity, read: impl FnOnce(&mut System) -> T) -> AppResult<T> {
    let mut slot = activity
        .0
        .lock()
        .map_err(|_| AppError::msg("The activity monitor is unavailable."))?;
    let system = match slot.as_mut() {
        Some(system) => system,
        None => {
            let mut system = System::new()
                .map_err(|error| AppError::msg(format!("Could not read processes: {error}")))?;
            refresh(&mut system, true);
            std::thread::sleep(FIRST_SAMPLE_GAP);
            slot.insert(system)
        }
    };
    Ok(read(system))
}

fn snapshot(activity: &Activity, roots: &[Root]) -> AppResult<ActivitySnapshot> {
    with_system(activity, |system| {
        refresh(system, true);
        system.refresh_memory();
        ActivitySnapshot {
            total_memory: system.total_memory(),
            rows: tree::measure(&procs(system), roots),
        }
    })
}

fn port_rows(activity: &Activity, roots: &[Root]) -> AppResult<Vec<PortRow>> {
    let listeners = ports::merge(ports::list());
    with_system(activity, |system| {
        refresh(system, false);
        let procs = procs(system);
        let table = Table::new(&procs);
        listeners
            .into_iter()
            .map(|listener| {
                let proc = listener.pid.and_then(|pid| table.get(pid));
                PortRow {
                    port: listener.port,
                    addresses: listener.addresses,
                    pid: listener.pid,
                    process: listener
                        .process
                        .or_else(|| proc.map(|proc| proc.name.clone()))
                        .unwrap_or_default(),
                    owner: listener
                        .pid
                        .and_then(|pid| table.nearest_root(pid, roots))
                        .map(|root| root.owner.clone()),
                }
            })
            .collect()
    })
}

// The pid comes from the web view, so it is checked against a fresh process table: only a process under one of Mood
// Code's own agents, servers or terminals is ever signalled, never the app or another program.
fn stop(pid: u32, roots: &[Root]) -> AppResult<()> {
    let mut system = System::new()
        .map_err(|error| AppError::msg(format!("Could not read processes: {error}")))?;
    refresh(&mut system, false);
    let procs = procs(&system);
    let table = Table::new(&procs);
    if !tree::stoppable(&table, pid, roots) {
        return Err(AppError::msg(
            "Only processes Mood Code started can be stopped here.",
        ));
    }
    let targets: Vec<(Pid, u64)> = table
        .subtree(pid)
        .into_iter()
        .filter_map(|pid| table.get(pid))
        .map(|proc| (Pid::from_u32(proc.pid), proc.start))
        .collect();
    for (pid, _) in &targets {
        if let Some(process) = system.process(*pid)
            && process.kill_with(Signal::Term).is_none()
        {
            process.kill();
        }
    }
    std::thread::spawn(move || {
        std::thread::sleep(STOP_GRACE);
        force_kill(&mut system, &targets);
    });
    Ok(())
}

#[tauri::command]
pub async fn activity_read(
    activity: State<'_, Activity>,
    host: State<'_, SessionHost>,
    terminals: State<'_, Terminals>,
) -> AppResult<ActivitySnapshot> {
    let (host, terminals) = (host.inner().clone(), terminals.process_roots());
    let activity = activity.inner().clone();
    blocking(move || snapshot(&activity, &roots(&host, terminals))).await
}

#[tauri::command]
pub async fn activity_ports(
    activity: State<'_, Activity>,
    host: State<'_, SessionHost>,
    terminals: State<'_, Terminals>,
) -> AppResult<Vec<PortRow>> {
    let (host, terminals) = (host.inner().clone(), terminals.process_roots());
    let activity = activity.inner().clone();
    blocking(move || port_rows(&activity, &roots(&host, terminals))).await
}

#[tauri::command]
pub async fn activity_close(activity: State<'_, Activity>) -> AppResult<()> {
    if let Ok(mut slot) = activity.0.lock() {
        *slot = None;
    }
    Ok(())
}

#[tauri::command]
pub async fn activity_stop(
    pid: u32,
    host: State<'_, SessionHost>,
    terminals: State<'_, Terminals>,
) -> AppResult<()> {
    let (host, terminals) = (host.inner().clone(), terminals.process_roots());
    blocking(move || stop(pid, &roots(&host, terminals))).await
}

// A pid that now has another start time was reused by a new process, which is left alone.
fn force_kill(system: &mut System, targets: &[(Pid, u64)]) {
    let pids: Vec<Pid> = targets.iter().map(|(pid, _)| *pid).collect();
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&pids),
        true,
        ProcessRefreshKind::nothing().without_tasks(),
    );
    let started: HashSet<(Pid, u64)> = targets.iter().copied().collect();
    for (pid, process) in system.processes() {
        if started.contains(&(*pid, process.start_time())) {
            process.kill();
        }
    }
}
