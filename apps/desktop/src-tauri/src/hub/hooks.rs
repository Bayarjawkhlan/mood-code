use std::collections::BTreeMap;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use crate::error::{AppError, AppResult};
use crate::system::process::{in_own_group, kill_group};
use crate::workspace::fs::write_atomic;

const DEFAULT_TIMEOUT_SECS: u64 = 10;
const MAX_TIMEOUT_SECS: u64 = 30;
const OUTPUT_CAP: usize = 16 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HookTest {
    pub exit_code: Option<i32>,
    pub output: String,
    pub timed_out: bool,
}

fn sample_payload(event: &str, cwd: &Path) -> String {
    serde_json::json!({
        "hook_event_name": event,
        "hookEventName": event,
        "session_id": "mood-code-hook-test",
        "cwd": cwd.to_string_lossy(),
        "transcript_path": "",
        "prompt": "Mood Code hook test",
        "tool_name": "Bash",
        "tool_input": { "command": "echo test" },
    })
    .to_string()
}

fn capped(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(&bytes[..bytes.len().min(OUTPUT_CAP)]);
    text.into_owned()
}

pub async fn test(command: &str, event: &str, timeout_secs: Option<u64>) -> AppResult<HookTest> {
    let dir = tempfile::Builder::new()
        .prefix("mood-code-hook-")
        .tempdir()?;
    let mut child = Command::new("/bin/sh");
    child
        .arg("-c")
        .arg(command)
        .current_dir(dir.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    in_own_group(&mut child);
    let mut child = child
        .spawn()
        .map_err(|error| AppError::msg(format!("Could not run the hook: {error}")))?;
    let pid = child.id();
    if let Some(mut stdin) = child.stdin.take() {
        let payload = sample_payload(event, dir.path());
        let _ = stdin.write_all(payload.as_bytes()).await;
    }
    let limit = timeout_secs
        .unwrap_or(DEFAULT_TIMEOUT_SECS)
        .clamp(1, MAX_TIMEOUT_SECS);
    match tokio::time::timeout(Duration::from_secs(limit), child.wait_with_output()).await {
        Ok(output) => {
            let output = output?;
            let mut text = capped(&output.stdout);
            let errors = capped(&output.stderr);
            if !errors.is_empty() {
                if !text.is_empty() && !text.ends_with('\n') {
                    text.push('\n');
                }
                text.push_str(&errors);
            }
            Ok(HookTest {
                exit_code: output.status.code(),
                output: text,
                timed_out: false,
            })
        }
        Err(_) => {
            kill_group(pid);
            Ok(HookTest {
                exit_code: None,
                output: String::new(),
                timed_out: true,
            })
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OffHook {
    pub id: String,
    pub event: String,
    pub entry: serde_json::Value,
}

type OffStore = BTreeMap<String, Vec<OffHook>>;

fn load(file: &Path) -> AppResult<OffStore> {
    match std::fs::read(file) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(OffStore::new()),
        Err(error) => Err(error.into()),
    }
}

pub fn off_hooks(file: &Path, hooks_file: &str) -> AppResult<Vec<OffHook>> {
    Ok(load(file)?.remove(hooks_file).unwrap_or_default())
}

pub fn set_off_hooks(file: &Path, hooks_file: &str, hooks: Vec<OffHook>) -> AppResult<()> {
    let mut store = load(file)?;
    if hooks.is_empty() {
        store.remove(hooks_file);
    } else {
        store.insert(hooks_file.to_owned(), hooks);
    }
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent)?;
    }
    write_atomic(file, &serde_json::to_vec_pretty(&store)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_test_run_gets_the_payload_and_reports_the_exit_code() {
        let result = test("cat; echo oops >&2; exit 3", "PreToolUse", None)
            .await
            .unwrap();
        assert_eq!(result.exit_code, Some(3));
        assert!(result.output.contains("\"hook_event_name\":\"PreToolUse\""));
        assert!(result.output.contains("oops"));
    }

    #[tokio::test]
    async fn a_hook_that_hangs_times_out() {
        let result = test("sleep 5", "Stop", Some(1)).await.unwrap();
        assert!(result.timed_out);
    }

    #[test]
    fn turned_off_hooks_are_kept_per_file() {
        let dir = tempfile::tempdir().unwrap();
        let store = dir.path().join("hooks-off.json");
        let hook = OffHook {
            id: "1".into(),
            event: "Stop".into(),
            entry: serde_json::json!({ "command": "say done" }),
        };
        set_off_hooks(&store, "/h/.cursor/hooks.json", vec![hook.clone()]).unwrap();
        assert_eq!(
            off_hooks(&store, "/h/.cursor/hooks.json").unwrap(),
            vec![hook]
        );
        assert!(
            off_hooks(&store, "/h/.codex/hooks.json")
                .unwrap()
                .is_empty()
        );
        set_off_hooks(&store, "/h/.cursor/hooks.json", Vec::new()).unwrap();
        assert!(
            off_hooks(&store, "/h/.cursor/hooks.json")
                .unwrap()
                .is_empty()
        );
    }
}
