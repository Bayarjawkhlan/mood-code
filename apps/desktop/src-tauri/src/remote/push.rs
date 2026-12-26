use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use mood_protocol::push::{PushEvent, PushTarget};
use reqwest::redirect::Policy;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use super::hub::Mark;
use super::{lock, now_millis};
use crate::app::store::{check_not_blocked, read_own_file};
use crate::error::{AppError, AppResult};
use crate::system::keys::write_private;

// Named in `system::keys::KEY_FILES`, so no command that opens a file reads it back.
pub const FILE: &str = "push-tokens";
const VERSION: u32 = 1;
#[cfg(not(test))]
const EXPO: &str = "https://exp.host/--/api/v2/push";
// A test that forgets its own server reaches nothing.
#[cfg(test)]
const EXPO: &str = "http://127.0.0.1:9";
#[cfg(debug_assertions)]
const ADDRESS_ENV: &str = "MOOD_CODE_PUSH_URL";

const HOUR_MS: u64 = 60 * 60 * 1000;
// For everything together, and once more for `needsInput` alone, so other events never use up its room.
const MAX_PER_HOUR: usize = 20;
const ID_LIVES_MS: u64 = 24 * HOUR_MS;
const MAX_IDS: usize = 500;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_ANSWER_BYTES: usize = 64 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Registration {
    device_id: String,
    token: String,
    events: Vec<PushEvent>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    version: u32,
    phones: Vec<Registration>,
}

struct Pointer {
    id: String,
    device_id: String,
    target: PushTarget,
    expires_at: u64,
}

type Subject = (String, PushTarget);

#[derive(Default)]
struct State {
    file: Option<PathBuf>,
    blocked: Option<String>,
    phones: Vec<Registration>,
    pointers: VecDeque<Pointer>,
    // Random too: Expo, Apple and Google see it, and only learn that two notifications replace each other.
    collapse: HashMap<Subject, String>,
    // The newest notification about each subject; an older one that is still waiting stops.
    newest: HashMap<Subject, u64>,
    next: u64,
    sent: HashMap<String, VecDeque<(u64, PushEvent)>>,
}

pub trait Phones: Clone + Send + Sync + 'static {
    // Mobile connections are on and the phone is still paired.
    fn may_push(&self, device_id: &str) -> bool;
    fn mark(&self, device_id: &str) -> Mark;
    fn is_here(&self, device_id: &str, since: Mark) -> bool;
}

struct Pace {
    // Long enough for a phone to come back, and for a second event of the same thread to replace the first.
    gather: Duration,
    retries: [Duration; 3],
    // Expo has a receipt after about 15 minutes.
    receipt: Duration,
}

impl Default for Pace {
    fn default() -> Self {
        Self {
            gather: Duration::from_secs(3),
            retries: [5, 30, 120].map(Duration::from_secs),
            receipt: Duration::from_secs(15 * 60),
        }
    }
}

pub struct Push {
    state: Mutex<State>,
    pace: Pace,
    address: String,
}

impl Default for Push {
    fn default() -> Self {
        Self {
            state: Mutex::default(),
            pace: Pace::default(),
            address: address(),
        }
    }
}

// A release build has one address. A debug build may be sent to a fake on this computer, and nowhere else.
fn address() -> String {
    #[cfg(debug_assertions)]
    if let Ok(given) = std::env::var(ADDRESS_ENV) {
        return if is_loopback(&given) {
            given.trim_end_matches('/').to_owned()
        } else {
            "http://127.0.0.1:9".into()
        };
    }
    EXPO.into()
}

#[cfg(debug_assertions)]
fn is_loopback(address: &str) -> bool {
    reqwest::Url::parse(address).is_ok_and(|url| {
        url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
    })
}

fn text_of(event: PushEvent) -> &'static str {
    match event {
        PushEvent::Finished => "A thread finished",
        PushEvent::Failed => "A thread failed",
        PushEvent::NeedsInput | PushEvent::UsageLimit => "A thread needs you",
    }
}

pub fn is_token(token: &str) -> bool {
    let inner = ["ExponentPushToken[", "ExpoPushToken["]
        .iter()
        .find_map(|start| token.strip_prefix(start))
        .and_then(|rest| rest.strip_suffix(']'));
    inner.is_some_and(|inner| {
        (10..=100).contains(&inner.len())
            && inner
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
    })
}

// Everything the push services get. Nothing of the thread goes in: ADR 0032.
fn message(token: &str, event: PushEvent, id: &str, collapse: &str) -> Value {
    json!({
        "to": token,
        "body": text_of(event),
        "data": { "id": id },
        "sound": "default",
        "priority": "high",
        "ttl": ID_LIVES_MS / 1000,
        "collapseId": collapse,
        "tag": collapse,
    })
}

fn random_id() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

enum Answer {
    // With the ticket's id, which a receipt is asked for later.
    Taken(Option<String>),
    NotRegistered,
    TryAgain,
    Refused,
}

fn error_of(result: &Value) -> Option<&str> {
    (result["status"] == "error").then(|| result["details"]["error"].as_str().unwrap_or("unknown"))
}

fn read_ticket(answer: &Value) -> Answer {
    let ticket = match &answer["data"] {
        Value::Array(tickets) => tickets.first().unwrap_or(&Value::Null),
        ticket => ticket,
    };
    match error_of(ticket) {
        Some("DeviceNotRegistered") => Answer::NotRegistered,
        Some("MessageRateExceeded") => Answer::TryAgain,
        Some(_) => Answer::Refused,
        None if ticket["status"] == "ok" => Answer::Taken(ticket["id"].as_str().map(str::to_owned)),
        None => Answer::Refused,
    }
}

impl Push {
    fn state(&self) -> AppResult<MutexGuard<'_, State>> {
        lock(&self.state)
    }

    // A phone that is no longer paired leaves no token behind, also when its removal could not be saved before.
    pub fn load(&self, data_dir: &Path, paired: &HashSet<String>) {
        let file = data_dir.join(FILE);
        let saved = read_own_file::<Saved>(&file, VERSION);
        let Ok(mut state) = self.state() else {
            return;
        };
        let phones = saved.value.unwrap_or_default().phones;
        let known = phones.len();
        state.phones = phones
            .into_iter()
            .filter(|phone| paired.contains(&phone.device_id) && is_token(&phone.token))
            .collect();
        state.file = Some(file);
        state.blocked = saved.blocked;
        if state.phones.len() != known {
            report(save(&state));
        }
    }

    pub fn register(
        &self,
        device_id: &str,
        token: String,
        mut events: Vec<PushEvent>,
    ) -> AppResult<Vec<PushEvent>> {
        let mut seen = HashSet::new();
        events.retain(|event| seen.insert(*event));
        let mut state = self.state()?;
        let before = state.phones.clone();
        // One phone app has one token: a phone that paired again takes it with it.
        state
            .phones
            .retain(|phone| phone.device_id != device_id && phone.token != token);
        state.phones.push(Registration {
            device_id: device_id.to_owned(),
            token,
            events: events.clone(),
        });
        if state.phones == before {
            return Ok(events);
        }
        if let Err(error) = save(&state) {
            state.phones = before;
            return Err(error);
        }
        Ok(events)
    }

    pub fn registration(&self, device_id: &str) -> Option<Vec<PushEvent>> {
        let state = self.state().ok()?;
        phone_of(&state, device_id).map(|phone| phone.events.clone())
    }

    pub fn forget(&self, device_id: &str) -> AppResult<()> {
        self.forget_where(|phone| phone.device_id == device_id)
    }

    pub fn forget_all(&self) -> AppResult<()> {
        self.forget_where(|_| true)
    }

    // Forgotten in memory first, so nothing more is sent even when the file cannot be written.
    fn forget_where(&self, gone: impl Fn(&Registration) -> bool) -> AppResult<()> {
        let mut state = self.state()?;
        let ids: HashSet<String> = state
            .phones
            .iter()
            .filter(|phone| gone(phone))
            .map(|phone| phone.device_id.clone())
            .collect();
        if ids.is_empty() {
            return Ok(());
        }
        state.phones.retain(|phone| !gone(phone));
        state
            .pointers
            .retain(|pointer| !ids.contains(&pointer.device_id));
        state
            .collapse
            .retain(|(device, _), _| !ids.contains(device));
        state.newest.retain(|(device, _), _| !ids.contains(device));
        state.sent.retain(|device, _| !ids.contains(device));
        save(&state)
    }

    pub fn target(&self, device_id: &str, id: &str) -> Option<PushTarget> {
        let now = now_millis();
        let state = self.state().ok()?;
        state
            .pointers
            .iter()
            .find(|pointer| {
                pointer.id == id && pointer.device_id == device_id && pointer.expires_at > now
            })
            .map(|pointer| pointer.target.clone())
    }

    fn wanting(&self, event: PushEvent) -> Vec<String> {
        self.state().map_or_else(
            |_| Vec::new(),
            |state| {
                state
                    .phones
                    .iter()
                    .filter(|phone| phone.events.contains(&event))
                    .map(|phone| phone.device_id.clone())
                    .collect()
            },
        )
    }

    fn begin(&self, subject: &Subject) -> Option<u64> {
        let mut state = self.state().ok()?;
        state.next += 1;
        let turn = state.next;
        state.newest.insert(subject.clone(), turn);
        Some(turn)
    }

    fn is_newest(&self, subject: &Subject, turn: u64) -> bool {
        self.state()
            .is_ok_and(|state| state.newest.get(subject) == Some(&turn))
    }

    // Counts against the hour, so a retry of the same notification does not count again.
    fn prepare(&self, subject: &Subject, event: PushEvent) -> Option<(String, Value)> {
        let now = now_millis();
        let mut state = self.state().ok()?;
        let token = phone_of(&state, &subject.0)
            .filter(|phone| phone.events.contains(&event))?
            .token
            .clone();
        let sent = state.sent.entry(subject.0.clone()).or_default();
        while sent.front().is_some_and(|(at, _)| *at + HOUR_MS <= now) {
            sent.pop_front();
        }
        let is_urgent = event == PushEvent::NeedsInput;
        let counted = sent
            .iter()
            .filter(|(_, before)| !is_urgent || *before == PushEvent::NeedsInput)
            .count();
        if counted >= MAX_PER_HOUR {
            return None;
        }
        sent.push_back((now, event));
        let collapse = state
            .collapse
            .entry(subject.clone())
            .or_insert_with(random_id)
            .clone();
        let id = random_id();
        state.pointers.retain(|pointer| pointer.expires_at > now);
        if state.pointers.len() >= MAX_IDS {
            state.pointers.pop_front();
        }
        state.pointers.push_back(Pointer {
            id: id.clone(),
            device_id: subject.0.clone(),
            target: subject.1.clone(),
            expires_at: now + ID_LIVES_MS,
        });
        let message = message(&token, event, &id, &collapse);
        Some((token, message))
    }

    fn has_token(&self, token: &str) -> bool {
        self.state()
            .is_ok_and(|state| state.phones.iter().any(|phone| phone.token == token))
    }

    fn drop_token(&self, token: &str) {
        report(self.forget_where(|phone| phone.token == token));
    }

    async fn post(&self, path: &str, body: &Value) -> Result<Value, bool> {
        let client = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .redirect(Policy::none())
            .build()
            .map_err(|_| false)?;
        let mut response = client
            .post(format!("{}/{path}", self.address))
            .header("content-type", "application/json")
            .header("accept", "application/json")
            .body(body.to_string())
            .send()
            .await
            .map_err(|_| true)?;
        let status = response.status();
        if !status.is_success() {
            eprintln!("The push service answered {}.", status.as_u16());
            return Err(status.as_u16() == 429 || status.is_server_error());
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| true)? {
            bytes.extend_from_slice(&chunk);
            if bytes.len() > MAX_ANSWER_BYTES {
                return Err(false);
            }
        }
        serde_json::from_slice(&bytes).map_err(|_| false)
    }

    async fn check_receipt(&self, token: &str, ticket: &str, may_ask: impl Fn() -> bool) {
        tokio::time::sleep(self.pace.receipt).await;
        if !may_ask() || !self.has_token(token) {
            return;
        }
        let Ok(answer) = self.post("getReceipts", &json!({ "ids": [ticket] })).await else {
            return;
        };
        if error_of(&answer["data"][ticket]) == Some("DeviceNotRegistered") {
            self.drop_token(token);
        }
    }

    async fn deliver(&self, subject: Subject, event: PushEvent, phones: impl Phones, since: Mark) {
        let device_id = subject.0.as_str();
        let Some(turn) = self.begin(&subject) else {
            return;
        };
        tokio::time::sleep(self.pace.gather).await;
        let still_due = || {
            self.is_newest(&subject, turn)
                && phones.may_push(device_id)
                && !phones.is_here(device_id, since)
        };
        if !still_due() {
            return;
        }
        let Some((token, message)) = self.prepare(&subject, event) else {
            return;
        };
        let mut waits = self.pace.retries.iter();
        loop {
            let answer = match self.post("send", &message).await {
                Ok(answer) => read_ticket(&answer),
                Err(true) => Answer::TryAgain,
                Err(false) => Answer::Refused,
            };
            match answer {
                Answer::Taken(ticket) => {
                    if let Some(ticket) = ticket {
                        let may_ask = || phones.may_push(device_id);
                        self.check_receipt(&token, &ticket, may_ask).await;
                    }
                    return;
                }
                Answer::NotRegistered => return self.drop_token(&token),
                Answer::Refused => {
                    eprintln!("The push service refused a notification.");
                    return;
                }
                Answer::TryAgain => {}
            }
            let Some(wait) = waits.next() else {
                eprintln!("A notification could not be sent to a phone.");
                return;
            };
            tokio::time::sleep(*wait).await;
            if !still_due() || !self.has_token(&token) {
                return;
            }
        }
    }
}

fn phone_of<'a>(state: &'a State, device_id: &str) -> Option<&'a Registration> {
    state
        .phones
        .iter()
        .find(|phone| phone.device_id == device_id)
}

fn save(state: &State) -> AppResult<()> {
    let file = state
        .file
        .as_ref()
        .ok_or_else(|| AppError::msg("Mobile connections are still starting."))?;
    check_not_blocked(state.blocked.as_ref())?;
    let saved = Saved {
        version: VERSION,
        phones: state.phones.clone(),
    };
    write_private(file, &serde_json::to_vec_pretty(&saved)?)
}

fn report(result: AppResult<()>) {
    if let Err(error) = result {
        eprintln!("Could not save which phones get notifications: {error}");
    }
}

pub fn announce(push: &Arc<Push>, event: PushEvent, target: &PushTarget, phones: &impl Phones) {
    for device_id in push.wanting(event) {
        if !phones.may_push(&device_id) {
            continue;
        }
        // Also for a phone that seems connected: its connection may be dead, and only an answer from now on tells.
        let since = phones.mark(&device_id);
        let (push, phones) = (Arc::clone(push), phones.clone());
        let subject = (device_id, target.clone());
        tokio::spawn(async move { push.deliver(subject, event, phones, since).await });
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::super::hub::{Hub, Pulse, test_conn};
    use super::*;

    const TOKEN: &str = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
    const OK: &str = r#"{"data":{"status":"ok","id":"ticket-1"}}"#;
    const GONE: &str =
        r#"{"data":[{"status":"error","message":"x","details":{"error":"DeviceNotRegistered"}}]}"#;

    #[derive(Clone, Default)]
    struct FakePhones {
        hub: Arc<Hub>,
        pulse: Arc<Pulse>,
        answers: Arc<AtomicBool>,
        is_off: Arc<AtomicBool>,
    }

    impl FakePhones {
        fn connect(&self, answers: bool) {
            let (conn, _) = test_conn("phone-1");
            let conn = conn.with_pulse(Arc::clone(&self.pulse));
            self.hub.register(self.hub.next_id(), conn);
            self.answers.store(answers, Ordering::SeqCst);
        }

        fn disconnect(&self) {
            self.hub.close_all(1000, None);
        }
    }

    impl Phones for FakePhones {
        fn may_push(&self, _: &str) -> bool {
            !self.is_off.load(Ordering::SeqCst)
        }

        fn mark(&self, device_id: &str) -> Mark {
            let mark = self.hub.mark(device_id);
            if self.answers.load(Ordering::SeqCst) {
                self.pulse.beat();
            }
            mark
        }

        fn is_here(&self, device_id: &str, since: Mark) -> bool {
            self.hub.is_here(device_id, since)
        }
    }

    struct Fake {
        push: Arc<Push>,
        requests: Arc<Mutex<Vec<(String, String)>>>,
        phones: FakePhones,
        dir: tempfile::TempDir,
    }

    // Answers the requests in order; the last answer repeats.
    async fn fake(answers: &'static [(u16, &'static str)]) -> Fake {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let requests = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&requests);
        tokio::spawn(async move {
            loop {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut raw = Vec::new();
                let mut buffer = [0; 4096];
                let (path, body) = loop {
                    let read = stream.read(&mut buffer).await.unwrap();
                    raw.extend_from_slice(&buffer[..read]);
                    let text = String::from_utf8_lossy(&raw).into_owned();
                    let Some((head, body)) = text.split_once("\r\n\r\n") else {
                        continue;
                    };
                    let length: usize = head
                        .lines()
                        .find_map(|line| {
                            line.to_ascii_lowercase()
                                .strip_prefix("content-length: ")
                                .map(str::to_owned)
                        })
                        .unwrap()
                        .parse()
                        .unwrap();
                    if body.len() >= length {
                        let path = head.split(' ').nth(1).unwrap().to_owned();
                        break (path, body.to_owned());
                    }
                };
                let count = {
                    let mut seen = seen.lock().unwrap();
                    seen.push((path, body));
                    seen.len()
                };
                let (status, answer) = answers[(count - 1).min(answers.len() - 1)];
                let reply = format!(
                    "HTTP/1.1 {status} X\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{answer}",
                    answer.len()
                );
                stream.write_all(reply.as_bytes()).await.unwrap();
            }
        });
        let dir = tempfile::tempdir().unwrap();
        let push = Arc::new(Push {
            state: Mutex::default(),
            pace: Pace {
                gather: Duration::from_millis(40),
                retries: [10, 20, 30].map(Duration::from_millis),
                receipt: Duration::from_millis(50),
            },
            address,
        });
        push.load(
            dir.path(),
            &HashSet::from(["phone-1".into(), "phone-2".into()]),
        );
        Fake {
            push,
            requests,
            phones: FakePhones::default(),
            dir,
        }
    }

    const ALL: [PushEvent; 4] = [
        PushEvent::Finished,
        PushEvent::NeedsInput,
        PushEvent::Failed,
        PushEvent::UsageLimit,
    ];

    fn thread(id: &str) -> PushTarget {
        PushTarget::Thread {
            thread_id: id.into(),
        }
    }

    impl Fake {
        fn register(&self, events: &[PushEvent]) {
            self.push
                .register("phone-1", TOKEN.into(), events.to_vec())
                .unwrap();
        }

        fn announce(&self, event: PushEvent, target: &PushTarget) {
            announce(&self.push, event, target, &self.phones);
        }

        async fn wait(&self) {
            // Each delivery holds its own `Arc` until it is over.
            let is_over = async {
                while Arc::strong_count(&self.push) > 1 {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            };
            tokio::time::timeout(Duration::from_secs(20), is_over)
                .await
                .expect("every delivery ends");
        }

        fn sent(&self) -> Vec<Value> {
            self.requests
                .lock()
                .unwrap()
                .iter()
                .filter(|(path, _)| path == "/send")
                .map(|(_, body)| serde_json::from_str(body).unwrap())
                .collect()
        }
    }

    #[tokio::test]
    async fn a_notification_says_nothing_about_the_thread() {
        let fake = fake(&[(200, OK)]).await;
        fake.register(&ALL);
        let texts = [
            (PushEvent::Finished, "A thread finished"),
            (PushEvent::NeedsInput, "A thread needs you"),
            (PushEvent::Failed, "A thread failed"),
            (PushEvent::UsageLimit, "A thread needs you"),
        ];
        for (at, (event, _)) in texts.iter().enumerate() {
            fake.announce(*event, &thread(&format!("secret-thread-{at}")));
        }
        fake.wait().await;
        let sent = fake.sent();
        assert_eq!(sent.len(), 4);
        for message in &sent {
            let keys: Vec<&String> = message.as_object().unwrap().keys().collect();
            assert_eq!(
                keys,
                [
                    "to",
                    "body",
                    "data",
                    "sound",
                    "priority",
                    "ttl",
                    "collapseId",
                    "tag"
                ]
            );
            assert_eq!(message["to"], TOKEN);
            assert!(texts.iter().any(|(_, text)| message["body"] == *text));
            let data = message["data"].as_object().unwrap();
            assert_eq!(data.len(), 1);
            let id = data["id"].as_str().unwrap();
            assert_eq!(id.len(), 32);
            assert!(id.chars().all(|c| c.is_ascii_hexdigit()));
            assert_ne!(message["collapseId"], id);
            let raw = message.to_string();
            assert!(!raw.contains("secret"));
            assert!(!raw.contains("phone-1"));
            let target = fake.push.target("phone-1", id).unwrap();
            assert!(
                matches!(target, PushTarget::Thread { thread_id } if thread_id.starts_with("secret-thread-"))
            );
            assert_eq!(fake.push.target("phone-2", id), None);
        }
        for (event, text) in texts {
            assert_eq!(text_of(event), text);
        }
    }

    #[tokio::test]
    async fn a_connected_phone_and_an_event_it_did_not_choose_get_nothing() {
        let fake = fake(&[(200, OK)]).await;
        fake.announce(PushEvent::Failed, &thread("t"));
        fake.register(&[PushEvent::Failed]);
        fake.announce(PushEvent::Finished, &thread("t"));
        fake.phones.connect(true);
        fake.announce(PushEvent::Failed, &thread("t"));
        fake.wait().await;
        // Comes back while the notification waits.
        fake.phones.disconnect();
        fake.announce(PushEvent::Failed, &thread("t"));
        fake.phones.connect(false);
        fake.wait().await;
        assert!(fake.sent().is_empty());
    }

    #[tokio::test]
    async fn a_listed_phone_that_says_nothing_after_the_event_is_notified() {
        let fake = fake(&[(200, OK)]).await;
        fake.register(&ALL);
        fake.phones.connect(false);
        // Heard, but before the event.
        fake.phones.pulse.beat();
        fake.announce(PushEvent::NeedsInput, &thread("t"));
        fake.wait().await;
        assert_eq!(fake.sent().len(), 1);
        fake.announce(PushEvent::NeedsInput, &thread("late"));
        fake.phones.pulse.beat();
        fake.wait().await;
        assert_eq!(fake.sent().len(), 1);
    }

    #[tokio::test]
    async fn a_phone_in_the_background_is_notified_although_it_answers() {
        let fake = fake(&[(200, OK)]).await;
        fake.register(&ALL);
        fake.phones.connect(true);
        let conn = fake.phones.hub.conn_of("phone-1").unwrap();
        fake.phones.hub.set_away(conn, true);
        fake.announce(PushEvent::NeedsInput, &thread("t"));
        fake.wait().await;
        assert_eq!(fake.sent().len(), 1);
        fake.announce(PushEvent::NeedsInput, &thread("t"));
        fake.phones.hub.set_away(conn, false);
        fake.wait().await;
        assert_eq!(fake.sent().len(), 1);
    }

    // `Remote::may_push` is false for a remote that is off and for a phone that is no longer paired.
    #[tokio::test]
    async fn nothing_is_sent_while_the_remote_may_not() {
        let fake = fake(&[(200, OK)]).await;
        fake.register(&ALL);
        let is_off = &fake.phones.is_off;
        is_off.store(true, Ordering::SeqCst);
        fake.announce(PushEvent::Failed, &thread("before"));
        is_off.store(false, Ordering::SeqCst);
        fake.announce(PushEvent::Failed, &thread("waiting"));
        is_off.store(true, Ordering::SeqCst);
        fake.wait().await;
        assert!(fake.requests.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_receipt_is_not_asked_for_while_the_remote_is_off() {
        let fake = fake(&[(200, OK)]).await;
        fake.register(&ALL);
        fake.announce(PushEvent::Failed, &thread("t"));
        for _ in 0..100 {
            if !fake.sent().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
        fake.phones.is_off.store(true, Ordering::SeqCst);
        fake.wait().await;
        assert_eq!(fake.requests.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn repeats_of_a_thread_collapse() {
        let fake = fake(&[(200, OK)]).await;
        fake.register(&ALL);
        fake.announce(PushEvent::Finished, &thread("t"));
        fake.announce(PushEvent::NeedsInput, &thread("t"));
        fake.announce(PushEvent::Finished, &thread("other"));
        fake.wait().await;
        fake.announce(PushEvent::Failed, &thread("t"));
        fake.wait().await;
        let sent = fake.sent();
        assert_eq!(sent.len(), 3);
        let collapse = |text: &str| {
            let message = sent.iter().find(|message| message["body"] == text).unwrap();
            message["collapseId"].clone()
        };
        assert_eq!(collapse("A thread needs you"), collapse("A thread failed"));
        assert_ne!(collapse("A thread finished"), collapse("A thread failed"));
    }

    #[tokio::test]
    async fn an_hour_has_a_limit() {
        let fake = fake(&[(200, OK)]).await;
        fake.register(&ALL);
        for at in 0..MAX_PER_HOUR + 5 {
            fake.announce(PushEvent::Finished, &thread(&at.to_string()));
        }
        fake.wait().await;
        assert_eq!(fake.sent().len(), MAX_PER_HOUR);
        for at in 0..MAX_PER_HOUR + 5 {
            fake.announce(PushEvent::NeedsInput, &thread(&format!("asks-{at}")));
        }
        fake.wait().await;
        assert_eq!(fake.sent().len(), 2 * MAX_PER_HOUR);
        fake.announce(PushEvent::Failed, &thread("one-more"));
        fake.wait().await;
        assert_eq!(fake.sent().len(), 2 * MAX_PER_HOUR);
    }

    #[tokio::test]
    async fn a_busy_service_is_tried_again_and_a_refusal_is_not() {
        let busy = fake(&[(503, "{}"), (429, "{}"), (200, OK)]).await;
        busy.register(&ALL);
        busy.announce(PushEvent::Finished, &thread("t"));
        busy.wait().await;
        let sent = busy.sent();
        assert_eq!(sent.len(), 3);
        assert_eq!(sent[0], sent[2]);

        let down = fake(&[(500, "{}")]).await;
        down.register(&ALL);
        down.announce(PushEvent::Finished, &thread("t"));
        down.wait().await;
        assert_eq!(down.sent().len(), 4);

        let refused = fake(&[(400, "{}")]).await;
        refused.register(&ALL);
        refused.announce(PushEvent::Finished, &thread("t"));
        refused.wait().await;
        assert_eq!(refused.sent().len(), 1);
    }

    #[tokio::test]
    async fn a_token_that_is_gone_is_removed_from_a_ticket_or_a_receipt() {
        let ticket = fake(&[(200, GONE)]).await;
        ticket.register(&ALL);
        ticket.announce(PushEvent::Finished, &thread("t"));
        ticket.wait().await;
        assert_eq!(ticket.push.registration("phone-1"), None);
        let saved = std::fs::read_to_string(ticket.dir.path().join(FILE)).unwrap();
        assert!(!saved.contains("PushToken"));

        let receipt = fake(&[
            (200, OK),
            (
                200,
                r#"{"data":{"ticket-1":{"status":"error","details":{"error":"DeviceNotRegistered"}}}}"#,
            ),
        ])
        .await;
        receipt.register(&ALL);
        receipt.announce(PushEvent::Finished, &thread("t"));
        receipt.wait().await;
        let asked = receipt.requests.lock().unwrap()[1].clone();
        assert_eq!(
            asked,
            ("/getReceipts".into(), r#"{"ids":["ticket-1"]}"#.into())
        );
        assert_eq!(receipt.push.registration("phone-1"), None);
    }

    #[tokio::test]
    async fn a_revoked_phone_gets_nothing_that_was_waiting() {
        let fake = fake(&[(200, OK)]).await;
        fake.register(&ALL);
        fake.announce(PushEvent::Finished, &thread("t"));
        fake.push.forget("phone-1").unwrap();
        fake.wait().await;
        assert!(fake.sent().is_empty());
        let again = Push::default();
        again.load(fake.dir.path(), &HashSet::from(["phone-1".into()]));
        assert_eq!(again.registration("phone-1"), None);
    }

    #[tokio::test]
    async fn registrations_survive_a_restart_only_while_paired() {
        let fake = fake(&[(200, OK)]).await;
        fake.register(&[PushEvent::Failed, PushEvent::Failed]);
        let again = Push::default();
        again.load(fake.dir.path(), &HashSet::from(["phone-1".into()]));
        assert_eq!(again.registration("phone-1"), Some(vec![PushEvent::Failed]));
        // The same app on a phone that paired again.
        again
            .register("phone-2", TOKEN.into(), ALL.to_vec())
            .unwrap();
        assert_eq!(again.registration("phone-1"), None);
        let unpaired = Push::default();
        unpaired.load(fake.dir.path(), &HashSet::new());
        assert_eq!(unpaired.registration("phone-2"), None);
        let saved = std::fs::read_to_string(fake.dir.path().join(FILE)).unwrap();
        assert!(!saved.contains("PushToken"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn only_the_owner_can_read_the_tokens() {
        use std::os::unix::fs::PermissionsExt;
        let fake = fake(&[(200, OK)]).await;
        fake.register(&ALL);
        let file = fake.dir.path().join(FILE);
        let mode = std::fs::metadata(&file).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        assert!(crate::system::keys::KEY_FILES.contains(&FILE));
    }

    #[test]
    fn an_id_stops_working_after_a_day() {
        let push = Push::default();
        let mut state = push.state().unwrap();
        for (id, expires_at) in [("old", now_millis() - 1), ("new", now_millis() + 60_000)] {
            state.pointers.push_back(Pointer {
                id: id.into(),
                device_id: "phone-1".into(),
                target: PushTarget::Jobs,
                expires_at,
            });
        }
        drop(state);
        assert_eq!(push.target("phone-1", "old"), None);
        assert_eq!(push.target("phone-1", "new"), Some(PushTarget::Jobs));
        assert_eq!(push.target("phone-1", "never"), None);
    }

    #[test]
    fn tokens_have_one_shape() {
        assert!(is_token(TOKEN));
        assert!(is_token("ExpoPushToken[abc-DEF_1234567]"));
        for token in [
            "",
            "ExponentPushToken[]",
            "ExponentPushToken[short]",
            "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa",
            "ExponentPushToken[aaaaaaaaaaaa\"aaaaaaaaa]",
            "FcmToken[aaaaaaaaaaaaaaaaaaaaaa]",
            "https://example.com/aaaaaaaaaaaaaaaaaaaaaa",
        ] {
            assert!(!is_token(token), "{token}");
        }
        assert!(!is_token(&format!("ExpoPushToken[{}]", "a".repeat(101))));
    }

    #[test]
    fn only_a_fake_on_this_computer_can_take_the_place_of_expo() {
        assert!(is_loopback("http://127.0.0.1:4010"));
        assert!(is_loopback("http://localhost:4010/push"));
        for address in [
            "https://example.com",
            "http://example.com",
            "http://127.0.0.1.example.com",
            "http://user@example.com:80",
            "",
        ] {
            assert!(!is_loopback(address), "{address}");
        }
    }
}
