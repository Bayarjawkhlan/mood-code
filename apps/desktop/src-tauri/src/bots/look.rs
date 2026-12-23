use sha2::{Digest, Sha256};
use tauri::{AppHandle, State};

use super::store::Bot;
use crate::agents::ApprovalKind;
use crate::agents::approval::{ApprovalFacts, is_single_command};
use crate::automation::github::api;
use crate::error::{AppResult, blocking};
use crate::memory::Memory;

const GIT_READS: [&str; 7] = [
    "log", "status", "diff", "show", "shortlog", "blame", "ls-files",
];
const GH_TOPICS: [&str; 5] = ["issue", "pr", "run", "release", "repo"];
const GH_READS: [&str; 5] = ["list", "view", "checks", "status", "diff"];
// Write a file, open the browser or start another program.
const ACTING_OPTIONS: [&str; 5] = ["--output", "--web", "--ext-diff", "--textconv", "--exec"];

// The few commands a look around may run. Everything else it would have to ask for is refused.
pub fn may_run(facts: &ApprovalFacts) -> bool {
    let Some(command) = facts
        .exact
        .as_deref()
        .filter(|_| facts.kind == ApprovalKind::Command && facts.user_only.is_none())
        .filter(|command| is_single_command(command))
    else {
        return false;
    };
    let bare = command.replace(['"', '\'', '\\'], "");
    let words: Vec<&str> = bare.split_whitespace().collect();
    let reads = match words.as_slice() {
        ["git", verb, ..] => GIT_READS.contains(verb),
        ["gh", topic, verb, ..] => GH_TOPICS.contains(topic) && GH_READS.contains(verb),
        _ => false,
    };
    reads && !words.iter().any(|word| acts(word))
}

// git takes the start of a long option too, so `--outp=…` counts as `--output=…`.
fn acts(word: &str) -> bool {
    let name = word.split('=').next().unwrap_or(word);
    word == "-w"
        || (name.len() > 2
            && ACTING_OPTIONS
                .iter()
                .any(|option| name.starts_with(option) || option.starts_with(name)))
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

    fn may(command: &str) -> bool {
        may_run(&claude_facts("Bash", &json!({ "command": command }), &[]))
    }

    #[test]
    fn a_look_reads_git_and_github_and_nothing_else() {
        for read in [
            "git log --oneline -20",
            "git status",
            "git diff main",
            "gh issue list --state open --limit 30",
            "gh pr view 12 --comments",
            "gh run list",
        ] {
            assert!(may(read), "{read}");
        }
        for write in [
            "git push",
            "git log --output=/tmp/x",
            "git log --outp=/tmp/x",
            "git diff --out\"put\"=/tmp/x",
            "git -C /other log",
            "git log | sh",
            "git log > ~/.zshrc",
            "GIT_PAGER=sh git log",
            "gh issue close 3",
            "gh pr view 12 --web",
            "gh api repos/a/b -X DELETE",
            "rm -rf ~",
            "cat ~/.ssh/id_ed25519",
        ] {
            assert!(!may(write), "{write}");
        }
        let edit = claude_facts(
            "Write",
            &json!({ "file_path": "/w/a", "content": "x" }),
            &[],
        );
        assert!(!may_run(&edit));
    }
}
