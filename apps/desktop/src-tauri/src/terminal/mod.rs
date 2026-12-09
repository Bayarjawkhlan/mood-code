pub mod history;

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine as _;
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State, Window, WindowEvent};

use crate::error::{AppError, AppResult, blocking};
use crate::system::activity::tree::{Owner, Root};
use crate::terminal::history::{History, Recorder};

const FALLBACK_SHELL: &str = "/bin/zsh";
const SHELLS_FILE: &str = "/etc/shells";
const READ_BUFFER: usize = 16 * 1024;
const MAX_BATCH: usize = 64 * 1024;
// Long enough to merge a burst of tiny reads into one IPC message, short enough that typing still feels instant.
const BATCH_WINDOW: Duration = Duration::from_millis(4);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum TerminalEvent {
    Data { data: String },
    Scope { scope: String },
    Exit { code: Option<u32> },
}

type Sink = Box<dyn Fn(TerminalEvent) + Send>;

pub enum Mirrored<'a> {
    Output(&'a [u8]),
    Exited(Option<u32>),
}

pub type Observer = Arc<dyn Fn(u32, Mirrored<'_>) + Send + Sync>;
type ObserverSlot = Arc<Mutex<Option<Observer>>>;

fn observer(slot: &ObserverSlot) -> Option<Observer> {
    slot.lock().ok().and_then(|observer| observer.clone())
}

struct Terminal {
    // The window that opened it; closing that window ends its shells.
    owner: Option<String>,
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    pid: Option<u32>,
}

impl Terminal {
    fn kill(mut self) {
        let _ = self.killer.kill();
    }
}

type TerminalMap = Arc<Mutex<HashMap<u32, Terminal>>>;

#[derive(Default)]
pub struct Terminals {
    terminals: TerminalMap,
    next_id: AtomicU32,
    observer: ObserverSlot,
}

fn lock(map: &TerminalMap) -> AppResult<MutexGuard<'_, HashMap<u32, Terminal>>> {
    map.lock()
        .map_err(|_| AppError::msg("The terminal list is unavailable."))
}

fn pty_error(context: &str, error: impl std::fmt::Display) -> AppError {
    AppError::msg(format!("{context}: {error}"))
}

fn pty_size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn shell_program(setting: Option<&str>, login_shell: Option<&str>) -> String {
    [setting, login_shell]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|value| !value.is_empty())
        .unwrap_or(FALLBACK_SHELL)
        .to_string()
}

fn is_listed_shell(shell: &str, etc_shells: &str) -> bool {
    shell.starts_with('/')
        && etc_shells
            .lines()
            .map(str::trim)
            .filter(|line| !line.starts_with('#'))
            .any(|line| line == shell)
}

// The setting comes from the web view, so it may only name a shell the system lists, not any program.
fn check_shell_setting(setting: Option<&str>) -> AppResult<()> {
    let Some(shell) = setting.map(str::trim).filter(|shell| !shell.is_empty()) else {
        return Ok(());
    };
    let listed = std::fs::read_to_string(SHELLS_FILE).unwrap_or_default();
    if is_listed_shell(shell, &listed) {
        return Ok(());
    }
    Err(AppError::msg(format!(
        "{shell} is not a shell listed in {SHELLS_FILE}. Use a full path from that file, or leave the setting empty."
    )))
}

fn working_dir(cwd: Option<String>) -> AppResult<PathBuf> {
    let dir = match cwd {
        Some(path) => PathBuf::from(path),
        None => std::env::var_os("HOME")
            .map(PathBuf::from)
            .ok_or_else(|| AppError::msg("Could not find your home folder."))?,
    };
    if !dir.is_dir() {
        return Err(AppError::msg(format!(
            "The folder {} does not exist.",
            dir.display()
        )));
    }
    Ok(dir)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Integration {
    Zsh,
    Bash,
}

fn integration_for(program: &str) -> Option<Integration> {
    match Path::new(program).file_name()?.to_str()? {
        "zsh" => Some(Integration::Zsh),
        "bash" => Some(Integration::Bash),
        _ => None,
    }
}

// Tauri gives no resource dir when the binary's path holds a symlink (/tmp on macOS), and gives `../Resources` to
// an unbundled binary outside a folder named `target`, though the build copied the resources next to the binary.
fn integration_dir(candidates: [Option<PathBuf>; 3]) -> Option<PathBuf> {
    candidates
        .into_iter()
        .flatten()
        .map(|dir| dir.join("resources").join("shell"))
        .find(|dir| dir.is_dir())
}

// Starts the shell as a login shell, through the integration files in `dir` when they exist for it.
fn shell_args(
    command: &mut CommandBuilder,
    integration: Option<Integration>,
    dir: Option<&Path>,
    user_zdotdir: Option<OsString>,
) -> bool {
    match (integration, dir) {
        (Some(Integration::Zsh), Some(dir)) if dir.join("zsh/.zshrc").is_file() => {
            command.arg("-l");
            command.env("ZDOTDIR", dir.join("zsh"));
            if let Some(user_zdotdir) = user_zdotdir {
                command.env("MOOD_CODE_USER_ZDOTDIR", user_zdotdir);
            }
            true
        }
        (Some(Integration::Bash), Some(dir)) if dir.join("bash/mood-code.bash").is_file() => {
            // bash skips --rcfile in a login shell, so the rc file reads the login files itself.
            command.arg("--rcfile");
            command.arg(dir.join("bash/mood-code.bash"));
            true
        }
        _ => {
            command.arg("-l");
            false
        }
    }
}

fn shell_command(
    shell: Option<&str>,
    cwd: PathBuf,
    integration_dir: Option<&Path>,
) -> (CommandBuilder, bool) {
    let login_shell = std::env::var("SHELL").ok();
    let program = shell_program(shell, login_shell.as_deref());
    let mut command = CommandBuilder::new(&program);
    let integrated = shell_args(
        &mut command,
        integration_for(&program),
        integration_dir,
        std::env::var_os("ZDOTDIR"),
    );
    command.cwd(cwd);
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    // An app opened from Finder has no LANG, and zsh then prints non-ASCII input as escape codes.
    if std::env::var_os("LANG").is_none() {
        command.env("LANG", "en_US.UTF-8");
    }
    (command, integrated)
}

fn encode(bytes: &[u8]) -> TerminalEvent {
    TerminalEvent::Data {
        data: base64::engine::general_purpose::STANDARD.encode(bytes),
    }
}

fn spawn_reader(mut reader: Box<dyn Read + Send>, chunks: mpsc::Sender<Vec<u8>>) {
    thread::spawn(move || {
        let mut buffer = vec![0; READ_BUFFER];
        loop {
            match reader.read(&mut buffer) {
                // macOS reports a closed pty as EIO rather than end of file.
                Ok(0) | Err(_) => break,
                Ok(read) => {
                    if chunks.send(buffer[..read].to_vec()).is_err() {
                        break;
                    }
                }
            }
        }
    });
}

fn forward_batches(
    chunks: &mpsc::Receiver<Vec<u8>>,
    sink: &Sink,
    mut recorder: Option<Recorder>,
    mirror: impl Fn(&[u8]),
) {
    while let Ok(first) = chunks.recv() {
        let mut batch = first;
        let deadline = Instant::now() + BATCH_WINDOW;
        let mut open = true;
        while batch.len() < MAX_BATCH {
            let wait = deadline.saturating_duration_since(Instant::now());
            match chunks.recv_timeout(wait) {
                Ok(more) => batch.extend_from_slice(&more),
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => {
                    open = false;
                    break;
                }
            }
        }
        let scope = recorder.as_mut().and_then(|recorder| recorder.feed(&batch));
        mirror(&batch);
        sink(encode(&batch));
        if let Some(scope) = scope {
            sink(TerminalEvent::Scope { scope });
        }
        if !open {
            return;
        }
    }
}

impl Terminals {
    fn open(
        &self,
        command: CommandBuilder,
        size: PtySize,
        sink: Sink,
        recorder: Option<Recorder>,
    ) -> AppResult<u32> {
        let pair = native_pty_system()
            .openpty(size)
            .map_err(|error| pty_error("Could not open a terminal", error))?;
        let mut child = pair
            .slave
            .spawn_command(command)
            .map_err(|error| pty_error("Could not start the shell", error))?;
        // The reader only sees end of file once every handle to the slave side is closed, ours included.
        drop(pair.slave);
        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| pty_error("Could not read the terminal", error))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|error| pty_error("Could not write to the terminal", error))?;

        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        lock(&self.terminals)?.insert(
            id,
            Terminal {
                owner: None,
                master: pair.master,
                writer: Arc::new(Mutex::new(writer)),
                killer: child.clone_killer(),
                pid: child.process_id(),
            },
        );

        let (chunks_tx, chunks_rx) = mpsc::channel();
        spawn_reader(reader, chunks_tx);
        let terminals = Arc::clone(&self.terminals);
        let slot = Arc::clone(&self.observer);
        thread::spawn(move || {
            forward_batches(&chunks_rx, &sink, recorder, |bytes| {
                if let Some(observer) = observer(&slot) {
                    observer(id, Mirrored::Output(bytes));
                }
            });
            let code = child.wait().ok().map(|status| status.exit_code());
            if let Ok(mut map) = terminals.lock() {
                map.remove(&id);
            }
            if let Some(observer) = observer(&slot) {
                observer(id, Mirrored::Exited(code));
            }
            sink(TerminalEvent::Exit { code });
        });
        Ok(id)
    }

    pub fn process_roots(&self) -> Vec<Root> {
        lock(&self.terminals)
            .map(|map| {
                map.iter()
                    .filter_map(|(id, terminal)| {
                        Some(Root {
                            pid: terminal.pid?,
                            start: None,
                            owner: Owner::Terminal {
                                terminal_id: *id,
                                window: terminal.owner.clone(),
                            },
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn observe(&self, observer: Observer) {
        if let Ok(mut slot) = self.observer.lock() {
            *slot = Some(observer);
        }
    }

    pub fn is_open(&self, id: u32) -> bool {
        lock(&self.terminals).is_ok_and(|map| map.contains_key(&id))
    }

    pub async fn write(&self, id: u32, data: String) -> AppResult<()> {
        let writer = self.writer(id)?;
        // A full pty buffer blocks the write until the program reads, so it stays off the async runtime.
        blocking(move || {
            let mut writer = writer
                .lock()
                .map_err(|_| AppError::msg("The terminal is unavailable."))?;
            writer.write_all(data.as_bytes())?;
            writer.flush()?;
            Ok(())
        })
        .await
    }

    pub fn resize_to(&self, id: u32, cols: u16, rows: u16) -> AppResult<()> {
        self.resize(id, pty_size(cols, rows))
    }

    fn writer(&self, id: u32) -> AppResult<Arc<Mutex<Box<dyn Write + Send>>>> {
        lock(&self.terminals)?
            .get(&id)
            .map(|terminal| Arc::clone(&terminal.writer))
            .ok_or_else(|| unknown(id))
    }

    fn resize(&self, id: u32, size: PtySize) -> AppResult<()> {
        let map = lock(&self.terminals)?;
        let terminal = map.get(&id).ok_or_else(|| unknown(id))?;
        terminal
            .master
            .resize(size)
            .map_err(|error| pty_error("Could not resize the terminal", error))
    }

    fn close(&self, id: u32) -> AppResult<()> {
        let removed = lock(&self.terminals)?.remove(&id);
        if let Some(terminal) = removed {
            terminal.kill();
        }
        Ok(())
    }

    fn set_owner(&self, id: u32, owner: &str) -> AppResult<()> {
        if let Some(terminal) = lock(&self.terminals)?.get_mut(&id) {
            terminal.owner = Some(owner.to_owned());
        }
        Ok(())
    }

    fn close_owned_by(&self, owner: &str) {
        let drained: Vec<Terminal> = match self.terminals.lock() {
            Ok(mut map) => {
                let ids: Vec<u32> = map
                    .iter()
                    .filter(|(_, terminal)| terminal.owner.as_deref() == Some(owner))
                    .map(|(id, _)| *id)
                    .collect();
                ids.iter().filter_map(|id| map.remove(id)).collect()
            }
            Err(_) => return,
        };
        drained.into_iter().for_each(Terminal::kill);
    }

    #[cfg(test)]
    pub fn close_all(&self) {
        let drained: Vec<Terminal> = match self.terminals.lock() {
            Ok(mut map) => map.drain().map(|(_, terminal)| terminal).collect(),
            Err(_) => return,
        };
        drained.into_iter().for_each(Terminal::kill);
    }
}

fn unknown(id: u32) -> AppError {
    AppError::msg(format!("Terminal {id} is no longer running."))
}

#[allow(clippy::too_many_arguments, reason = "one argument per IPC field")]
#[tauri::command]
pub async fn terminal_open(
    app: AppHandle,
    window: Window,
    state: State<'_, Terminals>,
    history: State<'_, History>,
    cwd: Option<String>,
    shell: Option<String>,
    project_roots: Vec<String>,
    cols: u16,
    rows: u16,
    on_data: Channel<TerminalEvent>,
) -> AppResult<u32> {
    check_shell_setting(shell.as_deref())?;
    let cwd = working_dir(cwd)?;
    let exe_dir = std::env::current_exe()
        .and_then(|exe| exe.canonicalize())
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));
    let integration_dir = integration_dir([
        app.path().resource_dir().ok(),
        exe_dir.as_ref().map(|dir| dir.join("../Resources")),
        exe_dir,
    ]);
    let (mut command, integrated) =
        shell_command(shell.as_deref(), cwd, integration_dir.as_deref());
    let recorder = if integrated {
        let nonce = crate::terminal::history::new_nonce();
        command.env(crate::terminal::history::NONCE_ENV, &nonce);
        let history = history.inner().clone();
        history.set_project_roots(project_roots);
        let opened = history.clone();
        if let Err(error) = blocking(move || opened.open(&app)).await {
            eprintln!("Could not open the terminal history: {error}");
        }
        Some(Recorder::new(history, nonce))
    } else {
        None
    };
    let sink: Sink = Box::new(move |event| {
        let _ = on_data.send(event);
    });
    let id = state.open(command, pty_size(cols, rows), sink, recorder)?;
    state.set_owner(id, window.label())?;
    Ok(id)
}

#[tauri::command]
pub async fn terminal_write(state: State<'_, Terminals>, id: u32, data: String) -> AppResult<()> {
    state.write(id, data).await
}

#[tauri::command]
pub async fn terminal_resize(
    state: State<'_, Terminals>,
    id: u32,
    cols: u16,
    rows: u16,
) -> AppResult<()> {
    state.resize(id, pty_size(cols, rows))
}

#[tauri::command]
pub async fn terminal_close(state: State<'_, Terminals>, id: u32) -> AppResult<()> {
    state.close(id)
}

pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if let WindowEvent::Destroyed = event {
        window.state::<Terminals>().close_owned_by(window.label());
    }
}

#[cfg(test)]
mod tests {
    use std::ffi::OsStr;

    use super::*;

    fn collecting_sink() -> (Sink, mpsc::Receiver<TerminalEvent>) {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let sink: Sink = Box::new(move |event| {
            let _ = tx.lock().map(|tx| tx.send(event));
        });
        (sink, rx)
    }

    fn decode(event: &TerminalEvent) -> Vec<u8> {
        match event {
            TerminalEvent::Data { data } => base64::engine::general_purpose::STANDARD
                .decode(data)
                .unwrap(),
            TerminalEvent::Scope { .. } | TerminalEvent::Exit { .. } => Vec::new(),
        }
    }

    fn run_to_exit(terminals: &Terminals, command: CommandBuilder) -> (u32, String, Option<u32>) {
        let (sink, events) = collecting_sink();
        let id = terminals
            .open(command, pty_size(80, 24), sink, None)
            .unwrap();
        let mut output = Vec::new();
        loop {
            let event = events.recv_timeout(Duration::from_secs(10)).unwrap();
            match event {
                TerminalEvent::Exit { code } => {
                    return (id, String::from_utf8_lossy(&output).into_owned(), code);
                }
                data => output.extend(decode(&data)),
            }
        }
    }

    #[test]
    fn echo_output_comes_through_the_pty_then_exit() {
        let terminals = Terminals::default();
        let mut command = CommandBuilder::new("/bin/echo");
        command.arg("hello from pty");
        command.cwd(std::env::temp_dir());

        let (id, output, code) = run_to_exit(&terminals, command);

        assert!(output.contains("hello from pty"), "output was {output:?}");
        assert_eq!(code, Some(0));
        assert!(
            terminals.writer(id).is_err(),
            "an exited terminal leaves the map"
        );
    }

    #[test]
    fn exit_code_is_reported() {
        let terminals = Terminals::default();
        let mut command = CommandBuilder::new("/bin/sh");
        command.args(["-c", "exit 3"]);
        command.cwd(std::env::temp_dir());

        let (_, _, code) = run_to_exit(&terminals, command);

        assert_eq!(code, Some(3));
    }

    #[test]
    fn written_input_reaches_the_program() {
        let terminals = Terminals::default();
        let (sink, events) = collecting_sink();
        let mut command = CommandBuilder::new("/bin/cat");
        command.cwd(std::env::temp_dir());
        let id = terminals
            .open(command, pty_size(80, 24), sink, None)
            .unwrap();

        terminals
            .writer(id)
            .unwrap()
            .lock()
            .unwrap()
            .write_all(b"ping\n")
            .unwrap();

        let mut output = Vec::new();
        while !String::from_utf8_lossy(&output).contains("ping\r\nping") {
            let event = events.recv_timeout(Duration::from_secs(10)).unwrap();
            output.extend(decode(&event));
        }
        terminals.resize(id, pty_size(120, 40)).unwrap();
        terminals.close(id).unwrap();
        loop {
            if let TerminalEvent::Exit { .. } =
                events.recv_timeout(Duration::from_secs(10)).unwrap()
            {
                break;
            }
        }
    }

    #[test]
    fn ids_are_unique_and_unknown_ids_fail() {
        let terminals = Terminals::default();
        let first = terminals
            .open(
                CommandBuilder::new("/usr/bin/true"),
                pty_size(80, 24),
                collecting_sink().0,
                None,
            )
            .unwrap();
        let second = terminals
            .open(
                CommandBuilder::new("/usr/bin/true"),
                pty_size(80, 24),
                collecting_sink().0,
                None,
            )
            .unwrap();

        assert_ne!(first, second);
        assert!(first > 0);
        assert!(terminals.writer(9999).is_err());
        assert!(terminals.resize(9999, pty_size(10, 10)).is_err());
        assert!(terminals.close(9999).is_ok());
        terminals.close_all();
    }

    #[test]
    fn only_absolute_shells_listed_in_etc_shells_pass() {
        let listed = "# comment\n/bin/zsh\n  /opt/homebrew/bin/fish \n";
        assert!(is_listed_shell("/bin/zsh", listed));
        assert!(is_listed_shell("/opt/homebrew/bin/fish", listed));
        for bad in ["zsh", "/usr/bin/python3", "# comment", "", "/bin/zsh -c id"] {
            assert!(!is_listed_shell(bad, listed), "{bad}");
        }
        assert!(check_shell_setting(None).is_ok());
        assert!(check_shell_setting(Some("  ")).is_ok());
        assert!(check_shell_setting(Some("/usr/bin/python3")).is_err());
    }

    #[test]
    fn shell_choice_prefers_setting_then_login_shell() {
        assert_eq!(
            shell_program(Some("/bin/bash"), Some("/bin/zsh")),
            "/bin/bash"
        );
        assert_eq!(shell_program(Some("  "), Some("/opt/fish")), "/opt/fish");
        assert_eq!(shell_program(None, None), FALLBACK_SHELL);
        assert_eq!(shell_program(Some(""), Some("")), FALLBACK_SHELL);
    }

    #[test]
    fn sizes_are_never_zero() {
        assert_eq!(pty_size(0, 0).cols, 1);
        assert_eq!(pty_size(0, 0).rows, 1);
    }

    #[test]
    fn missing_folder_is_an_error() {
        assert!(working_dir(Some("/definitely/not/here".into())).is_err());
        assert!(working_dir(Some(std::env::temp_dir().to_string_lossy().into_owned())).is_ok());
    }

    #[test]
    fn integration_is_chosen_by_shell_name_and_needs_its_files() {
        assert_eq!(integration_for("/bin/zsh"), Some(Integration::Zsh));
        assert_eq!(
            integration_for("/opt/homebrew/bin/bash"),
            Some(Integration::Bash)
        );
        assert_eq!(integration_for("/opt/homebrew/bin/fish"), None);

        let mut command = CommandBuilder::new("/bin/zsh");
        assert!(!shell_args(
            &mut command,
            Some(Integration::Zsh),
            Some(Path::new("/nope")),
            None
        ));
        assert_eq!(command.get_argv()[1..], [OsString::from("-l")]);

        let mut command = CommandBuilder::new("/bin/zsh");
        let dir = source_integration_dir();
        assert!(shell_args(
            &mut command,
            Some(Integration::Zsh),
            Some(&dir),
            Some("/u".into())
        ));
        assert_eq!(
            command.get_env("ZDOTDIR"),
            Some(dir.join("zsh").as_os_str())
        );
        assert_eq!(
            command.get_env("MOOD_CODE_USER_ZDOTDIR"),
            Some(OsStr::new("/u"))
        );

        let mut command = CommandBuilder::new("/bin/fish");
        assert!(!shell_args(&mut command, None, Some(&dir), None));
    }

    #[test]
    fn integration_files_are_found_beside_the_binary_when_resources_has_none() {
        let empty = tempfile::tempdir().unwrap();
        let beside = tempfile::tempdir().unwrap();
        let shell = beside.path().join("resources").join("shell");
        std::fs::create_dir_all(&shell).unwrap();

        let found = integration_dir([None, Some(empty.path().into()), Some(beside.path().into())]);
        assert_eq!(found, Some(shell.clone()));
        assert_eq!(
            integration_dir([Some(beside.path().into()), None, None]),
            Some(shell)
        );
        assert_eq!(
            integration_dir([None, Some(empty.path().into()), None]),
            None
        );
    }

    fn source_integration_dir() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/shell")
    }

    struct Session {
        terminals: Terminals,
        id: u32,
        events: mpsc::Receiver<TerminalEvent>,
        output: String,
        scopes: Vec<String>,
    }

    impl Session {
        fn start(program: &str, home: &Path, cwd: &Path, history: &History) -> Self {
            let mut command = CommandBuilder::new(program);
            assert!(shell_args(
                &mut command,
                integration_for(program),
                Some(&source_integration_dir()),
                None
            ));
            command.cwd(cwd);
            command.env("HOME", home);
            command.env("TERM", "xterm-256color");
            command.env("BASH_SILENCE_DEPRECATION_WARNING", "1");
            command.env_remove("HISTFILE");
            command.env(crate::terminal::history::NONCE_ENV, "test-nonce");
            let terminals = Terminals::default();
            let (sink, events) = collecting_sink();
            let recorder = Recorder::new(history.clone(), "test-nonce".into());
            let id = terminals
                .open(command, pty_size(120, 40), sink, Some(recorder))
                .unwrap();
            let mut session = Self {
                terminals,
                id,
                events,
                output: String::new(),
                scopes: Vec::new(),
            };
            session.wait_for_prompts(1);
            session
        }

        fn prompts(&self) -> usize {
            self.output.matches("\x1b]133;B\x07").count()
        }

        fn wait_for_prompts(&mut self, count: usize) {
            while self.prompts() < count {
                match self.events.recv_timeout(Duration::from_secs(15)) {
                    Ok(TerminalEvent::Data { data }) => {
                        let bytes = base64::engine::general_purpose::STANDARD
                            .decode(data)
                            .unwrap();
                        self.output.push_str(&String::from_utf8_lossy(&bytes));
                    }
                    Ok(TerminalEvent::Scope { scope }) => self.scopes.push(scope),
                    Ok(TerminalEvent::Exit { .. }) | Err(_) => {
                        panic!("the shell stopped before prompt {count}: {:?}", self.output)
                    }
                }
            }
        }

        fn run(&mut self, line: &str) {
            let next = self.prompts() + 1;
            let writer = self.terminals.writer(self.id).unwrap();
            writer
                .lock()
                .unwrap()
                .write_all(format!("{line}\r").as_bytes())
                .unwrap();
            self.wait_for_prompts(next);
        }

        fn exit(mut self) -> (String, Vec<String>) {
            let writer = self.terminals.writer(self.id).unwrap();
            writer.lock().unwrap().write_all(b"exit\r").unwrap();
            loop {
                match self.events.recv_timeout(Duration::from_secs(15)).unwrap() {
                    TerminalEvent::Exit { .. } => return (self.output, self.scopes),
                    TerminalEvent::Data { data } => {
                        let bytes = base64::engine::general_purpose::STANDARD
                            .decode(data)
                            .unwrap();
                        self.output.push_str(&String::from_utf8_lossy(&bytes));
                    }
                    TerminalEvent::Scope { scope } => self.scopes.push(scope),
                }
            }
        }
    }

    fn project(home: &Path) -> String {
        let root = home.join("project");
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::canonicalize(root)
            .unwrap()
            .to_string_lossy()
            .into_owned()
    }

    fn assert_recorded(history: &History, root: &str) {
        assert_eq!(history.suggest(root, "gr").as_deref(), Some("greet"));
        assert_eq!(history.suggest(root, "cd s").as_deref(), Some("cd sub"));
        assert_eq!(
            history.suggest(root, "false"),
            None,
            "a failed run is not suggested"
        );
        assert_eq!(
            history.suggest(root, " "),
            None,
            "a space-led command is not stored"
        );
        assert_eq!(history.suggest(root, "se"), None);
    }

    #[test]
    fn zsh_integration_keeps_the_users_setup_and_records_commands() {
        if !Path::new("/bin/zsh").exists() {
            return;
        }
        let home = tempfile::tempdir().unwrap();
        let conf = home.path().join("conf");
        std::fs::create_dir_all(&conf).unwrap();
        // The XDG layout: ~/.zshenv moves ZDOTDIR, and the rest of the files live there.
        std::fs::write(home.path().join(".zshenv"), "ZDOTDIR=$HOME/conf\n").unwrap();
        std::fs::write(
            conf.join(".zshrc"),
            "alias greet='echo hello-from-alias'\nsetopt HIST_IGNORE_SPACE\nPROMPT='mc-test %# '\n",
        )
        .unwrap();
        std::fs::write(conf.join(".zlogin"), "echo zlogin-ran\n").unwrap();
        let root = project(home.path());
        let history = History::in_memory();
        history.set_project_roots(vec![root.clone()]);

        let mut shell = Session::start("/bin/zsh", home.path(), Path::new(&root), &history);
        shell.run("greet");
        shell.run("cd sub");
        shell.run("false-cmd-mood-code");
        shell.run(" secret-mood-code");
        shell.run("echo \"hist=$HISTFILE zdot=$ZDOTDIR\"");
        shell.run("cd /");
        let (output, scopes) = shell.exit();

        assert!(output.contains("mc-test % "), "{output:?}");
        assert!(output.contains("hello-from-alias"), "{output:?}");
        assert!(output.contains("zlogin-ran"), "{output:?}");
        let conf = std::fs::canonicalize(&conf).unwrap_or(conf);
        let expected = format!("hist={0}/.zsh_history zdot={0}", conf.display());
        let home_conf = format!(
            "hist={0}/conf/.zsh_history zdot={0}/conf",
            home.path().display()
        );
        assert!(
            output.contains(&expected) || output.contains(&home_conf),
            "{output:?}"
        );
        assert!(
            output.contains("\x1b]133;D;127;test-nonce\x07"),
            "{output:?}"
        );
        assert!(!source_integration_dir().join("zsh/.zsh_history").exists());
        assert_eq!(scopes, vec![root.clone(), "/".to_string()]);
        assert_recorded(&history, &root);
    }

    #[test]
    fn bash_integration_keeps_the_users_setup_and_records_commands() {
        if !Path::new("/bin/bash").exists() {
            return;
        }
        let home = tempfile::tempdir().unwrap();
        std::fs::write(
            home.path().join(".bash_profile"),
            "alias greet='echo hello-from-alias'\nHISTCONTROL=ignorespace\nPS1='mc-test\\$ '\n",
        )
        .unwrap();
        let root = project(home.path());
        let history = History::in_memory();
        history.set_project_roots(vec![root.clone()]);

        let mut shell = Session::start("/bin/bash", home.path(), Path::new(&root), &history);
        shell.run("greet");
        shell.run("cd sub");
        shell.run("false-cmd-mood-code");
        shell.run(" secret-mood-code");
        let (output, _) = shell.exit();

        assert!(output.contains("mc-test$ "), "{output:?}");
        assert!(output.contains("hello-from-alias"), "{output:?}");
        assert!(
            output.contains("\x1b]133;D;127;test-nonce\x07"),
            "{output:?}"
        );
        assert_recorded(&history, &root);
    }
}
