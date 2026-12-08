mod framing;
pub mod resolve;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State, Window, WindowEvent};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;

use crate::app::store;
use crate::error::{AppError, AppResult, blocking};
use crate::formatter::download::{self, Release};
use crate::system::process::{in_own_group, kill_group};
use framing::{FrameReader, encode};
use resolve::{SERVER, TYPESCRIPT, TypescriptSource};

const STDERR_LINES: usize = 20;

#[derive(Serialize, Clone)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LspEvent {
    Message {
        body: String,
    },
    Download {
        name: &'static str,
        downloaded: u64,
        total: u64,
    },
    Exited {
        code: Option<i32>,
        stderr: String,
    },
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    name: &'static str,
    server_version: &'static str,
    typescript_version: String,
    source: TypescriptSource,
    tsserver_path: String,
    node_path: String,
    initialization_options: serde_json::Value,
}

#[derive(Serialize, Debug)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LspStart {
    Started { server: ServerInfo },
    NoNode,
}

struct Running {
    pid: Option<u32>,
    input: mpsc::UnboundedSender<Vec<u8>>,
    stopped: Arc<AtomicBool>,
}

impl Running {
    fn kill(&self) {
        self.stopped.store(true, Ordering::Release);
        kill_group(self.pid);
    }
}

#[derive(Default)]
struct Registry {
    servers: HashMap<String, Running>,
    // The newest start per project; a start that finishes after a newer start or a stop is thrown away.
    latest: HashMap<String, u64>,
    next_start: u64,
}

#[derive(Default)]
pub struct LanguageServers {
    registry: Mutex<Registry>,
    installing: tokio::sync::Mutex<()>,
}

fn unavailable() -> AppError {
    AppError::msg("The language server list is unavailable. Restart Mood Code.")
}

impl LanguageServers {
    fn begin(&self, root: &str) -> AppResult<u64> {
        let mut registry = self.registry.lock().map_err(|_| unavailable())?;
        if let Some(old) = registry.servers.remove(root) {
            old.kill();
        }
        registry.next_start += 1;
        let id = registry.next_start;
        registry.latest.insert(root.to_string(), id);
        Ok(id)
    }

    fn finish(&self, root: &str, id: u64, running: Running) -> AppResult<()> {
        let mut registry = self.registry.lock().map_err(|_| unavailable())?;
        if registry.latest.get(root) != Some(&id) {
            running.kill();
            return Err(AppError::msg(
                "The language server was stopped while it started.",
            ));
        }
        registry.servers.insert(root.to_string(), running);
        Ok(())
    }

    fn stop(&self, root: &str) -> AppResult<()> {
        let mut registry = self.registry.lock().map_err(|_| unavailable())?;
        registry.latest.remove(root);
        if let Some(old) = registry.servers.remove(root) {
            old.kill();
        }
        Ok(())
    }

    fn send(&self, root: &str, messages: Vec<String>) -> AppResult<()> {
        let registry = self.registry.lock().map_err(|_| unavailable())?;
        let running = registry
            .servers
            .get(root)
            .ok_or_else(|| AppError::msg("The language server for this project is not running."))?;
        for message in messages {
            running
                .input
                .send(encode(&message))
                .map_err(|_| AppError::msg("The language server has stopped."))?;
        }
        Ok(())
    }

    fn stop_window(&self, label: &str) {
        let prefix = server_key(label, "");
        let mut registry = self
            .registry
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        registry.latest.retain(|key, _| !key.starts_with(&prefix));
        registry.servers.retain(|key, running| {
            let keep = !key.starts_with(&prefix);
            if !keep {
                running.kill();
            }
            keep
        });
    }

    // Called when the app exits, when async tasks no longer run.
    pub fn kill_all_now(&self) {
        let registry = self
            .registry
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        for running in registry.servers.values() {
            running.kill();
        }
    }
}

// Each window runs its own server per project, since a server answers on the channel of the window that started it.
fn server_key(label: &str, root: &str) -> String {
    format!("{label}\n{root}")
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if let WindowEvent::Destroyed = event {
        window
            .state::<LanguageServers>()
            .stop_window(window.label());
    }
}

fn managed_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(store::data_dir(app)?.join("language-servers"))
}

async fn ensure(
    managed: &Path,
    release: &'static Release,
    installing: &tokio::sync::Mutex<()>,
    on_event: &Channel<LspEvent>,
) -> AppResult<PathBuf> {
    let path = download::binary_path(managed, release);
    if path.is_file() {
        return Ok(path);
    }
    let _guard = installing.lock().await;
    if path.is_file() {
        return Ok(path);
    }
    download::install(managed, release, |progress| {
        let _ = on_event.send(LspEvent::Download {
            name: release.name,
            downloaded: progress.downloaded,
            total: progress.total,
        });
    })
    .await
}

fn spawn_output(
    child: tokio::process::Child,
    stdout: tokio::process::ChildStdout,
    stderr: tokio::process::ChildStderr,
    stopped: Arc<AtomicBool>,
    on_event: Channel<LspEvent>,
) {
    let tail = Arc::new(Mutex::new(VecDeque::<String>::new()));
    let tail_writer = Arc::clone(&tail);
    tauri::async_runtime::spawn(async move {
        let mut lines = tokio::io::BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Ok(mut tail) = tail_writer.lock() {
                if tail.len() == STDERR_LINES {
                    tail.pop_front();
                }
                tail.push_back(line);
            }
        }
    });
    tauri::async_runtime::spawn(async move {
        let mut child = child;
        let mut stdout = stdout;
        let mut reader = FrameReader::default();
        let mut chunk = vec![0u8; 64 * 1024];
        loop {
            match stdout.read(&mut chunk).await {
                Ok(0) | Err(_) => break,
                Ok(read) => reader.push(&chunk[..read]),
            }
            loop {
                match reader.next_frame() {
                    Ok(Some(body)) => {
                        let _ = on_event.send(LspEvent::Message { body });
                    }
                    Ok(None) => break,
                    Err(error) => eprintln!("language server output skipped: {error}"),
                }
            }
        }
        let code = child.wait().await.ok().and_then(|status| status.code());
        if stopped.load(Ordering::Acquire) {
            return;
        }
        let stderr = tail
            .lock()
            .map(|lines| lines.iter().cloned().collect::<Vec<_>>().join("\n"))
            .unwrap_or_default();
        let _ = on_event.send(LspEvent::Exited { code, stderr });
    });
}

fn spawn_input(mut stdin: tokio::process::ChildStdin) -> mpsc::UnboundedSender<Vec<u8>> {
    let (input, mut frames) = mpsc::unbounded_channel::<Vec<u8>>();
    tauri::async_runtime::spawn(async move {
        while let Some(frame) = frames.recv().await {
            if stdin.write_all(&frame).await.is_err() || stdin.flush().await.is_err() {
                break;
            }
        }
    });
    input
}

#[tauri::command]
pub async fn lsp_start(
    app: AppHandle,
    window: Window,
    servers: State<'_, LanguageServers>,
    root: String,
    file: String,
    on_event: Channel<LspEvent>,
) -> AppResult<LspStart> {
    let key = server_key(window.label(), &root);
    let id = servers.begin(&key)?;
    let (root_path, file_path) = (PathBuf::from(&root), PathBuf::from(&file));
    let (project, node) = blocking(move || {
        Ok((
            resolve::project_typescript(&root_path, &file_path),
            resolve::find_node(),
        ))
    })
    .await?;
    let Some(node) = node else {
        return Ok(LspStart::NoNode);
    };
    let managed = managed_dir(&app)?;
    let cli = ensure(&managed, &SERVER, &servers.installing, &on_event).await?;
    let (tsserver, typescript_version, source) = match project {
        Some(project) => (project.tsserver, project.version, TypescriptSource::Project),
        None => (
            ensure(&managed, &TYPESCRIPT, &servers.installing, &on_event).await?,
            TYPESCRIPT.version.to_string(),
            TypescriptSource::Bundled,
        ),
    };

    let mut command = tokio::process::Command::new(&node);
    command
        .arg(&cli)
        .arg("--stdio")
        .current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    in_own_group(&mut command);
    let mut child = command.spawn().map_err(|error| {
        AppError::msg(format!(
            "Could not start the TypeScript language server: {error}"
        ))
    })?;
    let (Some(stdin), Some(stdout), Some(stderr)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err(AppError::msg(
            "Could not connect to the TypeScript language server.",
        ));
    };
    let stopped = Arc::new(AtomicBool::new(false));
    let running = Running {
        pid: child.id(),
        input: spawn_input(stdin),
        stopped: Arc::clone(&stopped),
    };
    spawn_output(child, stdout, stderr, stopped, on_event);
    servers.finish(&key, id, running)?;

    let tsserver_path = tsserver.to_string_lossy().into_owned();
    Ok(LspStart::Started {
        server: ServerInfo {
            name: SERVER.name,
            server_version: SERVER.version,
            typescript_version,
            source,
            initialization_options: serde_json::json!({
                "tsserver": { "path": tsserver_path },
                "preferences": { "includeCompletionsForModuleExports": true }
            }),
            tsserver_path,
            node_path: node.to_string_lossy().into_owned(),
        },
    })
}

#[tauri::command]
pub async fn lsp_send(
    window: Window,
    servers: State<'_, LanguageServers>,
    root: String,
    messages: Vec<String>,
) -> AppResult<()> {
    servers.send(&server_key(window.label(), &root), messages)
}

#[tauri::command]
pub async fn lsp_stop(
    window: Window,
    servers: State<'_, LanguageServers>,
    root: String,
) -> AppResult<()> {
    servers.stop(&server_key(window.label(), &root))
}
