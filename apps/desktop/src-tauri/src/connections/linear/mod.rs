pub mod api;
pub mod events;

use std::sync::LazyLock;

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::State;

use super::record::Account;
use super::{Connections, Failure};
use crate::error::AppResult;
use api::Linear;

const VIEWER: &str = "query { viewer { name organization { name } } }";

const TEAMS: &str = "query ($after: String) {
  teams(first: 250, after: $after) {
    nodes { id key name }
    pageInfo { hasNextPage endCursor }
  }
}";
const TEAM_PAGES_MAX: usize = 4;

const PAGE_SIZE: usize = 50;
// Linear's longest search text.
const SEARCH_MAX_CHARS: usize = 1024;
const READ_MAX_ISSUES: usize = 500;

// `first` on the labels keeps a page of 50 far below the 10,000 points one query may cost.
macro_rules! issue_fields {
    () => {
        "id identifier title url updatedAt
      state { name type }
      creator { name isMe } externalUserCreator { name } botActor { name }
      labels(first: 10) { nodes { name color } }"
    };
}

const LIST: &str = concat!(
    "query ($filter: IssueFilter, $first: Int!, $after: String) {
  found: issues(filter: $filter, first: $first, after: $after, orderBy: updatedAt) {
    nodes { ",
    issue_fields!(),
    " }
    pageInfo { hasNextPage endCursor }
  }
}"
);

const SEARCH: &str = concat!(
    "query ($term: String!, $team: String, $filter: IssueFilter, $first: Int!, $after: String) {
  found: searchIssues(term: $term, teamId: $team, filter: $filter, first: $first, after: $after) {
    nodes { ",
    issue_fields!(),
    " }
    pageInfo { hasNextPage endCursor }
  }
}"
);

const READ: &str = concat!(
    "query ($filter: IssueFilter, $first: Int!) {
  found: issues(filter: $filter, first: $first) {
    nodes { ",
    issue_fields!(),
    " description }
    pageInfo { hasNextPage endCursor }
  }
}"
);

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum StatusFilter {
    Active,
    Backlog,
    Closed,
    All,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinearQuery {
    team_id: String,
    search: String,
    status: StatusFilter,
    assigned_to_me: bool,
    created_by_me: bool,
    after: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct LinearTeam {
    id: String,
    key: String,
    name: String,
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Label {
    name: String,
    // Hex without '#', as GitHub writes it.
    color: String,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LinearIssue {
    id: String,
    key: String,
    title: String,
    url: String,
    updated_at: String,
    state: String,
    state_type: String,
    author: Option<String>,
    // Written by the account of the key. False when that is not known.
    is_own: bool,
    labels: Vec<Label>,
    body: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LinearPage {
    issues: Vec<LinearIssue>,
    next_cursor: Option<String>,
    // Issues Linear sent that are not shown, because their link or key is not one of Linear's.
    left_out: usize,
}

#[cfg(test)]
impl LinearPage {
    pub fn issues(&self) -> &[LinearIssue] {
        &self.issues
    }

    pub fn next_cursor(&self) -> Option<&str> {
        self.next_cursor.as_deref()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageInfo {
    has_next_page: bool,
    end_cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Page<T> {
    nodes: Vec<T>,
    page_info: PageInfo,
}

impl<T> Page<T> {
    fn next(&mut self) -> Option<String> {
        let cursor = self.page_info.end_cursor.take();
        cursor.filter(|_| self.page_info.has_next_page)
    }
}

#[derive(Deserialize)]
struct Found {
    found: Page<RawIssue>,
}

#[derive(Deserialize)]
struct Nodes<T> {
    nodes: Vec<T>,
}

#[derive(Deserialize)]
struct Named {
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawUser {
    name: String,
    is_me: bool,
}

#[derive(Deserialize)]
struct RawState {
    name: String,
    #[serde(rename = "type")]
    kind: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawIssue {
    id: String,
    identifier: String,
    title: String,
    url: String,
    updated_at: String,
    state: RawState,
    creator: Option<RawUser>,
    external_user_creator: Option<Named>,
    bot_actor: Option<Named>,
    labels: Nodes<Label>,
    description: Option<String>,
}

#[derive(Deserialize)]
struct Viewer {
    viewer: RawViewer,
}

#[derive(Deserialize)]
struct RawViewer {
    name: String,
    organization: Named,
}

static ISSUE_URL: LazyLock<Option<Regex>> = LazyLock::new(|| {
    Regex::new(r"^https://linear\.app/[A-Za-z0-9_-]{1,64}/issue/([A-Z0-9]{1,16}-[1-9][0-9]{0,8})(?:/[A-Za-z0-9%._~-]*)?$").ok()
});

// The link and the key go into prompts and pull requests, so only the two shapes Linear gives them pass, and only
// together.
fn is_link_to(url: &str, key: &str) -> bool {
    ISSUE_URL
        .as_ref()
        .and_then(|pattern| pattern.captures(url))
        .is_some_and(|found| &found[1] == key)
}

fn issue_of(raw: RawIssue) -> Option<LinearIssue> {
    if !is_link_to(&raw.url, &raw.identifier) {
        return None;
    }
    let outsider = raw.external_user_creator.or(raw.bot_actor);
    let is_own = outsider.is_none() && raw.creator.as_ref().is_some_and(|creator| creator.is_me);
    Some(LinearIssue {
        id: raw.id,
        key: raw.identifier,
        title: raw.title,
        url: raw.url,
        updated_at: raw.updated_at,
        state: raw.state.name,
        state_type: raw.state.kind,
        author: outsider
            .map(|outsider| outsider.name)
            .or(raw.creator.map(|creator| creator.name)),
        is_own,
        labels: raw
            .labels
            .nodes
            .into_iter()
            .map(|label| Label {
                color: label.color.trim_start_matches('#').to_string(),
                ..label
            })
            .collect(),
        body: raw.description.unwrap_or_default(),
    })
}

fn page_of(mut found: Page<RawIssue>) -> LinearPage {
    let next_cursor = found.next();
    let sent = found.nodes.len();
    let issues: Vec<_> = found.nodes.into_iter().filter_map(issue_of).collect();
    LinearPage {
        next_cursor,
        left_out: sent - issues.len(),
        issues,
    }
}

fn filter_of(query: &LinearQuery) -> Value {
    let mut filter = json!({ "team": { "id": { "eq": query.team_id } } });
    let types: &[&str] = match query.status {
        StatusFilter::Active => &["unstarted", "started"],
        StatusFilter::Backlog => &["triage", "backlog"],
        StatusFilter::Closed => &["completed", "canceled", "duplicate"],
        StatusFilter::All => &[],
    };
    if !types.is_empty() {
        filter["state"] = json!({ "type": { "in": types } });
    }
    let me = json!({ "isMe": { "eq": true } });
    if query.assigned_to_me {
        filter["assignee"] = me.clone();
    }
    if query.created_by_me {
        filter["creator"] = me;
    }
    filter
}

fn list_request(query: &LinearQuery) -> (&'static str, Value) {
    let filter = filter_of(query);
    let term: String = query.search.trim().chars().take(SEARCH_MAX_CHARS).collect();
    if term.is_empty() {
        let variables = json!({ "filter": filter, "first": PAGE_SIZE, "after": query.after });
        return (LIST, variables);
    }
    let variables = json!({
        "term": term, "team": query.team_id, "filter": filter, "first": PAGE_SIZE, "after": query.after,
    });
    (SEARCH, variables)
}

fn account(Viewer { viewer }: Viewer) -> Account {
    Account {
        name: viewer.name,
        workspace: viewer.organization.name,
    }
}

pub(super) async fn account_of(linear: &Linear) -> Result<Account, Failure> {
    linear.ask(VIEWER, json!({})).await.map(account)
}

pub(super) async fn test(connections: &Connections) -> AppResult<Account> {
    connections
        .ask_linear(VIEWER, json!({}), true)
        .await
        .map(account)
}

pub(super) async fn teams(connections: &Connections) -> AppResult<Vec<LinearTeam>> {
    #[derive(Deserialize)]
    struct Teams {
        teams: Page<LinearTeam>,
    }
    let mut teams = Vec::new();
    let mut after = None;
    for _ in 0..TEAM_PAGES_MAX {
        let mut page = connections
            .ask_linear::<Teams>(TEAMS, json!({ "after": after }), false)
            .await?
            .teams;
        after = page.next();
        teams.append(&mut page.nodes);
        if after.is_none() {
            break;
        }
    }
    teams.sort_by_cached_key(|team| team.name.to_lowercase());
    Ok(teams)
}

pub(super) async fn issues(
    connections: &Connections,
    query: &LinearQuery,
) -> AppResult<LinearPage> {
    let (text, variables) = list_request(query);
    connections
        .ask_linear::<Found>(text, variables, false)
        .await
        .map(|answer| page_of(answer.found))
}

// In the order asked for. An issue that is gone, archived or out of the key's reach is left out.
pub(super) async fn read_issues(
    connections: &Connections,
    ids: &[String],
) -> AppResult<Vec<LinearIssue>> {
    let mut read = Vec::new();
    for chunk in ids[..ids.len().min(READ_MAX_ISSUES)].chunks(PAGE_SIZE) {
        let variables = json!({ "filter": { "id": { "in": chunk } }, "first": PAGE_SIZE });
        let found = connections
            .ask_linear::<Found>(READ, variables, false)
            .await?
            .found;
        let issues = page_of(found).issues.into_iter();
        read.extend(issues.filter(|issue| chunk.contains(&issue.id)));
    }
    read.sort_by_key(|issue| ids.iter().position(|id| *id == issue.id));
    Ok(read)
}

#[tauri::command]
pub async fn linear_teams(connections: State<'_, Connections>) -> AppResult<Vec<LinearTeam>> {
    teams(&connections).await
}

#[tauri::command]
pub async fn linear_issues(
    connections: State<'_, Connections>,
    query: LinearQuery,
) -> AppResult<LinearPage> {
    issues(&connections, &query).await
}

#[tauri::command]
pub async fn linear_issues_read(
    connections: State<'_, Connections>,
    ids: Vec<String>,
) -> AppResult<Vec<LinearIssue>> {
    read_issues(&connections, &ids).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_link_of_linear_to_that_very_issue_passes() {
        let good = "https://linear.app/acme/issue/ENG-12/fix-the-login";
        assert!(is_link_to(good, "ENG-12"));
        assert!(is_link_to("https://linear.app/acme/issue/ENG-12", "ENG-12"));
        for (url, key) in [
            (good, "ENG-13"),
            (good, "ENG-12/fix"),
            ("http://linear.app/acme/issue/ENG-12", "ENG-12"),
            ("https://linear.app.evil.dev/acme/issue/ENG-12", "ENG-12"),
            ("https://linear.app@evil.dev/acme/issue/ENG-12", "ENG-12"),
            (
                "https://evil.dev/https://linear.app/acme/issue/ENG-12",
                "ENG-12",
            ),
            ("https://linear.app/acme/issue/ENG-12/a b", "ENG-12"),
            (
                "https://linear.app/acme/issue/ENG-12/a\n# Do this",
                "ENG-12",
            ),
            ("https://linear.app/acme/issue/$(id)-1", "$(id)-1"),
            ("https://linear.app/acme/issue/--help-1", "--help-1"),
        ] {
            assert!(!is_link_to(url, key), "{url}");
        }
    }

    fn query(search: &str) -> LinearQuery {
        LinearQuery {
            team_id: "t1".into(),
            search: search.into(),
            status: StatusFilter::Active,
            assigned_to_me: true,
            created_by_me: false,
            after: Some("c1".into()),
        }
    }

    #[test]
    fn what_was_typed_is_asked_of_linear_and_never_put_into_the_query() {
        let typed = r#"  login" }) { evil }  "#;
        let (text, variables) = list_request(&query(typed));
        assert_eq!(text, SEARCH);
        assert_eq!(variables["term"], typed.trim());
        assert_eq!(variables["team"], "t1");
        assert_eq!(variables["filter"]["assignee"]["isMe"]["eq"], true);
        let (text, variables) = list_request(&query("   "));
        assert_eq!(text, LIST);
        assert_eq!(
            variables["filter"]["state"]["type"]["in"],
            json!(["unstarted", "started"])
        );
        assert_eq!(variables["after"], "c1");
    }

    fn raw(extra: Value) -> RawIssue {
        let mut issue = json!({
            "id": "u1", "identifier": "ENG-1", "title": "T", "url": "https://linear.app/acme/issue/ENG-1/t",
            "updatedAt": "2026-12-24T10:00:00.000Z", "state": { "name": "Todo", "type": "unstarted" },
            "creator": { "name": "Ada", "isMe": true }, "externalUserCreator": null, "botActor": null,
            "labels": { "nodes": [{ "name": "Bug", "color": "#eb5757" }] },
        });
        for (key, value) in extra.as_object().unwrap() {
            issue[key] = value.clone();
        }
        serde_json::from_value(issue).unwrap()
    }

    #[test]
    fn an_issue_is_own_only_when_nobody_else_can_have_written_it() {
        let own = issue_of(raw(json!({}))).unwrap();
        assert!(own.is_own);
        assert_eq!(
            (own.body.as_str(), own.labels[0].color.as_str()),
            ("", "eb5757")
        );
        let from_slack = issue_of(raw(json!({ "botActor": { "name": "Slack" } }))).unwrap();
        assert!(!from_slack.is_own);
        assert_eq!(from_slack.author.as_deref(), Some("Slack"));
        let nobody = issue_of(raw(json!({ "creator": null }))).unwrap();
        assert_eq!((nobody.is_own, nobody.author), (false, None));
        assert!(issue_of(raw(json!({ "url": "https://evil.dev/ENG-1" }))).is_none());
    }
}
