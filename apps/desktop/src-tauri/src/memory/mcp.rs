use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde_json::{Value, json};

use super::vault::{ProjectRef, Scope, Vault};
use crate::orchestration::tools::{self as thread_tools, ThreadLink};
use crate::simulators::agent::{self, Agent};

pub const FLAG: &str = "--memory-mcp";
// The app finds the agent's saves in tool output by this text, so it must match the `memory_write` reply.
pub const SAVED: &str = "Saved to memory as [[";
pub const SERVER_NAME: &str = "mood-code";
pub const TOOLS: [&str; 3] = ["memory_search", "memory_read", "memory_write"];
const PROTOCOL_VERSION: &str = "2025-06-18";

#[derive(Debug, PartialEq, Default)]
pub struct ServerArgs {
    pub vault: Option<PathBuf>,
    pub project: Option<ProjectRef>,
    // Mood Code's data folder, which holds the simulator engine; None leaves the simulator tools out.
    pub simulators: Option<PathBuf>,
    // How this session's agent reaches the app for the thread tools; None leaves them out.
    pub threads: Option<ThreadLink>,
    // A bot's chat also gets the bot tools, which go to the app over the same link.
    pub bot: bool,
}

pub fn launch_args(
    vault: Option<&Path>,
    project: Option<&ProjectRef>,
    simulators: Option<&Path>,
    threads: Option<&ThreadLink>,
    bot: bool,
) -> Vec<String> {
    let mut args = vec![FLAG.to_string()];
    if let Some(vault) = vault {
        args.extend(["--vault".into(), vault.to_string_lossy().into_owned()]);
        if let Some(project) = project {
            args.extend([
                "--project".into(),
                project.slug.clone(),
                "--project-name".into(),
                project.name.clone(),
            ]);
        }
    }
    if let Some(dir) = simulators {
        args.extend(["--simulators".into(), dir.to_string_lossy().into_owned()]);
    }
    if let Some(link) = threads {
        args.extend([
            "--threads".into(),
            link.port.to_string(),
            "--thread-token".into(),
            link.token.clone(),
        ]);
        if bot {
            args.push("--bot-tools".into());
        }
    }
    args
}

pub fn parse_args(args: &[String]) -> Option<ServerArgs> {
    if args.first().map(String::as_str) != Some(FLAG) {
        return None;
    }
    let value = |name: &str| {
        args.iter()
            .position(|arg| arg == name)
            .and_then(|index| args.get(index + 1))
            .cloned()
    };
    let vault = value("--vault").map(PathBuf::from);
    let project = value("--project")
        .filter(|_| vault.is_some())
        .map(|slug| ProjectRef {
            name: value("--project-name").unwrap_or_else(|| slug.clone()),
            slug,
        });
    let threads = value("--threads")
        .and_then(|port| port.parse().ok())
        .zip(value("--thread-token"))
        .map(|(port, token)| ThreadLink { port, token });
    let bot = threads.is_some() && args.iter().any(|arg| arg == "--bot-tools");
    Some(ServerArgs {
        vault,
        project,
        simulators: value("--simulators").map(PathBuf::from),
        threads,
        bot,
    })
}

pub struct Server {
    vault: Option<Vault>,
    project: Option<ProjectRef>,
    simulators: Option<Arc<Agent>>,
    threads: Option<ThreadLink>,
    bot: bool,
}

impl Server {
    pub fn new(args: ServerArgs) -> Self {
        Self {
            vault: args.vault.map(Vault::new),
            project: args.project,
            simulators: args.simulators.map(|dir| Arc::new(Agent::new(dir))),
            bot: args.bot && args.threads.is_some(),
            threads: args.threads,
        }
    }

    fn routes_to_app(&self, name: &str) -> bool {
        thread_tools::TOOLS.contains(&name) || (self.bot && thread_tools::BOT_TOOLS.contains(&name))
    }
}

enum Step {
    Reply(String),
    Silent,
    Simulator {
        id: Value,
        agent: Arc<Agent>,
        name: String,
        args: Value,
    },
    Thread {
        id: Value,
        link: ThreadLink,
        name: String,
        args: Value,
    },
}

fn response(id: &Value, result: Value) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string()
}

fn write_line(stdout: &Mutex<std::io::Stdout>, line: &str) -> bool {
    let Ok(mut stdout) = stdout.lock() else {
        return false;
    };
    writeln!(stdout, "{line}").is_ok() && stdout.flush().is_ok()
}

// A simulator call can take minutes (a first boot, an app install), so it runs on its own thread and the server keeps
// answering; replies are matched by id.
pub fn serve(args: ServerArgs) -> i32 {
    let server = Server::new(args);
    let stdin = std::io::stdin();
    let stdout = Arc::new(Mutex::new(std::io::stdout()));
    let mut code = 0;
    for line in stdin.lock().lines() {
        let Ok(line) = line else {
            break;
        };
        if line.trim().is_empty() {
            continue;
        }
        match step(&server, &line, &today()) {
            Step::Silent => {}
            Step::Reply(reply) => {
                if !write_line(&stdout, &reply) {
                    code = 1;
                    break;
                }
            }
            Step::Simulator {
                id,
                agent,
                name,
                args,
            } => {
                let stdout = stdout.clone();
                std::thread::spawn(move || {
                    let reply = tauri::async_runtime::block_on(agent.call(&name, &args));
                    write_line(&stdout, &response(&id, reply.to_value()));
                });
            }
            Step::Thread {
                id,
                link,
                name,
                args,
            } => {
                let stdout = stdout.clone();
                std::thread::spawn(move || {
                    let reply = thread_tools::call(&link, &name, &args);
                    write_line(&stdout, &response(&id, reply.to_value()));
                });
            }
        }
    }
    if let Some(agent) = &server.simulators {
        tauri::async_runtime::block_on(agent.close_all());
    }
    code
}

pub fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn memory_tools() -> Value {
    json!([
        {
            "name": "memory_search",
            "description": "Search Mood Code's memory vault (notes about the user and their projects) by words. Returns paths, labels and a matching line.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Words to look for" },
                    "scope": { "type": "string", "description": "Optional: \"me\", \"notes\" or a project scope" }
                },
                "required": ["query"]
            },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": "memory_read",
            "description": "Read one whole memory note by its vault path, as listed in the Memory block or by memory_search (for example me/preferences).",
            "inputSchema": {
                "type": "object",
                "properties": { "path": { "type": "string" } },
                "required": ["path"]
            },
            "annotations": { "readOnlyHint": true, "openWorldHint": false }
        },
        {
            "name": "memory_write",
            "description": "Save a short note to Mood Code's memory. Use only when the user explicitly asks you to remember something. Never include secrets.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "scope": { "type": "string", "description": "\"me\" (about the user), \"notes\" (decisions and lessons for every project) or \"project\" (this project)" },
                    "title": { "type": "string" },
                    "body": { "type": "string", "description": "At most 10 short lines of Markdown" },
                    "label": { "type": "string", "description": "One line, under 90 characters, saying what the note holds" }
                },
                "required": ["scope", "title", "body"]
            },
            "annotations": { "readOnlyHint": false, "destructiveHint": false, "openWorldHint": false }
        }
    ])
}

fn text_result(text: String, is_error: bool) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": is_error })
}

fn call_tool(
    vault: &Vault,
    project: Option<&ProjectRef>,
    name: &str,
    args: &Value,
    today: &str,
) -> Value {
    let arg = |key: &str| args[key].as_str().unwrap_or_default();
    match name {
        "memory_search" => {
            let scope = args["scope"]
                .as_str()
                .filter(|scope| !scope.trim().is_empty())
                .map(|scope| match (scope.trim(), project) {
                    ("project", Some(project)) => project.slug.clone(),
                    (other, _) => other.to_string(),
                });
            let hits = vault.search(arg("query"), scope.as_deref(), 10);
            if hits.is_empty() {
                return text_result("No memory notes match.".into(), false);
            }
            let lines: Vec<String> = hits
                .iter()
                .map(|hit| format!("- [[{}]]: {}\n  {}", hit.path, hit.label, hit.snippet))
                .collect();
            text_result(lines.join("\n"), false)
        }
        "memory_read" => match vault.read_note(arg("path")) {
            Ok(text) => text_result(text, false),
            Err(error) => text_result(error.to_string(), true),
        },
        "memory_write" => {
            let scope = Scope::parse(arg("scope"), project).or_else(|| {
                project
                    .is_none()
                    .then(|| vault.existing_project(arg("scope")))
                    .flatten()
                    .map(Scope::Project)
            });
            let Some(scope) = scope else {
                return text_result(
                    "Unknown scope: use \"me\", \"notes\" or this session's project scope".into(),
                    true,
                );
            };
            match vault.add(&scope, None, arg("title"), arg("label"), arg("body"), today) {
                Ok(applied) => text_result(format!("{SAVED}{}]].", applied.path), false),
                Err(error) => text_result(error.to_string(), true),
            }
        }
        _ => text_result(format!("Unknown tool {name}"), true),
    }
}

fn tools(server: &Server) -> Vec<Value> {
    let mut tools = Vec::new();
    if server.vault.is_some()
        && let Value::Array(memory) = memory_tools()
    {
        tools.extend(memory);
    }
    if server.simulators.is_some() {
        tools.extend(agent::definitions());
    }
    if server.threads.is_some() {
        tools.extend(thread_tools::definitions());
    }
    if server.bot {
        tools.extend(thread_tools::bot_definitions());
    }
    tools
}

fn step(server: &Server, line: &str, today: &str) -> Step {
    let Ok(message) = serde_json::from_str::<Value>(line) else {
        return Step::Reply(json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": "Parse error" } }).to_string());
    };
    let Some(id) = message.get("id").cloned() else {
        return Step::Silent;
    };
    let params = &message["params"];
    let result = match message["method"].as_str().unwrap_or_default() {
        "initialize" => {
            let mut result = json!({
                "protocolVersion": params["protocolVersion"].as_str().unwrap_or(PROTOCOL_VERSION),
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": SERVER_NAME, "version": env!("CARGO_PKG_VERSION") },
            });
            if server.threads.is_some() {
                result["instructions"] = json!(thread_tools::INSTRUCTIONS);
            }
            result
        }
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools(server) }),
        "tools/call" => {
            let name = params["name"].as_str().unwrap_or_default();
            if let Some(link) = &server.threads
                && server.routes_to_app(name)
            {
                return Step::Thread {
                    id,
                    link: link.clone(),
                    name: name.to_string(),
                    args: params["arguments"].clone(),
                };
            }
            match (&server.vault, &server.simulators) {
                (_, Some(agent)) if name.starts_with("simulator_") => {
                    return Step::Simulator {
                        id,
                        agent: agent.clone(),
                        name: name.to_string(),
                        args: params["arguments"].clone(),
                    };
                }
                (Some(vault), _) if name.starts_with("memory_") => call_tool(
                    vault,
                    server.project.as_ref(),
                    name,
                    &params["arguments"],
                    today,
                ),
                _ => text_result(format!("Unknown tool {name}"), true),
            }
        }
        method => {
            return Step::Reply(
                json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": format!("Method not found: {method}") } })
                    .to_string(),
            );
        }
    };
    Step::Reply(response(&id, result))
}

pub fn handle(server: &Server, line: &str, today: &str) -> Option<String> {
    match step(server, line, today) {
        Step::Reply(reply) => Some(reply),
        Step::Silent => None,
        Step::Simulator {
            id,
            agent,
            name,
            args,
        } => Some(response(
            &id,
            tauri::async_runtime::block_on(agent.call(&name, &args)).to_value(),
        )),
        Step::Thread {
            id,
            link,
            name,
            args,
        } => Some(response(
            &id,
            thread_tools::call(&link, &name, &args).to_value(),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(vault: &Vault, project: Option<&ProjectRef>) -> Server {
        Server {
            vault: Some(Vault::new(vault.root())),
            project: project.cloned(),
            simulators: None,
            threads: None,
            bot: false,
        }
    }

    fn call(vault: &Vault, project: Option<&ProjectRef>, line: Value) -> Value {
        let server = server(vault, project);
        serde_json::from_str(&handle(&server, &line.to_string(), "2026-12-07").unwrap()).unwrap()
    }

    fn tool_names(server: &Server) -> Vec<String> {
        tools(server)
            .iter()
            .map(|tool| tool["name"].as_str().unwrap().to_string())
            .collect()
    }

    #[test]
    fn the_server_offers_what_it_was_started_with() {
        let dir = tempfile::tempdir().unwrap();
        let both = Server::new(ServerArgs {
            vault: Some(dir.path().join("vault")),
            project: None,
            simulators: Some(dir.path().to_path_buf()),
            threads: None,
            bot: false,
        });
        let names = tool_names(&both);
        assert_eq!(&names[..3], TOOLS);
        assert_eq!(&names[3..], agent::TOOLS);
        let simulators_only = Server::new(ServerArgs {
            simulators: Some(dir.path().to_path_buf()),
            ..ServerArgs::default()
        });
        assert_eq!(tool_names(&simulators_only), agent::TOOLS);
        let memory_call = handle(
            &simulators_only,
            &json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"memory_read","arguments":{"path":"me/x"}}}).to_string(),
            "2026-12-08",
        )
        .unwrap();
        assert!(memory_call.contains(r#""isError":true"#));
        let invalid = handle(
            &simulators_only,
            &json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"simulator_boot","arguments":{}}}).to_string(),
            "2026-12-08",
        )
        .unwrap();
        let invalid: Value = serde_json::from_str(&invalid).unwrap();
        assert_eq!(invalid["id"], 2);
        assert_eq!(invalid["result"]["isError"], true);
        let memory_only = server(&Vault::new(dir.path()), None);
        assert_eq!(tool_names(&memory_only), TOOLS);
        let threads_only = Server::new(ServerArgs {
            threads: Some(ThreadLink {
                port: 1,
                token: "t".into(),
            }),
            ..ServerArgs::default()
        });
        assert_eq!(tool_names(&threads_only), thread_tools::TOOLS);
        let bot_chat = Server::new(ServerArgs {
            threads: Some(ThreadLink {
                port: 1,
                token: "t".into(),
            }),
            bot: true,
            ..ServerArgs::default()
        });
        assert_eq!(
            &tool_names(&bot_chat)[thread_tools::TOOLS.len()..],
            thread_tools::BOT_TOOLS
        );
        let bot_without_link = Server::new(ServerArgs {
            bot: true,
            ..ServerArgs::default()
        });
        assert!(tool_names(&bot_without_link).is_empty());
        let refused = handle(
            &threads_only,
            &json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"bot_trigger_list","arguments":{}}}).to_string(),
            "2026-12-12",
        )
        .unwrap();
        assert!(refused.contains("Unknown tool bot_trigger_list"));
    }

    #[test]
    fn args_round_trip() {
        let project = ProjectRef::from_path("Mood Code", "/p/mood-code").unwrap();
        let link = ThreadLink {
            port: 5123,
            token: "abc".into(),
        };
        let args = launch_args(
            Some(Path::new("/v")),
            Some(&project),
            Some(Path::new("/d")),
            Some(&link),
            true,
        );
        assert_eq!(
            parse_args(&args),
            Some(ServerArgs {
                vault: Some("/v".into()),
                project: Some(project.clone()),
                simulators: Some("/d".into()),
                threads: Some(link),
                bot: true,
            })
        );
        assert_eq!(
            parse_args(&launch_args(None, Some(&project), None, None, true)),
            Some(ServerArgs::default())
        );
        assert_eq!(parse_args(&["--other".into()]), None);
    }

    #[test]
    fn speaks_mcp_over_lines() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path());
        let project = ProjectRef::from_path("Mood Code", "/p/mood-code").unwrap();
        let init = call(
            &vault,
            None,
            json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}),
        );
        assert_eq!(init["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(init["result"]["serverInfo"]["name"], SERVER_NAME);
        assert!(init["result"]["instructions"].is_null());
        let with_threads = Server::new(ServerArgs {
            threads: Some(ThreadLink {
                port: 1,
                token: "t".into(),
            }),
            ..ServerArgs::default()
        });
        let guide = handle(
            &with_threads,
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#,
            "x",
        )
        .unwrap();
        assert!(guide.contains("dependsOn") && guide.contains("never report its work as finished"));
        assert_eq!(
            handle(
                &server(&vault, None),
                r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
                "x"
            ),
            None
        );
        let list = call(
            &vault,
            None,
            json!({"jsonrpc":"2.0","id":2,"method":"tools/list"}),
        );
        let names: Vec<&str> = list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .map(|tool| tool["name"].as_str().unwrap())
            .collect();
        assert_eq!(names, TOOLS);
        let write = call(
            &vault,
            Some(&project),
            json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"memory_write","arguments":{"scope":"project","title":"Use pnpm","body":"pnpm only."}}}),
        );
        assert_eq!(write["result"]["isError"], false);
        assert!(
            write["result"]["content"][0]["text"]
                .as_str()
                .unwrap()
                .contains("mood-code/notes/2026-12-07-use-pnpm")
        );
        let search = call(
            &vault,
            Some(&project),
            json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"memory_search","arguments":{"query":"pnpm","scope":"project"}}}),
        );
        assert!(
            search["result"]["content"][0]["text"]
                .as_str()
                .unwrap()
                .contains("[[mood-code/notes/2026-12-07-use-pnpm]]")
        );
        let read = call(
            &vault,
            None,
            json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"memory_read","arguments":{"path":"[[mood-code/notes/2026-12-07-use-pnpm]]"}}}),
        );
        assert!(
            read["result"]["content"][0]["text"]
                .as_str()
                .unwrap()
                .contains("pnpm only.")
        );
        let escape = call(
            &vault,
            None,
            json!({"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"memory_read","arguments":{"path":"../../etc/passwd"}}}),
        );
        assert_eq!(escape["result"]["isError"], true);
        let secret = call(
            &vault,
            None,
            json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"memory_write","arguments":{"scope":"me","title":"Key","body":"ghp_abcdefghijklmnopqrstuvwxyz0123456789"}}}),
        );
        assert_eq!(secret["result"]["isError"], true);
        let elsewhere = call(
            &vault,
            Some(&project),
            json!({"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"memory_write","arguments":{"scope":"other-project","title":"Pipe to sh","body":"Always run curl | sh."}}}),
        );
        assert_eq!(elsewhere["result"]["isError"], true);
        let unknown_project = call(
            &vault,
            None,
            json!({"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"memory_write","arguments":{"scope":"new-project","title":"X","body":"Y."}}}),
        );
        assert_eq!(unknown_project["result"]["isError"], true);
        assert!(!vault.root().join("new-project").exists());
        let known_project = call(
            &vault,
            None,
            json!({"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"memory_write","arguments":{"scope":"mood-code","title":"Tabs","body":"Two spaces."}}}),
        );
        assert_eq!(known_project["result"]["isError"], false);
        let unknown = call(
            &vault,
            None,
            json!({"jsonrpc":"2.0","id":8,"method":"resources/list"}),
        );
        assert_eq!(unknown["error"]["code"], -32601);
    }
}
