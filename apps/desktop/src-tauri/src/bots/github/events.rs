use serde_json::Value;

use super::super::access::{self, Admission, Channel, same_repo};
use super::super::store::Bot;
use super::super::triggers::{GithubEvent, Trigger, TriggerWhen};
use crate::agents::Access;

// Every reply Mood Code posts carries this, so a bot never answers itself or another bot's reply.
pub const MARKER: &str = "<!-- mood-code-bot";

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Endpoint {
    Comments,
    ReviewComments,
    Issues,
    Pulls,
    Events,
    Runs,
}

impl Endpoint {
    pub fn key(self) -> &'static str {
        match self {
            Self::Comments => "comments",
            Self::ReviewComments => "reviewComments",
            Self::Issues => "issues",
            Self::Pulls => "pulls",
            Self::Events => "events",
            Self::Runs => "runs",
        }
    }

    // Lists that take `since` are read oldest first from the cursor; the others are short newest-first lists that
    // only an ETag keeps cheap.
    pub fn uses_since(self) -> bool {
        matches!(self, Self::Comments | Self::ReviewComments | Self::Issues)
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
            Self::Events => format!("repos/{repo}/issues/events?per_page=50"),
            Self::Runs => format!("repos/{repo}/actions/runs?status=failure&per_page=20"),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Happening {
    // Unique per repository; a happening with a key already seen is never handled twice.
    pub key: String,
    // Unix ms of when it happened, compared with the catch-up floor.
    pub at: i64,
    pub event: GithubEvent,
    pub repo: String,
    pub number: Option<u64>,
    pub is_pr: bool,
    pub author: Option<String>,
    pub url: String,
    pub title: Option<String>,
    pub text: Option<String>,
    pub branch: Option<String>,
    pub label: Option<String>,
    pub reviewer: Option<String>,
    pub sha: Option<String>,
    pub run_id: Option<u64>,
    pub run_name: Option<String>,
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
            url,
            title: None,
            text: None,
            branch: None,
            label: None,
            reviewer: None,
            sha: None,
            run_id: None,
            run_name: None,
        }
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

fn pull(item: &Value, repo: &str) -> Option<Happening> {
    let mut happening = Happening::new(
        format!("po:{}", item["id"].as_u64()?),
        millis(item["created_at"].as_str()?)?,
        GithubEvent::PullRequestOpened,
        repo,
        item["html_url"].as_str()?.to_string(),
    );
    happening.number = item["number"].as_u64();
    happening.is_pr = true;
    happening.author = login(item, "/user/login");
    happening.title = str_at(item, "/title");
    happening.text = str_at(item, "/body").filter(|text| !text.is_empty() && !is_ours(text));
    happening.branch = str_at(item, "/base/ref");
    happening.sha = str_at(item, "/head/sha");
    Some(happening)
}

fn issue_event(item: &Value, repo: &str) -> Option<Happening> {
    let event = match item["event"].as_str()? {
        "labeled" => GithubEvent::IssueLabeled,
        "review_requested" => GithubEvent::ReviewRequested,
        _ => return None,
    };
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
    happening.title = str_at(item, "/issue/title");
    happening.label = str_at(item, "/label/name");
    happening.reviewer = login(item, "/requested_reviewer/login");
    if event == GithubEvent::ReviewRequested && happening.reviewer.is_none() {
        return None;
    }
    Some(happening)
}

fn failed_run(item: &Value, repo: &str) -> Option<Happening> {
    if item["conclusion"].as_str()? != "failure" {
        return None;
    }
    let id = item["id"].as_u64()?;
    let attempt = item["run_attempt"].as_u64().unwrap_or(1);
    let mut happening = Happening::new(
        format!("r:{id}:{attempt}"),
        millis(item["updated_at"].as_str()?)?,
        GithubEvent::CiFailed,
        repo,
        item["html_url"].as_str()?.to_string(),
    );
    happening.author = login(item, "/actor/login");
    happening.branch = str_at(item, "/head_branch");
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
            Endpoint::Runs => failed_run(item, repo).into_iter().collect::<Vec<_>>(),
        })
        .collect()
}

fn same_text(a: Option<&str>, b: Option<&str>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => a.eq_ignore_ascii_case(b),
        _ => false,
    }
}

pub fn trigger_matches(when: &TriggerWhen, happening: &Happening, owner: Option<&str>) -> bool {
    let TriggerWhen::Github {
        event,
        repos,
        branch,
        label,
    } = when
    else {
        return false;
    };
    if *event != happening.event || !repos.iter().any(|repo| same_repo(repo, &happening.repo)) {
        return false;
    }
    match event {
        GithubEvent::CiFailed | GithubEvent::PullRequestOpened => {
            branch.is_none() || same_text(branch.as_deref(), happening.branch.as_deref())
        }
        GithubEvent::IssueLabeled => same_text(label.as_deref(), happening.label.as_deref()),
        GithubEvent::ReviewRequested => same_text(owner, happening.reviewer.as_deref()),
        GithubEvent::IssueOpened | GithubEvent::Mentioned => true,
    }
}

fn live_github_triggers(bot: &Bot) -> impl Iterator<Item = &Trigger> {
    bot.triggers
        .iter()
        .filter(|trigger| trigger.enabled && matches!(trigger.when, TriggerWhen::Github { .. }))
}

fn channel_listens(bot: &Bot, repo: &str) -> bool {
    bot.github.enabled && bot.github.repos.iter().any(|known| same_repo(known, repo))
}

pub fn watched_repos(bot: &Bot) -> Vec<String> {
    if bot.paused {
        return Vec::new();
    }
    let mut repos: Vec<String> = Vec::new();
    let channel = bot.github.repos.iter().filter(|_| bot.github.enabled);
    let triggers = live_github_triggers(bot).flat_map(|trigger| match &trigger.when {
        TriggerWhen::Github { repos, .. } => repos.as_slice(),
        TriggerWhen::Schedule { .. } => &[],
    });
    for repo in channel.chain(triggers) {
        if !repos.iter().any(|known| same_repo(known, repo)) {
            repos.push(repo.clone());
        }
    }
    repos
}

pub fn endpoints(bot: &Bot, repo: &str) -> Vec<Endpoint> {
    let mut wanted: Vec<Endpoint> = Vec::new();
    if channel_listens(bot, repo) {
        wanted.extend([
            Endpoint::Comments,
            Endpoint::ReviewComments,
            Endpoint::Issues,
        ]);
    }
    for trigger in live_github_triggers(bot) {
        let TriggerWhen::Github { event, repos, .. } = &trigger.when else {
            continue;
        };
        if !repos.iter().any(|known| same_repo(known, repo)) {
            continue;
        }
        match event {
            GithubEvent::Mentioned => {
                wanted.extend([
                    Endpoint::Comments,
                    Endpoint::ReviewComments,
                    Endpoint::Issues,
                ]);
            }
            GithubEvent::IssueOpened => wanted.push(Endpoint::Issues),
            GithubEvent::PullRequestOpened => wanted.push(Endpoint::Pulls),
            GithubEvent::IssueLabeled | GithubEvent::ReviewRequested => {
                wanted.push(Endpoint::Events)
            }
            GithubEvent::CiFailed => wanted.push(Endpoint::Runs),
        }
    }
    wanted.sort();
    wanted.dedup();
    wanted
}

#[derive(Clone, Debug, PartialEq)]
pub enum Route {
    Request {
        admission: Admission,
    },
    Fire {
        trigger_id: String,
        admission: Option<Admission>,
        access: Access,
    },
    Dropped,
}

fn admit(bot: &Bot, owner: Option<&str>, author: &str) -> Option<Admission> {
    access::admit(
        &bot.askers,
        bot.access_owner,
        bot.access_others_max,
        owner,
        Channel::Github,
        author,
    )
}

// Where one happening goes. A mention reaches the bot only through Who can ask; other events are information, and
// one caused by someone not on the list runs at most at the bot's access for others.
pub fn route(bot: &Bot, owner: Option<&str>, happening: &Happening) -> Vec<Route> {
    let fires: Vec<&Trigger> = live_github_triggers(bot)
        .filter(|trigger| trigger_matches(&trigger.when, happening, owner))
        .collect();
    let admission = happening
        .author
        .as_deref()
        .and_then(|author| admit(bot, owner, author));
    if happening.event == GithubEvent::Mentioned {
        if happening.author.is_none()
            || (fires.is_empty() && !channel_listens(bot, &happening.repo))
        {
            return Vec::new();
        }
        let Some(admission) = admission else {
            return vec![Route::Dropped];
        };
        if fires.is_empty() {
            return vec![Route::Request { admission }];
        }
        return fires
            .into_iter()
            .map(|trigger| Route::Fire {
                trigger_id: trigger.id.clone(),
                access: access::lower(trigger.access, admission.access()),
                admission: Some(admission.clone()),
            })
            .collect();
    }
    fires
        .into_iter()
        .map(|trigger| {
            let cap = admission
                .as_ref()
                .map_or(bot.access_others_max, Admission::access);
            Route::Fire {
                trigger_id: trigger.id.clone(),
                access: access::lower(trigger.access, cap),
                admission: admission.clone(),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::bots::access::{Asker, GithubChannel};
    use crate::bots::triggers::WorkIn;

    fn fixture(name: &str) -> Value {
        let path = format!("{}/tests/fixtures/bots/{name}", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn trigger(id: &str, event: GithubEvent, branch: Option<&str>, label: Option<&str>) -> Trigger {
        Trigger {
            id: id.into(),
            name: id.into(),
            when: TriggerWhen::Github {
                event,
                repos: vec!["rs/cors".into()],
                branch: branch.map(str::to_string),
                label: label.map(str::to_string),
            },
            prompt: "Look.".into(),
            work_in: WorkIn::Chat,
            access: Access::Auto,
            enabled: true,
            anchor_at: 0,
            created_at: 0,
        }
    }

    fn bot(triggers: Vec<Trigger>) -> Bot {
        Bot {
            id: "b1".into(),
            handle: "moss".into(),
            name: "Moss".into(),
            instance_id: "claude:default".into(),
            model: None,
            home_folder: "/h/moss".into(),
            projects: vec![],
            access_owner: Access::Auto,
            access_others_max: Access::Supervised,
            paused: false,
            created_at: 0,
            triggers,
            askers: vec![Asker {
                login: "ana-k".into(),
                channels: vec![Channel::Github],
                max_access: Access::AutoEdits,
                can_ask_for: "Code changes in cors".into(),
            }],
            github: GithubChannel {
                enabled: true,
                repos: vec!["rs/cors".into()],
            },
            face: None,
            look_around: Default::default(),
            notify: Default::default(),
            starter_triggers: vec![],
        }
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
        assert_eq!(pulls[0].branch.as_deref(), Some("main"));
        assert_eq!(pulls[1].branch.as_deref(), Some("v2"));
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
            Endpoint::Runs,
            "rs/cors",
            "moss",
            &fixture("actions-runs.json"),
        );
        assert_eq!(runs[0].key, "r:48717034825:1");
        assert_eq!(runs[1].key, "r:48640101239:2");
        assert_eq!(runs[0].branch.as_deref(), Some("main"));
        assert_eq!(
            newest_update(&fixture("issues.json")).as_deref(),
            Some("2026-12-12T06:13:00Z")
        );
    }

    #[test]
    fn events_match_their_triggers() {
        let owner = Some("narangerelt");
        let runs = happenings(
            Endpoint::Runs,
            "rs/cors",
            "moss",
            &fixture("actions-runs.json"),
        );
        let on_main = trigger("ci", GithubEvent::CiFailed, Some("main"), None);
        assert!(trigger_matches(&on_main.when, &runs[0], owner));
        assert!(!trigger_matches(&on_main.when, &runs[1], owner));
        let any_branch = trigger("ci", GithubEvent::CiFailed, None, None);
        assert!(trigger_matches(&any_branch.when, &runs[1], owner));
        let events = happenings(
            Endpoint::Events,
            "rs/cors",
            "moss",
            &fixture("issue-events.json"),
        );
        let labeled = trigger("l", GithubEvent::IssueLabeled, None, Some("BOT:moss"));
        let matched: Vec<&str> = events
            .iter()
            .filter(|h| trigger_matches(&labeled.when, h, owner))
            .map(|h| h.key.as_str())
            .collect();
        assert_eq!(matched, vec!["e:38985999901"]);
        let review = trigger("r", GithubEvent::ReviewRequested, None, None);
        let asked: Vec<&str> = events
            .iter()
            .filter(|h| trigger_matches(&review.when, h, owner))
            .map(|h| h.key.as_str())
            .collect();
        assert_eq!(asked, vec!["e:38985999902"]);
        let mut elsewhere = runs[0].clone();
        elsewhere.repo = "rs/other".into();
        assert!(!trigger_matches(&on_main.when, &elsewhere, owner));
    }

    #[test]
    fn an_unknown_author_never_reaches_the_agent() {
        let comments = happenings(
            Endpoint::Comments,
            "rs/cors",
            "moss",
            &fixture("issue-comments.json"),
        );
        let bot = bot(vec![]);
        let owner = Some("narangerelt");
        assert_eq!(
            route(&bot, owner, &comments[0]),
            vec![Route::Request {
                admission: Admission::Asker {
                    access: Access::Supervised,
                    can_ask_for: "Code changes in cors".into()
                }
            }]
        );
        assert_eq!(route(&bot, owner, &comments[1]), vec![Route::Dropped]);
        assert_eq!(route(&bot, owner, &comments[2]), vec![Route::Dropped]);
        assert_eq!(route(&bot, None, &comments[0]), vec![Route::Dropped]);
        let quiet = Bot {
            github: GithubChannel {
                enabled: false,
                repos: vec!["rs/cors".into()],
            },
            ..bot.clone()
        };
        assert!(route(&quiet, owner, &comments[0]).is_empty());
    }

    #[test]
    fn a_mention_trigger_takes_the_mention_at_the_lower_access() {
        let comments = happenings(
            Endpoint::Comments,
            "rs/cors",
            "moss",
            &fixture("issue-comments.json"),
        );
        let bot = bot(vec![trigger("m", GithubEvent::Mentioned, None, None)]);
        let routes = route(&bot, Some("narangerelt"), &comments[0]);
        assert!(matches!(
            routes.as_slice(),
            [Route::Fire { trigger_id, access: Access::Supervised, admission: Some(_) }] if trigger_id == "m"
        ));
        assert_eq!(
            route(&bot, Some("narangerelt"), &comments[1]),
            vec![Route::Dropped]
        );
    }

    #[test]
    fn events_from_people_off_the_list_run_at_others_access() {
        let issues = happenings(Endpoint::Issues, "rs/cors", "moss", &fixture("issues.json"));
        let bot = bot(vec![trigger("o", GithubEvent::IssueOpened, None, None)]);
        let routes = route(&bot, Some("narangerelt"), &issues[0]);
        assert!(matches!(
            routes.as_slice(),
            [Route::Fire {
                access: Access::Supervised,
                admission: None,
                ..
            }]
        ));
        let mut by_owner = issues[0].clone();
        by_owner.author = Some("narangerelt".into());
        assert!(matches!(
            route(&bot, Some("narangerelt"), &by_owner).as_slice(),
            [Route::Fire {
                access: Access::Auto,
                admission: Some(Admission::Owner { .. }),
                ..
            }]
        ));
    }

    #[test]
    fn events_without_an_author_run_at_others_access() {
        let issues = happenings(Endpoint::Issues, "rs/cors", "moss", &fixture("issues.json"));
        let bot = bot(vec![trigger("o", GithubEvent::IssueOpened, None, None)]);
        let mut anonymous = issues[0].clone();
        anonymous.author = None;
        assert!(matches!(
            route(&bot, Some("narangerelt"), &anonymous).as_slice(),
            [Route::Fire {
                access: Access::Supervised,
                admission: None,
                ..
            }]
        ));
    }

    #[test]
    fn a_paused_bot_watches_nothing_and_endpoints_follow_the_triggers() {
        let bot = bot(vec![
            trigger("ci", GithubEvent::CiFailed, Some("main"), None),
            Trigger {
                enabled: false,
                ..trigger("pr", GithubEvent::PullRequestOpened, None, None)
            },
        ]);
        assert_eq!(watched_repos(&bot), vec!["rs/cors"]);
        assert_eq!(
            endpoints(&bot, "RS/cors"),
            vec![
                Endpoint::Comments,
                Endpoint::ReviewComments,
                Endpoint::Issues,
                Endpoint::Runs
            ]
        );
        let paused = Bot {
            paused: true,
            ..bot.clone()
        };
        assert!(watched_repos(&paused).is_empty());
        assert!(endpoints(&bot, "rs/other").is_empty());
    }
}
