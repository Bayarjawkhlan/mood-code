use std::fmt::Write;
use std::path::Path;

use serde::Deserialize;
use tauri::State;

use crate::error::{AppResult, blocking};
use crate::git::snapshots::{ChangedFile, FileChange, changes_since_start};
use crate::git::source_control::GitProbe;

const REPLIES_KEPT: usize = 3;
// A long reply is mostly tool narration; its end holds the conclusion the next agent needs.
const REPLY_MAX_CHARS: usize = 6000;
const FILES_LISTED: usize = 200;

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum HandoffReason {
    UsageLimit,
    SwitchBack,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffRequest {
    pub root: Option<String>,
    pub thread_id: String,
    pub from: String,
    pub reason: HandoffReason,
    pub prompts: Vec<String>,
    pub replies: Vec<String>,
    pub interrupted: Option<String>,
}

#[tauri::command]
pub async fn handoff_build(
    request: HandoffRequest,
    probe: State<'_, GitProbe>,
) -> AppResult<String> {
    let changes = match request.root.clone() {
        Some(root) if probe.is_ready().await => {
            let thread_id = request.thread_id.clone();
            // A git failure must not block the switch; the text then says the list is unknown.
            blocking(move || {
                Ok(changes_since_start(Path::new(&root), &thread_id)
                    .ok()
                    .flatten())
            })
            .await?
        }
        _ => None,
    };
    Ok(handoff_text(&request, changes.as_deref()))
}

pub fn handoff_text(request: &HandoffRequest, changes: Option<&[ChangedFile]>) -> String {
    let mut text = String::new();
    let why = match request.reason {
        HandoffReason::UsageLimit => "stopped at its account's usage limit",
        HandoffReason::SwitchBack => "is handing the thread back",
    };
    let _ = writeln!(
        text,
        "You are taking over a coding task from another agent, {}, which {why}. Its work so far is in this \
         folder. Here is what you need to continue.",
        request.from
    );

    text.push_str("\n## The user's prompts, in order\n");
    if request.prompts.is_empty() {
        text.push_str("\nNone before the interrupted prompt.\n");
    }
    for (index, prompt) in request.prompts.iter().enumerate() {
        let _ = write!(
            text,
            "\n### Prompt {}\n\n{}\n",
            index + 1,
            prompt.trim_end()
        );
    }

    let replies = &request.replies[request.replies.len().saturating_sub(REPLIES_KEPT)..];
    if !replies.is_empty() {
        text.push_str("\n## The previous agent's last replies, oldest first\n");
        for (index, reply) in replies.iter().enumerate() {
            let _ = write!(
                text,
                "\n### Reply {} of {}\n\n{}\n",
                index + 1,
                replies.len(),
                clip_start(reply.trim(), REPLY_MAX_CHARS)
            );
        }
    }

    text.push_str("\n## Files changed since the thread started\n\n");
    match changes {
        None => text.push_str("Unknown: run `git status` to see them.\n"),
        Some([]) => text.push_str("None.\n"),
        Some(files) => {
            for file in files.iter().take(FILES_LISTED) {
                let mark = match file.change {
                    FileChange::Added => "added",
                    FileChange::Modified => "modified",
                    FileChange::Deleted => "deleted",
                };
                let _ = writeln!(text, "- {} ({mark})", file.path);
            }
            if files.len() > FILES_LISTED {
                let _ = writeln!(text, "- … and {} more", files.len() - FILES_LISTED);
            }
        }
    }

    if let Some(interrupted) = request
        .interrupted
        .as_deref()
        .filter(|prompt| !prompt.trim().is_empty())
    {
        let _ = write!(
            text,
            "\n## The prompt that was interrupted\n\n{}\n",
            interrupted.trim_end()
        );
    }
    text.push_str("\nContinue this task.");
    text
}

fn clip_start(text: &str, max: usize) -> String {
    let count = text.chars().count();
    if count <= max {
        return text.to_string();
    }
    let kept: String = text.chars().skip(count - max).collect();
    format!("…{kept}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> HandoffRequest {
        HandoffRequest {
            root: None,
            thread_id: "t".into(),
            from: "Claude Code (Work)".into(),
            reason: HandoffReason::UsageLimit,
            prompts: vec!["Add a login page".into(), "Now  add tests\n\n".into()],
            replies: vec!["one".into(), "two".into(), "three".into(), "four".into()],
            interrupted: Some("Fix the failing test".into()),
        }
    }

    fn changes() -> Vec<ChangedFile> {
        vec![
            ChangedFile {
                path: "src/login.tsx".into(),
                change: FileChange::Added,
            },
            ChangedFile {
                path: "README.md".into(),
                change: FileChange::Modified,
            },
        ]
    }

    #[test]
    fn has_prompts_verbatim_last_three_replies_files_and_the_interrupted_prompt_in_order() {
        let text = handoff_text(&request(), Some(&changes()));
        let order = [
            "Claude Code (Work), which stopped at its account's usage limit",
            "### Prompt 1\n\nAdd a login page\n",
            "### Prompt 2\n\nNow  add tests\n",
            "### Reply 1 of 3\n\ntwo\n",
            "### Reply 3 of 3\n\nfour\n",
            "- src/login.tsx (added)\n- README.md (modified)\n",
            "## The prompt that was interrupted\n\nFix the failing test\n",
            "Continue this task.",
        ];
        let mut from = 0;
        for part in order {
            let at = text[from..]
                .find(part)
                .unwrap_or_else(|| panic!("missing or out of order: {part:?}\n{text}"));
            from += at + part.len();
        }
        assert!(!text.contains("one"));
        assert!(text.ends_with("Continue this task."));
    }

    #[test]
    fn says_when_files_are_unknown_or_unchanged() {
        assert!(handoff_text(&request(), None).contains("Unknown: run `git status`"));
        assert!(handoff_text(&request(), Some(&[])).contains("started\n\nNone.\n"));
    }

    #[test]
    fn a_switch_back_has_no_interrupted_prompt() {
        let mut switch_back = request();
        switch_back.reason = HandoffReason::SwitchBack;
        switch_back.interrupted = None;
        switch_back.replies.clear();
        let text = handoff_text(&switch_back, Some(&[]));
        assert!(text.contains("which is handing the thread back"));
        assert!(!text.contains("interrupted"));
        assert!(!text.contains("last replies"));
    }

    #[test]
    fn caps_long_replies_and_file_lists() {
        let mut long = request();
        long.replies = vec![format!("{}END", "x".repeat(REPLY_MAX_CHARS * 2))];
        let files: Vec<ChangedFile> = (0..FILES_LISTED + 5)
            .map(|index| ChangedFile {
                path: format!("f{index}"),
                change: FileChange::Modified,
            })
            .collect();
        let text = handoff_text(&long, Some(&files));
        assert!(text.contains("\n\n…xxx"));
        assert!(text.contains("END\n"));
        assert!(text.len() < REPLY_MAX_CHARS * 2);
        assert!(text.contains("- … and 5 more"));
    }

    #[test]
    fn clips_by_characters_not_bytes() {
        assert_eq!(clip_start("ééééé", 2), "…éé");
        assert_eq!(clip_start("short", 10), "short");
    }
}
