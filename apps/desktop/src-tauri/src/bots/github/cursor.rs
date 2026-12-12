use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::super::access::same_repo;
use super::super::triggers::GithubEvent;
use crate::agents::Access;
use crate::error::{AppError, AppResult};
use crate::workspace::fs::write_atomic;

const FILE_VERSION: u32 = 1;
// Spec 0076 AC-10: after sleep the channel catches up from its cursor, at most a day back.
pub const CATCH_UP_MS: i64 = 24 * 60 * 60 * 1000;
const SEEN_KEPT_MS: i64 = 2 * CATCH_UP_MS;
const ACTIVITY_KEPT: usize = 50;
const REQUESTS_KEPT: usize = 300;

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EndpointCursor {
    pub since: Option<String>,
    pub etag: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RepoCursor {
    // When this repository was first read: nothing that happened before it is handled.
    pub started_at: i64,
    pub endpoints: BTreeMap<String, EndpointCursor>,
    // Happening key → when it happened (Unix ms).
    pub seen: BTreeMap<String, i64>,
}

impl RepoCursor {
    pub fn floor(&self, now: i64) -> i64 {
        self.started_at.max(now - CATCH_UP_MS)
    }

    pub fn is_new(&self, key: &str, at: i64, now: i64) -> bool {
        at >= self.floor(now) && !self.seen.contains_key(key)
    }

    pub fn mark(&mut self, key: &str, at: i64) {
        self.seen.insert(key.to_string(), at);
    }

    pub fn prune(&mut self, now: i64) {
        self.seen.retain(|_, at| *at >= now - SEEN_KEPT_MS);
    }

    // `since` never reaches back past the floor, so a long sleep reads only the last day.
    pub fn since(&self, endpoint: &str, now: i64) -> String {
        let floor = self.floor(now);
        let saved = self
            .endpoints
            .get(endpoint)
            .and_then(|cursor| cursor.since.as_deref())
            .and_then(|since| super::events::millis(since).map(|at| (at, since)));
        match saved {
            Some((at, since)) if at >= floor => since.to_string(),
            _ => iso(floor),
        }
    }

    pub fn etag(&self, endpoint: &str) -> Option<&str> {
        self.endpoints.get(endpoint)?.etag.as_deref()
    }

    pub fn advance(&mut self, endpoint: &str, newest: Option<String>, etag: Option<String>) {
        let cursor = self.endpoints.entry(endpoint.to_string()).or_default();
        if newest.is_some() {
            cursor.since = newest;
        }
        cursor.etag = etag;
    }
}

pub fn iso(millis: i64) -> String {
    chrono::DateTime::from_timestamp_millis(millis)
        .unwrap_or_default()
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ActivityKind {
    Dropped,
    Received,
    TriggerFired,
    Answered,
    NotAnswered,
    ReplyFailed,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub at: i64,
    pub kind: ActivityKind,
    pub login: Option<String>,
    pub reference: String,
    pub url: String,
    pub detail: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum AskerRole {
    Owner,
    Asker,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum RequestState {
    Queued,
    Delivered,
    Answered,
    NotAnswered,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChannelRequest {
    pub id: String,
    pub bot_id: String,
    pub trigger_id: Option<String>,
    pub event: GithubEvent,
    pub requester: Option<String>,
    pub asker: Option<AskerRole>,
    pub access: Access,
    pub repo: String,
    pub number: Option<u64>,
    pub url: String,
    // The person's own words, clipped, for the chat; the agent gets `prompt`.
    pub text: Option<String>,
    pub prompt: String,
    // Whether the bot's answer is posted back as a comment.
    pub reply: bool,
    pub received_at: i64,
    pub state: RequestState,
}

#[derive(Serialize, Deserialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BotChannels {
    pub repos: BTreeMap<String, RepoCursor>,
    pub activity: Vec<Activity>,
}

impl BotChannels {
    pub fn repo(&mut self, repo: &str, now: i64) -> &mut RepoCursor {
        let key = self
            .repos
            .keys()
            .find(|known| same_repo(known, repo))
            .cloned()
            .unwrap_or_else(|| repo.to_string());
        self.repos.entry(key).or_insert_with(|| RepoCursor {
            started_at: now,
            ..RepoCursor::default()
        })
    }

    pub fn log(&mut self, entry: Activity) {
        self.activity.insert(0, entry);
        self.activity.truncate(ACTIVITY_KEPT);
    }
}

#[derive(Serialize, Deserialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ChannelFile {
    version: u32,
    pub bots: BTreeMap<String, BotChannels>,
    pub requests: Vec<ChannelRequest>,
}

impl ChannelFile {
    // An unreadable file starts over from now rather than stopping the channel; nothing in it is the user's work.
    pub fn load(path: &Path) -> Self {
        std::fs::read(path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    pub fn save(&mut self, path: &Path) -> AppResult<()> {
        self.version = FILE_VERSION;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        write_atomic(path, &serde_json::to_vec_pretty(self)?)
    }

    pub fn bot(&mut self, bot_id: &str) -> &mut BotChannels {
        self.bots.entry(bot_id.to_string()).or_default()
    }

    // Repositories no longer watched lose their cursor, so watching one again starts from then, not from the gap.
    pub fn keep(&mut self, watched: &BTreeMap<String, Vec<String>>) {
        self.bots.retain(|bot_id, _| watched.contains_key(bot_id));
        for (bot_id, channels) in &mut self.bots {
            let repos = &watched[bot_id];
            channels
                .repos
                .retain(|repo, _| repos.iter().any(|known| same_repo(known, repo)));
        }
        self.requests.retain(|request| {
            watched.contains_key(&request.bot_id) || request.state == RequestState::Queued
        });
    }

    pub fn push_request(&mut self, request: ChannelRequest) {
        self.requests.push(request);
        let excess = self.requests.len().saturating_sub(REQUESTS_KEPT);
        if excess > 0 {
            let mut dropped = 0;
            self.requests.retain(|request| {
                let old = dropped < excess && request.state != RequestState::Queued;
                if old {
                    dropped += 1;
                }
                !old
            });
        }
    }

    pub fn take_queued(&mut self) -> Vec<ChannelRequest> {
        self.requests
            .iter_mut()
            .filter(|request| request.state == RequestState::Queued)
            .map(|request| {
                request.state = RequestState::Delivered;
                request.clone()
            })
            .collect()
    }

    // Only a delivered request that asks for a reply gets one, once.
    pub fn claim_reply(&mut self, id: &str, answered: bool) -> AppResult<Option<ChannelRequest>> {
        let request = self
            .requests
            .iter_mut()
            .find(|request| request.id == id)
            .ok_or_else(|| AppError::msg("That request is no longer known"))?;
        if request.state != RequestState::Delivered {
            return Ok(None);
        }
        request.state = if answered && request.reply {
            RequestState::Answered
        } else {
            RequestState::NotAnswered
        };
        Ok(Some(request.clone()))
    }
}

pub fn file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("bot-channels.json")
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOUR: i64 = 60 * 60 * 1000;

    fn request(id: &str, state: RequestState) -> ChannelRequest {
        ChannelRequest {
            id: id.into(),
            bot_id: "b1".into(),
            trigger_id: None,
            event: GithubEvent::Mentioned,
            requester: Some("ana-k".into()),
            asker: Some(AskerRole::Asker),
            access: Access::Supervised,
            repo: "rs/cors".into(),
            number: Some(201),
            url: "https://github.com/rs/cors/issues/201#issuecomment-1".into(),
            text: Some("@moss look".into()),
            prompt: "prompt".into(),
            reply: true,
            received_at: 1,
            state,
        }
    }

    #[test]
    fn a_new_repository_starts_from_now_and_catch_up_stops_at_a_day() {
        let now = 100 * CATCH_UP_MS;
        let mut channels = BotChannels::default();
        let cursor = channels.repo("rs/cors", now);
        assert_eq!(cursor.since("comments", now), iso(now));
        assert!(!cursor.is_new("c:1", now - 1, now));
        assert!(cursor.is_new("c:1", now, now));
        let later = now + 3 * CATCH_UP_MS;
        assert_eq!(cursor.floor(later), later - CATCH_UP_MS);
        cursor.advance("comments", Some(iso(now + HOUR)), Some("W/\"a\"".into()));
        assert_eq!(cursor.since("comments", later), iso(later - CATCH_UP_MS));
        assert_eq!(cursor.since("comments", now + 2 * HOUR), iso(now + HOUR));
        assert_eq!(cursor.etag("comments"), Some("W/\"a\""));
        cursor.advance("comments", None, Some("W/\"b\"".into()));
        assert_eq!(cursor.since("comments", now + 2 * HOUR), iso(now + HOUR));
        assert_eq!(cursor.etag("comments"), Some("W/\"b\""));
        assert_eq!(channels.repo("RS/Cors", now + 5).started_at, now);
        assert_eq!(channels.repos.len(), 1);
    }

    #[test]
    fn a_happening_is_handled_once_and_old_keys_are_pruned() {
        let now = 10 * CATCH_UP_MS;
        let mut cursor = RepoCursor {
            started_at: now - HOUR,
            ..RepoCursor::default()
        };
        assert!(cursor.is_new("c:1", now - 10, now));
        cursor.mark("c:1", now - 10);
        assert!(!cursor.is_new("c:1", now - 10, now));
        cursor.mark("c:0", now - 3 * CATCH_UP_MS);
        cursor.prune(now);
        assert!(cursor.seen.contains_key("c:1"));
        assert!(!cursor.seen.contains_key("c:0"));
    }

    #[test]
    fn cursors_survive_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = file_path(dir.path());
        let mut file = ChannelFile::default();
        let cursor = file.bot("b1").repo("rs/cors", 5_000);
        cursor.advance(
            "issues",
            Some("2026-12-12T06:13:00Z".into()),
            Some("W/\"e\"".into()),
        );
        cursor.mark("io:5215", 6_000);
        file.bot("b1").log(Activity {
            at: 7_000,
            kind: ActivityKind::Dropped,
            login: Some("tomasz".into()),
            reference: "rs/cors#214".into(),
            url: "https://github.com/rs/cors/pull/214".into(),
            detail: None,
        });
        file.push_request(request("r1", RequestState::Queued));
        file.save(&path).unwrap();
        let mut again = ChannelFile::load(&path);
        assert_eq!(again, file);
        let cursor = again.bot("b1").repo("rs/cors", 99_999);
        assert_eq!(cursor.started_at, 5_000);
        assert_eq!(cursor.etag("issues"), Some("W/\"e\""));
        std::fs::write(&path, "{broken").unwrap();
        assert_eq!(ChannelFile::load(&path), ChannelFile::default());
    }

    #[test]
    fn requests_are_taken_once_and_replied_to_once() {
        let mut file = ChannelFile::default();
        file.push_request(request("r1", RequestState::Queued));
        assert_eq!(file.take_queued().len(), 1);
        assert!(file.take_queued().is_empty());
        assert!(file.claim_reply("r1", true).unwrap().is_some());
        assert_eq!(file.requests[0].state, RequestState::Answered);
        assert!(file.claim_reply("r1", true).unwrap().is_none());
        assert!(file.claim_reply("nope", true).is_err());
        file.push_request(request("r2", RequestState::Delivered));
        file.claim_reply("r2", false).unwrap();
        assert_eq!(file.requests[1].state, RequestState::NotAnswered);
    }

    #[test]
    fn unwatched_repositories_and_deleted_bots_are_forgotten() {
        let mut file = ChannelFile::default();
        file.bot("b1").repo("rs/cors", 1);
        file.bot("b1").repo("rs/other", 1);
        file.bot("gone").repo("rs/cors", 1);
        file.push_request(request("r1", RequestState::Answered));
        let watched = BTreeMap::from([("b1".to_string(), vec!["RS/CORS".to_string()])]);
        file.keep(&watched);
        assert_eq!(file.bots.len(), 1);
        assert_eq!(
            file.bots["b1"].repos.keys().collect::<Vec<_>>(),
            vec!["rs/cors"]
        );
        assert_eq!(file.requests.len(), 1);
        file.keep(&BTreeMap::new());
        assert!(file.requests.is_empty());
    }

    #[test]
    fn the_request_list_is_bounded_but_keeps_what_is_queued() {
        let mut file = ChannelFile::default();
        file.push_request(request("queued", RequestState::Queued));
        for n in 0..REQUESTS_KEPT + 5 {
            file.push_request(request(&format!("r{n}"), RequestState::Answered));
        }
        assert_eq!(file.requests.len(), REQUESTS_KEPT);
        assert_eq!(file.requests[0].id, "queued");
    }
}
