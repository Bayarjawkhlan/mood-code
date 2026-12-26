use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::agents::Access;
use crate::automation::github::cursor::{RepoCursor, cursor_of};
use crate::automation::github::events::{GithubEvent, same_repo};
use crate::error::{AppError, AppResult};
use crate::workspace::fs::write_atomic;

const FILE_VERSION: u32 = 1;
const ACTIVITY_KEPT: usize = 50;
const REQUESTS_KEPT: usize = 300;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ActivityKind {
    Dropped,
    Received,
    TriggerFired,
    Answered,
    NotAnswered,
    ReplyFailed,
    // Only in `bot-services.json`, so an older version never meets these.
    NobodyNamed,
    AlreadyWorking,
    Edited,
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
    OwnEvent,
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
    #[serde(default)]
    pub title: Option<String>,
    pub prompt: String,
    // Whether the bot's answer is posted back as a comment.
    pub reply: bool,
    pub received_at: i64,
    pub state: RequestState,
    #[serde(default)]
    pub test: Option<TestEvent>,
}

// What a test run of a trigger was filled with.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TestEvent {
    Real,
    Sample,
}

#[derive(Serialize, Deserialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BotChannels {
    pub repos: BTreeMap<String, RepoCursor>,
    pub activity: Vec<Activity>,
}

impl BotChannels {
    pub fn repo(&mut self, repo: &str, now: i64) -> &mut RepoCursor {
        cursor_of(&mut self.repos, repo, now)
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

    // Repositories no longer known lose their cursor, so adding one again starts from then, not from the gap.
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

    // Requests stay queued until the page says it saved what it made of them, so quitting in between loses none.
    pub fn queued(&self) -> Vec<ChannelRequest> {
        self.requests
            .iter()
            .filter(|request| request.state == RequestState::Queued)
            .cloned()
            .collect()
    }

    pub fn delivered(&mut self, ids: &[String]) {
        for request in &mut self.requests {
            if request.state == RequestState::Queued && ids.contains(&request.id) {
                request.state = RequestState::Delivered;
            }
        }
    }

    pub fn unanswered(&self, id: &str) -> Option<&ChannelRequest> {
        self.requests.iter().find(|request| {
            request.id == id
                && matches!(
                    request.state,
                    RequestState::Queued | RequestState::Delivered
                )
        })
    }

    // A request gets one reply. It can end before the page has said it was delivered.
    pub fn claim_reply(&mut self, id: &str, answered: bool) -> AppResult<Option<ChannelRequest>> {
        let request = self
            .requests
            .iter_mut()
            .find(|request| request.id == id)
            .ok_or_else(|| AppError::msg("That request is no longer known"))?;
        if !matches!(
            request.state,
            RequestState::Queued | RequestState::Delivered
        ) {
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
            title: None,
            test: None,
        }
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
    fn a_request_taken_but_not_sent_before_a_quit_is_there_at_the_next_launch() {
        let dir = tempfile::tempdir().unwrap();
        let path = file_path(dir.path());
        let mut file = ChannelFile::default();
        file.push_request(request("r1", RequestState::Queued));
        file.push_request(request("r2", RequestState::Queued));
        assert_eq!(file.queued().len(), 2);
        file.delivered(&["r1".to_string()]);
        file.save(&path).unwrap();
        let mut again = ChannelFile::load(&path);
        let left: Vec<String> = again.queued().into_iter().map(|r| r.id).collect();
        assert_eq!(left, vec!["r2"]);
        again.delivered(&left);
        assert!(again.queued().is_empty());
    }

    #[test]
    fn requests_are_replied_to_once() {
        let mut file = ChannelFile::default();
        file.push_request(request("r1", RequestState::Queued));
        assert!(file.unanswered("r1").is_some());
        assert!(file.claim_reply("r1", true).unwrap().is_some());
        assert!(file.unanswered("r1").is_none());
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
