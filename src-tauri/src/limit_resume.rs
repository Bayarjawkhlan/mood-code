use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use chrono::Utc;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Notify;

use crate::error::{AppError, AppResult};

const DUE_EVENT: &str = "limit-resume-due";
// A limit window resets on the provider's clock; a minute later it has surely rolled over on ours too.
const GRACE_MS: i64 = 60_000;
// Monotonic sleeps stop while the Mac sleeps, so the loop re-reads the wall clock at least this often.
const GUARD_TICK: Duration = Duration::from_secs(30);

#[derive(Default)]
pub struct LimitResumes {
    entries: Mutex<HashMap<String, i64>>,
    changed: Notify,
}

impl LimitResumes {
    fn with_entries<T>(&self, change: impl FnOnce(&mut HashMap<String, i64>) -> T) -> AppResult<T> {
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| AppError::msg("The usage limit timer is unavailable"))?;
        Ok(change(&mut entries))
    }
}

fn resume_at(resets_at: i64, now: i64) -> i64 {
    resets_at.max(now).saturating_add(GRACE_MS)
}

fn take_due(entries: &mut HashMap<String, i64>, now: i64) -> Vec<String> {
    let mut due: Vec<String> = entries
        .iter()
        .filter(|(_, at)| **at <= now)
        .map(|(id, _)| id.clone())
        .collect();
    due.sort();
    for id in &due {
        entries.remove(id);
    }
    due
}

fn next_wait(entries: &HashMap<String, i64>, now: i64) -> Duration {
    entries.values().min().map_or(GUARD_TICK, |at| {
        let millis = u64::try_from(at - now + 5).unwrap_or(0);
        Duration::from_millis(millis).min(GUARD_TICK)
    })
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move { run_loop(app).await });
}

async fn run_loop(app: AppHandle) {
    let resumes = app.state::<LimitResumes>();
    loop {
        let now = Utc::now().timestamp_millis();
        let (due, wait) = resumes
            .with_entries(|entries| (take_due(entries, now), next_wait(entries, now)))
            .unwrap_or_else(|_| (Vec::new(), GUARD_TICK));
        for session_id in due {
            if let Err(error) = app.emit(DUE_EVENT, &session_id) {
                eprintln!("Could not send a usage limit resume to the window: {error}");
            }
        }
        tokio::select! {
            () = tokio::time::sleep(wait) => {}
            () = resumes.changed.notified() => {}
        }
    }
}

#[tauri::command]
pub async fn limit_resume_set(
    state: State<'_, LimitResumes>,
    session_id: String,
    resets_at: i64,
) -> AppResult<i64> {
    let at = resume_at(resets_at, Utc::now().timestamp_millis());
    state.with_entries(|entries| entries.insert(session_id, at))?;
    state.changed.notify_one();
    Ok(at)
}

#[tauri::command]
pub async fn limit_resume_clear(
    state: State<'_, LimitResumes>,
    session_id: String,
) -> AppResult<()> {
    state.with_entries(|entries| entries.remove(&session_id))?;
    state.changed.notify_one();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resumes_a_minute_after_the_reset() {
        assert_eq!(resume_at(1_000_000, 500_000), 1_060_000);
    }

    #[test]
    fn a_reset_in_the_past_resumes_a_minute_from_now() {
        assert_eq!(resume_at(1_000_000, 2_000_000), 2_060_000);
    }

    #[test]
    fn takes_only_due_entries_once() {
        let mut entries = HashMap::from([
            ("b".to_string(), 100),
            ("a".to_string(), 50),
            ("later".to_string(), 500),
        ]);
        assert_eq!(take_due(&mut entries, 100), vec!["a", "b"]);
        assert_eq!(take_due(&mut entries, 100), Vec::<String>::new());
        assert_eq!(entries.len(), 1);
        assert_eq!(take_due(&mut entries, 10_000), vec!["later"]);
        assert!(entries.is_empty());
    }

    #[test]
    fn waits_for_the_soonest_entry_but_never_past_the_guard_tick() {
        assert_eq!(next_wait(&HashMap::new(), 0), GUARD_TICK);
        let soon = HashMap::from([("a".to_string(), 1_000), ("b".to_string(), 9_000)]);
        assert_eq!(next_wait(&soon, 0), Duration::from_millis(1_005));
        let far = HashMap::from([("a".to_string(), 3_600_000)]);
        assert_eq!(next_wait(&far, 0), GUARD_TICK);
        let overdue = HashMap::from([("a".to_string(), 0)]);
        assert_eq!(next_wait(&overdue, 1_000), Duration::ZERO);
    }
}
