use serde::Serialize;
use serde_json::Value;

// Stored in state.json with the chat item, so an edit bigger than this keeps only its path.
const MAX_EDIT_BYTES: usize = 128 * 1024;

pub(crate) const MAX_THINKING_CHARS: usize = 32_000;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolEdit {
    pub path: String,
    // Null when the change was too big to keep.
    pub old_text: Option<String>,
    pub new_text: Option<String>,
}

fn edit(path: &str, old_text: String, new_text: String) -> ToolEdit {
    let fits = old_text.len() + new_text.len() <= MAX_EDIT_BYTES;
    ToolEdit {
        path: path.to_string(),
        old_text: fits.then_some(old_text),
        new_text: fits.then_some(new_text),
    }
}

fn text(value: &Value) -> String {
    value.as_str().unwrap_or_default().to_string()
}

// Claude Code's `Edit`, `MultiEdit` and `Write` and OpenCode's `edit`, `multiedit` and `write` (camelCase keys).
pub(crate) fn from_input(tool: &str, input: &Value) -> Vec<ToolEdit> {
    let Some(path) = input["file_path"].as_str().or(input["filePath"].as_str()) else {
        return Vec::new();
    };
    let pair = |value: &Value| {
        let old = value.get("old_string").or(value.get("oldString"));
        let new = value.get("new_string").or(value.get("newString"));
        old.zip(new)
            .map(|(old, new)| edit(path, text(old), text(new)))
    };
    match tool.to_ascii_lowercase().as_str() {
        "edit" => pair(input).into_iter().collect(),
        "multiedit" => input["edits"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(pair)
            .collect(),
        "write" => vec![edit(path, String::new(), text(&input["content"]))],
        _ => Vec::new(),
    }
}

// ACP tool calls carry `{ type: "diff", path, oldText, newText }` content; `oldText` is null for a new file.
pub(crate) fn from_acp(update: &Value) -> Vec<ToolEdit> {
    update["content"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|item| item["type"] == "diff")
        .filter_map(|item| {
            let path = item["path"].as_str()?;
            Some(edit(path, text(&item["oldText"]), text(&item["newText"])))
        })
        .collect()
}

// Codex `fileChange` changes: an added or deleted file's `diff` is its content, an update's is a unified diff.
pub(crate) fn from_codex(changes: &Value) -> Vec<ToolEdit> {
    changes
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|change| {
            let path = change["path"].as_str()?;
            let diff = change["diff"].as_str().unwrap_or_default();
            let kind = change
                .pointer("/kind/type")
                .or(change.get("kind"))
                .and_then(Value::as_str)
                .unwrap_or("update");
            Some(match kind {
                "add" => edit(path, String::new(), diff.to_string()),
                "delete" => edit(path, diff.to_string(), String::new()),
                _ => {
                    let (old, new) = sides_of_patch(diff);
                    edit(path, old, new)
                }
            })
        })
        .collect()
}

// Each hunk's context and removed lines make the old side, context and added lines the new one.
fn sides_of_patch(diff: &str) -> (String, String) {
    let mut old = String::new();
    let mut new = String::new();
    let mut in_hunk = false;
    for line in diff.lines() {
        if line.starts_with("@@") {
            in_hunk = true;
            continue;
        }
        if !in_hunk || line.starts_with("\\ ") {
            continue;
        }
        match line.split_at_checked(1) {
            Some(("-", rest)) => push_line(&mut old, rest),
            Some(("+", rest)) => push_line(&mut new, rest),
            Some((" ", rest)) => {
                push_line(&mut old, rest);
                push_line(&mut new, rest);
            }
            _ if line.is_empty() => {
                push_line(&mut old, "");
                push_line(&mut new, "");
            }
            _ => {}
        }
    }
    (old, new)
}

fn push_line(side: &mut String, line: &str) {
    side.push_str(line);
    side.push('\n');
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_claude_edit_multiedit_and_write() {
        let one = from_input(
            "Edit",
            &json!({ "file_path": "/w/a.ts", "old_string": "a", "new_string": "b" }),
        );
        assert_eq!(one, vec![edit("/w/a.ts", "a".into(), "b".into())]);
        let many = from_input(
            "MultiEdit",
            &json!({ "file_path": "/w/a.ts", "edits": [
                { "old_string": "a", "new_string": "b" }, { "old_string": "c", "new_string": "d" }
            ] }),
        );
        assert_eq!(many.len(), 2);
        let write = from_input(
            "Write",
            &json!({ "file_path": "/w/n.ts", "content": "x\n" }),
        );
        assert_eq!(write, vec![edit("/w/n.ts", String::new(), "x\n".into())]);
        assert!(from_input("Bash", &json!({ "command": "ls" })).is_empty());
    }

    #[test]
    fn reads_opencode_camel_case_input() {
        let edits = from_input(
            "Edit",
            &json!({ "filePath": "/w/a.rs", "oldString": "1", "newString": "2" }),
        );
        assert_eq!(edits, vec![edit("/w/a.rs", "1".into(), "2".into())]);
    }

    #[test]
    fn reads_acp_diff_content() {
        let update = json!({ "content": [
            { "type": "content", "content": { "type": "text", "text": "done" } },
            { "type": "diff", "path": "/w/a.py", "oldText": null, "newText": "print(1)\n" }
        ] });
        assert_eq!(
            from_acp(&update),
            vec![edit("/w/a.py", String::new(), "print(1)\n".into())]
        );
    }

    #[test]
    fn rebuilds_both_sides_of_a_codex_patch() {
        let changes = json!([
            { "path": "/w/a.txt", "kind": { "type": "update", "move_path": null },
              "diff": "--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n" },
            { "path": "/w/new.txt", "kind": { "type": "add" }, "diff": "hello\n" }
        ]);
        assert_eq!(
            from_codex(&changes),
            vec![
                edit(
                    "/w/a.txt",
                    "one\ntwo\nthree\n".into(),
                    "one\nTWO\nthree\n".into()
                ),
                edit("/w/new.txt", String::new(), "hello\n".into()),
            ]
        );
    }

    #[test]
    fn drops_the_text_of_a_huge_edit_but_keeps_its_path() {
        let big = "x".repeat(MAX_EDIT_BYTES + 1);
        let edits = from_input(
            "Write",
            &json!({ "file_path": "/w/big.txt", "content": big }),
        );
        assert_eq!(
            edits,
            vec![ToolEdit {
                path: "/w/big.txt".into(),
                old_text: None,
                new_text: None
            }]
        );
    }
}
