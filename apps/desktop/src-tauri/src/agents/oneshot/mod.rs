mod claude;
mod codex;

use crate::agents::acp_kinds;
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::State;
use tauri::ipc::Channel;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::oneshot;

use super::is_safe_id;
pub(super) use super::{Access, AgentKind, truncate};
use crate::error::{AppError, AppResult};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    run_id: String,
    agent: AgentKind,
    cwd: String,
    prompt: String,
    resume_id: Option<String>,
    model: Option<String>,
    access: Access,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum AgentEvent {
    Started { session_id: String },
    Text { text: String },
    Tool { name: String, detail: String },
    ToolResult { output: String, is_error: bool },
    Notice { message: String },
    Error { message: String },
    Done { ok: bool, cost_usd: Option<f64> },
}

#[derive(Default)]
pub struct RunsState(Mutex<HashMap<String, oneshot::Sender<()>>>);

trait Adapter: Send {
    fn command(&self, request: &RunRequest) -> Command;
    fn parse_line(&mut self, line: &str) -> Vec<AgentEvent>;
}

fn adapter_for(kind: AgentKind) -> AppResult<Box<dyn Adapter>> {
    match kind {
        AgentKind::Claude => Ok(Box::new(claude::Claude)),
        AgentKind::Codex => Ok(Box::new(codex::Codex)),
        AgentKind::OpenCode | AgentKind::Ollama | acp_kinds!() => Err(AppError::msg(
            "One-shot runs need Claude or Codex; open a thread instead",
        )),
    }
}

#[tauri::command]
pub async fn agent_run(
    runs: State<'_, RunsState>,
    request: RunRequest,
    on_event: Channel<AgentEvent>,
) -> AppResult<()> {
    if request
        .resume_id
        .as_deref()
        .is_some_and(|id| !is_safe_id(id))
    {
        return Err(AppError::msg("The session to resume has an invalid id"));
    }
    let mut adapter = adapter_for(request.agent)?;
    let mut command = adapter.command(&request);
    command
        .current_dir(&request.cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not start the agent CLI: {error}")))?;

    // The prompt goes through stdin so a prompt starting with "-" is never read as a flag.
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| AppError::msg("No stdin"))?;
    stdin.write_all(request.prompt.as_bytes()).await?;
    drop(stdin);

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| AppError::msg("No stdout"))?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or_else(|| AppError::msg("No stderr"))?;
    let stderr_task = tokio::spawn(async move {
        let mut text = String::new();
        let _ = stderr.read_to_string(&mut text).await;
        text
    });

    let (cancel_tx, mut cancel_rx) = oneshot::channel();
    runs.0
        .lock()
        .map_err(|error| AppError::msg(error.to_string()))?
        .insert(request.run_id.clone(), cancel_tx);

    let mut lines = BufReader::new(stdout).lines();
    let mut finished = false;
    let mut cancelled = false;
    loop {
        tokio::select! {
            line = lines.next_line() => match line? {
                Some(line) => {
                    for event in adapter.parse_line(&line) {
                        finished |= matches!(event, AgentEvent::Done { .. });
                        let _ = on_event.send(event);
                    }
                }
                None => break,
            },
            _ = &mut cancel_rx => {
                cancelled = true;
                let _ = child.start_kill();
                break;
            }
        }
    }

    let status = child.wait().await?;
    let stderr_text = stderr_task.await.unwrap_or_default();
    if let Ok(mut map) = runs.0.lock() {
        map.remove(&request.run_id);
    }
    if cancelled {
        let _ = on_event.send(AgentEvent::Notice {
            message: "Stopped".into(),
        });
        let _ = on_event.send(AgentEvent::Done {
            ok: false,
            cost_usd: None,
        });
    } else if !finished {
        if !status.success() {
            let tail = truncate(stderr_text.trim(), 4000);
            let message = if tail.is_empty() {
                format!("Agent exited with {status}")
            } else {
                tail
            };
            let _ = on_event.send(AgentEvent::Error { message });
        }
        let _ = on_event.send(AgentEvent::Done {
            ok: status.success(),
            cost_usd: None,
        });
    }
    Ok(())
}

#[tauri::command]
pub fn agent_cancel(runs: State<'_, RunsState>, run_id: String) -> AppResult<()> {
    let sender = runs
        .0
        .lock()
        .map_err(|error| AppError::msg(error.to_string()))?
        .remove(&run_id);
    if let Some(sender) = sender {
        let _ = sender.send(());
    }
    Ok(())
}
