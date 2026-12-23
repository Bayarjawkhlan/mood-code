use std::sync::{Mutex, MutexGuard};

use tauri::State;
use tokio::process::{Child, Command};

use crate::error::{AppError, AppResult};

const CAFFEINATE: &str = "/usr/bin/caffeinate";
const PMSET: &str = "/usr/bin/pmset";

#[derive(Default)]
pub struct KeepAwake {
    child: Mutex<Option<Child>>,
}

impl KeepAwake {
    fn lock(&self) -> AppResult<MutexGuard<'_, Option<Child>>> {
        self.child
            .lock()
            .map_err(|_| AppError::msg("Keeping the Mac awake is unavailable."))
    }

    // `-w` ties caffeinate to this app, so a crash cannot leave the Mac kept awake.
    fn start(&self, pid: u32) -> AppResult<()> {
        let mut child = self.lock()?;
        if let Some(running) = child.as_mut()
            && running.try_wait()?.is_none()
        {
            return Ok(());
        }
        let spawned = Command::new(CAFFEINATE)
            .args(["-i", "-w", &pid.to_string()])
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| AppError::msg(format!("Could not keep the Mac awake: {error}")))?;
        *child = Some(spawned);
        Ok(())
    }

    async fn stop(&self) -> AppResult<()> {
        let taken = self.lock()?.take();
        if let Some(mut child) = taken {
            // Already exited is fine; kill() also reaps it.
            let _ = child.kill().await;
        }
        Ok(())
    }

    #[cfg(all(test, target_os = "macos"))]
    fn pid(&self) -> Option<u32> {
        self.lock().ok()?.as_ref().and_then(Child::id)
    }
}

fn is_on_battery(report: &str) -> bool {
    report
        .lines()
        .next()
        .is_some_and(|line| line.contains("'Battery Power'"))
}

#[tauri::command]
pub async fn power_on_battery() -> AppResult<bool> {
    if !cfg!(target_os = "macos") {
        return Ok(false);
    }
    let output = Command::new(PMSET)
        .args(["-g", "batt"])
        .kill_on_drop(true)
        .output()
        .await?;
    Ok(is_on_battery(&String::from_utf8_lossy(&output.stdout)))
}

#[tauri::command]
pub async fn power_keep_awake(state: State<'_, KeepAwake>, on: bool) -> AppResult<()> {
    if on && cfg!(target_os = "macos") {
        state.start(std::process::id())
    } else {
        state.stop().await
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    fn is_alive(pid: u32) -> bool {
        std::process::Command::new("ps")
            .args(["-p", &pid.to_string(), "-o", "comm="])
            .output()
            .map(|output| String::from_utf8_lossy(&output.stdout).contains("caffeinate"))
            .unwrap_or(false)
    }

    #[test]
    fn the_first_line_says_where_the_power_comes_from() {
        let battery = " -InternalBattery-0 (id=1)\t94%; discharging; 18:24 remaining present: true";
        assert!(is_on_battery(&format!(
            "Now drawing from 'Battery Power'\n{battery}"
        )));
        assert!(!is_on_battery(&format!(
            "Now drawing from 'AC Power'\n{battery}"
        )));
        assert!(!is_on_battery(""));
    }

    #[tokio::test]
    async fn caffeinate_starts_once_and_stops() {
        let keep = KeepAwake::default();
        keep.start(std::process::id()).unwrap();
        let pid = keep.pid().expect("caffeinate should be running");
        assert!(is_alive(pid));

        keep.start(std::process::id()).unwrap();
        assert_eq!(
            keep.pid(),
            Some(pid),
            "a second start must not spawn another"
        );

        keep.stop().await.unwrap();
        assert_eq!(keep.pid(), None);
        assert!(!is_alive(pid));

        keep.stop().await.unwrap();
    }
}
