use std::path::{Path, PathBuf};

// Rollouts live at `<CODEX_HOME>/sessions/YYYY/MM/DD/rollout-<time>-<thread>[_<spawned thread>].jsonl`.
// The copy overwrites: the account the session leaves holds the newest version of the thread.
pub fn copy_thread(from_home: &Path, to_home: &Path, thread_id: &str) -> std::io::Result<usize> {
    if from_home == to_home {
        return Ok(0);
    }
    let sessions = from_home.join("sessions");
    let mut copied = 0;
    for source in thread_files(&sessions, thread_id)? {
        let Ok(relative) = source.strip_prefix(&sessions) else {
            continue;
        };
        let target = to_home.join("sessions").join(relative);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::copy(&source, &target)?;
        copied += 1;
    }
    Ok(copied)
}

fn thread_files(dir: &Path, thread_id: &str) -> std::io::Result<Vec<PathBuf>> {
    let mut found = Vec::new();
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(found),
        Err(error) => return Err(error),
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            found.extend(thread_files(&path, thread_id)?);
        } else if is_thread_rollout(&path, thread_id) {
            found.push(path);
        }
    }
    Ok(found)
}

fn is_thread_rollout(path: &Path, thread_id: &str) -> bool {
    let Some(stem) = path
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_suffix(".jsonl"))
    else {
        return false;
    };
    stem.starts_with("rollout-")
        && (stem.ends_with(&format!("-{thread_id}")) || stem.contains(&format!("-{thread_id}_")))
}

#[cfg(test)]
mod tests {
    use super::*;

    const THREAD: &str = "01a23eec-b249-7370-959c-ba2e848ecd58";

    #[test]
    fn copies_the_thread_and_its_spawned_threads_to_the_same_place() {
        let from = tempfile::tempdir().unwrap();
        let to = tempfile::tempdir().unwrap();
        let day = from.path().join("sessions/2026/12/04");
        std::fs::create_dir_all(&day).unwrap();
        let main = format!("rollout-2026-12-04T10-40-29-{THREAD}.jsonl");
        let child = format!(
            "rollout-2026-12-04T10-40-36-{THREAD}_01a23eec-cf37-7951-880d-30bca0498797.jsonl"
        );
        let other = "rollout-2026-12-04T10-24-38-01a23ede-2fce-7cb0-90d6-a885c5ba938e.jsonl";
        for name in [main.as_str(), child.as_str(), other] {
            std::fs::write(day.join(name), name).unwrap();
        }
        let target_day = to.path().join("sessions/2026/12/04");
        std::fs::create_dir_all(&target_day).unwrap();
        std::fs::write(target_day.join(&main), "stale").unwrap();

        assert_eq!(copy_thread(from.path(), to.path(), THREAD).unwrap(), 2);
        assert_eq!(
            std::fs::read_to_string(target_day.join(&main)).unwrap(),
            main
        );
        assert!(target_day.join(&child).is_file());
        assert!(!target_day.join(other).exists());
    }

    #[test]
    fn a_thread_with_no_rollout_copies_nothing() {
        let from = tempfile::tempdir().unwrap();
        let to = tempfile::tempdir().unwrap();
        assert_eq!(copy_thread(from.path(), to.path(), THREAD).unwrap(), 0);
    }
}
