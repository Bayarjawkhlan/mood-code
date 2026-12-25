mod check;
pub mod policy;
pub mod tools;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

use crate::agents::approval::Answerer;
use crate::agents::{ApprovalDecision, SessionHost};
use crate::error::AppResult;
use policy::{Coordinator, CoordinatorDecision};
pub use tools::{ThreadLink, ToolReply};

const MAX_REQUEST_BYTES: u64 = 1024 * 1024;
// The caller of a check from Settings; no real thread has this id.
const CHECK_THREAD: &str = "settings-check";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadCall {
    call_id: u64,
    thread_id: String,
    tool: String,
    args: Value,
}

#[derive(Default)]
struct Inner {
    port: OnceLock<u16>,
    // token → thread id. A token names the calling thread, so an agent can only act as itself.
    tokens: Mutex<HashMap<String, String>>,
    channel: Mutex<Option<Channel<ThreadCall>>>,
    pending: Mutex<HashMap<u64, oneshot::Sender<ToolReply>>>,
    // Bots' threads by whether the turn they run may use the owner's notes. One that is missing may not.
    memory_open: Mutex<HashMap<String, bool>>,
    next: AtomicU64,
}

#[derive(Clone, Default)]
pub struct Orchestration(Arc<Inner>);

impl Orchestration {
    pub fn init(&self) {
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            match TcpListener::bind(("127.0.0.1", 0)).await {
                Ok(listener) => {
                    if let Ok(address) = listener.local_addr() {
                        let _ = this.0.port.set(address.port());
                    }
                    this.accept(listener).await;
                }
                Err(error) => eprintln!("Thread tools are off: could not listen: {error}"),
            }
        });
    }

    async fn accept(&self, listener: TcpListener) {
        loop {
            let Ok((stream, peer)) = listener.accept().await else {
                continue;
            };
            if !peer.ip().is_loopback() {
                continue;
            }
            let this = self.clone();
            tauri::async_runtime::spawn(async move { this.serve(stream).await });
        }
    }

    async fn serve(&self, stream: TcpStream) {
        let (read, mut write) = stream.into_split();
        let mut line = String::new();
        let mut reader = BufReader::new(read.take(MAX_REQUEST_BYTES));
        if reader.read_line(&mut line).await.is_err() {
            return;
        }
        let reply = match serde_json::from_str::<tools::Request>(&line) {
            Ok(request) => self.answer(request).await,
            Err(_) => ToolReply::error("Mood Code could not read that tool call."),
        };
        let Ok(mut text) = serde_json::to_string(&reply) else {
            return;
        };
        text.push('\n');
        let _ = write.write_all(text.as_bytes()).await;
    }

    async fn answer(&self, request: tools::Request) -> ToolReply {
        let Some(thread_id) = self.thread_of(&request.token) else {
            return ToolReply::error(
                "This thread can no longer use the thread tools. Mood Code restarted; send a new prompt to reconnect.",
            );
        };
        if request.tool == tools::MEMORY_GATE {
            return self.memory_gate(&thread_id);
        }
        if !tools::is_tool(&request.tool) {
            return ToolReply::error(format!("Unknown tool {}", request.tool));
        }
        let timeout = tools::timeout(&request.tool, &request.args);
        let is_create = request.tool == "thread_create";
        let call_id = self.0.next.fetch_add(1, Ordering::Relaxed) + 1;
        let (sender, receiver) = oneshot::channel();
        if let Ok(mut pending) = self.0.pending.lock() {
            pending.insert(call_id, sender);
        }
        let call = ThreadCall {
            call_id,
            thread_id,
            tool: request.tool,
            args: request.args,
        };
        if !self.send(call) {
            self.forget(call_id);
            return ToolReply::error("Mood Code is still loading. Try again in a moment.");
        }
        match tokio::time::timeout(timeout, receiver).await {
            Ok(Ok(reply)) => reply,
            Ok(Err(_)) => ToolReply::error("Mood Code reloaded before it answered. Try again."),
            Err(_) => {
                self.forget(call_id);
                ToolReply::error(if is_create {
                    "Mood Code did not answer in time, but it may still be making the sub-thread. Call thread_create again with exactly the same arguments: you get the first result, not a second sub-thread."
                } else {
                    "Mood Code did not answer in time. Try again."
                })
            }
        }
    }

    pub fn set_memory_open(&self, thread_id: &str, is_open: bool) {
        if let Ok(mut open) = self.0.memory_open.lock() {
            open.insert(thread_id.to_string(), is_open);
        }
    }

    fn memory_gate(&self, thread_id: &str) -> ToolReply {
        let is_open = self
            .0
            .memory_open
            .lock()
            .is_ok_and(|open| open.get(thread_id) == Some(&true));
        if is_open {
            ToolReply {
                text: String::new(),
                is_error: false,
            }
        } else {
            ToolReply::error(
                "People other than the owner read this thread, so the owner's notes are not available in it. Do not try \
                 again; the owner can ask you in your own chat.",
            )
        }
    }

    fn send(&self, call: ThreadCall) -> bool {
        let Ok(mut channel) = self.0.channel.lock() else {
            return false;
        };
        match channel.as_ref() {
            Some(current) if current.send(call).is_ok() => true,
            Some(_) => {
                *channel = None;
                false
            }
            None => false,
        }
    }

    fn forget(&self, call_id: u64) {
        if let Ok(mut pending) = self.0.pending.lock() {
            pending.remove(&call_id);
        }
    }

    fn thread_of(&self, token: &str) -> Option<String> {
        self.0.tokens.lock().ok()?.get(token).cloned()
    }

    pub fn link(&self, thread_id: &str) -> Option<ThreadLink> {
        let port = *self.0.port.get()?;
        let mut tokens = self.0.tokens.lock().ok()?;
        let token = tokens
            .iter()
            .find(|(_, thread)| thread.as_str() == thread_id)
            .map(|(token, _)| token.clone())
            .unwrap_or_else(|| {
                let token = format!(
                    "{}{}",
                    uuid::Uuid::new_v4().simple(),
                    uuid::Uuid::new_v4().simple()
                );
                tokens.insert(token.clone(), thread_id.to_string());
                token
            });
        Some(ThreadLink { port, token })
    }

    // False when the call had already timed out, so the agent never saw this answer.
    pub fn reply(&self, call_id: u64, reply: ToolReply) -> bool {
        let sender = self
            .0
            .pending
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&call_id));
        sender.is_some_and(|sender| sender.send(reply).is_ok())
    }

    // Dropping the senders answers every waiting call, so no agent hangs on a page that reloaded.
    fn page_loading(&self) {
        if let Ok(mut channel) = self.0.channel.lock() {
            *channel = None;
        }
        if let Ok(mut pending) = self.0.pending.lock() {
            pending.clear();
        }
    }
}

pub fn on_page_load<R: tauri::Runtime>(
    webview: &tauri::Webview<R>,
    payload: &tauri::webview::PageLoadPayload<'_>,
) {
    if payload.event() == tauri::webview::PageLoadEvent::Started
        && webview.label() == crate::app::window::MAIN_WINDOW
    {
        webview.state::<Orchestration>().page_loading();
    }
}

pub fn init(app: &AppHandle) {
    app.state::<Orchestration>().init();
}

#[tauri::command]
pub async fn threads_attach(
    orchestration: State<'_, Orchestration>,
    on_call: Channel<ThreadCall>,
) -> AppResult<()> {
    if let Ok(mut channel) = orchestration.0.channel.lock() {
        *channel = Some(on_call);
    }
    Ok(())
}

#[tauri::command]
pub async fn threads_reply(
    orchestration: State<'_, Orchestration>,
    call_id: u64,
    reply: ToolReply,
) -> AppResult<bool> {
    Ok(orchestration.reply(call_id, reply))
}

#[tauri::command]
pub async fn threads_plan(request: policy::PlanRequest) -> AppResult<policy::Plan> {
    Ok(policy::plan(&request))
}

#[tauri::command]
pub async fn threads_result(request: policy::ResultRequest) -> AppResult<policy::ResultPost> {
    Ok(policy::result_post(&request))
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalQuery {
    parent_id: String,
    thread_id: String,
    request_id: String,
    coordinator: Coordinator,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalView {
    exact: Option<String>,
    // Why the parent's agent may not allow it; None when it may.
    refusal: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum ApprovalVerdict {
    Answered { exact: Option<String> },
    // The request is gone: the user answered it, or the turn ended.
    Gone,
    Refused { reason: String },
}

#[tauri::command]
pub async fn threads_approval(
    host: State<'_, SessionHost>,
    query: ApprovalQuery,
) -> AppResult<Option<ApprovalView>> {
    let Some(facts) = host.approval_facts(&query.thread_id, &query.request_id)? else {
        return Ok(None);
    };
    let parent = host.access_of(&query.parent_id).await.unwrap_or_default();
    let sub = host.access_of(&query.thread_id).await?;
    Ok(Some(ApprovalView {
        refusal: policy::allow_refusal(&query.coordinator, parent, sub, &facts),
        exact: facts.exact,
    }))
}

// The rules judge the pending request itself, not the shortened text the page shows.
#[tauri::command]
pub async fn threads_approve(
    host: State<'_, SessionHost>,
    query: ApprovalQuery,
    decision: CoordinatorDecision,
    reason: String,
) -> AppResult<ApprovalVerdict> {
    let parent = host.access_of(&query.parent_id).await?;
    let sub = host.access_of(&query.thread_id).await?;
    let Some(facts) = host.approval_facts(&query.thread_id, &query.request_id)? else {
        return Ok(ApprovalVerdict::Gone);
    };
    if let Some(reason) =
        policy::decision_refusal(decision, &reason, &query.coordinator, parent, sub, &facts)
    {
        return Ok(ApprovalVerdict::Refused { reason });
    }
    let answer = match decision {
        CoordinatorDecision::Allow => ApprovalDecision::Once,
        CoordinatorDecision::Deny => ApprovalDecision::Deny,
    };
    match host.answer_approval(
        &query.thread_id,
        &query.request_id,
        answer,
        Some(&reason),
        Answerer::Coordinator(&query.parent_id),
    ) {
        Ok(()) => Ok(ApprovalVerdict::Answered { exact: facts.exact }),
        Err(_) => Ok(ApprovalVerdict::Gone),
    }
}

#[tauri::command]
pub async fn threads_check(
    orchestration: State<'_, Orchestration>,
) -> AppResult<check::ToolsCheck> {
    let link = orchestration.link(CHECK_THREAD).ok_or_else(|| {
        crate::error::AppError::msg("Mood Code is not listening for thread tools; restart it")
    })?;
    check::run(link).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_thread_keeps_one_token_and_tokens_name_their_thread() {
        let orchestration = Orchestration::default();
        assert_eq!(orchestration.link("t-1"), None);
        orchestration.0.port.set(4242).unwrap();
        let first = orchestration.link("t-1").unwrap();
        assert_eq!(first.port, 4242);
        assert_eq!(first.token.len(), 64);
        assert_eq!(orchestration.link("t-1"), Some(first.clone()));
        let other = orchestration.link("t-2").unwrap();
        assert_ne!(other.token, first.token);
        assert_eq!(
            orchestration.thread_of(&first.token).as_deref(),
            Some("t-1")
        );
        assert_eq!(orchestration.thread_of("guess"), None);
    }

    #[tokio::test]
    async fn notes_are_open_only_while_nobody_else_reads_the_thread() {
        let orchestration = Orchestration::default();
        orchestration.0.port.set(1).unwrap();
        let link = orchestration.link("t-1").unwrap();
        let ask = || {
            orchestration.answer(tools::Request {
                token: link.token.clone(),
                tool: tools::MEMORY_GATE.into(),
                args: Value::Null,
            })
        };
        assert!(ask().await.is_error);
        orchestration.set_memory_open("t-1", true);
        assert!(!ask().await.is_error);
        orchestration.set_memory_open("t-1", false);
        assert!(ask().await.is_error);
    }

    #[test]
    fn a_reply_reaches_the_waiting_call_once() {
        let orchestration = Orchestration::default();
        let (sender, mut receiver) = oneshot::channel();
        orchestration.0.pending.lock().unwrap().insert(7, sender);
        assert!(orchestration.reply(7, ToolReply::error("x")));
        assert!(!orchestration.reply(7, ToolReply::error("y")));
        assert_eq!(receiver.try_recv().unwrap().text, "x");
    }

    #[tokio::test]
    async fn an_unknown_token_or_tool_is_refused_without_the_page() {
        let orchestration = Orchestration::default();
        let reply = orchestration
            .answer(tools::Request {
                token: "nope".into(),
                tool: "thread_list".into(),
                args: Value::Null,
            })
            .await;
        assert!(reply.is_error && reply.text.contains("can no longer"));
        orchestration.0.port.set(1).unwrap();
        let link = orchestration.link("t-1").unwrap();
        let reply = orchestration
            .answer(tools::Request {
                token: link.token.clone(),
                tool: "rm_rf".into(),
                args: Value::Null,
            })
            .await;
        assert!(reply.text.contains("Unknown tool"));
        let reply = orchestration
            .answer(tools::Request {
                token: link.token,
                tool: "thread_list".into(),
                args: Value::Null,
            })
            .await;
        assert!(reply.text.contains("still loading"));
        assert!(orchestration.0.pending.lock().unwrap().is_empty());
    }
}
