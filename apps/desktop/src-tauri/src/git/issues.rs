use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::automation::github::api::signed_in_login;
use crate::error::{AppError, AppResult};
use crate::git::source_control::GitProbe;
use crate::git::{failure, gh, output, run};

const GH_TIMEOUT: Duration = Duration::from_secs(60);
const PAGE_SIZE: u32 = 50;
const SEARCH_QUERY: &str = "query($q: String!, $first: Int!, $after: String) {
  search(query: $q, type: ISSUE, first: $first, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on Issue {
        number title state stateReason url updatedAt
        author { login }
        comments { totalCount }
        labels(first: 20) { nodes { name color } }
        repository { nameWithOwner }
      }
    }
  }
}";

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum IssueSort {
    Newest,
    Oldest,
    Updated,
    Comments,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum StateFilter {
    Open,
    Closed,
    All,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueQuery {
    search: String,
    sort: IssueSort,
    state: StateFilter,
    assigned_to_me: bool,
    created_by_me: bool,
    labels: Vec<String>,
    after: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Label {
    pub(crate) name: String,
    color: String,
}

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum IssueState {
    Open,
    Completed,
    NotPlanned,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IssueSummary {
    number: u64,
    title: String,
    state: IssueState,
    url: String,
    updated_at: String,
    author: Option<String>,
    comments: u64,
    labels: Vec<Label>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssuePage {
    issues: Vec<IssueSummary>,
    total: u64,
    // Set only when another page exists.
    next_cursor: Option<String>,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IssueComment {
    author: Option<String>,
    body: String,
    created_at: String,
    url: String,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IssueDetail {
    // Written by the account that is signed in. False when that is not known.
    is_own: bool,
    number: u64,
    title: String,
    state: IssueState,
    url: String,
    created_at: String,
    updated_at: String,
    author: Option<String>,
    labels: Vec<Label>,
    assignees: Vec<String>,
    body: String,
    comments: Vec<IssueComment>,
}

#[derive(Deserialize)]
struct Login {
    login: String,
}

#[derive(Deserialize)]
struct Nodes<T> {
    nodes: Vec<T>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TotalCount {
    total_count: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    name_with_owner: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSearchIssue {
    number: u64,
    title: String,
    state: String,
    state_reason: Option<String>,
    url: String,
    updated_at: String,
    author: Option<Login>,
    comments: TotalCount,
    labels: Option<Nodes<Label>>,
    repository: Repository,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageInfo {
    has_next_page: bool,
    end_cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSearch {
    issue_count: u64,
    page_info: PageInfo,
    nodes: Vec<Value>,
}

#[derive(Deserialize)]
struct RawSearchData {
    search: RawSearch,
}

#[derive(Deserialize)]
struct RawSearchResponse {
    data: RawSearchData,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawComment {
    author: Option<Login>,
    body: String,
    created_at: String,
    url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawIssue {
    number: u64,
    title: String,
    state: String,
    #[serde(default)]
    state_reason: Option<String>,
    url: String,
    created_at: String,
    updated_at: String,
    author: Option<Login>,
    labels: Vec<Label>,
    assignees: Vec<Login>,
    body: String,
    comments: Vec<RawComment>,
}

fn issue_state(state: &str, reason: Option<&str>) -> IssueState {
    match (state, reason) {
        ("OPEN", _) => IssueState::Open,
        (_, Some("NOT_PLANNED" | "DUPLICATE")) => IssueState::NotPlanned,
        _ => IssueState::Completed,
    }
}

pub(crate) fn is_repo_part(part: &str) -> bool {
    !part.is_empty()
        && !part.starts_with(['-', '.'])
        && part
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

// The host must be github.com itself: `scheme://[user@]github.com[:port]/path` or `[user@]github.com:path`.
pub(crate) fn parse_github_remote(url: &str) -> Option<String> {
    let url = url.trim();
    let (authority, rest) = match url.split_once("://") {
        Some((_, after)) => after.split_once('/')?,
        None => url.split_once(':')?,
    };
    let host = authority
        .rsplit_once('@')
        .map_or(authority, |(_, host)| host);
    let host = host.split(':').next().unwrap_or(host);
    if !host.eq_ignore_ascii_case("github.com") {
        return None;
    }
    let rest = rest.trim_end_matches('/');
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    let (owner, name) = rest.split_once('/')?;
    (is_repo_part(owner) && is_repo_part(name)).then(|| format!("{owner}/{name}"))
}

// `git config --get-regexp` lines are "remote.<name>.url <url>"; origin comes first, then the others in config order.
fn github_repos_from_config(text: &str) -> Vec<String> {
    let mut remotes: Vec<(&str, String)> = text
        .lines()
        .filter_map(|line| {
            let (key, url) = line.split_once(' ')?;
            let name = key.strip_prefix("remote.")?.strip_suffix(".url")?;
            Some((name, parse_github_remote(url)?))
        })
        .collect();
    remotes.sort_by_key(|(name, _)| *name != "origin");
    let mut repos: Vec<String> = Vec::new();
    for (_, repo) in remotes {
        if !repos.iter().any(|known| known.eq_ignore_ascii_case(&repo)) {
            repos.push(repo);
        }
    }
    repos
}

pub(crate) async fn github_repos(root: &str) -> Vec<String> {
    run(root, &["config", "--get-regexp", r"^remote\..*\.url$"])
        .await
        .map(|text| github_repos_from_config(&text))
        .unwrap_or_default()
}

async fn github_repo(root: &str) -> Option<String> {
    github_repos(root).await.into_iter().next()
}

async fn require_repo(root: &str) -> AppResult<String> {
    github_repo(root)
        .await
        .ok_or_else(|| AppError::msg("This project has no GitHub remote"))
}

fn search_query(repo: &str, query: &IssueQuery) -> String {
    let mut parts = vec![format!("repo:{repo}"), "is:issue".to_string()];
    match query.state {
        StateFilter::Open => parts.push("is:open".into()),
        StateFilter::Closed => parts.push("is:closed".into()),
        StateFilter::All => {}
    }
    if query.assigned_to_me {
        parts.push("assignee:@me".into());
    }
    if query.created_by_me {
        parts.push("author:@me".into());
    }
    for label in &query.labels {
        parts.push(format!("label:\"{}\"", label.replace('"', "")));
    }
    parts.push(
        match query.sort {
            IssueSort::Newest => "sort:created-desc",
            IssueSort::Oldest => "sort:created-asc",
            IssueSort::Updated => "sort:updated-desc",
            IssueSort::Comments => "sort:comments-desc",
        }
        .into(),
    );
    // Typed qualifiers that widen the search past this repository are dropped, so the total counts what is listed.
    let search: Vec<&str> = query
        .search
        .split_whitespace()
        .filter(|word| {
            let word = word.to_ascii_lowercase();
            !["repo:", "org:", "user:"]
                .iter()
                .any(|qualifier| word.trim_start_matches('-').starts_with(qualifier))
        })
        .collect();
    if !search.is_empty() {
        parts.push(search.join(" "));
    }
    parts.join(" ")
}

fn parse_search(text: &str, repo: &str) -> AppResult<IssuePage> {
    let response: RawSearchResponse = serde_json::from_str(text)?;
    let search = response.data.search;
    let issues = search
        .nodes
        .into_iter()
        .filter_map(|node| serde_json::from_value::<RawSearchIssue>(node).ok())
        // Typed `repo:` qualifiers would widen the search; the dialog shows only this repository.
        .filter(|issue| issue.repository.name_with_owner.eq_ignore_ascii_case(repo))
        .map(|issue| IssueSummary {
            number: issue.number,
            state: issue_state(&issue.state, issue.state_reason.as_deref()),
            title: issue.title,
            url: issue.url,
            updated_at: issue.updated_at,
            author: issue.author.map(|author| author.login),
            comments: issue.comments.total_count,
            labels: issue.labels.map(|labels| labels.nodes).unwrap_or_default(),
        })
        .collect();
    Ok(IssuePage {
        issues,
        total: search.issue_count,
        next_cursor: search
            .page_info
            .has_next_page
            .then_some(search.page_info.end_cursor)
            .flatten(),
    })
}

fn parse_issue(text: &str) -> AppResult<IssueDetail> {
    let raw: RawIssue = serde_json::from_str(text)?;
    Ok(IssueDetail {
        is_own: false,
        number: raw.number,
        state: issue_state(&raw.state, raw.state_reason.as_deref()),
        title: raw.title,
        url: raw.url,
        created_at: raw.created_at,
        updated_at: raw.updated_at,
        author: raw.author.map(|author| author.login),
        labels: raw.labels,
        assignees: raw
            .assignees
            .into_iter()
            .map(|assignee| assignee.login)
            .collect(),
        body: raw.body,
        comments: raw
            .comments
            .into_iter()
            .map(|comment| IssueComment {
                author: comment.author.map(|author| author.login),
                body: comment.body,
                created_at: comment.created_at,
                url: comment.url,
            })
            .collect(),
    })
}

pub(crate) async fn run_gh(root: &str, args: &[&str]) -> AppResult<String> {
    let mut command = gh();
    command.args(args).current_dir(root);
    let result = output(command, None, GH_TIMEOUT).await?;
    if !result.status.success() {
        return Err(failure(&result, "gh failed"));
    }
    Ok(String::from_utf8_lossy(&result.stdout).into_owned())
}

#[tauri::command]
pub async fn issues_repo(root: String, probe: State<'_, GitProbe>) -> AppResult<Option<String>> {
    if !probe.is_ready().await {
        return Ok(None);
    }
    Ok(github_repo(&root).await)
}

// Values ride in `key=value` arguments, so user text can never be read as a flag.
#[tauri::command]
pub async fn issues_list(root: String, query: IssueQuery) -> AppResult<IssuePage> {
    let repo = require_repo(&root).await?;
    let query_arg = format!("query={SEARCH_QUERY}");
    let search_arg = format!("q={}", search_query(&repo, &query));
    let first_arg = format!("first={PAGE_SIZE}");
    let mut args = vec![
        "api",
        "graphql",
        "-f",
        &query_arg,
        "-f",
        &search_arg,
        "-F",
        &first_arg,
    ];
    let after_arg = query.after.as_ref().map(|cursor| format!("after={cursor}"));
    if let Some(after) = &after_arg {
        args.extend(["-f", after]);
    }
    let text = run_gh(&root, &args).await?;
    parse_search(&text, &repo)
}

#[tauri::command]
pub async fn issues_view(root: String, number: u64) -> AppResult<IssueDetail> {
    let repo = require_repo(&root).await?;
    let number = number.to_string();
    let args = [
        "issue",
        "view",
        &number,
        "--repo",
        &repo,
        "--json",
        "number,title,state,stateReason,url,createdAt,updatedAt,author,labels,assignees,body,comments",
    ];
    let (text, login) = tokio::join!(run_gh(&root, &args), signed_in_login());
    let mut issue = parse_issue(&text?)?;
    issue.is_own = issue
        .author
        .as_deref()
        .zip(login.ok().as_deref())
        .is_some_and(|(author, login)| author.eq_ignore_ascii_case(login));
    Ok(issue)
}

#[tauri::command]
pub async fn issues_labels(root: String) -> AppResult<Vec<Label>> {
    let repo = require_repo(&root).await?;
    let text = run_gh(
        &root,
        &[
            "label",
            "list",
            "--repo",
            &repo,
            "--limit",
            "500",
            "--json",
            "name,color",
        ],
    )
    .await?;
    Ok(serde_json::from_str(&text)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn github_remotes_in_every_url_form() {
        for url in [
            "https://github.com/Owner/repo.git",
            "https://github.com/Owner/repo",
            "https://user@github.com/Owner/repo/",
            "git@github.com:Owner/repo.git",
            "ssh://git@github.com/Owner/repo.git",
        ] {
            assert_eq!(
                parse_github_remote(url).as_deref(),
                Some("Owner/repo"),
                "{url}"
            );
        }
        assert_eq!(parse_github_remote("https://gitlab.com/o/r.git"), None);
        assert_eq!(parse_github_remote("/tmp/remote.git"), None);
        assert_eq!(parse_github_remote("git@github.com:o/r/extra"), None);
        assert_eq!(parse_github_remote("git@github.com:-o/r"), None);
        assert_eq!(
            parse_github_remote("https://evil.example/github.com/owner/repo"),
            None
        );
        assert_eq!(
            parse_github_remote("https://github.com.evil.example/o/r"),
            None
        );
        assert_eq!(
            parse_github_remote("ssh://git@github.com:22/Owner/repo.git").as_deref(),
            Some("Owner/repo")
        );
    }

    fn github_repo_from_config(text: &str) -> Option<String> {
        github_repos_from_config(text).into_iter().next()
    }

    #[test]
    fn origin_wins_over_other_remotes() {
        let config = "remote.upstream.url https://github.com/up/repo.git\nremote.origin.url git@github.com:me/repo.git\n";
        assert_eq!(github_repo_from_config(config).as_deref(), Some("me/repo"));
        let config = "remote.local.url /tmp/bare.git\nremote.fork.url https://github.com/me/fork\n";
        assert_eq!(github_repo_from_config(config).as_deref(), Some("me/fork"));
        assert_eq!(
            github_repo_from_config("remote.origin.url /tmp/bare.git\n"),
            None
        );
        let config = "remote.fork.url git@github.com:me/repo.git\nremote.origin.url https://github.com/up/repo\nremote.dup.url https://github.com/Up/Repo.git\n";
        assert_eq!(github_repos_from_config(config), vec!["up/repo", "me/repo"]);
    }

    #[test]
    fn search_query_carries_every_filter() {
        let query = IssueQuery {
            search: " crash on start ".into(),
            sort: IssueSort::Comments,
            state: StateFilter::Closed,
            assigned_to_me: true,
            created_by_me: true,
            labels: vec!["good first issue".into(), "bug\"".into()],
            after: None,
        };
        assert_eq!(
            search_query("o/r", &query),
            "repo:o/r is:issue is:closed assignee:@me author:@me label:\"good first issue\" label:\"bug\" sort:comments-desc crash on start"
        );
        let all = IssueQuery {
            search: String::new(),
            sort: IssueSort::Newest,
            state: StateFilter::All,
            assigned_to_me: false,
            created_by_me: false,
            labels: Vec::new(),
            after: None,
        };
        assert_eq!(
            search_query("o/r", &all),
            "repo:o/r is:issue sort:created-desc"
        );
        let widened = IssueQuery {
            search: "crash repo:x/y ORG:x -user:z".into(),
            ..all
        };
        assert_eq!(
            search_query("o/r", &widened),
            "repo:o/r is:issue sort:created-desc crash"
        );
    }

    #[test]
    fn search_response_from_gh_api_graphql() {
        // Shape of a real `gh api graphql` search reply, trimmed; the empty node is a pull request.
        let text = r#"{"data":{"search":{"issueCount":1094,"pageInfo":{"endCursor":"Y3Vyc29yOjUw","hasNextPage":true},"nodes":[{"author":{"login":"BagToad"},"comments":{"totalCount":2},"labels":{"nodes":[{"color":"0dd8ac","name":"enhancement"}]},"number":15245,"state":"OPEN","stateReason":null,"title":"Overview","updatedAt":"2026-12-06T00:04:52Z","url":"https://github.com/cli/cli/issues/15245","repository":{"nameWithOwner":"cli/cli"}},{},{"author":null,"comments":{"totalCount":0},"labels":{"nodes":[]},"number":7,"state":"CLOSED","stateReason":"NOT_PLANNED","title":"Other repo","updatedAt":"2026-12-06T00:04:52Z","url":"https://github.com/x/y/issues/7","repository":{"nameWithOwner":"x/y"}}]}}}"#;
        let page = parse_search(text, "cli/cli").unwrap();
        assert_eq!(page.total, 1094);
        assert_eq!(page.next_cursor.as_deref(), Some("Y3Vyc29yOjUw"));
        assert_eq!(
            page.issues,
            vec![IssueSummary {
                number: 15245,
                title: "Overview".into(),
                state: IssueState::Open,
                url: "https://github.com/cli/cli/issues/15245".into(),
                updated_at: "2026-12-06T00:04:52Z".into(),
                author: Some("BagToad".into()),
                comments: 2,
                labels: vec![Label {
                    name: "enhancement".into(),
                    color: "0dd8ac".into()
                }],
            }]
        );
    }

    #[test]
    fn issue_from_gh_issue_view() {
        let text = r#"{"assignees":[{"id":"U1","login":"me","name":"Me"}],"author":{"id":"U2","is_bot":false,"login":"you","name":"You"},"body":"Steps","comments":[{"id":"IC1","author":{"login":"bot"},"authorAssociation":"NONE","body":"Thanks","createdAt":"2026-08-06T14:04:57Z","includesCreatedEdit":false,"isMinimized":false,"minimizedReason":"","reactionGroups":[],"url":"https://github.com/o/r/issues/3#issuecomment-1","viewerDidAuthor":false}],"createdAt":"2026-08-01T00:00:00Z","labels":[{"id":"L1","name":"bug","description":"","color":"d73a4a"}],"number":3,"state":"CLOSED","stateReason":"COMPLETED","title":"Crash","updatedAt":"2026-08-07T00:00:00Z","url":"https://github.com/o/r/issues/3"}"#;
        let issue = parse_issue(text).unwrap();
        assert_eq!(issue.state, IssueState::Completed);
        assert_eq!(issue.assignees, vec!["me".to_string()]);
        assert_eq!(issue.author.as_deref(), Some("you"));
        assert_eq!(issue.comments[0].author.as_deref(), Some("bot"));
        assert_eq!(issue.labels[0].color, "d73a4a");
    }
}
