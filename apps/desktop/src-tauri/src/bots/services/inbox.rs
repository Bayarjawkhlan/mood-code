use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::super::github::{Activity, ActivityKind, AskerRole, RequestState};
use crate::agents::Access;
use crate::automation::github::cursor::{CATCH_UP_MS, RepoCursor, iso};
use crate::connections::Service;
use crate::error::AppResult;
use crate::workspace::fs::write_atomic;

pub const FILE: &str = "bot-services.json";
const FILE_VERSION: u32 = 1;
const ACTIVITY_KEPT: usize = 50;
const ENDED_KEPT: usize = 200;
pub const SEEN_KEPT: usize = 2_000;
const READ: &str = "read";

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum What {
    LabelAdded,
    Mentioned,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Place {
    Linear {
        issue: String,
        root: Option<String>,
        // The id of the answer, made before it is posted: a second try cannot post it twice.
        reply: String,
    },
    Slack {
        channel: String,
        thread: String,
    },
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServiceRequest {
    pub source: Service,
    pub id: String,
    pub bot_id: String,
    pub trigger_id: String,
    pub event: What,
    pub requester: Option<String>,
    // The id of the person, which the list is checked against again before each turn.
    pub person_id: String,
    pub asker: AskerRole,
    pub access: Access,
    // One chat of the bot goes on for each of these.
    pub about: String,
    pub reference: String,
    pub url: String,
    pub text: Option<String>,
    pub title: Option<String>,
    pub prompt: String,
    pub reply: bool,
    pub received_at: i64,
    pub state: RequestState,
    pub place: Place,
    // An answer that was claimed and is not known to have arrived.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owed: Option<Owed>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Owed {
    // None when the run brought no answer, which the person hears too.
    pub text: Option<String>,
    // What Mood Code adds about the work, such as the address of the pull request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    pub since: i64,
    pub next_at: i64,
    pub tries: u32,
    // Written down before each try. One the app did not live to see the end of may have worked.
    pub is_going: bool,
}

impl ServiceRequest {
    pub fn is_open(&self) -> bool {
        matches!(self.state, RequestState::Queued | RequestState::Delivered)
    }
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Inbox {
    version: u32,
    cursors: BTreeMap<String, RepoCursor>,
    pub requests: Vec<ServiceRequest>,
    activity: BTreeMap<String, Vec<Activity>>,
}

impl Inbox {
    // Without a readable file everything starts over from now: nothing in it is the user's work, and an old message
    // must not run again.
    pub fn load(path: &Path) -> Self {
        let Ok(bytes) = std::fs::read(path) else {
            return Self::default();
        };
        let raw = serde_json::from_slice::<Value>(&bytes).map(|mut raw| {
            // A newer version can have written a request this one does not know.
            if let Some(requests) = raw.get_mut("requests").and_then(Value::as_array_mut) {
                requests.retain(|request| ServiceRequest::deserialize(request).is_ok());
            }
            raw
        });
        raw.and_then(serde_json::from_value)
            .unwrap_or_else(|error| {
                eprintln!("{FILE} could not be read: {error}");
                let _ = std::fs::rename(path, path.with_extension("broken.json"));
                Self::default()
            })
    }

    pub fn save(&mut self, path: &Path) -> AppResult<()> {
        self.version = FILE_VERSION;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        write_atomic(path, &serde_json::to_vec_pretty(self)?)
    }

    // The first call for a name is the moment it begins: nothing from before is ever handled.
    pub fn cursor(&mut self, name: &str, now: i64) -> &mut RepoCursor {
        self.cursors
            .entry(name.to_string())
            .or_insert_with(|| RepoCursor {
                started_at: now,
                ..RepoCursor::default()
            })
    }

    pub fn keep_cursors(&mut self, keep: impl Fn(&str) -> bool) {
        self.cursors.retain(|name, _| keep(name));
    }

    pub fn has_cursors(&self, keep: impl Fn(&str) -> bool) -> bool {
        self.cursors.keys().any(|name| keep(name))
    }

    pub fn is_new(&self, cursor: &str, key: &str, at: i64, now: i64) -> bool {
        self.cursors
            .get(cursor)
            .is_some_and(|cursor| cursor.is_new(key, at, now))
    }

    pub fn is_seen(&self, cursor: &str, key: &str) -> bool {
        self.cursors
            .get(cursor)
            .is_some_and(|cursor| cursor.seen.contains_key(key))
    }

    pub fn mark(&mut self, cursor: &str, key: &str, at: i64, now: i64) {
        let cursor = self.cursor(cursor, now);
        cursor.mark(key, at);
        cursor.prune(now);
        while cursor.seen.len() > SEEN_KEPT {
            let Some((key, at)) = cursor
                .seen
                .iter()
                .min_by_key(|(_, at)| **at)
                .map(|(key, at)| (key.clone(), *at))
            else {
                return;
            };
            cursor.seen.remove(&key);
            // What is no longer known by its id is then too old to be taken for new.
            cursor.started_at = cursor.started_at.max(at + 1);
        }
    }

    pub fn read_until(&mut self, cursor: &str, at: i64, now: i64) {
        self.cursor(cursor, now).advance(READ, Some(iso(at)), None);
    }

    // Where the next read begins, never more than a day back.
    pub fn read_from(&mut self, cursor: &str, overlap: i64, now: i64) -> i64 {
        let cursor = self.cursor(cursor, now);
        let floor = cursor.floor(now);
        let since = crate::automation::github::events::millis(&cursor.since(READ, now));
        debug_assert!(floor >= now - CATCH_UP_MS);
        since.map_or(floor, |since| (since - overlap).max(floor))
    }

    pub fn log(&mut self, bot_id: &str, entry: Activity) {
        let known = self.activity.entry(bot_id.to_string()).or_default();
        known.insert(0, entry);
        known.truncate(ACTIVITY_KEPT);
    }

    pub fn activity(&self, bot_id: &str) -> Vec<Activity> {
        self.activity.get(bot_id).cloned().unwrap_or_default()
    }

    pub fn keep_bots(&mut self, bots: &[&str]) {
        self.activity.retain(|id, _| bots.contains(&id.as_str()));
        self.requests
            .retain(|request| request.is_open() || bots.contains(&request.bot_id.as_str()));
    }

    pub fn is_working_on(&self, trigger_id: &str, issue: &str) -> bool {
        self.requests.iter().any(|request| {
            request.is_open()
                && request.trigger_id == trigger_id
                && matches!(&request.place, Place::Linear { issue: known, .. } if known == issue)
        })
    }

    pub fn is_own_reply(&self, comment: &str) -> bool {
        self.requests.iter().any(
            |request| matches!(&request.place, Place::Linear { reply, .. } if reply == comment),
        )
    }

    pub fn push(&mut self, request: ServiceRequest) {
        self.requests.push(request);
        let is_over = |known: &ServiceRequest| !known.is_open() && known.owed.is_none();
        let ended = self.requests.iter().filter(|known| is_over(known)).count();
        let mut excess = ended.saturating_sub(ENDED_KEPT);
        self.requests.retain(|known| {
            let is_dropped = excess > 0 && is_over(known);
            excess -= usize::from(is_dropped);
            !is_dropped
        });
    }

    pub fn queued(&self) -> Vec<ServiceRequest> {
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

    // Requests nobody works on any more, for example after the page lost its state. Open ones would keep the same
    // issue from ever starting its trigger again.
    pub fn unknown(&self, known: &[String]) -> Vec<String> {
        self.requests
            .iter()
            .filter(|request| {
                request.state == RequestState::Delivered && !known.contains(&request.id)
            })
            .map(|request| request.id.clone())
            .collect()
    }

    // A request gets one answer: the first one that is claimed here.
    pub fn claim(
        &mut self,
        id: &str,
        text: Option<String>,
        note: Option<String>,
        now: i64,
    ) -> bool {
        let Some(request) = self
            .requests
            .iter_mut()
            .find(|request| request.id == id && request.is_open())
        else {
            return false;
        };
        request.state = if text.is_some() {
            RequestState::Answered
        } else {
            RequestState::NotAnswered
        };
        // What people wrote is not kept longer than it is needed.
        request.prompt.clear();
        request.text = None;
        request.owed = Some(Owed {
            text,
            note,
            since: now,
            next_at: now,
            tries: 0,
            is_going: false,
        });
        true
    }

    // The answers whose next try is due.
    pub fn due(&self, now: i64) -> Vec<String> {
        self.requests
            .iter()
            .filter(|request| {
                let owed = request.owed.as_ref();
                owed.is_some_and(|owed| owed.next_at <= now)
            })
            .map(|request| request.id.clone())
            .collect()
    }

    pub fn owed(&self, id: &str) -> Option<(ServiceRequest, Owed)> {
        let request = self.requests.iter().find(|request| request.id == id)?;
        Some((request.clone(), request.owed.clone()?))
    }

    // `None` once nothing more is to be done about it.
    pub fn set_owed(&mut self, id: &str, owed: Option<Owed>) {
        if let Some(request) = self.requests.iter_mut().find(|request| request.id == id) {
            request.owed = owed;
        }
    }
}

impl ServiceRequest {
    pub fn entry(&self, kind: ActivityKind, detail: Option<String>, at: i64) -> Activity {
        Activity {
            at,
            kind,
            login: self.requester.clone(),
            reference: self.reference.clone(),
            url: self.url.clone(),
            detail,
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn request(id: &str, issue: &str) -> ServiceRequest {
        ServiceRequest {
            source: Service::Linear,
            id: id.into(),
            bot_id: "b1".into(),
            trigger_id: "t1".into(),
            event: What::Mentioned,
            requester: Some("Ana".into()),
            person_id: "p1".into(),
            asker: AskerRole::Asker,
            access: Access::Supervised,
            about: "ENG-1".into(),
            reference: "ENG-1".into(),
            url: "https://linear.app/acme/issue/ENG-1".into(),
            text: Some("@moss look".into()),
            title: None,
            prompt: "prompt".into(),
            reply: true,
            received_at: 1,
            state: RequestState::Queued,
            place: Place::Linear {
                issue: issue.into(),
                root: None,
                reply: format!("reply-{id}"),
            },
            owed: None,
        }
    }

    #[test]
    fn an_answer_can_be_claimed_once_also_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE);
        let mut inbox = Inbox::default();
        inbox.push(request("r1", "i1"));
        inbox.delivered(&["r1".into()]);
        inbox.save(&path).unwrap();
        let mut again = Inbox::load(&path);
        assert_eq!(again, inbox);
        assert!(again.is_working_on("t1", "i1") && !again.is_working_on("t2", "i1"));
        assert!(again.claim("r1", None, None, 5));
        assert!(!again.claim("r1", Some("later".into()), None, 6));
        assert_eq!(
            (again.due(4).len(), again.due(5)),
            (0, vec!["r1".to_string()])
        );
        assert!(!again.is_working_on("t1", "i1"));
        assert_eq!(
            (again.requests[0].prompt.as_str(), &again.requests[0].text),
            ("", &None)
        );
        assert!(again.is_own_reply("reply-r1"));
    }

    #[test]
    fn a_request_of_a_newer_version_costs_no_other() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(FILE);
        let mut inbox = Inbox::default();
        inbox.push(request("r1", "i1"));
        inbox.save(&path).unwrap();
        let mut raw: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        raw["requests"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({ "source": "teams" }));
        std::fs::write(&path, raw.to_string()).unwrap();
        assert_eq!(Inbox::load(&path).requests.len(), 1);
        std::fs::write(&path, "{broken").unwrap();
        assert_eq!(Inbox::load(&path), Inbox::default());
    }

    #[test]
    fn the_known_ids_are_bounded_and_what_was_dropped_is_never_new_again() {
        let now = 100_000_000;
        let mut inbox = Inbox::default();
        inbox.cursor("slack", 1);
        for n in 0..SEEN_KEPT as i64 + 5 {
            inbox.mark("slack", &format!("m{n}"), now - 10_000 + n, now);
        }
        assert_eq!(inbox.cursors["slack"].seen.len(), SEEN_KEPT);
        for n in 0..SEEN_KEPT as i64 + 5 {
            assert!(
                !inbox.is_new("slack", &format!("m{n}"), now - 10_000 + n, now),
                "{n}"
            );
        }
        assert!(inbox.is_new("slack", "later", now, now));
    }

    #[test]
    fn reading_goes_back_a_day_at_most_and_begins_at_the_first_connection() {
        let day = CATCH_UP_MS;
        let now = 10 * day;
        let mut inbox = Inbox::default();
        assert_eq!(inbox.read_from("slack", 60_000, now), now);
        assert!(!inbox.is_new("slack", "m1", now - 1, now));
        inbox.read_until("slack", now + 5_000, now);
        assert_eq!(inbox.read_from("slack", 2_000, now + 9_000), now + 3_000);
        assert_eq!(
            inbox.read_from("slack", 2_000, now + 3 * day),
            now + 2 * day
        );
        assert!(!inbox.is_new("slack", "m1", now + day, now + 3 * day));
    }

    #[test]
    fn requests_the_page_no_longer_knows_are_found() {
        let mut inbox = Inbox::default();
        for id in ["r1", "r2", "r3"] {
            inbox.push(request(id, id));
        }
        inbox.delivered(&["r1".into(), "r2".into()]);
        assert_eq!(inbox.unknown(&["r1".into()]), ["r2"]);
    }

    #[test]
    fn an_answer_that_is_still_owed_is_not_dropped_for_newer_requests() {
        let mut inbox = Inbox::default();
        inbox.push(request("r0", "i0"));
        inbox.claim("r0", Some("text".into()), None, 1);
        for n in 1..ENDED_KEPT + 5 {
            let id = format!("r{n}");
            inbox.push(request(&id, &id));
            inbox.claim(&id, None, None, 1);
            inbox.set_owed(&id, None);
        }
        inbox.push(request("last", "last"));
        assert!(inbox.owed("r0").is_some());
        assert_eq!(inbox.requests.len(), ENDED_KEPT + 2);
    }
}
