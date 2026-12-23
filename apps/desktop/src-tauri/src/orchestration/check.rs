use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

use super::tools::{ThreadLink, call, definitions};
use crate::error::{AppError, AppResult, blocking};
use crate::memory::mcp;

const START_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolsCheck {
    pub version: String,
    pub tools: Vec<String>,
}

async fn list(program: &str, args: &[String]) -> AppResult<ToolsCheck> {
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| AppError::msg(format!("The tool server did not start: {error}")))?;
    let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
        return Err(AppError::msg("The tool server did not start"));
    };
    let mut lines = BufReader::new(stdout).lines();
    let mut ask = async |id: u8, method: &str| -> AppResult<Value> {
        let request = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": {} });
        let gone = |_| AppError::msg("The tool server stopped before it answered");
        stdin
            .write_all(format!("{request}\n").as_bytes())
            .await
            .map_err(gone)?;
        while let Some(line) = lines.next_line().await? {
            let Ok(reply) = serde_json::from_str::<Value>(&line) else {
                continue;
            };
            if reply["id"] == id {
                return Ok(reply["result"].clone());
            }
        }
        Err(AppError::msg("The tool server stopped before it answered"))
    };
    let info = ask(1, "initialize").await?;
    let listed = ask(2, "tools/list").await?;
    Ok(ToolsCheck {
        version: info["serverInfo"]["version"]
            .as_str()
            .unwrap_or_default()
            .to_string(),
        tools: listed["tools"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|tool| tool["name"].as_str().map(str::to_string))
            .collect(),
    })
}

fn missing(check: &ToolsCheck) -> Option<String> {
    let missing: Vec<String> = definitions()
        .iter()
        .filter_map(|tool| tool["name"].as_str())
        .filter(|name| !check.tools.iter().any(|tool| tool == name))
        .map(str::to_string)
        .collect();
    (!missing.is_empty()).then(|| missing.join(", "))
}

// Starts the server as an agent's CLI does, then sends one call through it to the running app.
pub async fn run(link: ThreadLink) -> AppResult<ToolsCheck> {
    let program = std::env::current_exe()?.to_string_lossy().into_owned();
    let args = mcp::launch_args(
        None,
        None,
        None,
        None,
        Some(&link),
        mcp::BotTools::None,
        &mcp::Gate::Open,
        None,
    );
    let check = tokio::time::timeout(START_TIMEOUT, list(&program, &args))
        .await
        .map_err(|_| AppError::msg("The tool server did not answer in time"))??;
    if let Some(missing) = missing(&check) {
        return Err(AppError::msg(format!(
            "The tool server started without these tools: {missing}"
        )));
    }
    let reply = blocking(move || Ok(call(&link, "thread_list", &json!({})))).await?;
    if reply.is_error {
        return Err(AppError::msg(format!(
            "The tools started but could not reach Mood Code: {}",
            reply.text
        )));
    }
    Ok(check)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn script(body: &str) -> Vec<String> {
        vec!["-c".into(), body.into()]
    }

    #[tokio::test]
    async fn lists_what_the_server_answers() {
        let body = r#"read a; echo '{"jsonrpc":"2.0","id":1,"result":{"serverInfo":{"version":"9.9"}}}'
read b; echo 'noise'; echo '{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"thread_create"}]}}'"#;
        let check = list("/bin/sh", &script(body)).await.unwrap();
        assert_eq!(check.version, "9.9");
        assert_eq!(check.tools, ["thread_create"]);
        assert!(missing(&check).unwrap().contains("thread_handoff"));
    }

    #[tokio::test]
    async fn a_server_that_quits_is_an_error() {
        assert!(list("/bin/sh", &script("exit 0")).await.is_err());
        assert!(list("/no/such/program", &[]).await.is_err());
    }
}
