pub mod api;
pub mod socket;

use std::sync::LazyLock;

use mood_protocol::handshake::Zeroizing;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use super::record::Account;
use super::{Connections, Failure, SLACK_APP, SLACK_BOT, SLACK_SLOTS, Service, Slot};
use crate::error::AppResult;
use api::{Said, Slack};

const CHANNEL_PAGES_MAX: usize = 10;
const PEOPLE_PAGES_MAX: usize = 25;
const PAGE_SIZE: &str = "200";
const THREAD_PAGES_MAX: usize = 5;

// What the manifest in `src/features/connections/slack-manifest.ts` asks for.
const SCOPES: [&str; 8] = [
    "app_mentions:read",
    "channels:history",
    "channels:read",
    "chat:write",
    "groups:history",
    "groups:read",
    "reactions:write",
    "users:read",
];

static CHANNEL: LazyLock<Option<Regex>> =
    LazyLock::new(|| Regex::new(r"^[CG][A-Z0-9]{2,30}$").ok());
static USER: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"^[UW][A-Z0-9]{2,30}$").ok());
static APP: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"^A[A-Z0-9]{2,30}$").ok());
static STAMP: LazyLock<Option<Regex>> = LazyLock::new(|| Regex::new(r"^\d{10}\.\d{6}$").ok());

fn fits(pattern: &LazyLock<Option<Regex>>, text: &str) -> bool {
    pattern.as_ref().is_some_and(|known| known.is_match(text))
}

pub fn is_channel(id: &str) -> bool {
    fits(&CHANNEL, id)
}

pub fn is_user(id: &str) -> bool {
    fits(&USER, id)
}

fn is_app(id: &str) -> bool {
    fits(&APP, id)
}

pub fn is_stamp(ts: &str) -> bool {
    fits(&STAMP, ts)
}

// Where Slack is. Only a test puts it elsewhere.
#[derive(Clone)]
pub struct Place {
    pub base: String,
    pub is_local: bool,
}

impl Default for Place {
    fn default() -> Self {
        Self {
            base: api::BASE.into(),
            is_local: false,
        }
    }
}

// The app itself, as the workspace knows it.
#[derive(Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Me {
    pub team_id: String,
    pub user_id: String,
    user: String,
    team: String,
    url: String,
    bot_id: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Installed {
    bot: InstalledBot,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct InstalledBot {
    app_id: String,
}

impl Me {
    pub fn link(&self, channel: &str, ts: &str) -> Option<String> {
        let url = reqwest::Url::parse(&self.url).ok()?;
        let host = url.host_str()?;
        let is_slack = url.scheme() == "https" && host.ends_with(".slack.com");
        (is_slack && is_channel(channel) && is_stamp(ts))
            .then(|| format!("https://{host}/archives/{channel}/p{}", ts.replace('.', "")))
    }
}

#[cfg(test)]
impl Me {
    pub fn of(team_id: &str, user_id: &str) -> Self {
        Self {
            team_id: team_id.into(),
            user_id: user_id.into(),
            url: "https://acme.slack.com/".into(),
            ..Self::default()
        }
    }
}

#[derive(Deserialize)]
struct Opened {
    url: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Cursor {
    next_cursor: String,
}

pub struct Listed<T> {
    pub items: Vec<T>,
    // Where the next page begins, when there is one.
    pub next: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, PartialEq)]
pub struct Channel {
    pub id: String,
    pub name: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Member {
    pub id: String,
    pub name: String,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct RawMember {
    id: String,
    team_id: String,
    name: String,
    deleted: bool,
    is_bot: bool,
    is_stranger: bool,
    profile: RawProfile,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct RawProfile {
    display_name: String,
    real_name: String,
}

impl RawMember {
    fn shown(&self) -> String {
        [
            &self.profile.display_name,
            &self.profile.real_name,
            &self.name,
        ]
        .into_iter()
        .find(|name| !name.trim().is_empty())
        .cloned()
        .unwrap_or_else(|| self.id.clone())
    }

    fn is_person_of(&self, team: &str) -> bool {
        !self.deleted
            && !self.is_bot
            && !self.is_stranger
            && self.team_id == team
            && self.id != "USLACKBOT"
            && is_user(&self.id)
    }
}

fn account(said: Said<Me>) -> Result<Account, Failure> {
    if let Some(scopes) = &said.scopes {
        let missing: Vec<&str> = SCOPES
            .into_iter()
            .filter(|scope| !scopes.iter().any(|has| has == scope))
            .collect();
        if !missing.is_empty() {
            return Err(Failure::Other(format!(
                "The Slack app lacks a permission: {}. Paste the manifest in its settings under App Manifest, save it, and press Reinstall to Workspace under Install App.",
                missing.join(", ")
            )));
        }
    }
    Ok(Account {
        name: said.data.user,
        workspace: said.data.team,
    })
}

pub(super) async fn account_of(
    place: &Place,
    keys: &[(&'static Slot, Zeroizing<String>)],
) -> Result<Account, Failure> {
    let bot = Slack::new(place.base.clone(), keys[SLACK_BOT].1.clone())?;
    let said = bot.call::<Me>("auth.test", &[]).await?;
    let bot_id = said.data.bot_id.clone();
    let account = account(said)?;
    // An app-level token carries the id of its app: `xapp-1-A…-…`.
    let of_token = keys[SLACK_APP].1.split('-').nth(2).unwrap_or_default();
    if is_app(of_token)
        && let Ok(said) = bot
            .call::<Installed>("bots.info", &[("bot", &bot_id)])
            .await
        && is_app(&said.data.bot.app_id)
        && said.data.bot.app_id != of_token
    {
        return Err(Failure::Other(
            "The two tokens are from different Slack apps. Copy both from the settings of the same app.".into(),
        ));
    }
    let app = Slack::new(place.base.clone(), keys[SLACK_APP].1.clone())?;
    app.call::<Opened>("apps.connections.open", &[])
        .await
        .map_err(app_token_problem)?;
    Ok(account)
}

fn app_token_problem(failure: Failure) -> Failure {
    match failure {
        Failure::Other(text) if text.contains("connections:write") => Failure::Other(
            "The app-level token lacks the scope connections:write. Generate a new one with it under Basic Information → App-Level Tokens.".into(),
        ),
        known => known,
    }
}

pub(super) async fn test(connections: &Connections) -> AppResult<Account> {
    let said = connections
        .ask_slack::<Me>(SLACK_BOT, "auth.test", &[], true)
        .await?;
    connections
        .ask_slack::<Opened>(SLACK_APP, "apps.connections.open", &[], true)
        .await?;
    account(said).map_err(|failure| super::told(Service::Slack, failure, super::now_ms()))
}

impl Connections {
    async fn ask_slack<T: serde::de::DeserializeOwned>(
        &self,
        slot: usize,
        method: &str,
        params: &[(&str, &str)],
        is_test: bool,
    ) -> AppResult<Said<T>> {
        self.try_slack(slot, method, params, is_test)
            .await
            .map_err(|failure| super::told(Service::Slack, failure, super::now_ms()))
    }

    async fn try_slack<T: serde::de::DeserializeOwned>(
        &self,
        slot: usize,
        method: &str,
        params: &[(&str, &str)],
        is_test: bool,
    ) -> Result<Said<T>, Failure> {
        let base = self.slack.base.clone();
        self.ask(Service::Slack, &SLACK_SLOTS[slot], is_test, |key| async {
            Slack::new(base, key)?.call(method, params).await
        })
        .await
    }

    async fn slack_page<T: serde::de::DeserializeOwned>(
        &self,
        method: &str,
        list: &str,
        params: &[(&str, &str)],
        cursor: &str,
    ) -> Result<Listed<T>, Failure> {
        let mut asked = params.to_vec();
        asked.push(("limit", PAGE_SIZE));
        if !cursor.is_empty() {
            asked.push(("cursor", cursor));
        }
        let mut page = self
            .try_slack::<Value>(SLACK_BOT, method, &asked, false)
            .await?
            .data;
        let items = page.get_mut(list).map(Value::take).unwrap_or_default();
        let items: Vec<Value> = serde_json::from_value(items).unwrap_or_default();
        Ok(Listed {
            items: items
                .into_iter()
                .filter_map(|item| T::deserialize(item).ok())
                .collect(),
            next: page
                .get("response_metadata")
                .and_then(|next| Cursor::deserialize(next).ok())
                .map(|next| next.next_cursor)
                .filter(|next| !next.is_empty()),
        })
    }

    async fn slack_pages<T: serde::de::DeserializeOwned>(
        &self,
        method: &str,
        list: &str,
        params: &[(&str, &str)],
        pages_max: usize,
    ) -> AppResult<Vec<T>> {
        let mut found = Vec::new();
        let mut cursor = String::new();
        for _ in 0..pages_max {
            let page = self
                .slack_page(method, list, params, &cursor)
                .await
                .map_err(|failure| super::told(Service::Slack, failure, super::now_ms()))?;
            found.extend(page.items);
            match page.next {
                Some(next) => cursor = next,
                None => break,
            }
        }
        Ok(found)
    }

    pub async fn slack_me(&self) -> AppResult<Me> {
        let said = self
            .ask_slack::<Me>(SLACK_BOT, "auth.test", &[], false)
            .await?;
        Ok(said.data)
    }

    pub async fn slack_socket(&self) -> AppResult<socket::Address> {
        let opened = self
            .ask_slack::<Opened>(SLACK_APP, "apps.connections.open", &[], false)
            .await?;
        socket::Address::checked(Zeroizing::new(opened.data.url), self.slack.is_local)
    }

    // The channels the app was added to.
    pub async fn slack_channels(&self) -> AppResult<Vec<Channel>> {
        let params = [
            ("types", "public_channel,private_channel"),
            ("exclude_archived", "true"),
        ];
        let mut channels: Vec<Channel> = self
            .slack_pages(
                "users.conversations",
                "channels",
                &params,
                CHANNEL_PAGES_MAX,
            )
            .await?;
        channels.retain(|channel| is_channel(&channel.id));
        channels.sort_by_cached_key(|channel| channel.name.to_lowercase());
        Ok(channels)
    }

    pub async fn slack_people(&self) -> AppResult<Vec<Member>> {
        let me = self.slack_me().await?;
        let members: Vec<RawMember> = self
            .slack_pages("users.list", "members", &[], PEOPLE_PAGES_MAX)
            .await?;
        let mut people: Vec<Member> = members
            .into_iter()
            .filter(|member| member.is_person_of(&me.team_id))
            .map(|member| Member {
                name: member.shown(),
                id: member.id,
            })
            .collect();
        people.sort_by_cached_key(|person| person.name.to_lowercase());
        Ok(people)
    }

    pub async fn slack_name(&self, user: &str) -> AppResult<String> {
        #[derive(Deserialize)]
        struct Found {
            user: RawMember,
        }
        let found = self
            .ask_slack::<Found>(SLACK_BOT, "users.info", &[("user", user)], false)
            .await?;
        Ok(found.data.user.shown())
    }

    // One page of what was said since a moment: of a channel, newest first, or of a thread, oldest first.
    pub async fn slack_said(
        &self,
        channel: &str,
        thread: Option<&str>,
        oldest: &str,
        cursor: &str,
    ) -> Result<Listed<Value>, Failure> {
        let mut params = vec![("channel", channel), ("oldest", oldest)];
        params.extend(thread.map(|thread| ("ts", thread)));
        let method = match thread {
            Some(_) => "conversations.replies",
            None => "conversations.history",
        };
        self.slack_page(method, "messages", &params, cursor).await
    }

    // Oldest first, beginning with the message the thread hangs on. What a very long one says at its end is left out.
    pub async fn slack_thread(&self, channel: &str, thread: &str) -> AppResult<Vec<Value>> {
        self.slack_pages(
            "conversations.replies",
            "messages",
            &[("channel", channel), ("ts", thread)],
            THREAD_PAGES_MAX,
        )
        .await
    }

    // Shows that somebody works on it. Past what `ask` notes: a limit on this sign may not hold an answer back.
    pub async fn slack_react(&self, channel: &str, ts: &str) -> Result<(), Failure> {
        self.may_ask(Service::Slack, false)?;
        let key = self
            .read_key(&SLACK_SLOTS[SLACK_BOT])
            .await
            .map_err(super::of_mood_code)?
            .ok_or(Failure::Refused)?;
        let params = [("channel", channel), ("timestamp", ts), ("name", "eyes")];
        Slack::new(self.slack.base.clone(), key)?
            .call::<Value>("reactions.add", &params)
            .await
            .map(drop)
    }

    // Resolves to the new message's time stamp, which is its id.
    pub async fn slack_post(
        &self,
        channel: &str,
        thread: &str,
        text: &str,
    ) -> Result<String, Failure> {
        #[derive(Deserialize)]
        struct Posted {
            ts: String,
        }
        if !is_channel(channel) || !is_stamp(thread) {
            return Err(Failure::Other(
                "That Slack thread cannot be answered".into(),
            ));
        }
        let params = [
            ("channel", channel),
            ("thread_ts", thread),
            ("text", text),
            ("unfurl_links", "false"),
            ("unfurl_media", "false"),
        ];
        let posted = self
            .try_slack::<Posted>(SLACK_BOT, "chat.postMessage", &params, false)
            .await?;
        Ok(posted.data.ts)
    }
}

#[tauri::command]
pub async fn slack_channels(connections: State<'_, Connections>) -> AppResult<Vec<Channel>> {
    connections.slack_channels().await
}

#[tauri::command]
pub async fn slack_people(connections: State<'_, Connections>) -> AppResult<Vec<Member>> {
    connections.slack_people().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_people_of_the_own_workspace_can_be_picked() {
        let member = |extra: &str| -> RawMember {
            serde_json::from_str(&format!(
                r#"{{"id":"U1A","team_id":"T1","name":"ana"{extra}}}"#
            ))
            .unwrap()
        };
        assert!(member("").is_person_of("T1"));
        assert!(!member("").is_person_of("T2"));
        for extra in [
            r#","is_bot":true"#,
            r#","deleted":true"#,
            r#","is_stranger":true"#,
        ] {
            assert!(!member(extra).is_person_of("T1"), "{extra}");
        }
        assert_eq!(
            member(r#","profile":{"display_name":" ","real_name":"Ana K"}"#).shown(),
            "Ana K"
        );
    }

    #[test]
    fn an_app_without_a_permission_is_told_which_one() {
        let said = |scopes: Option<Vec<String>>| Said {
            data: Me::of("T1", "U1"),
            scopes,
        };
        let all: Vec<String> = SCOPES.map(String::from).to_vec();
        assert!(account(said(Some(all.clone()))).is_ok() && account(said(None)).is_ok());
        let failure = account(said(Some(all[1..].to_vec()))).unwrap_err();
        assert!(matches!(failure, Failure::Other(text) if text.contains("app_mentions:read")));
    }

    #[test]
    fn a_link_only_leads_to_the_workspace() {
        let me = Me::of("T1", "U1");
        assert_eq!(
            me.link("C123", "1712345678.000100").as_deref(),
            Some("https://acme.slack.com/archives/C123/p1712345678000100")
        );
        assert_eq!(me.link("C123/x", "1712345678.000100"), None);
        let elsewhere = Me {
            url: "https://slack.com.evil.dev/".into(),
            ..me
        };
        assert_eq!(elsewhere.link("C123", "1712345678.000100"), None);
    }
}
