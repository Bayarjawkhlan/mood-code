use std::time::Duration;

use crate::agents::acp_kinds;
use serde_json::Value;

use super::vault::{Change, ProjectRef, Vault};
use crate::agents::AgentKind;
use crate::agents::provider::Runtime;
use crate::error::{AppError, AppResult};
use crate::git::{
    CLAUDE_CHEAP_MODEL, CODEX_CHEAP_MODEL, CODEX_TOOLS_OFF, failure, is_safe_model, output,
};

pub const MAX_CHANGES: usize = 3;
const TRANSCRIPT_CHARS: usize = 16_000;
const NOTES_CHARS: usize = 12_000;
const TIMEOUT: Duration = Duration::from_secs(120);

pub const SYSTEM_PROMPT: &str = r#"You are the memory curator of Mood Code, a desktop app for coding agents. You read one finished agent session and decide, very strictly, whether anything in it belongs in a small long-term memory vault. Usually nothing does: answer {"changes": []}.

Save something only when all of these hold:
- It will still be true and useful a month from now.
- It is not already in the vault (the saved notes are listed below), in the repository or in its docs.
- It is not a one-off detail of this task: not the file being edited, a bug just fixed, a command's output or a plan for today.
- The user said it or clearly confirmed it: a preference, a decision, a correction of how the agent should work, or a lasting fact about the user or the project.

Never save secrets (keys, tokens, passwords), personal contact details or code.

Scopes: "me" holds facts and preferences about the user that apply to every project. "notes" holds decisions and lessons that apply to every project. "project" holds what only applies to this session's project; it does not exist when there is no project.

Make at most 3 changes. Prefer updating an existing note to adding a near-duplicate. When an index is at its cap of 60 entries, merge or remove old notes there instead of adding.

Link notes that belong together. Give a note you add the paths of the saved notes it belongs with in "related". While tidying you may also use "link" to add links to a saved note, when the two notes clearly bear on each other; leave the rest unlinked.

Notes marked [written by the user] are the user's own corrections. Never update, link, merge or remove them; add a new note instead. When an index is full and you cannot make room without touching the user's notes, make no change there.

Reply with JSON only, no prose and no code fence:
{"changes": [
  {"action": "add", "scope": "me" | "notes" | "project", "type": "preference" | "decision" | "lesson" | "fact", "title": "...", "label": "...", "body": "...", "related": ["<path of a saved note>"]},
  {"action": "update", "path": "<path of a saved note>", "label": "...", "body": "<the whole new body>"},
  {"action": "link", "path": "<path of a saved note>", "related": ["<path of a saved note>"]},
  {"action": "remove", "path": "<path of a saved note>"}
]}
label: one line under 90 characters that says what the note holds, so an agent can tell whether to open it. body: at most 8 short lines of plain Markdown, without front matter or a heading. related: may be left out; an update keeps the links the note has."#;

fn tail(text: &str, max_chars: usize) -> &str {
    let count = text.chars().count();
    if count <= max_chars {
        return text;
    }
    let skip = count - max_chars;
    let start = text.char_indices().nth(skip).map_or(0, |(index, _)| index);
    &text[start..]
}

fn body_of(text: &str) -> &str {
    text.strip_prefix("---\n")
        .and_then(|rest| rest.find("\n---\n").map(|end| &rest[end + 5..]))
        .unwrap_or(text)
        .trim()
}

pub fn curator_input(vault: &Vault, project: Option<&ProjectRef>, transcript: &str) -> String {
    let mut input = match project {
        Some(project) => format!(
            "Project: {} (scope \"project\", vault folder {}/).\n",
            project.name, project.slug
        ),
        None => {
            "This session has no project: only the \"me\" and \"notes\" scopes exist.\n".to_string()
        }
    };
    input.push_str("\nIndex sizes (cap 60):\n");
    for (index, count) in vault.index_sizes(project) {
        if index != "index.md" {
            input.push_str(&format!("- {index}: {count}\n"));
        }
    }
    let mut notes: Vec<_> = vault
        .notes()
        .into_iter()
        .filter(|note| {
            note.scope == "me"
                || note.scope == "notes"
                || project.is_some_and(|project| project.slug == note.scope)
        })
        .collect();
    notes.sort_by(|a, b| b.date.cmp(&a.date));
    input.push_str("\nSaved notes:\n");
    if notes.is_empty() {
        input.push_str("(none yet)\n");
    }
    let mut used = 0;
    for note in notes {
        let text = vault.note_text(&note.path).unwrap_or_default();
        let mark = if note.by_user {
            " [written by the user]"
        } else {
            ""
        };
        let entry = format!(
            "\n### {} ({}){mark}\n{}\n",
            note.path,
            note.label,
            body_of(&text)
        );
        used += entry.len();
        if used > NOTES_CHARS {
            input.push_str("\n(older notes left out)\n");
            break;
        }
        input.push_str(&entry);
    }
    input.push_str("\nSession transcript (the oldest part may be cut):\n\n");
    input.push_str(tail(transcript.trim(), TRANSCRIPT_CHARS));
    input.push('\n');
    input
}

pub fn parse_changes(raw: &str) -> AppResult<Vec<Change>> {
    let start = raw.find('{');
    let end = raw.rfind('}');
    let (Some(start), Some(end)) = (start, end) else {
        return Err(AppError::msg("The memory curator did not answer with JSON"));
    };
    if end < start {
        return Err(AppError::msg("The memory curator did not answer with JSON"));
    }
    let value: Value = serde_json::from_str(&raw[start..=end]).map_err(|error| {
        AppError::msg(format!(
            "The memory curator's answer is not valid JSON: {error}"
        ))
    })?;
    let changes = value["changes"]
        .as_array()
        .map(|changes| {
            changes
                .iter()
                .filter_map(|change| serde_json::from_value::<Change>(change.clone()).ok())
                .take(MAX_CHANGES)
                .collect()
        })
        .unwrap_or_default();
    Ok(changes)
}

pub async fn run(runtime: &Runtime, model: Option<&str>, input: &str) -> AppResult<String> {
    let kind = runtime.kind();
    if let Some(model) = model
        && !is_safe_model(model)
    {
        return Err(AppError::msg(format!("{model} is not a valid model name")));
    }
    let cwd = tempfile::tempdir()?;
    let output_file = cwd.path().join("answer.json");
    let (mut command, input) = match kind {
        AgentKind::Claude => {
            let mut command = runtime.command();
            command.args([
                "-p",
                "--model",
                model.unwrap_or(CLAUDE_CHEAP_MODEL),
                "--output-format",
                "text",
                "--max-turns",
                "1",
                "--tools",
                "",
                "--no-session-persistence",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--setting-sources",
                "project",
                "--system-prompt",
                SYSTEM_PROMPT,
            ]);
            (command, input.to_string())
        }
        AgentKind::Codex => {
            let mut command = runtime.command_with(&["exec"]);
            command
                .args([
                    "--ephemeral",
                    "--skip-git-repo-check",
                    "--ignore-user-config",
                    "--ignore-rules",
                    "--sandbox",
                    "read-only",
                    "-m",
                    model.unwrap_or(CODEX_CHEAP_MODEL),
                    "-c",
                    "model_reasoning_effort=\"low\"",
                ])
                .args(CODEX_TOOLS_OFF.iter().flat_map(|setting| ["-c", setting]))
                .arg("-o")
                .arg(&output_file)
                .arg("-");
            (command, format!("{SYSTEM_PROMPT}\n\n{input}"))
        }
        AgentKind::OpenCode | AgentKind::Ollama | acp_kinds!() => {
            return Err(AppError::msg(
                "The memory curator needs a Claude or Codex instance for now",
            ));
        }
    };
    command.current_dir(cwd.path()).kill_on_drop(true);
    let result = output(command, Some(&input), TIMEOUT).await?;
    if !result.status.success() {
        return Err(failure(&result, "The memory curator could not run"));
    }
    match kind {
        AgentKind::Codex => Ok(tokio::fs::read_to_string(&output_file).await?),
        _ => Ok(String::from_utf8_lossy(&result.stdout).into_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::super::vault::Scope;
    use super::*;

    #[test]
    fn parses_changes_from_noisy_answers_and_caps_them() {
        assert!(parse_changes(r#"{"changes": []}"#).unwrap().is_empty());
        let raw = "```json\n{\"changes\": [\
            {\"action\":\"add\",\"scope\":\"me\",\"type\":\"preference\",\"title\":\"T\",\"label\":\"L\",\"body\":\"B\"},\
            {\"action\":\"update\",\"path\":\"me/t\",\"body\":\"B2\"},\
            {\"action\":\"explode\"},\
            {\"action\":\"remove\",\"path\":\"me/a\"},\
            {\"action\":\"remove\",\"path\":\"me/b\"}]}\n```";
        let changes = parse_changes(raw).unwrap();
        assert_eq!(changes.len(), MAX_CHANGES);
        assert_eq!(
            changes[1],
            Change::Update {
                path: "me/t".into(),
                label: None,
                body: "B2".into(),
                related: None
            }
        );
        assert_eq!(
            changes[2],
            Change::Remove {
                path: "me/a".into()
            }
        );
        assert_eq!(
            parse_changes(r#"{"changes":[{"action":"link","path":"me/a","related":["me/b"]}]}"#)
                .unwrap(),
            [Change::Link {
                path: "me/a".into(),
                related: vec!["me/b".into()]
            }]
        );
        assert!(parse_changes("Nothing worth saving.").is_err());
    }

    #[test]
    fn input_carries_notes_sizes_and_the_transcript_tail() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::new(dir.path());
        let project = ProjectRef::from_path("Mood Code", "/p/mood-code").unwrap();
        vault
            .add(
                &Scope::Me,
                Some("preference"),
                "Preferences",
                "How the user works",
                "Short answers.",
                "2026-12-07",
            )
            .unwrap();
        vault
            .add(
                &Scope::Project(ProjectRef::from_path("Other", "/p/other").unwrap()),
                None,
                "Other",
                "",
                "Not shown.",
                "2026-12-07",
            )
            .unwrap();
        let transcript = format!("{}User: always use pnpm here", "x".repeat(TRANSCRIPT_CHARS));
        let input = curator_input(&vault, Some(&project), &transcript);
        assert!(input.contains("Project: Mood Code"));
        assert!(input.contains("- me/index.md: 1"));
        assert!(input.contains("- mood-code/notes/index.md: 0"));
        assert!(
            input.contains(
                "### me/preferences (How the user works)\n# Preferences\n\nShort answers."
            )
        );
        assert!(!input.contains("Not shown."));
        assert!(!input.contains("[written by the user]"));
        vault
            .create_note(
                &Scope::Me,
                &super::super::edit::NoteInput {
                    title: "Coffee".into(),
                    label: "How I take coffee".into(),
                    body: "Black.".into(),
                },
                "2026-12-10",
            )
            .unwrap();
        let marked = curator_input(&vault, Some(&project), "User: hi");
        assert!(marked.contains("### me/coffee (How I take coffee) [written by the user]\n"));
        assert!(input.ends_with("User: always use pnpm here\n"));
        assert!(input.chars().count() < TRANSCRIPT_CHARS + 2_000);
        let global = curator_input(&vault, None, "User: hi");
        assert!(global.contains("only the \"me\" and \"notes\" scopes exist"));
    }
}
