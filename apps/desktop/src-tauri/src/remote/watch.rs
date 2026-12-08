use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use mood_protocol::Event;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use tokio::sync::oneshot;

use super::hub::ConnId;
use crate::error::{AppError, AppResult};
use crate::workspace::fs::is_hidden;

// One event per window keeps a build or an install that touches thousands of files from filling the 256-frame queue.
const FLUSH_EVERY: Duration = Duration::from_millis(300);
const MAX_PATHS_PER_EVENT: usize = 500;
const MAX_WATCHES_PER_CONN: usize = 8;

struct Watch {
    _watcher: RecommendedWatcher,
    // Dropping it ends the flush task.
    _stop: oneshot::Sender<()>,
}

#[derive(Default)]
pub struct FileWatches(Mutex<HashMap<(ConnId, String), Watch>>);

pub fn changed_path(root: &Path, path: &Path) -> Option<String> {
    let inside = path.strip_prefix(root).ok()?;
    if inside.components().any(|part| is_hidden(part.as_os_str()))
        || path.to_string_lossy().ends_with(".mood-tmp")
    {
        return None;
    }
    Some(inside.to_string_lossy().replace('\\', "/"))
}

fn take(pending: &Mutex<BTreeSet<String>>) -> Vec<String> {
    pending
        .lock()
        .map(|mut paths| std::mem::take(&mut *paths).into_iter().collect())
        .unwrap_or_default()
}

impl FileWatches {
    pub fn watch(
        &self,
        conn: ConnId,
        project_id: String,
        root: &Path,
        send: impl Fn(Event) + Send + 'static,
    ) -> AppResult<()> {
        let mut watches = self
            .0
            .lock()
            .map_err(|_| AppError::msg("File watching is unavailable."))?;
        let key = (conn, project_id.clone());
        if watches.contains_key(&key) {
            return Ok(());
        }
        if watches.keys().filter(|(id, _)| *id == conn).count() >= MAX_WATCHES_PER_CONN {
            return Err(AppError::msg(format!(
                "A desktop can watch at most {MAX_WATCHES_PER_CONN} projects at once."
            )));
        }
        let root: PathBuf = root.canonicalize()?;
        let pending = Arc::new(Mutex::new(BTreeSet::new()));
        let collected = Arc::clone(&pending);
        let watched_root = root.clone();
        let mut watcher =
            notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
                let Ok(event) = result else { return };
                let Ok(mut paths) = collected.lock() else {
                    return;
                };
                for path in &event.paths {
                    if paths.len() >= MAX_PATHS_PER_EVENT {
                        break;
                    }
                    if let Some(changed) = changed_path(&watched_root, path) {
                        paths.insert(changed);
                    }
                }
            })?;
        watcher.watch(&root, RecursiveMode::Recursive)?;
        let (stop, mut stopped) = oneshot::channel::<()>();
        tauri::async_runtime::spawn(async move {
            let mut tick = tokio::time::interval(FLUSH_EVERY);
            loop {
                tokio::select! {
                    _ = &mut stopped => return,
                    _ = tick.tick() => {}
                }
                let paths = take(&pending);
                if !paths.is_empty() {
                    send(Event::FilesChanged {
                        project_id: project_id.clone(),
                        paths,
                    });
                }
            }
        });
        watches.insert(
            key,
            Watch {
                _watcher: watcher,
                _stop: stop,
            },
        );
        Ok(())
    }

    pub fn unwatch(&self, conn: ConnId, project_id: &str) {
        if let Ok(mut watches) = self.0.lock() {
            watches.remove(&(conn, project_id.to_owned()));
        }
    }

    pub fn forget_conn(&self, conn: ConnId) {
        if let Ok(mut watches) = self.0.lock() {
            watches.retain(|(id, _), _| *id != conn);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changed_paths_are_relative_and_skip_git_and_temp_files() {
        let root = Path::new("/p");
        assert_eq!(
            changed_path(root, Path::new("/p/src/main.rs")).as_deref(),
            Some("src/main.rs")
        );
        assert_eq!(changed_path(root, Path::new("/p")).as_deref(), Some(""));
        assert_eq!(changed_path(root, Path::new("/p/.git/index")), None);
        assert_eq!(changed_path(root, Path::new("/p/a/.DS_Store")), None);
        assert_eq!(changed_path(root, Path::new("/p/a.rs.mood-tmp")), None);
        assert_eq!(changed_path(root, Path::new("/elsewhere/x")), None);
    }
}
