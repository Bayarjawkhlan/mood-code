mod claude;
mod codex;
mod cursor;
mod gemini;
mod index;
mod opencode;
mod reader;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::agents::AgentKind;
use crate::error::{AppError, AppResult, blocking};
use crate::providers::usage::scan::wal_path;
use crate::providers::{Instance, Providers, accounts};

use index::{FoundFile, FoundSession, Index, Matches, Query, SourceCount};
use reader::{Entry, Root, Session, Source, modified_millis, reader_for, truncate};

const INDEX_FILE: &str = "cli-history.db";
const CHANGED_EVENT: &str = "cli-history-changed";
const RESULTS_LIMIT: usize = 300;
// Files are parsed and written in batches, newest first, so recent sessions are searchable while older ones index.
const BATCH: usize = 48;
const CHANGE_DEBOUNCE: Duration = Duration::from_secs(2);
const STARTUP_DELAY: Duration = Duration::from_secs(20);
const ENTRY_TEXT_LIMIT: usize = 20_000;
const ENTRIES_LIMIT: usize = 3_000;
// Mood Code's model catalog opens throwaway sessions in this folder (`agents::scratch_cwd`).
const CATALOG_FOLDER: &str = "mood-code-catalog";

#[derive(Default)]
struct Refresh {
    running: bool,
    again: bool,
}

struct Watching {
    _watcher: notify::RecommendedWatcher,
}

#[derive(Default)]
struct Inner {
    index: Mutex<Option<Index>>,
    refresh: Mutex<Refresh>,
    refreshed: AtomicBool,
    watching: Mutex<Option<Watching>>,
}

#[derive(Default, Clone)]
pub struct CliHistory(Arc<Inner>);

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    source: Source,
    supported: bool,
    can_resume: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    sessions: Vec<FoundSession>,
    counts: Vec<SourceCount>,
    total: usize,
    sources: Vec<SourceInfo>,
    indexing: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    source: Source,
    id: String,
    title: Option<String>,
    cwd: Option<String>,
    cwd_exists: bool,
    branch: Option<String>,
    model: Option<String>,
    started_at: Option<i64>,
    updated_at: Option<i64>,
    turns: usize,
    config_dir: Option<String>,
    can_resume: bool,
    entries: Vec<Entry>,
    truncated: bool,
}

fn poisoned(error: impl std::fmt::Display) -> AppError {
    AppError::msg(error.to_string())
}

fn index_error(error: rusqlite::Error) -> AppError {
    AppError::msg(format!("Could not read the session index: {error}"))
}

impl CliHistory {
    fn with_index<T>(
        &self,
        app: &AppHandle,
        run: impl FnOnce(&mut Index) -> AppResult<T>,
    ) -> AppResult<T> {
        let mut guard = self.0.index.lock().map_err(poisoned)?;
        if guard.is_none() {
            *guard = Some(open_index(&crate::app::store::data_dir(app)?)?);
        }
        let index = guard
            .as_mut()
            .ok_or_else(|| AppError::msg("The session index is not open"))?;
        run(index)
    }

    fn is_indexing(&self) -> bool {
        self.0.refresh.lock().is_ok_and(|refresh| refresh.running)
    }

    fn request_refresh(&self, app: &AppHandle) {
        let Ok(mut refresh) = self.0.refresh.lock() else {
            return;
        };
        if refresh.running {
            refresh.again = true;
            return;
        }
        refresh.running = true;
        drop(refresh);
        let history = self.clone();
        let app = app.clone();
        std::thread::spawn(move || {
            loop {
                if let Err(error) = history.refresh(&app) {
                    eprintln!("Could not index the agent CLI sessions: {error}");
                }
                history.0.refreshed.store(true, Ordering::SeqCst);
                let Ok(mut refresh) = history.0.refresh.lock() else {
                    return;
                };
                if !std::mem::take(&mut refresh.again) {
                    refresh.running = false;
                    break;
                }
            }
            let _ = app.emit(CHANGED_EVENT, ());
        });
    }

    fn refresh(&self, app: &AppHandle) -> AppResult<()> {
        let roots = roots(&app.state::<Providers>().list()?);
        let own = own_folders(app)?;
        let found = discover(&roots);
        let known = self.with_index(app, |index| index.known_files().map_err(index_error))?;
        let present: HashSet<&Path> = found.iter().map(|file| file.path.as_path()).collect();
        let gone: Vec<PathBuf> = known
            .keys()
            .filter(|path| !present.contains(path.as_path()))
            .cloned()
            .collect();
        let mut stale: Vec<FoundFile> = found
            .into_iter()
            .filter(|file| known.get(&file.path) != Some(&(file.size, file.modified)))
            .collect();
        stale.sort_by_key(|file| std::cmp::Reverse(file.modified));
        if !gone.is_empty() {
            self.with_index(app, |index| index.write(&gone, &[]).map_err(index_error))?;
        }
        for batch in stale.chunks(BATCH) {
            let mut read = read_all(batch);
            for (_, sessions) in &mut read {
                sessions.retain(|session| !is_own_folder(session.cwd.as_deref(), &own));
            }
            self.with_index(app, |index| index.write(&[], &read).map_err(index_error))?;
            let _ = app.emit(CHANGED_EVENT, ());
        }
        Ok(())
    }
}

fn open_index(data_dir: &Path) -> AppResult<Index> {
    std::fs::create_dir_all(data_dir)?;
    let path = data_dir.join(INDEX_FILE);
    // The index holds whole transcripts, so it is readable by the user only.
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .mode(0o600)
            .open(&path)?;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
    }
    Index::open(&path).map_err(index_error)
}

fn own_folders(app: &AppHandle) -> AppResult<Vec<PathBuf>> {
    Ok(vec![
        crate::app::store::data_dir(app)?,
        crate::app::store::user_dir(app)?,
    ])
}

fn is_own_folder(cwd: Option<&str>, own: &[PathBuf]) -> bool {
    let Some(cwd) = cwd else { return false };
    let path = Path::new(cwd);
    path.file_name().is_some_and(|name| name == CATALOG_FOLDER)
        || own.iter().any(|dir| path.starts_with(dir))
}

fn roots(instances: &[Instance]) -> Vec<Root> {
    let mut folders: Vec<(AgentKind, Option<String>)> = [
        AgentKind::Claude,
        AgentKind::Codex,
        AgentKind::Gemini,
        AgentKind::OpenCode,
    ]
    .into_iter()
    .map(|kind| (kind, None))
    .collect();
    folders.extend(
        instances
            .iter()
            .filter(|instance| instance.config_dir.is_some())
            .map(|instance| (instance.kind, instance.config_dir.clone())),
    );
    folders.dedup();
    let home = accounts::home();
    let mut roots = Vec::new();
    for (kind, dir) in folders {
        let Ok(base) = accounts::config_path(kind, dir.as_deref()) else {
            continue;
        };
        let mut add = |source: Source, path: PathBuf| {
            roots.push(Root {
                source,
                path,
                config_dir: dir.clone(),
            });
        };
        match kind {
            AgentKind::Claude => {
                add(Source::Claude, base.join("projects"));
                if dir.is_none()
                    && let Some(home) = &home
                {
                    add(Source::Claude, home.join(".config/claude/projects"));
                }
            }
            AgentKind::Codex => {
                add(Source::Codex, base.join("sessions"));
                add(Source::Codex, base.join("archived_sessions"));
            }
            AgentKind::Gemini => add(Source::Gemini, base.join(".gemini/tmp")),
            AgentKind::OpenCode => {
                let data = match &dir {
                    Some(dir) => Some(PathBuf::from(dir).join("data")),
                    None => std::env::var_os("XDG_DATA_HOME")
                        .map(PathBuf::from)
                        .or_else(|| home.as_ref().map(|home| home.join(".local/share"))),
                };
                if let Some(data) = data {
                    add(Source::OpenCode, data.join("opencode/opencode.db"));
                }
            }
            _ => {}
        }
    }
    if let Some(home) = home {
        roots.push(Root {
            source: Source::Cursor,
            path: home.join(".cursor/chats"),
            config_dir: None,
        });
        roots.push(Root {
            source: Source::Antigravity,
            path: home.join(".gemini/antigravity/conversations"),
            config_dir: None,
        });
    }
    roots
}

fn discover(roots: &[Root]) -> Vec<FoundFile> {
    let mut found: HashMap<PathBuf, FoundFile> = HashMap::new();
    for root in roots {
        let Some(reader) = reader_for(root.source) else {
            continue;
        };
        let mut paths = Vec::new();
        reader.discover(&root.path, &mut paths);
        for path in paths {
            let Some(file) = found_file(root, path) else {
                continue;
            };
            found.entry(file.path.clone()).or_insert(file);
        }
    }
    found.into_values().collect()
}

// A database's newest rows sit in its `-wal` first, so the pair is the file's signature.
fn found_file(root: &Root, path: PathBuf) -> Option<FoundFile> {
    let metadata = std::fs::metadata(&path).ok()?;
    let wal = wal_path(&path);
    let wal_size = std::fs::metadata(&wal).map_or(0, |wal| wal.len());
    let modified = modified_millis(&path)?.max(modified_millis(&wal).unwrap_or(0));
    Some(FoundFile {
        source: root.source,
        size: metadata.len() + wal_size,
        modified,
        config_dir: root.config_dir.clone(),
        path,
    })
}

fn read_all(files: &[FoundFile]) -> Vec<(FoundFile, Vec<Session>)> {
    let workers = std::thread::available_parallelism()
        .map_or(4, usize::from)
        .clamp(1, 8)
        .min(files.len().max(1));
    let next = std::sync::atomic::AtomicUsize::new(0);
    let results = Mutex::new(Vec::with_capacity(files.len()));
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    let at = next.fetch_add(1, Ordering::Relaxed);
                    let Some(file) = files.get(at) else { break };
                    let Some(reader) = reader_for(file.source) else {
                        continue;
                    };
                    // A file that cannot be read is not recorded, so the next refresh tries it again.
                    match reader.read(&file.path) {
                        Ok(sessions) => {
                            if let Ok(mut done) = results.lock() {
                                done.push((file.clone(), sessions));
                            }
                        }
                        Err(error) => {
                            eprintln!(
                                "Could not read the session {}: {error}",
                                file.path.display()
                            );
                        }
                    }
                }
            });
        }
    });
    results.into_inner().unwrap_or_default()
}

fn sources_on_disk(roots: &[Root]) -> Vec<SourceInfo> {
    Source::ALL
        .into_iter()
        .filter(|source| {
            roots
                .iter()
                .any(|root| root.source == *source && root.path.exists())
                // Antigravity is listed as soon as it is installed, to say it cannot be read.
                || (*source == Source::Antigravity
                    && roots.iter().any(|root| {
                        root.source == *source && root.path.parent().is_some_and(Path::exists)
                    }))
        })
        .map(|source| SourceInfo {
            source,
            supported: reader_for(source).is_some(),
            can_resume: source.can_resume(),
        })
        .collect()
}

fn watch_paths(roots: &[Root]) -> Vec<(PathBuf, RecursiveMode)> {
    roots
        .iter()
        .filter(|root| reader_for(root.source).is_some() && root.path.exists())
        .filter_map(|root| match root.source {
            // OpenCode's folder also holds git snapshots that change on every turn; only the database matters.
            Source::OpenCode => root
                .path
                .parent()
                .map(|dir| (dir.to_path_buf(), RecursiveMode::NonRecursive)),
            _ => Some((root.path.clone(), RecursiveMode::Recursive)),
        })
        .collect()
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(STARTUP_DELAY);
        app.state::<CliHistory>().request_refresh(&app);
    });
}

#[tauri::command]
pub async fn cli_history_search(
    app: AppHandle,
    history: State<'_, CliHistory>,
    providers: State<'_, Providers>,
    query: String,
    source: Option<Source>,
    exclude: Vec<String>,
) -> AppResult<SearchResponse> {
    if !history.0.refreshed.load(Ordering::SeqCst) {
        history.request_refresh(&app);
    }
    let roots = roots(&providers.list()?);
    let history = history.inner().clone();
    let indexing = history.is_indexing();
    blocking(move || {
        let exclude: HashSet<String> = exclude.into_iter().collect();
        let Matches {
            mut sessions,
            counts,
            total,
        } = history.with_index(&app, |index| {
            index
                .search(&Query {
                    text: &query,
                    source,
                    exclude: &exclude,
                    limit: RESULTS_LIMIT,
                })
                .map_err(index_error)
        })?;
        for session in &mut sessions {
            session.cwd_exists = session
                .cwd
                .as_deref()
                .is_some_and(|cwd| Path::new(cwd).is_dir());
        }
        Ok(SearchResponse {
            sessions,
            counts,
            total,
            sources: sources_on_disk(&roots),
            indexing,
        })
    })
    .await
}

#[tauri::command]
pub async fn cli_history_transcript(
    app: AppHandle,
    history: State<'_, CliHistory>,
    source: Source,
    id: String,
) -> AppResult<Transcript> {
    let history = history.inner().clone();
    blocking(move || {
        let location = history
            .with_index(&app, |index| {
                index.location(source, &id).map_err(index_error)
            })?
            .ok_or_else(|| AppError::msg("This session is no longer on this Mac."))?;
        let reader = reader_for(source)
            .ok_or_else(|| AppError::msg("Mood Code cannot read this agent's sessions yet."))?;
        let session = reader
            .read(&location.path)
            .map_err(|error| AppError::msg(format!("Could not read the session: {error}")))?
            .into_iter()
            .find(|session| session.id == id)
            .ok_or_else(|| AppError::msg("This session is no longer on this Mac."))?;
        Ok(transcript_of(source, session, location.config_dir))
    })
    .await
}

fn transcript_of(source: Source, session: Session, config_dir: Option<String>) -> Transcript {
    let turns = session.prompts().count();
    let truncated = session.entries.len() > ENTRIES_LIMIT;
    let entries = session
        .entries
        .into_iter()
        .take(ENTRIES_LIMIT)
        .map(|entry| match entry {
            Entry::Prompt { text, at } => Entry::Prompt {
                text: truncate(&text, ENTRY_TEXT_LIMIT),
                at,
            },
            Entry::Reply { text } => Entry::Reply {
                text: truncate(&text, ENTRY_TEXT_LIMIT),
            },
            tool @ Entry::Tool { .. } => tool,
        })
        .collect();
    Transcript {
        source,
        id: session.id,
        title: session.title,
        cwd_exists: session
            .cwd
            .as_deref()
            .is_some_and(|cwd| Path::new(cwd).is_dir()),
        cwd: session.cwd,
        branch: session.branch,
        model: session.model,
        started_at: session.started_at,
        updated_at: session.updated_at,
        turns,
        config_dir,
        can_resume: source.can_resume(),
        entries,
        truncated,
    }
}

// A burst of writes (an agent mid-turn appends every second) becomes one refresh once the folders are quiet.
fn watch(
    app: &AppHandle,
    history: &CliHistory,
    paths: &[(PathBuf, RecursiveMode)],
) -> AppResult<notify::RecommendedWatcher> {
    let (sender, receiver) = mpsc::channel::<()>();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        if result.is_ok() {
            let _ = sender.send(());
        }
    })?;
    for (path, mode) in paths {
        watcher.watch(path, *mode)?;
    }
    let app = app.clone();
    let history = history.clone();
    std::thread::spawn(move || {
        while receiver.recv().is_ok() {
            while receiver.recv_timeout(CHANGE_DEBOUNCE).is_ok() {}
            history.request_refresh(&app);
        }
    });
    Ok(watcher)
}

#[tauri::command]
pub async fn cli_history_watch(
    app: AppHandle,
    history: State<'_, CliHistory>,
    providers: State<'_, Providers>,
) -> AppResult<()> {
    history.request_refresh(&app);
    let paths = watch_paths(&roots(&providers.list()?));
    let mut watching = history.0.watching.lock().map_err(poisoned)?;
    if watching.is_none() {
        // A watcher that cannot start only means no live refresh; the next open refreshes again.
        match watch(&app, &history, &paths) {
            Ok(watcher) => *watching = Some(Watching { _watcher: watcher }),
            Err(error) => eprintln!("Could not watch the agent CLI sessions: {error}"),
        }
    }
    Ok(())
}

#[tauri::command]
pub fn cli_history_unwatch(history: State<'_, CliHistory>) -> AppResult<()> {
    *history.0.watching.lock().map_err(poisoned)? = None;
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub fn fixture(path: &str) -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/cli_history")
            .join(path)
    }

    fn root(source: Source, path: &str) -> Root {
        Root {
            source,
            path: fixture(path),
            config_dir: None,
        }
    }

    #[test]
    fn every_fixture_source_is_discovered_and_read() {
        let roots = [
            root(Source::Claude, "claude/projects"),
            root(Source::Codex, "codex/sessions"),
            root(Source::Gemini, "gemini/tmp"),
        ];
        let files = discover(&roots);
        assert_eq!(files.len(), 6);
        let read = read_all(&files);
        let sessions: usize = read.iter().map(|(_, sessions)| sessions.len()).sum();
        // The Mood Code Codex thread is left out.
        assert_eq!(sessions, 5);
    }

    #[test]
    fn mood_code_folders_are_not_sessions_to_find() {
        let own = [
            PathBuf::from("/Users/me/Library/Application Support/mood"),
            PathBuf::from("/Users/me/.mood-code"),
        ];
        assert!(is_own_folder(
            Some("/Users/me/.mood-code/schedules/1"),
            &own
        ));
        assert!(is_own_folder(
            Some("/private/var/folders/T/mood-code-catalog"),
            &own
        ));
        assert!(!is_own_folder(Some("/Users/me/projects/mood-code"), &own));
        assert!(!is_own_folder(None, &own));
    }

    #[test]
    fn a_missing_source_folder_hides_the_source() {
        let roots = [
            root(Source::Claude, "claude/projects"),
            root(Source::Codex, "nowhere"),
        ];
        let sources: Vec<Source> = sources_on_disk(&roots)
            .iter()
            .map(|info| info.source)
            .collect();
        assert_eq!(sources, vec![Source::Claude]);
    }

    #[test]
    fn long_transcripts_are_capped_for_the_web_view() {
        let session = Session {
            id: "s".into(),
            entries: vec![
                Entry::Reply {
                    text: "x".repeat(ENTRY_TEXT_LIMIT + 10),
                };
                ENTRIES_LIMIT + 1
            ],
            ..Session::default()
        };
        let transcript = transcript_of(Source::Claude, session, None);
        assert!(transcript.truncated);
        assert_eq!(transcript.entries.len(), ENTRIES_LIMIT);
        let Entry::Reply { text } = &transcript.entries[0] else {
            panic!("a reply")
        };
        assert_eq!(text.chars().count(), ENTRY_TEXT_LIMIT + 1);
    }
}
