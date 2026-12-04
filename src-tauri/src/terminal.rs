use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine as _;
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{Manager, Runtime, State, Window, WindowEvent};

use crate::error::{AppError, AppResult, blocking};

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
    Exit { code: Option<u32> },
}

type Sink = Box<dyn Fn(TerminalEvent) + Send>;

struct Terminal {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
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

fn shell_command(shell: Option<&str>, cwd: PathBuf) -> CommandBuilder {
    let login_shell = std::env::var("SHELL").ok();
    let mut command = CommandBuilder::new(shell_program(shell, login_shell.as_deref()));
    command.arg("-l");
    command.cwd(cwd);
    command.env("TERM", "xterm-256color");
    command.env("COLORTERM", "truecolor");
    // An app opened from Finder has no LANG, and zsh then prints non-ASCII input as escape codes.
    if std::env::var_os("LANG").is_none() {
        command.env("LANG", "en_US.UTF-8");
    }
    command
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

fn forward_batches(chunks: &mpsc::Receiver<Vec<u8>>, sink: &Sink) {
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
        sink(encode(&batch));
        if !open {
            return;
        }
    }
}

impl Terminals {
    fn open(&self, command: CommandBuilder, size: PtySize, sink: Sink) -> AppResult<u32> {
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
                master: pair.master,
                writer: Arc::new(Mutex::new(writer)),
                killer: child.clone_killer(),
            },
        );

        let (chunks_tx, chunks_rx) = mpsc::channel();
        spawn_reader(reader, chunks_tx);
        let terminals = Arc::clone(&self.terminals);
        thread::spawn(move || {
            forward_batches(&chunks_rx, &sink);
            let code = child.wait().ok().map(|status| status.exit_code());
            if let Ok(mut map) = terminals.lock() {
                map.remove(&id);
            }
            sink(TerminalEvent::Exit { code });
        });
        Ok(id)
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

#[tauri::command]
pub async fn terminal_open(
    state: State<'_, Terminals>,
    cwd: Option<String>,
    shell: Option<String>,
    cols: u16,
    rows: u16,
    on_data: Channel<TerminalEvent>,
) -> AppResult<u32> {
    check_shell_setting(shell.as_deref())?;
    let cwd = working_dir(cwd)?;
    let command = shell_command(shell.as_deref(), cwd);
    let sink: Sink = Box::new(move |event| {
        let _ = on_data.send(event);
    });
    state.open(command, pty_size(cols, rows), sink)
}

#[tauri::command]
pub async fn terminal_write(state: State<'_, Terminals>, id: u32, data: String) -> AppResult<()> {
    let writer = state.writer(id)?;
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
        window.state::<Terminals>().close_all();
    }
}

#[cfg(test)]
mod tests {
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
            TerminalEvent::Exit { .. } => Vec::new(),
        }
    }

    fn run_to_exit(terminals: &Terminals, command: CommandBuilder) -> (u32, String, Option<u32>) {
        let (sink, events) = collecting_sink();
        let id = terminals.open(command, pty_size(80, 24), sink).unwrap();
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
        let id = terminals.open(command, pty_size(80, 24), sink).unwrap();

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
            )
            .unwrap();
        let second = terminals
            .open(
                CommandBuilder::new("/usr/bin/true"),
                pty_size(80, 24),
                collecting_sink().0,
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
}
