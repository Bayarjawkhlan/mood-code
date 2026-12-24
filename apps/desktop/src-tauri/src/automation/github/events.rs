use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{AppError, AppResult};
use crate::git::issues::{is_repo_part, parse_github_remote};

// Every reply Mood Code posts carries this, so a bot never answers itself or another bot's reply.
pub const MARKER: &str = "<!-- mood-code-bot";

pub fn repo_of(raw: &str) -> AppResult<String> {
    let raw = raw.trim();
    if let Some(repo) = parse_github_remote(raw) {
        return Ok(repo);
    }
    let bare = raw.trim_end_matches('/');
    match bare.split_once('/') {
        Some((owner, name)) if is_repo_part(owner) && is_repo_part(name) => Ok(bare.to_string()),
        _ => Err(AppError::msg(format!(
            "{raw} is not a GitHub repository; write it as owner/name"
        ))),
    }
}

pub fn same_repo(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum GithubEvent {
    CiFailed,
    CiPassed,
    PullRequestOpened,
    PullRequestReady,
    PullRequestMerged,
    // Closed without a merge.
    PullRequestClosed,
    ReviewRequested,
    IssueOpened,
    IssueLabeled,
    ReleasePublished,
    Mentioned,
}

impl GithubEvent {
    // Whether the event only says that something happened. Comments and issues are requests in someone's own words, and a
    // label is put on one.
    pub fn is_plain(self) -> bool {
        !matches!(
            self,
            Self::Mentioned | Self::IssueOpened | Self::IssueLabeled
        )
    }

    pub fn endpoints(self) -> &'static [Endpoint] {
        match self {
            Self::CiFailed => &[Endpoint::FailedRuns],
            Self::CiPassed => &[Endpoint::PassedRuns],
            Self::PullRequestOpened => &[Endpoint::Pulls],
            Self::PullRequestMerged | Self::PullRequestClosed => &[Endpoint::ClosedPulls],
            Self::PullRequestReady | Self::ReviewRequested | Self::IssueLabeled => {
                &[Endpoint::Events]
            }
            Self::IssueOpened => &[Endpoint::Issues],
            Self::ReleasePublished => &[Endpoint::Releases],
            Self::Mentioned => &[
                Endpoint::Comments,
                Endpoint::ReviewComments,
                Endpoint::Issues,
            ],
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Endpoint {
    Comments,
    ReviewComments,
    Issues,
    Pulls,
    ClosedPulls,
    Events,
    FailedRuns,
    PassedRuns,
    Releases,
}

impl Endpoint {
    pub fn key(self) -> &'static str {
        match self {
            Self::Comments => "comments",
            Self::ReviewComments => "reviewComments",
            Self::Issues => "issues",
            Self::Pulls => "pulls",
            Self::ClosedPulls => "closedPulls",
            Self::Events => "events",
            Self::FailedRuns => "runs",
            Self::PassedRuns => "passedRuns",
            Self::Releases => "releases",
        }
    }

    // Lists that take `since` are read oldest first from the cursor; the others are short newest-first lists that
    // only an ETag keeps cheap.
    pub fn uses_since(self) -> bool {
        matches!(self, Self::Comments | Self::ReviewComments | Self::Issues)
    }

    // Newest first, for finding one recent event.
    pub fn newest_path(self, repo: &str) -> String {
        match self {
            Self::Issues => {
                format!("repos/{repo}/issues?state=all&sort=created&direction=desc&per_page=30")
            }
            Self::Comments | Self::ReviewComments => self
                .path(repo, "1970-01-01T00:00:00Z")
                .replace("direction=asc", "direction=desc"),
            _ => self.path(repo, ""),
        }
    }

    pub fn path(self, repo: &str, since: &str) -> String {
        match self {
            Self::Comments => format!(
                "repos/{repo}/issues/comments?sort=updated&direction=asc&per_page=100&since={since}"
            ),
            Self::ReviewComments => format!(
                "repos/{repo}/pulls/comments?sort=updated&direction=asc&per_page=100&since={since}"
            ),
            Self::Issues => format!(
                "repos/{repo}/issues?state=all&sort=updated&direction=asc&per_page=100&since={since}"
            ),
            Self::Pulls => {
                format!("repos/{repo}/pulls?state=open&sort=created&direction=desc&per_page=30")
            }
            Self::ClosedPulls => {
                format!("repos/{repo}/pulls?state=closed&sort=updated&direction=desc&per_page=30")
            }
            Self::Events => format!("repos/{repo}/issues/events?per_page=50"),
            Self::FailedRuns => format!("repos/{repo}/actions/runs?status=failure&per_page=20"),
            Self::PassedRuns => format!("repos/{repo}/actions/runs?status=success&per_page=20"),
            Self::Releases => format!("repos/{repo}/releases?per_page=10"),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Happening {
    // Unique per repository; a happening with a key already seen is never handled twice.
    pub key: String,
    // Unix ms of when it happened, compared with the catch-up floor.
    pub at: i64,
    pub event: GithubEvent,
    pub repo: String,
    pub number: Option<u64>,
    pub is_pr: bool,
    // Who caused it, which decides what a bot may do; `creator` wrote the issue or pull request.
    pub author: Option<String>,
    pub creator: Option<String>,
    pub url: String,
    pub title: Option<String>,
    pub text: Option<String>,
    pub base: Option<String>,
    pub head: Option<String>,
    pub draft: Option<bool>,
    // The label an Issue labeled event added.
    pub label: Option<String>,
    pub labels: Vec<String>,
    pub reviewer: Option<String>,
    pub sha: Option<String>,
    pub run_id: Option<u64>,
    pub run_name: Option<String>,
    pub tag: Option<String>,
}

impl Happening {
    fn new(key: String, at: i64, event: GithubEvent, repo: &str, url: String) -> Self {
        Self {
            key,
            at,
            event,
            repo: repo.to_string(),
            number: None,
            is_pr: false,
            author: None,
            creator: None,
            url,
            title: None,
            text: None,
            base: None,
            head: None,
            draft: None,
            label: None,
            labels: Vec::new(),
            reviewer: None,
            sha: None,
            run_id: None,
            run_name: None,
            tag: None,
        }
    }

    // Made-up values for a test run when GitHub has no event to test with.
    pub fn sample(event: GithubEvent, repo: &str, at: i64) -> Self {
        let is_run = matches!(event, GithubEvent::CiFailed | GithubEvent::CiPassed);
        let is_release = event == GithubEvent::ReleasePublished;
        let is_issue = matches!(event, GithubEvent::IssueOpened | GithubEvent::IssueLabeled);
        let is_pr = !is_run && !is_release && !is_issue;
        let page = match (is_run, is_release, is_issue) {
            (true, _, _) => "actions",
            (_, true, _) => "releases",
            (_, _, true) => "issues",
            _ => "pulls",
        };
        let mut made = Self::new(
            "sample".to_string(),
            at,
            event,
            repo,
            format!("https://github.com/{repo}/{page}"),
        );
        made.title = Some("Sample title".to_string());
        made.text = Some("Sample text. This is a test, nothing happened on GitHub.".to_string());
        made.author = Some("octocat".to_string());
        made.creator = made.author.clone();
        made.number = (is_pr || is_issue).then_some(1);
        made.is_pr = is_pr;
        made.base = is_pr.then(|| "main".to_string());
        made.head = (is_pr || is_run).then(|| "sample-branch".to_string());
        made.label = (event == GithubEvent::IssueLabeled).then(|| "sample".to_string());
        made.run_name = is_run.then(|| "CI".to_string());
        made.tag = is_release.then(|| "v1.0.0".to_string());
        made
    }

    pub fn branch(&self) -> Option<&str> {
        match self.event {
            GithubEvent::CiFailed | GithubEvent::CiPassed => self.head.as_deref(),
            _ => self.base.as_deref(),
        }
    }

    // The branches and draft state of a pull request, which GitHub leaves out of its issue events.
    pub fn read_pull(&mut self, pull: &Value) {
        self.base = str_at(pull, "/base/ref");
        self.head = str_at(pull, "/head/ref");
        self.draft = pull["draft"].as_bool();
        self.sha = str_at(pull, "/head/sha");
    }

    pub fn reference(&self) -> String {
        match self.number {
            Some(number) => format!("{}#{number}", self.repo),
            None => self.repo.clone(),
        }
    }
}

pub fn millis(iso: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(iso)
        .ok()
        .map(|at| at.timestamp_millis())
}

fn str_at(value: &Value, pointer: &str) -> Option<String> {
    value
        .pointer(pointer)
        .and_then(Value::as_str)
        .map(str::to_string)
}

fn login(value: &Value, pointer: &str) -> Option<String> {
    str_at(value, pointer).filter(|login| !login.is_empty())
}

fn labels(value: &Value, pointer: &str) -> Vec<String> {
    value
        .pointer(pointer)
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|label| label["name"].as_str())
        .map(str::to_string)
        .collect()
}

fn last_number(url: &str) -> Option<u64> {
    url.trim_end_matches('/').rsplit('/').next()?.parse().ok()
}

fn is_ours(body: &str) -> bool {
    body.contains(MARKER)
}

// Code, quotes and HTML comments are not where people ask, so a mention there does not count.
fn plain_text(body: &str) -> String {
    let mut plain = String::new();
    let mut fenced = false;
    for line in body.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            fenced = !fenced;
            continue;
        }
        if fenced || trimmed.starts_with('>') {
            continue;
        }
        let mut in_code = false;
        for c in line.chars() {
            if c == '`' {
                in_code = !in_code;
                plain.push(' ');
            } else if !in_code {
                plain.push(c);
            }
        }
        plain.push('\n');
    }
    while let Some(start) = plain.find("<!--") {
        let end = plain[start..]
            .find("-->")
            .map_or(plain.len(), |at| start + at + 3);
        plain.replace_range(start..end, " ");
    }
    plain
}

fn is_login_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_')
}

pub fn mentions(body: &str, handle: &str) -> bool {
    if handle.is_empty() {
        return false;
    }
    let text = plain_text(body).to_ascii_lowercase();
    let needle = format!("@{}", handle.to_ascii_lowercase());
    text.match_indices(&needle).any(|(at, _)| {
        let before = text[..at].chars().next_back();
        let after = text[at + needle.len()..].chars().next();
        !before.is_some_and(|c| is_login_char(c) || matches!(c, '/' | '.'))
            && !after.is_some_and(|c| is_login_char(c) || c == '/')
    })
}

fn items(json: &Value) -> &[Value] {
    json.as_array()
        .or_else(|| json["workflow_runs"].as_array())
        .map_or(&[], Vec::as_slice)
}

// The newest `updated_at` in a list read with `since`, where the next read starts.
pub fn newest_update(json: &Value) -> Option<String> {
    items(json)
        .iter()
        .filter_map(|item| item["updated_at"].as_str())
        .filter(|at| millis(at).is_some())
        .max_by_key(|at| millis(at))
        .map(str::to_string)
}

fn comment(item: &Value, repo: &str, handle: &str, review: bool) -> Option<Happening> {
    let body = item["body"].as_str()?;
    if is_ours(body) || !mentions(body, handle) {
        return None;
    }
    let id = item["id"].as_u64()?;
    let url = item["html_url"].as_str()?.to_string();
    let parent = if review {
        item["pull_request_url"].as_str()
    } else {
        item["issue_url"].as_str()
    }?;
    let mut happening = Happening::new(
        format!("{}:{id}", if review { "rc" } else { "c" }),
        millis(item["created_at"].as_str()?)?,
        GithubEvent::Mentioned,
        repo,
        url.clone(),
    );
    happening.number = last_number(parent);
    happening.is_pr = review || url.contains("/pull/");
    happening.author = login(item, "/user/login");
    happening.text = Some(body.to_string());
    Some(happening)
}

fn issue(item: &Value, repo: &str, handle: &str) -> Vec<Happening> {
    let (Some(id), Some(number), Some(url), Some(at)) = (
        item["id"].as_u64(),
        item["number"].as_u64(),
        item["html_url"].as_str(),
        item["created_at"].as_str().and_then(millis),
    ) else {
        return Vec::new();
    };
    let body = item["body"].as_str().unwrap_or_default();
    if is_ours(body) {
        return Vec::new();
    }
    let is_pr = item.get("pull_request").is_some_and(|pr| !pr.is_null());
    let base = |key: String, event| {
        let mut happening = Happening::new(key, at, event, repo, url.to_string());
        happening.number = Some(number);
        happening.is_pr = is_pr;
        happening.author = login(item, "/user/login");
        happening.creator = happening.author.clone();
        happening.labels = labels(item, "/labels");
        happening.title = str_at(item, "/title");
        happening.text = Some(body.to_string()).filter(|text| !text.is_empty());
        happening
    };
    let mut found = Vec::new();
    if mentions(body, handle) {
        found.push(base(format!("ib:{id}"), GithubEvent::Mentioned));
    }
    if !is_pr {
        found.push(base(format!("io:{id}"), GithubEvent::IssueOpened));
    }
    found
}

fn pull_of(
    item: &Value,
    repo: &str,
    key: String,
    at: &str,
    event: GithubEvent,
) -> Option<Happening> {
    if item["body"].as_str().is_some_and(is_ours) {
        return None;
    }
    let mut happening = Happening::new(
        key,
        millis(item[at].as_str()?)?,
        event,
        repo,
        item["html_url"].as_str()?.to_string(),
    );
    happening.number = item["number"].as_u64();
    happening.is_pr = true;
    happening.author = login(item, "/user/login");
    happening.creator = happening.author.clone();
    happening.labels = labels(item, "/labels");
    happening.title = str_at(item, "/title");
    happening.text = str_at(item, "/body").filter(|text| !text.is_empty());
    happening.read_pull(item);
    Some(happening)
}

fn pull(item: &Value, repo: &str) -> Option<Happening> {
    let key = format!("po:{}", item["id"].as_u64()?);
    pull_of(
        item,
        repo,
        key,
        "created_at",
        GithubEvent::PullRequestOpened,
    )
}

// A pull request can be reopened and closed again, so the time is part of the key.
fn closed_pull(item: &Value, repo: &str) -> Option<Happening> {
    let id = item["id"].as_u64()?;
    let (kind, at, event) = if item["merged_at"].is_string() {
        ("pm", "merged_at", GithubEvent::PullRequestMerged)
    } else {
        ("pc", "closed_at", GithubEvent::PullRequestClosed)
    };
    let key = format!("{kind}:{id}:{}", item[at].as_str()?);
    pull_of(item, repo, key, at, event)
}

fn release(item: &Value, repo: &str) -> Option<Happening> {
    if item["draft"].as_bool() == Some(true) {
        return None;
    }
    let mut happening = Happening::new(
        format!("rel:{}", item["id"].as_u64()?),
        millis(item["published_at"].as_str()?)?,
        GithubEvent::ReleasePublished,
        repo,
        item["html_url"].as_str()?.to_string(),
    );
    happening.author = login(item, "/author/login");
    happening.creator = happening.author.clone();
    happening.title = str_at(item, "/name")
        .filter(|name| !name.is_empty())
        .or_else(|| str_at(item, "/tag_name"));
    happening.text = str_at(item, "/body").filter(|text| !text.is_empty());
    happening.tag = str_at(item, "/tag_name");
    Some(happening)
}

fn issue_event(item: &Value, repo: &str) -> Option<Happening> {
    let event = match item["event"].as_str()? {
        "labeled" => GithubEvent::IssueLabeled,
        "review_requested" => GithubEvent::ReviewRequested,
        "ready_for_review" => GithubEvent::PullRequestReady,
        _ => return None,
    };
    if item
        .pointer("/issue/body")
        .and_then(Value::as_str)
        .is_some_and(is_ours)
    {
        return None;
    }
    let mut happening = Happening::new(
        format!("e:{}", item["id"].as_u64()?),
        millis(item["created_at"].as_str()?)?,
        event,
        repo,
        item.pointer("/issue/html_url")?.as_str()?.to_string(),
    );
    happening.number = item.pointer("/issue/number").and_then(Value::as_u64);
    happening.is_pr = item
        .pointer("/issue/pull_request")
        .is_some_and(|pr| !pr.is_null());
    happening.author = login(item, "/actor/login");
    happening.creator = login(item, "/issue/user/login");
    happening.labels = labels(item, "/issue/labels");
    happening.draft = item.pointer("/issue/draft").and_then(Value::as_bool);
    happening.title = str_at(item, "/issue/title");
    happening.label = str_at(item, "/label/name");
    happening.reviewer = login(item, "/requested_reviewer/login");
    if event == GithubEvent::ReviewRequested && happening.reviewer.is_none() {
        return None;
    }
    Some(happening)
}

fn finished_run(item: &Value, repo: &str) -> Option<Happening> {
    let (kind, event) = match item["conclusion"].as_str()? {
        "failure" => ("r", GithubEvent::CiFailed),
        "success" => ("rp", GithubEvent::CiPassed),
        _ => return None,
    };
    let id = item["id"].as_u64()?;
    let attempt = item["run_attempt"].as_u64().unwrap_or(1);
    let mut happening = Happening::new(
        format!("{kind}:{id}:{attempt}"),
        millis(item["updated_at"].as_str()?)?,
        event,
        repo,
        item["html_url"].as_str()?.to_string(),
    );
    happening.author = login(item, "/actor/login");
    happening.creator = happening.author.clone();
    happening.head = str_at(item, "/head_branch");
    happening.base = str_at(item, "/pull_requests/0/base/ref");
    happening.sha = str_at(item, "/head_sha");
    happening.run_id = Some(id);
    happening.run_name = str_at(item, "/name");
    happening.title = str_at(item, "/display_title");
    Some(happening)
}

pub fn happenings(endpoint: Endpoint, repo: &str, handle: &str, json: &Value) -> Vec<Happening> {
    items(json)
        .iter()
        .flat_map(|item| match endpoint {
            Endpoint::Comments => comment(item, repo, handle, false).into_iter().collect(),
            Endpoint::ReviewComments => comment(item, repo, handle, true).into_iter().collect(),
            Endpoint::Issues => issue(item, repo, handle),
            Endpoint::Pulls => pull(item, repo).into_iter().collect(),
            Endpoint::Events => issue_event(item, repo).into_iter().collect(),
            Endpoint::ClosedPulls => closed_pull(item, repo).into_iter().collect(),
            Endpoint::FailedRuns | Endpoint::PassedRuns => {
                finished_run(item, repo).into_iter().collect()
            }
            Endpoint::Releases => release(item, repo).into_iter().collect::<Vec<_>>(),
        })
        .collect()
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn fixture(name: &str) -> Value {
        let path = format!("{}/tests/fixtures/bots/{name}", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn mentions_need_the_whole_handle_outside_code_and_quotes() {
        for yes in [
            "@moss look",
            "hey @Moss, look",
            "(@moss)",
            "thanks @moss.",
            "line one\n@moss: line two",
        ] {
            assert!(mentions(yes, "moss"), "{yes}");
        }
        for no in [
            "@mossy look",
            "@moss-2 look",
            "mail me at x@moss.dev",
            "`@moss` in code",
            "```\n@moss in a block\n```",
            "> @moss quoted",
            "@org/moss team",
            "@moss/team",
            "<!-- @moss -->",
            "moss without at",
        ] {
            assert!(!mentions(no, "moss"), "{no}");
        }
    }

    #[test]
    fn comments_become_mentions_and_our_replies_are_skipped() {
        let found = happenings(
            Endpoint::Comments,
            "rs/cors",
            "moss",
            &fixture("issue-comments.json"),
        );
        let keys: Vec<&str> = found.iter().map(|h| h.key.as_str()).collect();
        assert_eq!(keys, vec!["c:9001", "c:9002", "c:9004", "c:8000"]);
        let first = &found[0];
        assert_eq!(first.event, GithubEvent::Mentioned);
        assert_eq!(first.reference(), "rs/cors#201");
        assert_eq!(first.author.as_deref(), Some("ana-k"));
        assert!(!first.is_pr);
        assert_eq!(first.at, millis("2026-12-12T05:40:00Z").unwrap());
        assert!(found[1].is_pr);
        let review = happenings(
            Endpoint::ReviewComments,
            "rs/cors",
            "moss",
            &fixture("pull-comments.json"),
        );
        assert_eq!(review.len(), 1);
        assert_eq!(
            (review[0].key.as_str(), review[0].number, review[0].is_pr),
            ("rc:7001", Some(214), true)
        );
    }

    #[test]
    fn issues_pulls_events_and_runs_are_read() {
        let issues = happenings(Endpoint::Issues, "rs/cors", "moss", &fixture("issues.json"));
        let kinds: Vec<(&str, GithubEvent)> =
            issues.iter().map(|h| (h.key.as_str(), h.event)).collect();
        assert_eq!(
            kinds,
            vec![
                ("io:5215", GithubEvent::IssueOpened),
                ("ib:5216", GithubEvent::Mentioned),
                ("io:5120", GithubEvent::IssueOpened),
            ]
        );
        assert_eq!(
            issues[0].title.as_deref(),
            Some("Vary header missing on 204")
        );
        let pulls = happenings(Endpoint::Pulls, "rs/cors", "moss", &fixture("pulls.json"));
        assert_eq!(pulls[0].branch(), Some("main"));
        assert_eq!(pulls[1].branch(), Some("v2"));
        let events = happenings(
            Endpoint::Events,
            "rs/cors",
            "moss",
            &fixture("issue-events.json"),
        );
        assert_eq!(events.len(), 4);
        assert_eq!(events[0].label.as_deref(), Some("bot:moss"));
        assert_eq!(events[1].reviewer.as_deref(), Some("narangerelt"));
        let runs = happenings(
            Endpoint::FailedRuns,
            "rs/cors",
            "moss",
            &fixture("actions-runs.json"),
        );
        assert_eq!(runs[0].key, "r:48717034825:1");
        assert_eq!(runs[1].key, "r:48640101239:2");
        assert_eq!(runs[0].branch(), Some("main"));
        assert_eq!(
            newest_update(&fixture("issues.json")).as_deref(),
            Some("2026-12-12T06:13:00Z")
        );
    }

    #[test]
    fn closed_pulls_releases_and_passed_runs_are_read() {
        let pull = |id: u64, merged: Option<&str>| {
            serde_json::json!({
                "id": id, "number": id, "html_url": format!("https://github.com/rs/cors/pull/{id}"),
                "title": "Cache", "user": { "login": "ana-k" }, "body": "", "draft": false,
                "created_at": "2026-12-12T06:00:00Z", "closed_at": "2026-12-12T07:00:00Z", "merged_at": merged,
                "base": { "ref": "main" }, "head": { "ref": "ana/cache", "sha": "abc" },
                "labels": [{ "name": "bug" }]
            })
        };
        let json = serde_json::json!([pull(1, Some("2026-12-12T07:00:00Z")), pull(2, None)]);
        let closed = happenings(Endpoint::ClosedPulls, "rs/cors", "", &json);
        assert_eq!(closed[0].event, GithubEvent::PullRequestMerged);
        assert_eq!(closed[1].event, GithubEvent::PullRequestClosed);
        assert_eq!(closed[0].key, "pm:1:2026-12-12T07:00:00Z");
        assert_eq!(closed[0].at, millis("2026-12-12T07:00:00Z").unwrap());
        assert_eq!(closed[0].labels, ["bug"]);
        assert_eq!(closed[0].head.as_deref(), Some("ana/cache"));

        let releases = serde_json::json!([
            { "id": 9, "tag_name": "v1.2.0", "name": "", "draft": false, "html_url": "https://github.com/rs/cors/releases/9",
              "published_at": "2026-12-12T08:00:00Z", "author": { "login": "rs" }, "body": "Notes" },
            { "id": 10, "tag_name": "v1.3.0", "draft": true, "html_url": "x", "published_at": null }
        ]);
        let found = happenings(Endpoint::Releases, "rs/cors", "", &releases);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].title.as_deref(), Some("v1.2.0"));

        let mut runs = fixture("actions-runs.json");
        let list = if runs.is_array() {
            &mut runs
        } else {
            &mut runs["workflow_runs"]
        };
        list[0]["conclusion"] = "success".into();
        let passed = happenings(Endpoint::PassedRuns, "rs/cors", "", &runs);
        assert_eq!(passed[0].event, GithubEvent::CiPassed);
        assert_ne!(passed[0].key, "r:48717034825:1");
    }

    #[test]
    fn a_pull_request_of_a_bot_is_no_event() {
        let mark = format!("Made by Moss.\n\n{MARKER}:moss -->");
        let count = |endpoint, json: &Value| happenings(endpoint, "rs/cors", "moss", json).len();
        for endpoint in [Endpoint::Pulls, Endpoint::ClosedPulls] {
            let mut pulls = fixture("pulls.json");
            let list = pulls.as_array_mut().unwrap();
            list.truncate(1);
            list[0]["merged_at"] = "2026-09-01T00:00:00Z".into();
            assert_eq!(count(endpoint, &pulls), 1);
            pulls[0]["body"] = mark.clone().into();
            assert_eq!(count(endpoint, &pulls), 0);
        }
        let mut events = fixture("issue-events.json");
        assert!(count(Endpoint::Events, &events) > 0);
        for event in events.as_array_mut().unwrap() {
            event["issue"]["body"] = mark.clone().into();
        }
        assert_eq!(count(Endpoint::Events, &events), 0);
    }

    #[test]
    fn a_repository_is_an_owner_and_a_name() {
        assert_eq!(repo_of("https://github.com/rs/cors").unwrap(), "rs/cors");
        assert_eq!(repo_of(" rs/cors/ ").unwrap(), "rs/cors");
        for bad in ["rs", "rs/cors/pulls", "../etc", "rs/cors?x=1", ""] {
            assert!(repo_of(bad).is_err(), "{bad}");
        }
    }
}
