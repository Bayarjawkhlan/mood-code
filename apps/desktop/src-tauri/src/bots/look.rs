use sha2::{Digest, Sha256};
use tauri::{AppHandle, State};

use super::store::Bot;
use crate::agents::ApprovalKind;
use crate::agents::approval::ApprovalFacts;
use crate::automation::github::api;
use crate::automation::rules::{Reach, only_reads};
use crate::error::{AppResult, blocking};
use crate::memory::Memory;

// The few commands a look around may run. Everything else it would have to ask for is refused.
pub fn may_run(facts: &ApprovalFacts, reach: &Reach) -> bool {
    facts.kind == ApprovalKind::Command
        && facts.user_only.is_none()
        && facts
            .exact
            .as_deref()
            .is_some_and(|command| only_reads(command, reach))
}

async fn project_facts(path: &str) -> String {
    let mut facts = String::new();
    for args in [
        ["for-each-ref", "--format=%(refname) %(objectname)"].as_slice(),
        ["status", "--porcelain"].as_slice(),
    ] {
        facts.push_str(&crate::git::run(path, args).await.unwrap_or_default());
    }
    facts
}

async fn repo_facts(repo: &str) -> String {
    let path = format!("repos/{repo}/issues?state=all&sort=updated&direction=desc&per_page=1");
    let mut facts = String::new();
    for (path, pointer) in [
        (path, "/0/updated_at"),
        (format!("repos/{repo}"), "/pushed_at"),
    ] {
        let read = api::get(&path, None)
            .await
            .and_then(|response| response.json());
        if let Ok(value) = read
            && let Some(at) = value.pointer(pointer).and_then(|at| at.as_str())
        {
            facts.push_str(at);
        }
        facts.push('\n');
    }
    facts
}

async fn state_of(bot: &Bot) -> Option<String> {
    let mut hash = Sha256::new();
    let repos = super::github::known_repos(bot);
    if bot.projects.is_empty() && repos.is_empty() {
        return None;
    }
    for project in &bot.projects {
        hash.update(project.path.as_bytes());
        hash.update(project_facts(&project.path).await);
    }
    for repo in &repos {
        hash.update(repo.as_bytes());
        hash.update(repo_facts(repo).await);
    }
    Some(
        hash.finalize()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect(),
    )
}

// What the bot's projects and repositories look like now, as one value to compare. None when it has neither.
#[tauri::command]
pub async fn bots_look_state(
    app: AppHandle,
    memory: State<'_, Memory>,
    bot_id: String,
) -> AppResult<Option<String>> {
    let store = super::open_store(&app, &memory)?;
    let bot = blocking(move || store.get(&bot_id)).await?;
    Ok(state_of(&bot).await)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;
    use crate::agents::approval::claude_facts;

    #[test]
    fn a_look_runs_what_reads_and_never_edits() {
        let reach = Reach {
            repos: vec!["rs/cors".into()],
            ..Reach::default()
        };
        let may = |command: &str| {
            may_run(
                &claude_facts("Bash", &json!({ "command": command }), &[]),
                &reach,
            )
        };
        assert!(may("git log --oneline"));
        assert!(may("gh pr view 1 --repo rs/cors"));
        assert!(!may("gh pr view 1 -cw"));
        let edit = claude_facts(
            "Write",
            &json!({ "file_path": "/w/a", "content": "x" }),
            &[],
        );
        assert!(!may_run(&edit, &reach));
    }
}
