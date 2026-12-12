use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const TOOLS: [&str; 5] = [
    "thread_create",
    "thread_send",
    "thread_read",
    "thread_wait",
    "thread_list",
];
// These only look or wait, so they never ask; creating and sending ask like other tools.
pub const READ_ONLY: [&str; 3] = ["thread_read", "thread_wait", "thread_list"];
// Offered only to a bot's chat; the page answers them for the calling chat's own bot.
pub const BOT_TOOLS: [&str; 2] = ["bot_trigger_create", "bot_trigger_list"];
pub const BOT_READ_ONLY: [&str; 1] = ["bot_trigger_list"];
pub const DEFAULT_WAIT_SECS: u64 = 600;
pub const MAX_WAIT_SECS: u64 = 1800;
// Longer than the longest wait, so the agent's CLI never gives up on a call the app still answers.
pub const CLIENT_TIMEOUT_SECS: u64 = MAX_WAIT_SECS + 60;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_REPLY_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ThreadLink {
    pub port: u16,
    pub token: String,
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Request {
    pub token: String,
    pub tool: String,
    pub args: Value,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolReply {
    pub text: String,
    pub is_error: bool,
}

impl ToolReply {
    pub fn error(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            is_error: true,
        }
    }

    pub fn to_value(&self) -> Value {
        json!({ "content": [{ "type": "text", "text": self.text }], "isError": self.is_error })
    }
}

pub fn wait_secs(args: &Value) -> u64 {
    args["timeoutSeconds"]
        .as_u64()
        .unwrap_or(DEFAULT_WAIT_SECS)
        .clamp(1, MAX_WAIT_SECS)
}

pub fn call(link: &ThreadLink, tool: &str, args: &Value) -> ToolReply {
    match exchange(link, tool, args) {
        Ok(reply) => reply,
        Err(error) => ToolReply::error(format!(
            "Could not reach Mood Code for {tool}: {error}. The app may have quit or restarted."
        )),
    }
}

fn exchange(link: &ThreadLink, tool: &str, args: &Value) -> std::io::Result<ToolReply> {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, link.port));
    let mut stream = TcpStream::connect_timeout(&address, CONNECT_TIMEOUT)?;
    stream.set_read_timeout(Some(Duration::from_secs(CLIENT_TIMEOUT_SECS)))?;
    let request = Request {
        token: link.token.clone(),
        tool: tool.to_string(),
        args: args.clone(),
    };
    let mut line = serde_json::to_string(&request)?;
    line.push('\n');
    stream.write_all(line.as_bytes())?;
    let mut reply = String::new();
    BufReader::new(stream.take(MAX_REPLY_BYTES)).read_line(&mut reply)?;
    serde_json::from_str(&reply).map_err(std::io::Error::other)
}

pub fn definitions() -> Vec<Value> {
    let id =
        json!({ "type": "string", "description": "A thread id from thread_create or thread_list" });
    vec![
        json!({
            "name": "thread_create",
            "description": "Start a sub-thread: another Mood Code thread with its own agent that works on the prompt in parallel and shows under this thread in the sidebar. Mood Code picks the account (this thread's provider, the account with the most usage left); another provider only when the user's latest prompt names it. Its final reply is posted back to this thread when it finishes a turn. Returns the new thread's id.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "prompt": { "type": "string", "description": "The whole task; the sub-thread does not see this conversation" },
                    "title": { "type": "string", "description": "Optional short title for the sidebar" },
                    "provider": { "type": "string", "description": "Optional provider or model the user asked for (claude, codex, gpt, gemini, opencode…)" },
                    "workspace": { "type": "string", "enum": ["own", "shared"], "description": "own (default): a new git worktree from this thread's current files, uncommitted work included. shared: this thread's folder, read-only unless this thread has Full access" },
                    "project": { "type": "string", "description": "Only for a bot's chat: which of the bot's projects the worker changes, by name. The worker's worktree starts from that project's checked-out branch" }
                },
                "required": ["prompt"]
            },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false }
        }),
        json!({
            "name": "thread_send",
            "description": "Send a message to one of your sub-threads, or to your parent thread if you are a sub-thread. It is queued if that thread is working.",
            "inputSchema": {
                "type": "object",
                "properties": { "threadId": id, "message": { "type": "string" } },
                "required": ["threadId", "message"]
            },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false }
        }),
        json!({
            "name": "thread_read",
            "description": "Read the status and latest messages of one of your sub-threads, or of your parent thread.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "threadId": id,
                    "messages": { "type": "integer", "description": "How many of the latest prompts and replies to return (default 4, at most 20)" }
                },
                "required": ["threadId"]
            },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        }),
        json!({
            "name": "thread_wait",
            "description": "Block until sub-threads finish their turn and return their final replies. Rarely needed: results are posted back to you on their own. Waits for the given ids, or for every running sub-thread of yours.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "threadIds": { "type": "array", "items": { "type": "string" } },
                    "timeoutSeconds": { "type": "integer", "description": "Default 600, at most 1800" }
                }
            },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        }),
        json!({
            "name": "thread_list",
            "description": "List your sub-threads (and your parent thread, if any) with their status, account and workspace.",
            "inputSchema": { "type": "object", "properties": {} },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        }),
    ]
}

pub fn bot_definitions() -> Vec<Value> {
    vec![
        json!({
            "name": "bot_trigger_create",
            "description": "Create a schedule trigger for you, this bot: at the times given, Mood Code posts the instructions into this chat (or starts a worker in one of your projects) without the owner asking. Use it when the owner asks for recurring work, such as \"every weekday at 9, triage new issues\". Times are this Mac's local time. Returns the trigger and when it runs next.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "Short name, such as Weekday triage" },
                    "prompt": { "type": "string", "description": "The instructions to run each time, complete on their own" },
                    "every": { "type": "string", "enum": ["hour", "day", "weekday", "week", "cron"], "description": "hour: every hour at minute; day: every day; weekday: Monday to Friday; week: once a week on weekday; cron: the cron field" },
                    "hour": { "type": "integer", "description": "0-23, for day, weekday and week" },
                    "minute": { "type": "integer", "description": "0-59 (default 0)" },
                    "weekday": { "type": "integer", "description": "For week: 0 Sunday, 1 Monday … 6 Saturday" },
                    "cron": { "type": "string", "description": "For cron: a 5-field pattern (minute hour day-of-month month day-of-week), such as 0 9 * * 1-5" },
                    "workIn": { "type": "string", "enum": ["chat", "worktree", "checkout"], "description": "chat (default): the instructions arrive in this chat. worktree: a new worker in its own git worktree of project. checkout: a new worker in project's folder" },
                    "project": { "type": "string", "description": "For worktree and checkout: one of your projects, by name" }
                },
                "required": ["name", "prompt", "every"]
            },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false }
        }),
        json!({
            "name": "bot_trigger_list",
            "description": "List your triggers: name, when each runs, next and last run, and whether it is on.",
            "inputSchema": { "type": "object", "properties": {} },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        }),
    ]
}

pub fn is_tool(name: &str) -> bool {
    TOOLS.contains(&name) || BOT_TOOLS.contains(&name)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn a_reply_past_the_size_cap_is_an_error_not_a_hang_or_a_huge_read() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut line = String::new();
            BufReader::new(stream.try_clone().unwrap())
                .read_line(&mut line)
                .unwrap();
            let chunk = vec![b'x'; 64 * 1024];
            for _ in 0..(MAX_REPLY_BYTES / chunk.len() as u64 + 2) {
                if stream.write_all(&chunk).is_err() {
                    break;
                }
            }
        });
        let link = ThreadLink {
            port,
            token: "t".into(),
        };
        let reply = call(&link, "thread_list", &json!({}));
        assert!(reply.is_error);
        server.join().unwrap();
    }

    #[test]
    fn a_call_goes_to_the_app_with_the_token_and_comes_back() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            let request: Request = serde_json::from_str(&line).unwrap();
            let reply = ToolReply {
                text: format!("{} {}", request.tool, request.args["threadId"]),
                is_error: false,
            };
            let mut stream = stream;
            writeln!(stream, "{}", serde_json::to_string(&reply).unwrap()).unwrap();
            request
        });
        let link = ThreadLink {
            port,
            token: "secret".into(),
        };
        let reply = call(&link, "thread_read", &json!({ "threadId": "t-1" }));
        assert_eq!(reply.text, "thread_read \"t-1\"");
        assert!(!reply.is_error);
        assert_eq!(server.join().unwrap().token, "secret");
    }

    #[test]
    fn an_unreachable_app_is_an_error_the_agent_sees() {
        let port = {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
            listener.local_addr().unwrap().port()
        };
        let link = ThreadLink {
            port,
            token: "x".into(),
        };
        let reply = call(&link, "thread_list", &json!({}));
        assert!(reply.is_error);
        assert_eq!(reply.to_value()["isError"], true);
    }

    #[test]
    fn waits_are_clamped() {
        assert_eq!(wait_secs(&json!({})), DEFAULT_WAIT_SECS);
        assert_eq!(wait_secs(&json!({ "timeoutSeconds": 0 })), 1);
        assert_eq!(
            wait_secs(&json!({ "timeoutSeconds": 99999 })),
            MAX_WAIT_SECS
        );
        assert_eq!(definitions().len(), TOOLS.len());
        assert_eq!(bot_definitions().len(), BOT_TOOLS.len());
        assert!(is_tool("bot_trigger_create") && is_tool("thread_list") && !is_tool("memory_read"));
    }
}
