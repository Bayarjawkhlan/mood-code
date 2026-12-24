use super::events::{GithubEvent, Happening};
use crate::automation::outside::field;

pub fn person(happening: &Happening) -> String {
    happening
        .author
        .as_deref()
        .map_or_else(|| "someone".to_string(), |login| format!("@{login}"))
}

fn kind_of(happening: &Happening) -> &'static str {
    if happening.is_pr {
        "pull request"
    } else {
        "issue"
    }
}

// One English line for the agent: what happened, where.
pub fn what(happening: &Happening) -> String {
    let who = person(happening);
    let at = happening.reference();
    let branch = field(happening.branch());
    let label = field(happening.label.as_deref()).unwrap_or_default();
    let run_name = field(happening.run_name.as_deref());
    match happening.event {
        GithubEvent::Mentioned => format!("{who} mentioned you on {} {at}", kind_of(happening)),
        GithubEvent::IssueOpened => format!("{who} opened issue {at}"),
        GithubEvent::PullRequestOpened => format!(
            "{who} opened pull request {at} into {}",
            branch.as_deref().unwrap_or("the default branch")
        ),
        GithubEvent::IssueLabeled => {
            format!("{who} labeled {} {at} \"{}\"", kind_of(happening), label)
        }
        GithubEvent::PullRequestReady => {
            format!("{who} marked pull request {at} ready for review")
        }
        GithubEvent::PullRequestMerged => format!(
            "pull request {at} by {who} was merged into {}",
            branch.as_deref().unwrap_or("the default branch")
        ),
        GithubEvent::PullRequestClosed => {
            format!("pull request {at} by {who} was closed without merging")
        }
        GithubEvent::ReleasePublished => format!(
            "{who} published release {} of {at}",
            field(happening.tag.as_deref()).unwrap_or_default()
        ),
        GithubEvent::ReviewRequested => format!("{who} requested your review on pull request {at}"),
        GithubEvent::CiFailed | GithubEvent::CiPassed => format!(
            "CI \"{}\" {} on {at} {} at {}",
            run_name.as_deref().unwrap_or("workflow"),
            if happening.event == GithubEvent::CiFailed {
                "failed"
            } else {
                "passed"
            },
            branch.as_deref().unwrap_or("a branch"),
            happening
                .sha
                .as_deref()
                .map_or("", |sha| &sha[..sha.len().min(12)])
        ),
    }
}

pub fn variable(name: &str, happening: &Happening) -> Option<String> {
    let number = happening.number.map(|number| number.to_string());
    match name {
        "repo" => Some(happening.repo.clone()),
        "url" => Some(happening.url.clone()),
        "number" | "pr.number" | "issue.number" => number,
        "pr.url" | "issue.url" => Some(happening.url.clone()),
        "author" => happening.author.clone(),
        "branch" => field(happening.branch()),
        "label" => field(happening.label.as_deref()),
        "head" => field(happening.head.as_deref()),
        "tag" | "release.tag" => field(happening.tag.as_deref()),
        "commit.sha" => happening.sha.clone(),
        "run.url" => happening.run_id.map(|_| happening.url.clone()),
        "run.id" => happening.run_id.map(|id| id.to_string()),
        "run.name" => field(happening.run_name.as_deref()),
        "run.log" => happening
            .run_id
            .map(|id| format!("`gh run view {id} --repo {} --log-failed`", happening.repo)),
        _ => None,
    }
}
