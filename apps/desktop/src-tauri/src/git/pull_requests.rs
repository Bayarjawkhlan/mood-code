use std::path::Path;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::git::credits;
use crate::git::issues::{Label, github_repos, is_repo_part};
use crate::git::source_control::GitProbe;
use crate::git::{failure, gh, output};
use crate::workspace::fs::MAX_FILE_BYTES;

const READ_TIMEOUT: Duration = Duration::from_secs(60);
const ACTION_TIMEOUT: Duration = Duration::from_secs(180);
const PAGE_SIZE: u32 = 30;
// GraphQL caps a query's cost, so linked pull requests are looked up in batches.
const STATES_BATCH: usize = 40;
const LIST_QUERY: &str = "query($q: String!, $first: Int!, $after: String) {
  viewer { login }
  search(query: $q, type: ISSUE, first: $first, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        number title state isDraft url createdAt updatedAt
        author { login }
        headRefName baseRefName reviewDecision
        comments { totalCount }
        labels(first: 20) { nodes { name color } }
        repository { nameWithOwner }
        commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
      }
    }
  }
}";
const VIEW_FIELDS: &str = "number,title,state,isDraft,url,author,createdAt,updatedAt,closedAt,mergedAt,mergedBy,\
baseRefName,headRefName,baseRefOid,headRefOid,additions,deletions,changedFiles,body,labels,reviewRequests,\
latestReviews,reviews,comments,commits,statusCheckRollup,reviewDecision";
const REPO_QUERY: &str = "query($owner: String!, $name: String!) {
  viewer { login }
  repository(owner: $owner, name: $name) {
    squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed deleteBranchOnMerge viewerPermission
  }
}";
const BRIEF_FIELDS: &str = "number title state isDraft url createdAt author { login }";

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum PrSort {
    Updated,
    Created,
    Comments,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum PrView {
    Mine,
    ReviewRequested,
    AllOpen,
    Closed,
    All,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum PrStateFilter {
    All,
    Open,
    Draft,
    Merged,
    Closed,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrQuery {
    repos: Vec<String>,
    search: String,
    sort: PrSort,
    view: PrView,
    state: PrStateFilter,
    after: Option<String>,
}

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum PrState {
    Open,
    Draft,
    Merged,
    Closed,
}

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum ChecksState {
    Passing,
    Failing,
    Pending,
}

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum ReviewDecision {
    Approved,
    ChangesRequested,
    Required,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrSummary {
    repo: String,
    number: u64,
    title: String,
    state: PrState,
    url: String,
    created_at: String,
    updated_at: String,
    author: Option<String>,
    head_ref: String,
    base_ref: String,
    comments: u64,
    labels: Vec<Label>,
    checks: Option<ChecksState>,
    review: Option<ReviewDecision>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrPage {
    pull_requests: Vec<PrSummary>,
    total: u64,
    next_cursor: Option<String>,
    viewer: String,
}

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum CheckState {
    Pending,
    Passed,
    Failed,
    Skipped,
    Neutral,
    Cancelled,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    name: String,
    workflow: Option<String>,
    state: CheckState,
    url: Option<String>,
    run_id: Option<u64>,
}

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum ReviewState {
    Requested,
    Approved,
    ChangesRequested,
    Commented,
    Dismissed,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Reviewer {
    login: String,
    state: ReviewState,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum TimelineEntry {
    Opened {
        at: String,
        author: Option<String>,
    },
    Commit {
        at: String,
        oid: String,
        headline: String,
        author: Option<String>,
    },
    Comment {
        at: String,
        author: Option<String>,
        body: String,
        url: Option<String>,
    },
    Review {
        at: String,
        author: Option<String>,
        state: ReviewState,
        body: String,
    },
    Merged {
        at: String,
        author: Option<String>,
    },
    Closed {
        at: String,
    },
}

impl TimelineEntry {
    fn at(&self) -> &str {
        match self {
            Self::Opened { at, .. }
            | Self::Commit { at, .. }
            | Self::Comment { at, .. }
            | Self::Review { at, .. }
            | Self::Merged { at, .. }
            | Self::Closed { at } => at,
        }
    }
}

#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct MergeOptions {
    squash: bool,
    merge: bool,
    rebase: bool,
    delete_branch: bool,
    can_merge: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrDetail {
    repo: String,
    number: u64,
    title: String,
    state: PrState,
    url: String,
    author: Option<String>,
    created_at: String,
    updated_at: String,
    base_ref: String,
    head_ref: String,
    base_oid: String,
    head_oid: String,
    additions: u64,
    deletions: u64,
    changed_files: u64,
    body: String,
    labels: Vec<Label>,
    reviewers: Vec<Reviewer>,
    checks: Vec<Check>,
    review: Option<ReviewDecision>,
    timeline: Vec<TimelineEntry>,
    merge: MergeOptions,
    viewer: String,
}

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum FileStatus {
    Added,
    Removed,
    Modified,
    Renamed,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrFile {
    path: String,
    previous_path: Option<String>,
    status: FileStatus,
    additions: u64,
    deletions: u64,
    patch: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrFiles {
    merge_base: String,
    files: Vec<PrFile>,
}

#[derive(Deserialize, Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PrRef {
    repo: String,
    number: u64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrBrief {
    repo: String,
    number: u64,
    title: String,
    state: PrState,
    url: String,
    created_at: String,
    author: Option<String>,
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum MergeMethod {
    Squash,
    Merge,
    Rebase,
}

#[derive(Deserialize, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum PrAction {
    Merge {
        method: MergeMethod,
        delete_branch: bool,
        #[serde(default)]
        leave_out_credits: bool,
    },
    Close,
    Reopen,
    Ready,
    Draft,
    Comment {
        body: String,
    },
    Approve {
        body: String,
    },
    RequestChanges {
        body: String,
    },
    EditReviewers {
        add: Vec<String>,
        remove: Vec<String>,
    },
    EditLabels {
        add: Vec<String>,
        remove: Vec<String>,
    },
    UpdateBranch,
    Checkout,
    RerunFailed {
        run_ids: Vec<u64>,
    },
    // A "Comment" review with line comments, pinned to the head commit the lines were read from.
    Review {
        commit_id: String,
        body: String,
        comments: Vec<ReviewComment>,
    },
}

#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "UPPERCASE")]
pub enum DiffSide {
    Left,
    Right,
}

#[derive(Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ReviewComment {
    path: String,
    side: DiffSide,
    start_line: u32,
    line: u32,
    body: String,
}

#[derive(Debug, PartialEq)]
struct GhCall {
    args: Vec<String>,
    stdin: Option<String>,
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
struct Rollup {
    state: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommitRollup {
    status_check_rollup: Option<Rollup>,
}

#[derive(Deserialize)]
struct CommitNode {
    commit: CommitRollup,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSearchPr {
    number: u64,
    title: String,
    state: String,
    is_draft: bool,
    url: String,
    created_at: String,
    updated_at: String,
    author: Option<Login>,
    head_ref_name: String,
    base_ref_name: String,
    review_decision: Option<String>,
    comments: TotalCount,
    labels: Option<Nodes<Label>>,
    repository: Repository,
    commits: Nodes<CommitNode>,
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
struct RawListData {
    viewer: Login,
    search: RawSearch,
}

#[derive(Deserialize)]
struct RawListResponse {
    data: RawListData,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawReviewRequest {
    login: Option<String>,
    slug: Option<String>,
    name: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawReview {
    author: Option<Login>,
    #[serde(default)]
    body: String,
    state: String,
    submitted_at: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawComment {
    author: Option<Login>,
    body: String,
    created_at: String,
    url: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawCommit {
    oid: String,
    message_headline: String,
    committed_date: String,
    #[serde(default)]
    authors: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPr {
    number: u64,
    title: String,
    state: String,
    is_draft: bool,
    url: String,
    author: Option<Login>,
    created_at: String,
    updated_at: String,
    closed_at: Option<String>,
    merged_at: Option<String>,
    merged_by: Option<Login>,
    base_ref_name: String,
    head_ref_name: String,
    base_ref_oid: String,
    head_ref_oid: String,
    additions: u64,
    deletions: u64,
    changed_files: u64,
    body: String,
    labels: Vec<Label>,
    review_requests: Vec<RawReviewRequest>,
    latest_reviews: Vec<RawReview>,
    reviews: Vec<RawReview>,
    comments: Vec<RawComment>,
    commits: Vec<RawCommit>,
    status_check_rollup: Option<Vec<Value>>,
    review_decision: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRepoSettings {
    squash_merge_allowed: bool,
    merge_commit_allowed: bool,
    rebase_merge_allowed: bool,
    delete_branch_on_merge: bool,
    viewer_permission: Option<String>,
}

#[derive(Deserialize)]
struct RawRepoData {
    viewer: Login,
    repository: RawRepoSettings,
}

#[derive(Deserialize)]
struct RawRepoResponse {
    data: RawRepoData,
}

// The REST API names fields in snake_case.
#[derive(Deserialize)]
struct RawFile {
    filename: String,
    status: String,
    additions: u64,
    deletions: u64,
    previous_filename: Option<String>,
    patch: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawBrief {
    number: u64,
    title: String,
    state: String,
    is_draft: bool,
    url: String,
    created_at: String,
    author: Option<Login>,
}

fn pr_state(state: &str, is_draft: bool) -> PrState {
    match state {
        "MERGED" => PrState::Merged,
        "CLOSED" => PrState::Closed,
        _ if is_draft => PrState::Draft,
        _ => PrState::Open,
    }
}

fn checks_state(rollup: &str) -> Option<ChecksState> {
    match rollup {
        "SUCCESS" => Some(ChecksState::Passing),
        "FAILURE" | "ERROR" => Some(ChecksState::Failing),
        "PENDING" | "EXPECTED" => Some(ChecksState::Pending),
        _ => None,
    }
}

fn review_decision(decision: Option<&str>) -> Option<ReviewDecision> {
    match decision? {
        "APPROVED" => Some(ReviewDecision::Approved),
        "CHANGES_REQUESTED" => Some(ReviewDecision::ChangesRequested),
        "REVIEW_REQUIRED" => Some(ReviewDecision::Required),
        _ => None,
    }
}

fn review_state(state: &str) -> Option<ReviewState> {
    match state {
        "APPROVED" => Some(ReviewState::Approved),
        "CHANGES_REQUESTED" => Some(ReviewState::ChangesRequested),
        "COMMENTED" => Some(ReviewState::Commented),
        "DISMISSED" => Some(ReviewState::Dismissed),
        _ => None,
    }
}

fn is_repo(repo: &str) -> bool {
    repo.split_once('/')
        .is_some_and(|(owner, name)| is_repo_part(owner) && is_repo_part(name))
}

fn require_valid_repo(repo: &str) -> AppResult<()> {
    if is_repo(repo) {
        Ok(())
    } else {
        Err(AppError::msg(format!("Not a GitHub repository: {repo}")))
    }
}

// A user login, or an `org/team` slug for team reviewers.
fn is_login(login: &str) -> bool {
    let parts: Vec<&str> = login.split('/').collect();
    (1..=2).contains(&parts.len())
        && parts.iter().all(|part| {
            !part.is_empty()
                && !part.starts_with('-')
                && part
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        })
}

fn search_query(query: &PrQuery) -> String {
    let mut parts: Vec<String> = query
        .repos
        .iter()
        .filter(|repo| is_repo(repo))
        .map(|repo| format!("repo:{repo}"))
        .collect();
    parts.push("is:pr".into());
    match query.view {
        PrView::Mine => parts.push("author:@me".into()),
        PrView::ReviewRequested => parts.push("review-requested:@me".into()),
        PrView::AllOpen => parts.push("is:open".into()),
        PrView::Closed => parts.push("is:closed".into()),
        PrView::All => {}
    }
    if matches!(
        query.view,
        PrView::Mine | PrView::ReviewRequested | PrView::All
    ) {
        match query.state {
            PrStateFilter::All => {}
            PrStateFilter::Open => parts.push("is:open".into()),
            PrStateFilter::Draft => parts.push("is:open is:draft".into()),
            PrStateFilter::Merged => parts.push("is:merged".into()),
            PrStateFilter::Closed => parts.push("is:closed is:unmerged".into()),
        }
    }
    parts.push(
        match query.sort {
            PrSort::Updated => "sort:updated-desc",
            PrSort::Created => "sort:created-desc",
            PrSort::Comments => "sort:comments-desc",
        }
        .into(),
    );
    // Qualifiers that widen the search past the projects' repositories are dropped.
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

fn parse_list(text: &str, repos: &[String]) -> AppResult<PrPage> {
    let response: RawListResponse = serde_json::from_str(text)?;
    let search = response.data.search;
    let pull_requests = search
        .nodes
        .into_iter()
        .filter_map(|node| serde_json::from_value::<RawSearchPr>(node).ok())
        .filter(|pr| {
            repos
                .iter()
                .any(|repo| repo.eq_ignore_ascii_case(&pr.repository.name_with_owner))
        })
        .map(|pr| PrSummary {
            state: pr_state(&pr.state, pr.is_draft),
            checks: pr
                .commits
                .nodes
                .first()
                .and_then(|node| node.commit.status_check_rollup.as_ref())
                .and_then(|rollup| checks_state(&rollup.state)),
            review: review_decision(pr.review_decision.as_deref()),
            repo: pr.repository.name_with_owner,
            number: pr.number,
            title: pr.title,
            url: pr.url,
            created_at: pr.created_at,
            updated_at: pr.updated_at,
            author: pr.author.map(|author| author.login),
            head_ref: pr.head_ref_name,
            base_ref: pr.base_ref_name,
            comments: pr.comments.total_count,
            labels: pr.labels.map(|labels| labels.nodes).unwrap_or_default(),
        })
        .collect();
    Ok(PrPage {
        pull_requests,
        total: search.issue_count,
        next_cursor: search
            .page_info
            .has_next_page
            .then_some(search.page_info.end_cursor)
            .flatten(),
        viewer: response.data.viewer.login,
    })
}

// `https://github.com/o/r/actions/runs/<run>/job/<job>`; checks from other apps have no run to re-run.
fn run_id(url: &str) -> Option<u64> {
    let (_, rest) = url.split_once("/actions/runs/")?;
    rest.split('/').next()?.parse().ok()
}

fn check_state(status: Option<&str>, conclusion: Option<&str>) -> CheckState {
    if status.is_some_and(|status| status != "COMPLETED") {
        return CheckState::Pending;
    }
    match conclusion.unwrap_or_default() {
        "SUCCESS" => CheckState::Passed,
        "FAILURE" | "TIMED_OUT" | "STARTUP_FAILURE" | "ACTION_REQUIRED" | "ERROR" => {
            CheckState::Failed
        }
        "SKIPPED" => CheckState::Skipped,
        "NEUTRAL" | "STALE" => CheckState::Neutral,
        "CANCELLED" => CheckState::Cancelled,
        "PENDING" | "EXPECTED" | "" => CheckState::Pending,
        _ => CheckState::Neutral,
    }
}

fn parse_check(raw: &Value) -> Option<Check> {
    let text = |key: &str| raw.get(key).and_then(Value::as_str);
    match text("__typename")? {
        "CheckRun" => {
            let url = text("detailsUrl").filter(|url| !url.is_empty());
            Some(Check {
                name: text("name")?.to_string(),
                workflow: text("workflowName")
                    .filter(|name| !name.is_empty())
                    .map(str::to_string),
                state: check_state(text("status"), text("conclusion")),
                run_id: url.and_then(run_id),
                url: url.map(str::to_string),
            })
        }
        "StatusContext" => Some(Check {
            name: text("context")?.to_string(),
            workflow: None,
            state: check_state(None, text("state")),
            url: text("targetUrl")
                .filter(|url| !url.is_empty())
                .map(str::to_string),
            run_id: None,
        }),
        _ => None,
    }
}

// A re-run or an edited title starts a new run of the same check on the same commit; GitHub shows only the newest.
fn latest_checks(rollup: &[Value]) -> Vec<Check> {
    let mut latest: Vec<(Check, String)> = Vec::new();
    for raw in rollup {
        let Some(check) = parse_check(raw) else {
            continue;
        };
        let started = raw
            .get("startedAt")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        match latest
            .iter_mut()
            .find(|(seen, _)| seen.name == check.name && seen.workflow == check.workflow)
        {
            Some(entry) if started >= entry.1 => *entry = (check, started),
            Some(_) => {}
            None => latest.push((check, started)),
        }
    }
    latest.into_iter().map(|(check, _)| check).collect()
}

fn reviewers(requests: Vec<RawReviewRequest>, latest: &[RawReview]) -> Vec<Reviewer> {
    let mut reviewers: Vec<Reviewer> = requests
        .into_iter()
        .filter_map(|request| request.login.or(request.slug).or(request.name))
        .map(|login| Reviewer {
            login,
            state: ReviewState::Requested,
        })
        .collect();
    for review in latest {
        let (Some(author), Some(state)) = (&review.author, review_state(&review.state)) else {
            continue;
        };
        // A re-requested review shows as requested, not as the old verdict.
        if !reviewers.iter().any(|known| known.login == author.login) {
            reviewers.push(Reviewer {
                login: author.login.clone(),
                state,
            });
        }
    }
    reviewers
}

fn timeline(raw: &RawPr) -> Vec<TimelineEntry> {
    let mut entries = vec![TimelineEntry::Opened {
        at: raw.created_at.clone(),
        author: raw.author.as_ref().map(|author| author.login.clone()),
    }];
    entries.extend(raw.commits.iter().map(|commit| {
        TimelineEntry::Commit {
            at: commit.committed_date.clone(),
            oid: commit.oid.clone(),
            headline: commit.message_headline.clone(),
            author: commit
                .authors
                .first()
                .and_then(|author| {
                    author
                        .get("login")
                        .and_then(Value::as_str)
                        .filter(|login| !login.is_empty())
                        .or_else(|| author.get("name").and_then(Value::as_str))
                })
                .map(str::to_string),
        }
    }));
    entries.extend(raw.comments.iter().map(|comment| TimelineEntry::Comment {
        at: comment.created_at.clone(),
        author: comment.author.as_ref().map(|author| author.login.clone()),
        body: comment.body.clone(),
        url: comment.url.clone(),
    }));
    entries.extend(raw.reviews.iter().filter_map(|review| {
        Some(TimelineEntry::Review {
            at: review.submitted_at.clone()?,
            author: review.author.as_ref().map(|author| author.login.clone()),
            state: review_state(&review.state)?,
            body: review.body.clone(),
        })
    }));
    if let Some(at) = &raw.merged_at {
        entries.push(TimelineEntry::Merged {
            at: at.clone(),
            author: raw.merged_by.as_ref().map(|author| author.login.clone()),
        });
    } else if raw.state == "CLOSED"
        && let Some(at) = &raw.closed_at
    {
        entries.push(TimelineEntry::Closed { at: at.clone() });
    }
    // RFC 3339 UTC times from GitHub sort as text; the sort is stable, so "opened" stays before a same-second commit.
    entries.sort_by(|a, b| a.at().cmp(b.at()));
    entries
}

fn merge_options(settings: &RawRepoSettings) -> MergeOptions {
    MergeOptions {
        squash: settings.squash_merge_allowed,
        merge: settings.merge_commit_allowed,
        rebase: settings.rebase_merge_allowed,
        delete_branch: settings.delete_branch_on_merge,
        can_merge: matches!(
            settings.viewer_permission.as_deref(),
            Some("ADMIN" | "MAINTAIN" | "WRITE")
        ),
    }
}

fn parse_detail(text: &str, repo_text: &str, repo: &str) -> AppResult<PrDetail> {
    let raw: RawPr = serde_json::from_str(text)?;
    let settings: RawRepoResponse = serde_json::from_str(repo_text)?;
    let entries = timeline(&raw);
    let checks = latest_checks(raw.status_check_rollup.as_deref().unwrap_or_default());
    Ok(PrDetail {
        repo: repo.to_string(),
        number: raw.number,
        state: pr_state(&raw.state, raw.is_draft),
        review: review_decision(raw.review_decision.as_deref()),
        reviewers: reviewers(raw.review_requests, &raw.latest_reviews),
        title: raw.title,
        url: raw.url,
        author: raw.author.map(|author| author.login),
        created_at: raw.created_at,
        updated_at: raw.updated_at,
        base_ref: raw.base_ref_name,
        head_ref: raw.head_ref_name,
        base_oid: raw.base_ref_oid,
        head_oid: raw.head_ref_oid,
        additions: raw.additions,
        deletions: raw.deletions,
        changed_files: raw.changed_files,
        body: raw.body,
        labels: raw.labels,
        checks,
        timeline: entries,
        merge: merge_options(&settings.data.repository),
        viewer: settings.data.viewer.login,
    })
}

fn file_status(status: &str) -> FileStatus {
    match status {
        "added" => FileStatus::Added,
        "removed" => FileStatus::Removed,
        "renamed" => FileStatus::Renamed,
        _ => FileStatus::Modified,
    }
}

// `gh api --paginate --slurp` wraps every page's array in one outer array.
fn parse_files(text: &str) -> AppResult<Vec<PrFile>> {
    let pages: Vec<Vec<RawFile>> = serde_json::from_str(text)?;
    Ok(pages
        .into_iter()
        .flatten()
        .map(|file| PrFile {
            status: file_status(&file.status),
            path: file.filename,
            previous_path: file.previous_filename,
            additions: file.additions,
            deletions: file.deletions,
            patch: file.patch,
        })
        .collect())
}

fn is_revision(rev: &str) -> bool {
    matches!(rev.len(), 40 | 64) && rev.chars().all(|c| c.is_ascii_hexdigit())
}

fn encode_path(path: &str) -> String {
    let mut encoded = String::with_capacity(path.len());
    for byte in path.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~' | b'/') {
            encoded.push(byte as char);
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
    }
    encoded
}

fn contents_endpoint(repo: &str, rev: &str, path: &str) -> AppResult<String> {
    require_valid_repo(repo)?;
    let parts_ok = path
        .split('/')
        .all(|part| !part.is_empty() && part != "." && part != "..");
    if !is_revision(rev) || !parts_ok {
        return Err(AppError::msg("Not a file in this pull request"));
    }
    Ok(format!(
        "repos/{repo}/contents/{}?ref={rev}",
        encode_path(path)
    ))
}

fn states_query(refs: &[PrRef]) -> String {
    let fields: Vec<String> = refs
        .iter()
        .enumerate()
        .filter_map(|(index, pr)| {
            let (owner, name) = pr.repo.split_once('/')?;
            Some(format!(
                "p{index}: repository(owner: \"{owner}\", name: \"{name}\") {{ pullRequest(number: {}) {{ {BRIEF_FIELDS} }} }}",
                pr.number
            ))
        })
        .collect();
    format!("query {{ {} }}", fields.join(" "))
}

fn parse_states(text: &str, refs: &[PrRef]) -> AppResult<Vec<PrBrief>> {
    let response: Value = serde_json::from_str(text)?;
    let data = response
        .get("data")
        .ok_or_else(|| AppError::msg("gh returned no data"))?;
    Ok(refs
        .iter()
        .enumerate()
        .filter_map(|(index, pr)| {
            let node = data.pointer(&format!("/p{index}/pullRequest"))?;
            let raw: RawBrief = serde_json::from_value(node.clone()).ok()?;
            Some(PrBrief {
                repo: pr.repo.clone(),
                number: raw.number,
                title: raw.title,
                state: pr_state(&raw.state, raw.is_draft),
                url: raw.url,
                created_at: raw.created_at,
                author: raw.author.map(|author| author.login),
            })
        })
        .collect())
}

fn labels_arg(flag: &str, label: &str) -> AppResult<String> {
    // gh reads the value as CSV, so a comma or quote would split or break it.
    if label.trim().is_empty() || label.contains([',', '"']) {
        return Err(AppError::msg(format!(
            "gh cannot set the label \"{label}\""
        )));
    }
    Ok(format!("{flag}={label}"))
}

fn login_arg(flag: &str, login: &str) -> AppResult<String> {
    if !is_login(login) {
        return Err(AppError::msg(format!("Not a GitHub user or team: {login}")));
    }
    Ok(format!("{flag}={login}"))
}

// Values ride in `--flag=value` arguments or on stdin, so user text can never be read as a flag.
fn action_calls(repo: &str, number: u64, action: &PrAction) -> AppResult<Vec<GhCall>> {
    require_valid_repo(repo)?;
    let pr = |command: &[&str]| -> Vec<String> {
        let mut args = vec!["pr".to_string()];
        args.extend(command.iter().map(|part| part.to_string()));
        args.extend([number.to_string(), "--repo".into(), repo.into()]);
        args
    };
    let call = |args: Vec<String>| GhCall { args, stdin: None };
    let with_body = |mut args: Vec<String>, body: &str| {
        if body.trim().is_empty() {
            return GhCall { args, stdin: None };
        }
        args.extend(["--body-file".into(), "-".into()]);
        GhCall {
            args,
            stdin: Some(body.to_string()),
        }
    };
    let calls = match action {
        PrAction::Merge {
            method,
            delete_branch,
            ..
        } => {
            let mut args = pr(&["merge"]);
            args.push(
                match method {
                    MergeMethod::Squash => "--squash",
                    MergeMethod::Merge => "--merge",
                    MergeMethod::Rebase => "--rebase",
                }
                .into(),
            );
            if *delete_branch {
                args.push("--delete-branch".into());
            }
            vec![call(args)]
        }
        PrAction::Close => vec![call(pr(&["close"]))],
        PrAction::Reopen => vec![call(pr(&["reopen"]))],
        PrAction::Ready => vec![call(pr(&["ready"]))],
        PrAction::Draft => {
            let mut args = pr(&["ready"]);
            args.push("--undo".into());
            vec![call(args)]
        }
        PrAction::Comment { body } => {
            if body.trim().is_empty() {
                return Err(AppError::msg("The comment is empty"));
            }
            vec![with_body(pr(&["comment"]), body)]
        }
        PrAction::Approve { body } => {
            let mut args = pr(&["review"]);
            args.push("--approve".into());
            vec![with_body(args, body)]
        }
        PrAction::RequestChanges { body } => {
            if body.trim().is_empty() {
                return Err(AppError::msg("Say what should change"));
            }
            let mut args = pr(&["review"]);
            args.push("--request-changes".into());
            vec![with_body(args, body)]
        }
        PrAction::EditReviewers { add, remove } => {
            let mut args = pr(&["edit"]);
            for login in add {
                args.push(login_arg("--add-reviewer", login)?);
            }
            for login in remove {
                args.push(login_arg("--remove-reviewer", login)?);
            }
            if add.is_empty() && remove.is_empty() {
                Vec::new()
            } else {
                vec![call(args)]
            }
        }
        PrAction::EditLabels { add, remove } => {
            let mut args = pr(&["edit"]);
            for label in add {
                args.push(labels_arg("--add-label", label)?);
            }
            for label in remove {
                args.push(labels_arg("--remove-label", label)?);
            }
            if add.is_empty() && remove.is_empty() {
                Vec::new()
            } else {
                vec![call(args)]
            }
        }
        PrAction::UpdateBranch => vec![call(pr(&["update-branch"]))],
        PrAction::Checkout => vec![call(pr(&["checkout"]))],
        PrAction::RerunFailed { run_ids } => {
            let mut ids = run_ids.clone();
            ids.sort_unstable();
            ids.dedup();
            ids.into_iter()
                .map(|id| {
                    call(vec![
                        "run".into(),
                        "rerun".into(),
                        id.to_string(),
                        "--failed".into(),
                        "--repo".into(),
                        repo.into(),
                    ])
                })
                .collect()
        }
        PrAction::Review {
            commit_id,
            body,
            comments,
        } => vec![review_call(repo, number, commit_id, body, comments)?],
    };
    Ok(calls)
}

fn review_call(
    repo: &str,
    number: u64,
    commit_id: &str,
    body: &str,
    comments: &[ReviewComment],
) -> AppResult<GhCall> {
    if !is_revision(commit_id) {
        return Err(AppError::msg(format!("Not a commit: {commit_id}")));
    }
    if comments.is_empty() && body.trim().is_empty() {
        return Err(AppError::msg("The review has no comments"));
    }
    let mut lines = Vec::with_capacity(comments.len());
    for comment in comments {
        if comment.line == 0 || comment.start_line == 0 || comment.start_line > comment.line {
            return Err(AppError::msg(format!("Bad line range in {}", comment.path)));
        }
        let mut entry = serde_json::json!({
            "path": comment.path,
            "side": comment.side,
            "line": comment.line,
            "body": comment.body,
        });
        // GitHub refuses a `start_line` equal to `line`.
        if comment.start_line < comment.line {
            entry["start_line"] = comment.start_line.into();
            entry["start_side"] = serde_json::to_value(comment.side)?;
        }
        lines.push(entry);
    }
    let mut payload = serde_json::json!({
        "commit_id": commit_id,
        "event": "COMMENT",
        "comments": lines,
    });
    if !body.trim().is_empty() {
        payload["body"] = body.into();
    }
    Ok(GhCall {
        args: strings(&[
            "api",
            "--method",
            "POST",
            &format!("repos/{repo}/pulls/{number}/reviews"),
            "--input",
            "-",
        ]),
        stdin: Some(payload.to_string()),
    })
}

async fn gh_in(
    dir: &Path,
    args: &[String],
    stdin: Option<&str>,
    limit: Duration,
) -> AppResult<String> {
    let mut command = gh();
    command.args(args).current_dir(dir);
    let result = output(command, stdin, limit).await?;
    if !result.status.success() {
        return Err(failure(&result, "gh failed"));
    }
    Ok(String::from_utf8_lossy(&result.stdout).into_owned())
}

// Reads name the repository, so they run outside any project; a checkout runs in the project's folder.
async fn gh_read(args: &[String]) -> AppResult<String> {
    gh_in(&std::env::temp_dir(), args, None, READ_TIMEOUT).await
}

fn strings(args: &[&str]) -> Vec<String> {
    args.iter().map(|arg| arg.to_string()).collect()
}

#[tauri::command]
pub async fn pr_repos(root: String, probe: State<'_, GitProbe>) -> AppResult<Vec<String>> {
    if !probe.is_ready().await {
        return Ok(Vec::new());
    }
    Ok(github_repos(&root).await)
}

#[tauri::command]
pub async fn pr_list(query: PrQuery) -> AppResult<PrPage> {
    let repos: Vec<String> = query
        .repos
        .iter()
        .filter(|repo| is_repo(repo))
        .cloned()
        .collect();
    if repos.is_empty() {
        return Err(AppError::msg("No project has a GitHub remote"));
    }
    let mut args = strings(&[
        "api",
        "graphql",
        "-f",
        &format!("query={LIST_QUERY}"),
        "-f",
        &format!("q={}", search_query(&query)),
        "-F",
        &format!("first={PAGE_SIZE}"),
    ]);
    if let Some(after) = &query.after {
        args.extend(["-f".into(), format!("after={after}")]);
    }
    let text = gh_read(&args).await?;
    parse_list(&text, &repos)
}

#[tauri::command]
pub async fn pr_view(repo: String, number: u64) -> AppResult<PrDetail> {
    require_valid_repo(&repo)?;
    let (owner, name) = repo.split_once('/').unwrap_or_default();
    let view_args = strings(&[
        "pr",
        "view",
        &number.to_string(),
        "--repo",
        &repo,
        "--json",
        VIEW_FIELDS,
    ]);
    let repo_args = strings(&[
        "api",
        "graphql",
        "-f",
        &format!("query={REPO_QUERY}"),
        "-f",
        &format!("owner={owner}"),
        "-f",
        &format!("name={name}"),
    ]);
    let (view, settings) = tokio::join!(gh_read(&view_args), gh_read(&repo_args));
    parse_detail(&view?, &settings?, &repo)
}

#[tauri::command]
pub async fn pr_files(repo: String, number: u64, base: String, head: String) -> AppResult<PrFiles> {
    require_valid_repo(&repo)?;
    if !is_revision(&base) || !is_revision(&head) {
        return Err(AppError::msg("Not a commit of this pull request"));
    }
    let files_args = strings(&[
        "api",
        &format!("repos/{repo}/pulls/{number}/files?per_page=100"),
        "--paginate",
        "--slurp",
    ]);
    let base_args = strings(&[
        "api",
        &format!("repos/{repo}/compare/{base}...{head}"),
        "--jq",
        ".merge_base_commit.sha",
    ]);
    let (files, merge_base) = tokio::join!(gh_read(&files_args), gh_read(&base_args));
    let merge_base = merge_base?.trim().to_string();
    Ok(PrFiles {
        merge_base: if is_revision(&merge_base) {
            merge_base
        } else {
            base
        },
        files: parse_files(&files?)?,
    })
}

#[tauri::command]
pub async fn pr_file_text(repo: String, rev: String, path: String) -> AppResult<Option<String>> {
    let endpoint = contents_endpoint(&repo, &rev, &path)?;
    let mut command = gh();
    command
        .args(["api", "-H", "Accept: application/vnd.github.raw", &endpoint])
        .current_dir(std::env::temp_dir());
    let result = output(command, None, READ_TIMEOUT).await?;
    if !result.status.success() {
        if String::from_utf8_lossy(&result.stderr).contains("HTTP 404") {
            return Ok(None);
        }
        return Err(failure(&result, "gh could not read the file"));
    }
    if result.stdout.len() as u64 > MAX_FILE_BYTES {
        return Err(AppError::msg("This file is too large to show"));
    }
    if result.stdout.contains(&0) {
        return Err(AppError::msg("Binary file"));
    }
    Ok(Some(String::from_utf8_lossy(&result.stdout).into_owned()))
}

#[tauri::command]
pub async fn pr_states(refs: Vec<PrRef>) -> AppResult<Vec<PrBrief>> {
    let refs: Vec<PrRef> = refs.into_iter().filter(|pr| is_repo(&pr.repo)).collect();
    let mut briefs = Vec::new();
    for batch in refs.chunks(STATES_BATCH) {
        let mut command = gh();
        command
            .args([
                "api",
                "graphql",
                "-f",
                &format!("query={}", states_query(batch)),
            ])
            .current_dir(std::env::temp_dir());
        let result = output(command, None, READ_TIMEOUT).await?;
        // A deleted pull request fails the call but the others still come back under `data`.
        let text = String::from_utf8_lossy(&result.stdout);
        match parse_states(&text, batch) {
            Ok(found) => briefs.extend(found),
            Err(_) if !result.status.success() => {
                return Err(failure(&result, "gh could not read the pull requests"));
            }
            Err(error) => return Err(error),
        }
    }
    Ok(briefs)
}

#[tauri::command]
pub async fn pr_labels(repo: String) -> AppResult<Vec<Label>> {
    require_valid_repo(&repo)?;
    let text = gh_read(&strings(&[
        "label",
        "list",
        "--repo",
        &repo,
        "--limit",
        "500",
        "--json",
        "name,color",
    ]))
    .await?;
    Ok(serde_json::from_str(&text)?)
}

#[tauri::command]
pub async fn pr_reviewer_candidates(repo: String) -> AppResult<Vec<String>> {
    require_valid_repo(&repo)?;
    let text = gh_read(&strings(&[
        "api",
        &format!("repos/{repo}/assignees?per_page=100"),
    ]))
    .await?;
    let logins: Vec<Login> = serde_json::from_str(&text)?;
    Ok(logins.into_iter().map(|login| login.login).collect())
}

// GitHub writes the message of a squash or merge commit itself, from the commits; a rebase keeps each commit's own.
fn merge_body_call(repo: &str, number: u64, method: MergeMethod) -> Option<GhCall> {
    let merge_type = match method {
        MergeMethod::Squash => "SQUASH",
        MergeMethod::Merge => "MERGE",
        MergeMethod::Rebase => return None,
    };
    let (owner, name) = repo.split_once('/')?;
    let query = "query($owner:String!,$name:String!,$number:Int!,$type:PullRequestMergeMethod!){repository(owner:$owner,name:$name){pullRequest(number:$number){viewerMergeBodyText(mergeType:$type)}}}";
    Some(GhCall {
        args: strings(&[
            "api",
            "graphql",
            "-f",
            &format!("query={query}"),
            "-f",
            &format!("owner={owner}"),
            "-f",
            &format!("name={name}"),
            "-F",
            &format!("number={number}"),
            "-f",
            &format!("type={merge_type}"),
        ]),
        stdin: None,
    })
}

// Null when GitHub's own message credits no agent, so it stays GitHub's.
fn merge_body_without_credits(reply: &str) -> AppResult<Option<String>> {
    let reply: Value = serde_json::from_str(reply)?;
    let body = reply["data"]["repository"]["pullRequest"]["viewerMergeBodyText"]
        .as_str()
        .ok_or_else(|| AppError::msg("GitHub gave no merge message"))?;
    let clean = credits::without_agent_credits(body);
    Ok((clean != body).then_some(clean))
}

fn with_merge_body(mut calls: Vec<GhCall>, body: String) -> Vec<GhCall> {
    if let Some(merge) = calls.first_mut() {
        merge.args.extend(["--body-file".into(), "-".into()]);
        merge.stdin = Some(body);
    }
    calls
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrActionDone {
    // The merge went through with GitHub's own message, which could not be read, so it may credit an agent.
    credits_unread: bool,
}

#[tauri::command]
pub async fn pr_action(
    repo: String,
    number: u64,
    action: PrAction,
    root: Option<String>,
) -> AppResult<PrActionDone> {
    let mut calls = action_calls(&repo, number, &action)?;
    let dir = match (&action, &root) {
        (PrAction::Checkout, Some(root)) => Path::new(root).to_path_buf(),
        (PrAction::Checkout, None) => {
            return Err(AppError::msg("Open the project of this pull request first"));
        }
        _ => std::env::temp_dir(),
    };
    let mut credits_unread = false;
    if let PrAction::Merge {
        method,
        leave_out_credits: true,
        ..
    } = action
        && let Some(read) = merge_body_call(&repo, number, method)
    {
        let body = match gh_read(&read.args).await {
            Ok(reply) => merge_body_without_credits(&reply),
            Err(error) => Err(error),
        };
        match body {
            Ok(Some(body)) => calls = with_merge_body(calls, body),
            Ok(None) => {}
            Err(_) => credits_unread = true,
        }
    }
    for call in calls {
        gh_in(&dir, &call.args, call.stdin.as_deref(), ACTION_TIMEOUT).await?;
    }
    Ok(PrActionDone { credits_unread })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_the_newest_run_of_each_check() {
        let rollup: Vec<Value> = serde_json::from_str(
            r#"[
            {"__typename":"CheckRun","name":"conventional","workflowName":"PR title","status":"COMPLETED","conclusion":"FAILURE","startedAt":"2026-12-14T08:34:08Z","detailsUrl":""},
            {"__typename":"CheckRun","name":"js","workflowName":"CI","status":"COMPLETED","conclusion":"SUCCESS","startedAt":"2026-12-14T08:34:09Z","detailsUrl":""},
            {"__typename":"CheckRun","name":"conventional","workflowName":"PR title","status":"COMPLETED","conclusion":"SUCCESS","startedAt":"2026-12-14T08:36:00Z","detailsUrl":""}
        ]"#,
        )
        .unwrap();
        let checks = latest_checks(&rollup);
        assert_eq!(checks.len(), 2);
        assert_eq!(checks[0].name, "conventional");
        assert_eq!(checks[0].state, CheckState::Passed);
    }

    // `gh pr view 3 --repo Bayarjawkhlan/mood-code --json …`, trimmed; reviews and comments from cli/cli#15281.
    const VIEW: &str = r#"{"additions":2629,"author":{"id":"U_kgDOBprNYg","is_bot":false,"login":"Bayarjawkhlan","name":"Bayarjavkhlan"},"baseRefName":"main","baseRefOid":"40eaa7f7b6748f440af2f3c9f6d9ed6753cc7fab","body":"What changed","changedFiles":49,"closedAt":"2026-12-08T08:51:41Z","comments":[{"id":"IC_kwDODKw3uc8AAAABviOxSw","author":{"login":"cli-triage"},"authorAssociation":"NONE","body":"**Recommendation**","createdAt":"2026-12-08T08:51:10Z","includesCreatedEdit":false,"isMinimized":false,"minimizedReason":"","reactionGroups":[],"url":"https://github.com/cli/cli/pull/15281#issuecomment-7484977483","viewerDidAuthor":false}],"commits":[{"authoredDate":"2026-12-08T08:50:27Z","authors":[{"email":"b@example.com","id":"U_kgDOBprNYg","login":"Bayarjawkhlan","name":"Bayarjawkhlan"}],"committedDate":"2026-12-08T08:50:27Z","messageBody":"body","messageHeadline":"feat(native): translate the phone app","oid":"f03ba22210822935c9de2783a630574074c5b764"}],"createdAt":"2026-12-08T08:50:47Z","deletions":335,"headRefName":"feat/native-i18n-motion","headRefOid":"f03ba22210822935c9de2783a630574074c5b764","isDraft":false,"labels":[{"id":"LA_1","name":"dependencies","description":"","color":"0366d6"}],"latestReviews":[{"id":"","author":{"login":"copilot-pull-request-reviewer"},"authorAssociation":"CONTRIBUTOR","body":"Looks fine","submittedAt":"2026-12-08T08:51:05Z","includesCreatedEdit":false,"reactionGroups":[],"state":"COMMENTED","commit":{"oid":"daf6"}},{"id":"","author":{"login":"tidy-dev"},"authorAssociation":"MEMBER","body":"","submittedAt":"2026-12-08T08:51:06Z","includesCreatedEdit":false,"reactionGroups":[],"state":"APPROVED","commit":{"oid":"daf6"}}],"mergedAt":"2026-12-08T08:51:41Z","mergedBy":{"id":"U_kgDOBprNYg","is_bot":false,"login":"Bayarjawkhlan","name":"Bayarjavkhlan"},"number":3,"reviewDecision":"REVIEW_REQUIRED","reviewRequests":[{"__typename":"User","login":"tidy-dev"},{"__typename":"Team","name":"Core","slug":"cli/core"}],"reviews":[{"id":"PRR_kwDODKw3uc8AAAABcuan-g","author":{"login":"copilot-pull-request-reviewer"},"authorAssociation":"CONTRIBUTOR","body":"Looks fine","submittedAt":"2026-12-08T08:51:05Z","includesCreatedEdit":false,"reactionGroups":[],"state":"COMMENTED","commit":{"oid":"daf6"}},{"id":"PRR_2","author":{"login":"me"},"authorAssociation":"MEMBER","body":"","submittedAt":null,"includesCreatedEdit":false,"reactionGroups":[],"state":"PENDING","commit":{"oid":"daf6"}}],"state":"MERGED","statusCheckRollup":[{"__typename":"CheckRun","completedAt":"2026-12-08T08:51:03Z","conclusion":"SUCCESS","detailsUrl":"https://github.com/Bayarjawkhlan/mood-code/actions/runs/48023475843/job/147330140725","name":"changes","startedAt":"2026-12-08T08:50:53Z","status":"COMPLETED","workflowName":"CI"},{"__typename":"CheckRun","completedAt":"0001-01-01T00:00:00Z","conclusion":"","detailsUrl":"https://github.com/Bayarjawkhlan/mood-code/actions/runs/48023476071/job/147330141712","name":"Analyze (rust)","startedAt":"2026-12-08T08:50:53Z","status":"IN_PROGRESS","workflowName":"CodeQL"},{"__typename":"CheckRun","completedAt":"2026-12-08T08:52:22Z","conclusion":"FAILURE","detailsUrl":"https://github.com/Bayarjawkhlan/mood-code/actions/runs/48023475843/job/147330256851","name":"js","startedAt":"2026-12-08T08:51:05Z","status":"COMPLETED","workflowName":"CI"},{"__typename":"StatusContext","context":"vercel","state":"SUCCESS","targetUrl":"https://vercel.com/x","startedAt":"2026-12-08T08:51:05Z"}],"title":"feat(native): translate the phone app with Lingui","updatedAt":"2026-12-08T08:51:41Z","url":"https://github.com/Bayarjawkhlan/mood-code/pull/3"}"#;
    // `gh api graphql` with REPO_QUERY for Bayarjawkhlan/mood-code.
    const REPO: &str = r#"{"data":{"viewer":{"login":"Bayarjawkhlan"},"repository":{"squashMergeAllowed":true,"mergeCommitAllowed":true,"rebaseMergeAllowed":false,"deleteBranchOnMerge":true,"viewerPermission":"ADMIN"}}}"#;

    fn query(view: PrView, state: PrStateFilter) -> PrQuery {
        PrQuery {
            repos: vec!["Bayarjawkhlan/mood-code".into(), "cli/cli".into()],
            search: String::new(),
            sort: PrSort::Updated,
            view,
            state,
            after: None,
        }
    }

    #[test]
    fn search_query_per_view_and_state() {
        assert_eq!(
            search_query(&query(PrView::Mine, PrStateFilter::Open)),
            "repo:Bayarjawkhlan/mood-code repo:cli/cli is:pr author:@me is:open sort:updated-desc"
        );
        assert_eq!(
            search_query(&query(PrView::ReviewRequested, PrStateFilter::Closed)),
            "repo:Bayarjawkhlan/mood-code repo:cli/cli is:pr review-requested:@me is:closed is:unmerged sort:updated-desc"
        );
        assert_eq!(
            search_query(&query(PrView::AllOpen, PrStateFilter::Merged)),
            "repo:Bayarjawkhlan/mood-code repo:cli/cli is:pr is:open sort:updated-desc"
        );
        assert_eq!(
            search_query(&query(PrView::All, PrStateFilter::Merged)),
            "repo:Bayarjawkhlan/mood-code repo:cli/cli is:pr is:merged sort:updated-desc"
        );
        assert_eq!(
            search_query(&query(PrView::All, PrStateFilter::All)),
            "repo:Bayarjawkhlan/mood-code repo:cli/cli is:pr sort:updated-desc"
        );
        let typed = PrQuery {
            search: "label:bug author:octo is:draft repo:x/y -org:z crash".into(),
            sort: PrSort::Comments,
            repos: vec!["o/r".into(), "bad repo".into()],
            ..query(PrView::Closed, PrStateFilter::All)
        };
        assert_eq!(
            search_query(&typed),
            "repo:o/r is:pr is:closed sort:comments-desc label:bug author:octo is:draft crash"
        );
    }

    #[test]
    fn list_from_gh_api_graphql() {
        // A real `gh api graphql` reply with LIST_QUERY, trimmed; the empty node is an issue, the last another repo.
        let text = r#"{"data":{"viewer":{"login":"Bayarjawkhlan"},"search":{"issueCount":3,"pageInfo":{"hasNextPage":true,"endCursor":"Y3Vyc29yOjM="},"nodes":[{"number":3,"title":"feat(native): translate","state":"MERGED","isDraft":false,"url":"https://github.com/Bayarjawkhlan/mood-code/pull/3","createdAt":"2026-12-08T08:50:47Z","updatedAt":"2026-12-08T08:51:41Z","author":{"login":"Bayarjawkhlan"},"headRefName":"feat/native-i18n-motion","baseRefName":"main","reviewDecision":"REVIEW_REQUIRED","comments":{"totalCount":0},"labels":{"nodes":[]},"repository":{"nameWithOwner":"Bayarjawkhlan/mood-code"},"commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"SUCCESS"}}}]}},{},{"number":4,"title":"wip","state":"OPEN","isDraft":true,"url":"https://github.com/Bayarjawkhlan/mood-code/pull/4","createdAt":"2026-12-08T09:00:00Z","updatedAt":"2026-12-08T09:00:00Z","author":null,"headRefName":"wip","baseRefName":"main","reviewDecision":null,"comments":{"totalCount":2},"labels":{"nodes":[{"name":"bug","color":"d73a4a"}]},"repository":{"nameWithOwner":"Bayarjawkhlan/mood-code"},"commits":{"nodes":[{"commit":{"statusCheckRollup":null}}]}},{"number":15281,"title":"chore(deps)","state":"MERGED","isDraft":false,"url":"https://github.com/cli/cli/pull/15281","createdAt":"2026-12-07T14:02:19Z","updatedAt":"2026-12-08T10:33:18Z","author":{"login":"dependabot"},"headRefName":"dependabot/x","baseRefName":"trunk","reviewDecision":"APPROVED","comments":{"totalCount":1},"labels":{"nodes":[]},"repository":{"nameWithOwner":"cli/cli"},"commits":{"nodes":[{"commit":{"statusCheckRollup":{"state":"FAILURE"}}}]}}]}}}"#;
        let page = parse_list(text, &["bayarjawkhlan/mood-code".into()]).unwrap();
        assert_eq!(page.viewer, "Bayarjawkhlan");
        assert_eq!(page.next_cursor.as_deref(), Some("Y3Vyc29yOjM="));
        assert_eq!(page.pull_requests.len(), 2);
        let merged = &page.pull_requests[0];
        assert_eq!(merged.state, PrState::Merged);
        assert_eq!(merged.checks, Some(ChecksState::Passing));
        assert_eq!(merged.review, Some(ReviewDecision::Required));
        assert_eq!(merged.head_ref, "feat/native-i18n-motion");
        let draft = &page.pull_requests[1];
        assert_eq!(draft.state, PrState::Draft);
        assert_eq!(draft.checks, None);
        assert_eq!(draft.review, None);
        assert_eq!(draft.author, None);
        assert_eq!(draft.labels[0].name, "bug");
    }

    #[test]
    fn detail_from_gh_pr_view() {
        let detail = parse_detail(VIEW, REPO, "Bayarjawkhlan/mood-code").unwrap();
        assert_eq!(detail.state, PrState::Merged);
        assert_eq!(detail.changed_files, 49);
        assert_eq!((detail.additions, detail.deletions), (2629, 335));
        assert_eq!(detail.viewer, "Bayarjawkhlan");
        assert_eq!(
            detail.merge,
            MergeOptions {
                squash: true,
                merge: true,
                rebase: false,
                delete_branch: true,
                can_merge: true
            }
        );
        assert_eq!(
            detail.reviewers,
            vec![
                Reviewer {
                    login: "tidy-dev".into(),
                    state: ReviewState::Requested
                },
                Reviewer {
                    login: "cli/core".into(),
                    state: ReviewState::Requested
                },
                Reviewer {
                    login: "copilot-pull-request-reviewer".into(),
                    state: ReviewState::Commented
                },
            ]
        );
        assert_eq!(
            detail.checks,
            vec![
                Check {
                    name: "changes".into(),
                    workflow: Some("CI".into()),
                    state: CheckState::Passed,
                    url: Some("https://github.com/Bayarjawkhlan/mood-code/actions/runs/48023475843/job/147330140725".into()),
                    run_id: Some(48023475843),
                },
                Check {
                    name: "Analyze (rust)".into(),
                    workflow: Some("CodeQL".into()),
                    state: CheckState::Pending,
                    url: Some("https://github.com/Bayarjawkhlan/mood-code/actions/runs/48023476071/job/147330141712".into()),
                    run_id: Some(48023476071),
                },
                Check {
                    name: "js".into(),
                    workflow: Some("CI".into()),
                    state: CheckState::Failed,
                    url: Some("https://github.com/Bayarjawkhlan/mood-code/actions/runs/48023475843/job/147330256851".into()),
                    run_id: Some(48023475843),
                },
                Check {
                    name: "vercel".into(),
                    workflow: None,
                    state: CheckState::Passed,
                    url: Some("https://vercel.com/x".into()),
                    run_id: None,
                },
            ]
        );
        let kinds: Vec<&str> = detail
            .timeline
            .iter()
            .map(|entry| match entry {
                TimelineEntry::Opened { .. } => "opened",
                TimelineEntry::Commit { .. } => "commit",
                TimelineEntry::Comment { .. } => "comment",
                TimelineEntry::Review { .. } => "review",
                TimelineEntry::Merged { .. } => "merged",
                TimelineEntry::Closed { .. } => "closed",
            })
            .collect();
        // The commit predates the PR; the pending review has no time and is left out; merged wins over closed.
        assert_eq!(kinds, ["commit", "opened", "review", "comment", "merged"]);
        assert_eq!(
            detail.timeline[4],
            TimelineEntry::Merged {
                at: "2026-12-08T08:51:41Z".into(),
                author: Some("Bayarjawkhlan".into())
            }
        );
    }

    #[test]
    fn closed_without_merge_and_no_permission() {
        let view = VIEW
            .replace(r#""state":"MERGED""#, r#""state":"CLOSED""#)
            .replace(r#""mergedAt":"2026-12-08T08:51:41Z""#, r#""mergedAt":null"#);
        let repo = REPO.replace("ADMIN", "READ");
        let detail = parse_detail(&view, &repo, "Bayarjawkhlan/mood-code").unwrap();
        assert_eq!(detail.state, PrState::Closed);
        assert!(!detail.merge.can_merge);
        assert!(matches!(
            detail.timeline.last(),
            Some(TimelineEntry::Closed { .. })
        ));
    }

    #[test]
    fn files_from_paginated_rest() {
        let text = r#"[[{"sha":"d0","filename":".oxlintrc.json","status":"modified","additions":17,"deletions":0,"changes":17},{"sha":"d1","filename":"apps/native/babel.config.js","status":"added","additions":9,"deletions":0,"changes":9,"patch":"@@ -0,0 +1 @@\n+x"}],[{"sha":"d2","filename":"new/name.ts","status":"renamed","additions":1,"deletions":1,"changes":2,"previous_filename":"old/name.ts"},{"sha":"d3","filename":"gone.ts","status":"removed","additions":0,"deletions":4,"changes":4}]]"#;
        let files = parse_files(text).unwrap();
        assert_eq!(files.len(), 4);
        assert_eq!(files[1].status, FileStatus::Added);
        assert_eq!(files[1].patch.as_deref(), Some("@@ -0,0 +1 @@\n+x"));
        assert_eq!(files[0].patch, None);
        assert_eq!(files[2].previous_path.as_deref(), Some("old/name.ts"));
        assert_eq!(files[3].status, FileStatus::Removed);
    }

    #[test]
    fn contents_endpoint_encodes_and_refuses() {
        let rev = "f03ba22210822935c9de2783a630574074c5b764";
        assert_eq!(
            contents_endpoint("o/r", rev, "src/a b#?.ts").unwrap(),
            format!("repos/o/r/contents/src/a%20b%23%3F.ts?ref={rev}")
        );
        assert!(contents_endpoint("o/r", "main", "a.ts").is_err());
        assert!(contents_endpoint("o/r", rev, "../a.ts").is_err());
        assert!(contents_endpoint("o/r", rev, "/a.ts").is_err());
        assert!(contents_endpoint("o r/x", rev, "a.ts").is_err());
    }

    #[test]
    fn states_query_and_reply() {
        let refs = vec![
            PrRef {
                repo: "Bayarjawkhlan/mood-code".into(),
                number: 3,
            },
            PrRef {
                repo: "Bayarjawkhlan/mood-code".into(),
                number: 999,
            },
        ];
        assert_eq!(
            states_query(&refs[..1]),
            format!(
                "query {{ p0: repository(owner: \"Bayarjawkhlan\", name: \"mood-code\") {{ pullRequest(number: 3) {{ {BRIEF_FIELDS} }} }} }}"
            )
        );
        // A real reply where #999 does not exist: gh exits 1 but prints the data it has.
        let text = r#"{"data":{"p0":{"pullRequest":{"number":3,"title":"feat(native): translate","state":"MERGED","isDraft":false,"url":"https://github.com/Bayarjawkhlan/mood-code/pull/3","createdAt":"2026-12-08T08:50:47Z","author":{"login":"Bayarjawkhlan"}}},"p1":{"pullRequest":null}},"errors":[{"type":"NOT_FOUND","path":["p1","pullRequest"],"message":"Could not resolve to a PullRequest with the number of 999."}]}"#;
        assert_eq!(
            parse_states(text, &refs).unwrap(),
            vec![PrBrief {
                repo: "Bayarjawkhlan/mood-code".into(),
                number: 3,
                title: "feat(native): translate".into(),
                state: PrState::Merged,
                url: "https://github.com/Bayarjawkhlan/mood-code/pull/3".into(),
                created_at: "2026-12-08T08:50:47Z".into(),
                author: Some("Bayarjawkhlan".into()),
            }]
        );
        assert!(parse_states("gh: Not Found", &refs).is_err());
    }

    fn args(repo: &str, action: PrAction) -> Vec<(String, Option<String>)> {
        action_calls(repo, 3, &action)
            .unwrap()
            .into_iter()
            .map(|call| (call.args.join(" "), call.stdin))
            .collect()
    }

    fn one(action: PrAction) -> String {
        let calls = args("o/r", action);
        assert_eq!(calls.len(), 1);
        calls[0].0.clone()
    }

    #[test]
    fn arguments_for_every_action() {
        assert_eq!(
            one(PrAction::Merge {
                method: MergeMethod::Squash,
                delete_branch: true,
                leave_out_credits: false
            }),
            "pr merge 3 --repo o/r --squash --delete-branch"
        );
        assert_eq!(
            one(PrAction::Merge {
                method: MergeMethod::Rebase,
                delete_branch: false,
                leave_out_credits: false
            }),
            "pr merge 3 --repo o/r --rebase"
        );
        assert_eq!(
            one(PrAction::Merge {
                method: MergeMethod::Merge,
                delete_branch: false,
                leave_out_credits: false
            }),
            "pr merge 3 --repo o/r --merge"
        );
        assert_eq!(one(PrAction::Close), "pr close 3 --repo o/r");
        assert_eq!(one(PrAction::Reopen), "pr reopen 3 --repo o/r");
        assert_eq!(one(PrAction::Ready), "pr ready 3 --repo o/r");
        assert_eq!(one(PrAction::Draft), "pr ready 3 --repo o/r --undo");
        assert_eq!(one(PrAction::UpdateBranch), "pr update-branch 3 --repo o/r");
        assert_eq!(one(PrAction::Checkout), "pr checkout 3 --repo o/r");
        assert_eq!(
            args(
                "o/r",
                PrAction::Comment {
                    body: "--delete-branch".into()
                }
            ),
            vec![(
                "pr comment 3 --repo o/r --body-file -".into(),
                Some("--delete-branch".into())
            )]
        );
        assert_eq!(
            args("o/r", PrAction::Approve { body: " ".into() }),
            vec![("pr review 3 --repo o/r --approve".into(), None)]
        );
        assert_eq!(
            args(
                "o/r",
                PrAction::RequestChanges {
                    body: "Fix it".into()
                }
            ),
            vec![(
                "pr review 3 --repo o/r --request-changes --body-file -".into(),
                Some("Fix it".into())
            )]
        );
        assert_eq!(
            one(PrAction::EditReviewers {
                add: vec!["octo".into(), "org/team".into()],
                remove: vec!["old".into()]
            }),
            "pr edit 3 --repo o/r --add-reviewer=octo --add-reviewer=org/team --remove-reviewer=old"
        );
        assert_eq!(
            one(PrAction::EditLabels {
                add: vec!["good first issue".into()],
                remove: vec!["-x".into()]
            }),
            "pr edit 3 --repo o/r --add-label=good first issue --remove-label=-x"
        );
        assert_eq!(
            args(
                "o/r",
                PrAction::RerunFailed {
                    run_ids: vec![9, 7, 9]
                }
            ),
            vec![
                ("run rerun 7 --failed --repo o/r".into(), None),
                ("run rerun 9 --failed --repo o/r".into(), None)
            ]
        );
        assert!(
            args(
                "o/r",
                PrAction::EditLabels {
                    add: Vec::new(),
                    remove: Vec::new()
                }
            )
            .is_empty()
        );
    }

    #[test]
    fn refuses_bad_input() {
        let refused = |repo: &str, action: PrAction| action_calls(repo, 3, &action).is_err();
        assert!(refused("--repo", PrAction::Close));
        assert!(refused("o/r", PrAction::Comment { body: "  ".into() }));
        assert!(refused("o/r", PrAction::RequestChanges { body: "".into() }));
        assert!(refused(
            "o/r",
            PrAction::EditReviewers {
                add: vec!["-x".into()],
                remove: Vec::new()
            }
        ));
        assert!(refused(
            "o/r",
            PrAction::EditLabels {
                add: vec!["a,b".into()],
                remove: Vec::new()
            }
        ));
    }

    #[test]
    fn a_merge_gets_a_message_only_when_github_s_own_credits_an_agent() {
        let reply = |body: &str| {
            serde_json::json!({ "data": { "repository": { "pullRequest": { "viewerMergeBodyText": body } } } })
                .to_string()
        };
        let credited = "* Add login\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n\n* Fix it";
        let clean = merge_body_without_credits(&reply(credited)).unwrap();
        assert_eq!(clean.as_deref(), Some("* Add login\n\n* Fix it"));
        assert_eq!(
            merge_body_without_credits(&reply("* Add login")).unwrap(),
            None
        );
        assert_eq!(
            merge_body_without_credits(&reply("Generated with Codex.")).unwrap(),
            Some(String::new())
        );
        assert!(merge_body_without_credits(r#"{"data":{"repository":null}}"#).is_err());

        let merge = PrAction::Merge {
            method: MergeMethod::Squash,
            delete_branch: false,
            leave_out_credits: true,
        };
        let calls = with_merge_body(action_calls("o/r", 3, &merge).unwrap(), String::new());
        assert_eq!(
            calls[0].args.join(" "),
            "pr merge 3 --repo o/r --squash --body-file -"
        );
        assert_eq!(calls[0].stdin.as_deref(), Some(""));
        let read = merge_body_call("o/r", 3, MergeMethod::Squash).unwrap();
        assert!(read.args.contains(&"type=SQUASH".to_string()));
        assert!(merge_body_call("o/r", 3, MergeMethod::Rebase).is_none());
    }

    #[test]
    fn actions_arrive_from_the_web_view() {
        let action: PrAction =
            serde_json::from_str(r#"{"type":"merge","method":"squash","deleteBranch":true}"#)
                .unwrap();
        assert_eq!(
            action,
            PrAction::Merge {
                method: MergeMethod::Squash,
                delete_branch: true,
                leave_out_credits: false
            }
        );
        let action: PrAction =
            serde_json::from_str(r#"{"type":"rerunFailed","runIds":[1]}"#).unwrap();
        assert_eq!(action, PrAction::RerunFailed { run_ids: vec![1] });
        let action: PrAction = serde_json::from_str(
            r#"{"type":"review","commitId":"ab","body":"","comments":[{"path":"a.ts","side":"RIGHT","startLine":2,"line":4,"body":"Why?"}]}"#,
        )
        .unwrap();
        assert_eq!(
            action,
            PrAction::Review {
                commit_id: "ab".into(),
                body: String::new(),
                comments: vec![ReviewComment {
                    path: "a.ts".into(),
                    side: DiffSide::Right,
                    start_line: 2,
                    line: 4,
                    body: "Why?".into()
                }]
            }
        );
    }

    fn comment(side: DiffSide, start_line: u32, line: u32) -> ReviewComment {
        ReviewComment {
            path: "src/a.ts".into(),
            side,
            start_line,
            line,
            body: "Rename this".into(),
        }
    }

    #[test]
    fn review_posts_line_comments_as_json_on_stdin() {
        let commit = "a".repeat(40);
        let calls = args(
            "o/r",
            PrAction::Review {
                commit_id: commit.clone(),
                body: String::new(),
                comments: vec![
                    comment(DiffSide::Right, 3, 5),
                    comment(DiffSide::Left, 7, 7),
                ],
            },
        );
        assert_eq!(calls.len(), 1);
        assert_eq!(
            calls[0].0,
            "api --method POST repos/o/r/pulls/3/reviews --input -"
        );
        let sent: Value = serde_json::from_str(calls[0].1.as_deref().unwrap()).unwrap();
        assert_eq!(
            sent,
            serde_json::json!({
                "commit_id": commit,
                "event": "COMMENT",
                "comments": [
                    { "path": "src/a.ts", "side": "RIGHT", "start_line": 3, "start_side": "RIGHT", "line": 5, "body": "Rename this" },
                    { "path": "src/a.ts", "side": "LEFT", "line": 7, "body": "Rename this" }
                ]
            })
        );
    }

    #[test]
    fn review_refuses_bad_input() {
        let review = |commit_id: &str, comments: Vec<ReviewComment>| PrAction::Review {
            commit_id: commit_id.into(),
            body: String::new(),
            comments,
        };
        let commit = "b".repeat(40);
        let refused = |action: PrAction| action_calls("o/r", 3, &action).is_err();
        assert!(refused(review(
            "--input",
            vec![comment(DiffSide::Right, 1, 1)]
        )));
        assert!(refused(review(&commit, Vec::new())));
        assert!(refused(review(
            &commit,
            vec![comment(DiffSide::Right, 4, 2)]
        )));
        assert!(refused(review(
            &commit,
            vec![comment(DiffSide::Right, 0, 0)]
        )));
    }
}
