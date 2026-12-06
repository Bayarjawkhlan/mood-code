use std::io::{BufRead, Write};
use std::path::PathBuf;

use serde_json::{Value, json};

use super::vault::{ProjectRef, Scope, Vault};

pub const FLAG: &str = "--memory-mcp";
// The app finds the agent's saves in tool output by this text, so it must match the `memory_write` reply.
pub const SAVED: &str = "Saved to memory as [[";
pub const SERVER_NAME: &str = "mood-memory";
pub const TOOLS: [&str; 3] = ["memory_search", "memory_read", "memory_write"];
const PROTOCOL_VERSION: &str = "2025-06-18";

#[derive(Debug, PartialEq)]
pub struct ServerArgs {
    pub vault: PathBuf,
    pub project: Option<ProjectRef>,
}

pub fn launch_args(vault: &std::path::Path, project: Option<&ProjectRef>) -> Vec<String> {
    let mut args = vec![
        FLAG.to_string(),
        "--vault".into(),
        vault.to_string_lossy().into_owned(),
    ];
    if let Some(project) = project {
        args.extend([
            "--project".into(),
            project.slug.clone(),
            "--project-name".into(),
            project.name.clone(),
        ]);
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
    let vault = PathBuf::from(value("--vault")?);
    let project = value("--project").map(|slug| ProjectRef {
        name: value("--project-name").unwrap_or_else(|| slug.clone()),
        slug,
    });
    Some(ServerArgs { vault, project })
}

pub fn serve(args: ServerArgs) -> i32 {
    let vault = Vault::new(args.vault);
    let stdin = std::io::stdin();
    let mut stdout = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else {
            break;
        };
        if line.trim().is_empty() {
            continue;
        }
        if let Some(response) = handle(&vault, args.project.as_ref(), &line, &today())
            && (writeln!(stdout, "{response}").is_err() || stdout.flush().is_err())
        {
            return 1;
        }
    }
    0
}

pub fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

fn tools() -> Value {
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

pub fn handle(
    vault: &Vault,
    project: Option<&ProjectRef>,
    line: &str,
    today: &str,
) -> Option<String> {
    let Ok(message) = serde_json::from_str::<Value>(line) else {
        return Some(json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": "Parse error" } }).to_string());
    };
    let id = message.get("id").cloned()?;
    let params = &message["params"];
    let result = match message["method"].as_str().unwrap_or_default() {
        "initialize" => json!({
            "protocolVersion": params["protocolVersion"].as_str().unwrap_or(PROTOCOL_VERSION),
            "capabilities": { "tools": { "listChanged": false } },
            "serverInfo": { "name": SERVER_NAME, "version": env!("CARGO_PKG_VERSION") },
        }),
        "ping" => json!({}),
        "tools/list" => json!({ "tools": tools() }),
        "tools/call" => call_tool(
            vault,
            project,
            params["name"].as_str().unwrap_or_default(),
            &params["arguments"],
            today,
        ),
        method => {
            return Some(
                json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32601, "message": format!("Method not found: {method}") } })
                    .to_string(),
            );
        }
    };
    Some(json!({ "jsonrpc": "2.0", "id": id, "result": result }).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn call(vault: &Vault, project: Option<&ProjectRef>, line: Value) -> Value {
        serde_json::from_str(&handle(vault, project, &line.to_string(), "2026-12-07").unwrap())
            .unwrap()
    }

    #[test]
    fn args_round_trip() {
        let project = ProjectRef::from_path("Mood Code", "/p/mood-code").unwrap();
        let args = launch_args(std::path::Path::new("/v"), Some(&project));
        assert_eq!(
            parse_args(&args),
            Some(ServerArgs {
                vault: "/v".into(),
                project: Some(project)
            })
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
        assert_eq!(
            handle(
                &vault,
                None,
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
