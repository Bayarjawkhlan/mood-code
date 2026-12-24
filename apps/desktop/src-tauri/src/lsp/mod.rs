pub mod check;
mod framing;
pub mod lint;
pub mod resolve;
mod servers;

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State, Window, WindowEvent};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;

use crate::error::{AppError, AppResult, blocking};
use crate::plugins::catalog;
use crate::plugins::download::{self, Release};
use crate::plugins::probe::Locator;
use crate::system::process::{in_own_group, kill_group};
use crate::user_plugins::UserPlugins;
use framing::{FrameReader, encode};
use resolve::{SERVER, TYPESCRIPT, TypescriptSource};

const STDERR_LINES: usize = 20;
// Set by the web view before the id of a plugin the user installed, so it never names a built-in one.
const USER_PREFIX: &str = "user:";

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
pub struct TypescriptInfo {
    version: String,
    source: TypescriptSource,
    tsserver_path: String,
    node_path: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    name: String,
    version: Option<String>,
    path: String,
    typescript: Option<TypescriptInfo>,
    initialization_options: serde_json::Value,
    settings: serde_json::Value,
}

#[derive(Serialize, Debug)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LspStart {
    Started { server: Box<ServerInfo> },
    NoNode,
    // A worktree without the packages its project has: every import would be an error.
    NoPackages,
}

struct Running {
    pid: Option<u32>,
    input: mpsc::UnboundedSender<Vec<u8>>,
    stopped: Arc<AtomicBool>,
    // Set once the process is gone, so its pid, which the system may give to another program, is not measured.
    exited: Arc<AtomicBool>,
}

impl Running {
    fn kill(&self) {
        self.stopped.store(true, Ordering::Release);
        // A reaped server's id may already name another program's group; its own group went when it exited.
        if !self.exited.load(Ordering::Acquire) {
            kill_group(self.pid);
        }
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

    pub fn runs_inside(&self, folder: &Path) -> bool {
        self.registry
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .servers
            .iter()
            .any(|(key, running)| {
                !running.exited.load(Ordering::Acquire)
                    && split_key(key).is_some_and(|(root, _)| Path::new(root).starts_with(folder))
            })
    }

    // Not marked as stopped, so a window with a file still open there hears that its server ended.
    pub fn end_inside(&self, folder: &Path) {
        let mut registry = self
            .registry
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let is_inside =
            |key: &str| split_key(key).is_some_and(|(root, _)| Path::new(root).starts_with(folder));
        registry.latest.retain(|key, _| !is_inside(key));
        registry.servers.retain(|key, running| {
            let ends = is_inside(key);
            if ends && !running.exited.load(Ordering::Acquire) {
                kill_group(running.pid);
            }
            !ends
        });
    }

    fn stop_window(&self, label: &str) {
        let prefix = format!("{label}\n");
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

    fn running(&self, plugin: &str) -> AppResult<Vec<(String, String, u32)>> {
        let registry = self.registry.lock().map_err(|_| unavailable())?;
        Ok(registry
            .servers
            .iter()
            .filter(|(_, running)| !running.exited.load(Ordering::Acquire))
            .filter_map(|(key, running)| {
                let (root, server) = split_key(key)?;
                let (owner, tool) = server.split_once('/')?;
                let pid = running.pid.filter(|_| owner == plugin)?;
                Some((tool.to_owned(), root.to_owned(), pid))
            })
            .collect())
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

// Each window runs its own servers per project, since a server answers on the channel of the window that started it.
fn server_key(label: &str, root: &str, server: &str) -> String {
    format!("{label}\n{root}\n{server}")
}

fn split_key(key: &str) -> Option<(&str, &str)> {
    let (_, rest) = key.split_once('\n')?;
    rest.rsplit_once('\n')
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if let WindowEvent::Destroyed = event {
        window
            .state::<LanguageServers>()
            .stop_window(window.label());
        window.state::<check::Checks>().stop_window(window.label());
    }
}

fn managed_dir(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(crate::plugins::plugins_dir(app)?.join("typescript"))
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
    exited: Arc<AtomicBool>,
    on_event: Channel<LspEvent>,
) {
    let tail = Arc::new(Mutex::new(VecDeque::<String>::new()));
    let tail_writer = Arc::clone(&tail);
    tauri::async_runtime::spawn(async move {
        let mut lines = crate::system::process::lossy_lines(tokio::io::BufReader::new(stderr));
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
        let pid = child.id();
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
        // What the server left running in its group goes now, while the id is still its own.
        kill_group(pid);
        exited.store(true, Ordering::Release);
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

fn spawn_server(
    program: &Path,
    args: &[String],
    env: &[(&'static str, String)],
    root: &str,
    name: &str,
    on_event: Channel<LspEvent>,
) -> AppResult<Running> {
    let mut command = tokio::process::Command::new(program);
    command
        .args(args)
        .envs(env.iter().map(|(key, value)| (*key, value)))
        .current_dir(root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    in_own_group(&mut command);
    let mut child = command
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not start {name}: {error}")))?;
    let (Some(stdin), Some(stdout), Some(stderr)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err(AppError::msg(format!("Could not connect to {name}.")));
    };
    let stopped = Arc::new(AtomicBool::new(false));
    let exited = Arc::new(AtomicBool::new(false));
    let running = Running {
        pid: child.id(),
        input: spawn_input(stdin),
        stopped: Arc::clone(&stopped),
        exited: Arc::clone(&exited),
    };
    spawn_output(child, stdout, stderr, stopped, exited, on_event);
    Ok(running)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LspPlace {
    root: String,
    file: PathBuf,
    main_folder: Option<PathBuf>,
}

async fn start_typescript(
    app: &AppHandle,
    servers: &LanguageServers,
    key: &str,
    id: u64,
    place: LspPlace,
    on_event: Channel<LspEvent>,
) -> AppResult<LspStart> {
    let LspPlace {
        root,
        file,
        main_folder,
    } = place;
    let root_path = PathBuf::from(&root);
    let (lacks_packages, project, node) = blocking(move || {
        Ok((
            main_folder.is_some_and(|main| resolve::lacks_packages(&root_path, &file, &main)),
            resolve::project_typescript(&root_path, &file),
            resolve::find_node(),
        ))
    })
    .await?;
    if lacks_packages {
        return Ok(LspStart::NoPackages);
    }
    let Some(node) = node else {
        return Ok(LspStart::NoNode);
    };
    let managed = managed_dir(app)?;
    let cli = ensure(&managed, &SERVER, &servers.installing, &on_event).await?;
    let (tsserver, typescript_version, source) = match project {
        Some(project) => (project.tsserver, project.version, TypescriptSource::Project),
        None => (
            ensure(&managed, &TYPESCRIPT, &servers.installing, &on_event).await?,
            TYPESCRIPT.version.to_string(),
            TypescriptSource::Bundled,
        ),
    };
    let args = [cli.to_string_lossy().into_owned(), "--stdio".to_string()];
    let running = spawn_server(
        &node,
        &args,
        &[],
        &root,
        "the TypeScript language server",
        on_event,
    )?;
    servers.finish(key, id, running)?;

    let tsserver_path = tsserver.to_string_lossy().into_owned();
    Ok(LspStart::Started {
        server: Box::new(ServerInfo {
            name: SERVER.name.to_owned(),
            version: Some(SERVER.version.to_string()),
            path: cli.to_string_lossy().into_owned(),
            initialization_options: serde_json::json!({
                "tsserver": { "path": tsserver_path },
                "preferences": {
                    "includeCompletionsForModuleExports": true,
                    "providePrefixAndSuffixTextForRename": true,
                    // Computed only when the editor asks, which it does while inlay hints are on.
                    "includeInlayParameterNameHints": "literals",
                    "includeInlayVariableTypeHints": true,
                    "includeInlayVariableTypeHintsWhenTypeMatchesName": false,
                    "includeInlayPropertyDeclarationTypeHints": true,
                    "includeInlayFunctionLikeReturnTypeHints": true,
                    "includeInlayFunctionParameterTypeHints": true,
                    "includeInlayEnumMemberValueHints": true
                }
            }),
            settings: serde_json::Value::Null,
            typescript: Some(TypescriptInfo {
                version: typescript_version,
                source,
                tsserver_path,
                node_path: node.to_string_lossy().into_owned(),
            }),
        }),
    })
}

async fn start_of_plugin(
    app: &AppHandle,
    servers: &LanguageServers,
    key: &str,
    server: &str,
    root: String,
    on_event: Channel<LspEvent>,
) -> AppResult<LspStart> {
    let unknown = || AppError::msg(format!("Unknown language server {server}."));
    let (plugin_id, server_id) = server.split_once('/').ok_or_else(unknown)?;
    let library = app.state::<UserPlugins>().library()?;
    let (plugin_id, server_id) = (plugin_id.to_owned(), server_id.to_owned());
    let id = servers.begin(key)?;
    let (name, launch) = blocking(move || {
        let plugin = library.active(&plugin_id)?;
        let found = plugin
            .manifest
            .contributes
            .language_servers
            .iter()
            .find(|server| server.id == server_id)
            .ok_or_else(|| AppError::msg("The plugin no longer has this language server."))?;
        let launch = plugin.launch(&found.command, None).map_err(|error| {
            let install = found.install.as_deref().unwrap_or_default();
            AppError::msg(format!("{error} {install}").trim_end().to_owned())
        })?;
        Ok((found.title.clone(), launch))
    })
    .await?;
    let running = spawn_server(&launch.program, &launch.args, &[], &root, &name, on_event)?;
    servers.finish(key, id, running)?;
    Ok(LspStart::Started {
        server: Box::new(ServerInfo {
            name,
            version: None,
            path: launch.program.to_string_lossy().into_owned(),
            typescript: None,
            initialization_options: serde_json::Value::Null,
            settings: serde_json::Value::Null,
        }),
    })
}

// `server` is `plugin/server`, for example `go/gopls`; a server is usually its tool's id.
#[tauri::command]
pub async fn lsp_start(
    app: AppHandle,
    window: Window,
    servers: State<'_, LanguageServers>,
    place: LspPlace,
    server: String,
    on_event: Channel<LspEvent>,
) -> AppResult<LspStart> {
    let key = server_key(window.label(), &place.root, &server);
    if let Some(yours) = server.strip_prefix(USER_PREFIX) {
        return start_of_plugin(&app, &servers, &key, yours, place.root, on_event).await;
    }
    let (plugin_id, server_id) = server
        .split_once('/')
        .ok_or_else(|| AppError::msg(format!("Unknown language server {server}.")))?;
    let plugin = catalog::plugin(plugin_id)
        .ok_or_else(|| AppError::msg(format!("Unknown plugin {plugin_id}.")))?;
    let tool = servers::tool_of(plugin, server_id)
        .ok_or_else(|| AppError::msg(format!("Unknown language server {server_id}.")))?;
    let id = servers.begin(&key)?;
    if plugin.id == "typescript" && tool.id == "typescript-language-server" {
        return start_typescript(&app, &servers, &key, id, place, on_event).await;
    }
    let root = place.root;
    let locator = Locator::new(crate::plugins::plugins_dir(&app)?);
    let launch = match servers::plan(&locator, plugin, server_id, Path::new(&root)).await? {
        servers::Plan::Ready(launch) => *launch,
        servers::Plan::NoNode => return Ok(LspStart::NoNode),
    };
    let running = spawn_server(
        &launch.program,
        &launch.args,
        &launch.env,
        &root,
        tool.name,
        on_event,
    )?;
    servers.finish(&key, id, running)?;
    Ok(LspStart::Started {
        server: Box::new(ServerInfo {
            name: tool.name.to_owned(),
            version: launch.version,
            path: launch.path.to_string_lossy().into_owned(),
            typescript: None,
            initialization_options: launch.initialization_options,
            settings: launch.settings,
        }),
    })
}

#[tauri::command]
pub async fn lsp_send(
    window: Window,
    servers: State<'_, LanguageServers>,
    root: String,
    server: String,
    messages: Vec<String>,
) -> AppResult<()> {
    servers.send(&server_key(window.label(), &root, &server), messages)
}

#[tauri::command]
pub async fn lsp_stop(
    window: Window,
    servers: State<'_, LanguageServers>,
    root: String,
    server: String,
) -> AppResult<()> {
    servers.stop(&server_key(window.label(), &root, &server))
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServerMemory {
    tool: String,
    root: String,
    memory: u64,
    processes: u32,
}

// Every window runs its own server per project, so one project's copies are summed into one row.
fn server_memory(
    running: Vec<(String, String, u32)>,
    measured: &[(u32, u64, u32)],
) -> Vec<ServerMemory> {
    let mut rows: Vec<ServerMemory> = Vec::new();
    for (tool, root, pid) in running {
        let Some((_, memory, processes)) = measured.iter().find(|(id, ..)| *id == pid) else {
            continue;
        };
        match rows
            .iter_mut()
            .find(|row| row.tool == tool && row.root == root)
        {
            Some(row) => {
                row.memory += memory;
                row.processes += processes;
            }
            None => rows.push(ServerMemory {
                tool,
                root,
                memory: *memory,
                processes: *processes,
            }),
        }
    }
    rows.sort_by(|a, b| a.tool.cmp(&b.tool).then_with(|| a.root.cmp(&b.root)));
    rows
}

#[tauri::command]
pub async fn lsp_memory(
    servers: State<'_, LanguageServers>,
    plugin: String,
) -> AppResult<Vec<ServerMemory>> {
    let running = servers.running(&plugin)?;
    if running.is_empty() {
        return Ok(Vec::new());
    }
    blocking(move || {
        let pids: Vec<u32> = running.iter().map(|(.., pid)| *pid).collect();
        let measured = crate::system::activity::trees_memory(&pids)?;
        Ok(server_memory(running, &measured))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_split_into_project_and_server() {
        let key = server_key("main", "/Users/me/my\nproject", "go/gopls");
        assert_eq!(split_key(&key), Some(("/Users/me/my\nproject", "go/gopls")));
    }

    #[test]
    fn one_projects_servers_from_several_windows_are_summed() {
        let running = vec![
            ("gopls".to_owned(), "/b".to_owned(), 2),
            ("gopls".to_owned(), "/a".to_owned(), 1),
            ("gopls".to_owned(), "/a".to_owned(), 3),
            ("gopls".to_owned(), "/gone".to_owned(), 4),
        ];
        let measured = [(1, 100, 1), (2, 50, 2), (3, 10, 1)];
        let rows = server_memory(running, &measured);
        assert_eq!(
            rows,
            vec![
                ServerMemory {
                    tool: "gopls".into(),
                    root: "/a".into(),
                    memory: 110,
                    processes: 2
                },
                ServerMemory {
                    tool: "gopls".into(),
                    root: "/b".into(),
                    memory: 50,
                    processes: 2
                },
            ]
        );
    }
}
