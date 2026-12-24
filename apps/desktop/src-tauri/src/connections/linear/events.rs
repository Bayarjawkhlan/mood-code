use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::State;

use super::{Page, is_link_to};
use crate::automation::github::cursor::iso;
use crate::automation::github::events::millis;
use crate::connections::{Connections, Service};
use crate::error::{AppError, AppResult};

// What bots react to: a label that was added, and a comment.

// The issue's own changes come newest first. 25 issues with 20 changes stay far below the points one query may cost.
const LABELED: &str =
    "query ($teams: [ID!], $label: String!, $since: DateTimeOrDuration!, $after: String) {
  found: issues(
    filter: {
      team: { id: { in: $teams } }
      labels: { some: { name: { eqIgnoreCase: $label } } }
      updatedAt: { gte: $since }
    }
    first: 25
    after: $after
    orderBy: updatedAt
  ) {
    nodes {
      id identifier title url description creator { name }
      history(first: 20, orderBy: updatedAt) {
        nodes {
          id createdAt updatedAt
          actor { id name isMe app }
          botActor { name }
          addedLabels { name }
        }
        pageInfo { hasNextPage endCursor }
      }
    }
    pageInfo { hasNextPage endCursor }
  }
}";

const CHANGES: &str = "query ($id: String!, $after: String) {
  found: issue(id: $id) {
    history(first: 50, after: $after, orderBy: updatedAt) {
      nodes {
        id createdAt updatedAt
        actor { id name isMe app }
        botActor { name }
        addedLabels { name }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
}";

const POSTED: &str = "query ($id: ID!) {
  comments(filter: { id: { eq: $id } }, first: 1) { nodes { url } }
}";

const COMMENTS: &str = "query ($teams: [ID!], $since: DateTimeOrDuration!, $after: String) {
  found: comments(
    filter: { createdAt: { gte: $since }, issue: { team: { id: { in: $teams } } } }
    first: 50
    after: $after
    orderBy: createdAt
  ) {
    nodes {
      id body createdAt editedAt parentId
      user { id name isMe app }
      botActor { name }
      externalUser { name }
      issue { id identifier title url description creator { name } }
    }
    pageInfo { hasNextPage endCursor }
  }
}";

const COMMENT: &str = "mutation ($input: CommentCreateInput!) {
  commentCreate(input: $input) { success comment { url } }
}";

const PEOPLE: &str = "query ($after: String) {
  users(first: 250, after: $after) {
    nodes { id name isMe app active }
    pageInfo { hasNextPage endCursor }
  }
}";

const PEOPLE_PAGES_MAX: usize = 10;
// Of one list in one look. The rest is read with the next looks.
const PAGES_AT_ONCE: usize = 10;

#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Actor {
    pub id: String,
    pub name: String,
    pub is_me: bool,
    #[serde(default)]
    app: bool,
}

#[derive(Deserialize)]
struct Named {
    #[serde(default)]
    name: Option<String>,
}

#[derive(Deserialize, Clone, Debug, PartialEq)]
pub struct Issue {
    pub id: String,
    #[serde(rename = "identifier")]
    pub key: String,
    pub title: String,
    pub url: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default, deserialize_with = "name_of")]
    #[serde(rename = "creator")]
    pub author: Option<String>,
}

fn name_of<'de, D: serde::Deserializer<'de>>(from: D) -> Result<Option<String>, D::Error> {
    Ok(Option::<Named>::deserialize(from)?.and_then(|named| named.name))
}

#[derive(Clone, Debug, PartialEq)]
pub enum What {
    Labeled,
    Commented {
        id: String,
        // The comment its thread hangs on, which an answer has to name.
        root: String,
        body: String,
        is_edited: bool,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct Event {
    pub key: String,
    pub at: i64,
    // None when Linear does not name a person: an integration, an app, a rule or a deleted account.
    pub by: Option<Actor>,
    pub issue: Issue,
    pub what: What,
}

#[derive(Deserialize)]
struct Found<T> {
    found: Page<T>,
}

#[derive(Deserialize)]
struct RawLabeled {
    #[serde(flatten)]
    issue: Issue,
    history: Page<RawChange>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawChange {
    id: String,
    created_at: String,
    updated_at: String,
    actor: Option<Actor>,
    bot_actor: Option<Named>,
    added_labels: Option<Vec<Named>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawComment {
    id: String,
    body: String,
    created_at: String,
    edited_at: Option<String>,
    parent_id: Option<String>,
    user: Option<Actor>,
    bot_actor: Option<Named>,
    external_user: Option<Named>,
    issue: Option<Issue>,
}

fn person(actor: Option<Actor>, is_automated: bool) -> Option<Actor> {
    actor.filter(|actor| !actor.app && !is_automated)
}

fn labeled(raw: RawLabeled, label: &str) -> Vec<Event> {
    let wanted = label.to_lowercase();
    let RawLabeled { issue, history } = raw;
    if !is_link_to(&issue.url, &issue.key) {
        return Vec::new();
    }
    let has_label = |change: &RawChange| {
        change.added_labels.iter().flatten().any(|added| {
            let name = added.name.as_deref().unwrap_or_default();
            name.to_lowercase() == wanted
        })
    };
    history
        .nodes
        .into_iter()
        .filter(has_label)
        .filter_map(|change| {
            // Linear puts changes that follow each other into one entry, so the label can be newer than the entry.
            let at = millis(&change.created_at)?.max(millis(&change.updated_at)?);
            Some(Event {
                key: format!("l:{}", change.id),
                at,
                by: person(change.actor, change.bot_actor.is_some()),
                issue: issue.clone(),
                what: What::Labeled,
            })
        })
        .collect()
}

fn commented(raw: RawComment) -> Option<Event> {
    let issue = raw
        .issue
        .filter(|issue| is_link_to(&issue.url, &issue.key))?;
    let is_automated = raw.bot_actor.is_some() || raw.external_user.is_some();
    Some(Event {
        key: format!("c:{}", raw.id),
        at: millis(&raw.created_at)?,
        by: person(raw.user, is_automated),
        issue,
        what: What::Commented {
            root: raw.parent_id.unwrap_or_else(|| raw.id.clone()),
            id: raw.id,
            body: raw.body,
            is_edited: raw.edited_at.is_some(),
        },
    })
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    id: String,
    name: String,
    is_me: bool,
}

impl Connections {
    async fn linear_pages<T: serde::de::DeserializeOwned>(
        &self,
        query: &str,
        mut variables: serde_json::Value,
        after: Option<&str>,
    ) -> AppResult<(Vec<T>, Option<String>)> {
        let mut found = Vec::new();
        let mut after = after.map(str::to_string);
        for _ in 0..PAGES_AT_ONCE {
            variables["after"] = json!(after);
            let mut page = self
                .ask_linear::<Found<T>>(query, variables.clone(), false)
                .await?
                .found;
            after = page.next();
            found.append(&mut page.nodes);
            if after.is_none() {
                break;
            }
        }
        Ok((found, after))
    }

    // The changes of an issue that did not fit beside it.
    async fn linear_more_changes(&self, raw: &mut RawLabeled, since: i64) -> AppResult<()> {
        #[derive(Deserialize)]
        struct Of {
            found: Option<Whole>,
        }
        #[derive(Deserialize)]
        struct Whole {
            history: Page<RawChange>,
        }
        while let Some(after) = raw.history.next() {
            let is_enough = raw
                .history
                .nodes
                .last()
                .and_then(|change| millis(&change.updated_at))
                .is_none_or(|at| at < since);
            if is_enough {
                return Ok(());
            }
            let variables = json!({ "id": raw.issue.id, "after": after });
            let more = self.ask_linear::<Of>(CHANGES, variables, false).await?;
            let Some(mut more) = more.found.map(|found| found.history) else {
                return Ok(());
            };
            raw.history.nodes.append(&mut more.nodes);
            raw.history.page_info = more.page_info;
        }
        Ok(())
    }

    // Newest first. The second value is where to go on when there is more than one look reads.
    pub async fn linear_labeled(
        &self,
        teams: &[String],
        label: &str,
        since: i64,
        after: Option<&str>,
    ) -> AppResult<(Vec<Event>, Option<String>)> {
        let variables = json!({ "teams": teams, "label": label, "since": iso(since) });
        let (mut issues, next) = self
            .linear_pages::<RawLabeled>(LABELED, variables, after)
            .await?;
        for issue in &mut issues {
            self.linear_more_changes(issue, since).await?;
        }
        let events = issues
            .into_iter()
            .flat_map(|issue| labeled(issue, label))
            .collect();
        Ok((events, next))
    }

    pub async fn linear_comments(
        &self,
        teams: &[String],
        since: i64,
        after: Option<&str>,
    ) -> AppResult<(Vec<Event>, Option<String>)> {
        let variables = json!({ "teams": teams, "since": iso(since) });
        let (comments, next) = self
            .linear_pages::<RawComment>(COMMENTS, variables, after)
            .await?;
        Ok((comments.into_iter().filter_map(commented).collect(), next))
    }

    // The link of a comment that is there already, from a try whose answer got lost.
    pub async fn linear_posted(&self, id: &str) -> AppResult<Option<String>> {
        #[derive(Deserialize)]
        struct Posted {
            url: String,
        }
        #[derive(Deserialize)]
        struct Nodes {
            nodes: Vec<Posted>,
        }
        #[derive(Deserialize)]
        struct Known {
            comments: Nodes,
        }
        let known = self
            .ask_linear::<Known>(POSTED, json!({ "id": id }), false)
            .await?;
        Ok(known
            .comments
            .nodes
            .into_iter()
            .next()
            .map(|known| known.url))
    }

    // `id` is made before the comment is, so a second try cannot post it twice. Resolves to its link.
    pub async fn linear_comment(
        &self,
        id: &str,
        issue: &str,
        root: Option<&str>,
        body: &str,
    ) -> AppResult<Option<String>> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Answer {
            comment_create: Created,
        }
        #[derive(Deserialize)]
        struct Created {
            success: bool,
            comment: Option<Link>,
        }
        #[derive(Deserialize)]
        struct Link {
            url: String,
        }
        let mut input = json!({ "id": id, "issueId": issue, "body": body });
        if let Some(root) = root {
            input["parentId"] = root.into();
        }
        let answer = self
            .ask_linear::<Answer>(COMMENT, json!({ "input": input }), false)
            .await?;
        if !answer.comment_create.success {
            return Err(AppError::msg(format!(
                "{} did not take the comment.",
                Service::Linear.name()
            )));
        }
        let url = answer.comment_create.comment.map(|comment| comment.url);
        Ok(url.filter(|url| url.starts_with("https://linear.app/")))
    }

    async fn linear_people(&self) -> AppResult<Vec<Person>> {
        #[derive(Deserialize)]
        struct Users {
            users: Page<RawPerson>,
        }
        #[derive(Deserialize)]
        struct RawPerson {
            #[serde(flatten)]
            actor: Actor,
            active: bool,
        }
        let mut people = Vec::new();
        let mut after = None;
        for _ in 0..PEOPLE_PAGES_MAX {
            let mut page = self
                .ask_linear::<Users>(PEOPLE, json!({ "after": after }), false)
                .await?
                .users;
            after = page.next();
            people.extend(
                page.nodes
                    .into_iter()
                    .filter(|person| person.active && !person.actor.app)
                    .map(|RawPerson { actor, .. }| Person {
                        id: actor.id,
                        name: actor.name,
                        is_me: actor.is_me,
                    }),
            );
            if after.is_none() {
                break;
            }
        }
        people.sort_by_cached_key(|person| person.name.to_lowercase());
        Ok(people)
    }
}

#[tauri::command]
pub async fn linear_people(connections: State<'_, Connections>) -> AppResult<Vec<Person>> {
    connections.linear_people().await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn change(extra: serde_json::Value) -> serde_json::Value {
        let mut change = json!({
            "id": "h1", "createdAt": "2026-12-24T10:00:00.000Z", "updatedAt": "2026-12-24T10:01:00.000Z",
            "actor": { "id": "p1", "name": "Ana", "isMe": false, "app": false }, "botActor": null,
            "addedLabels": [{ "name": "Bot:Moss" }],
        });
        for (key, value) in extra.as_object().unwrap() {
            change[key] = value.clone();
        }
        change
    }

    fn events(changes: Vec<serde_json::Value>) -> Vec<Event> {
        let raw = json!({
            "id": "u1", "identifier": "ENG-1", "title": "T", "url": "https://linear.app/acme/issue/ENG-1/t",
            "description": "D", "creator": { "name": "Mallory" }, "history": { "nodes": changes, "pageInfo": { "hasNextPage": false, "endCursor": null } },
        });
        labeled(serde_json::from_value(raw).unwrap(), "bot:moss")
    }

    #[test]
    fn a_label_counts_for_whoever_added_it_and_not_for_the_author() {
        let found = events(vec![
            change(json!({})),
            change(json!({ "addedLabels": [{ "name": "Bug" }] })),
            change(json!({ "addedLabels": null })),
        ]);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].by.as_ref().unwrap().id, "p1");
        assert_eq!(found[0].issue.author.as_deref(), Some("Mallory"));
        assert_eq!(Some(found[0].at), millis("2026-12-24T10:01:00.000Z"));
    }

    #[test]
    fn a_label_nobody_is_named_for_has_no_person() {
        for extra in [
            json!({ "actor": null }),
            json!({ "botActor": { "name": "Triage" } }),
            json!({ "botActor": { "name": null } }),
            json!({ "actor": { "id": "p1", "name": "App", "isMe": false, "app": true } }),
        ] {
            assert_eq!(events(vec![change(extra.clone())])[0].by, None, "{extra}");
        }
    }

    #[test]
    fn a_comment_of_an_integration_has_no_person_and_an_answer_goes_to_its_thread() {
        let comment = |extra: serde_json::Value| {
            let mut raw = json!({
                "id": "c1", "body": "@moss look", "createdAt": "2026-12-24T10:00:00.000Z", "editedAt": null,
                "parentId": null, "user": { "id": "p1", "name": "Ana", "isMe": true, "app": false },
                "botActor": null, "externalUser": null,
                "issue": { "id": "u1", "identifier": "ENG-1", "title": "T",
                    "url": "https://linear.app/acme/issue/ENG-1/t", "description": null, "creator": null },
            });
            for (key, value) in extra.as_object().unwrap() {
                raw[key] = value.clone();
            }
            commented(serde_json::from_value(raw).unwrap())
        };
        let root = |event: Event| match event.what {
            What::Commented { root, .. } => root,
            What::Labeled => panic!(),
        };
        assert_eq!(root(comment(json!({})).unwrap()), "c1");
        assert_eq!(root(comment(json!({ "parentId": "c0" })).unwrap()), "c0");
        for extra in [
            json!({ "externalUser": { "name": "Eve" } }),
            json!({ "botActor": { "name": "Slack" } }),
        ] {
            assert_eq!(comment(extra).unwrap().by, None);
        }
        assert_eq!(comment(json!({ "issue": null })), None);
    }
}
