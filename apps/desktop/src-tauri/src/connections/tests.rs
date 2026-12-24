use std::collections::VecDeque;

use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Notify;

use super::*;
use linear::{LinearQuery, issues, read_issues, teams};

const KEY: &str = "not-a-real-key-1";
const NEW_KEY: &str = "not-a-real-key-2";

struct Reply {
    status: u16,
    headers: &'static str,
    body: String,
    gate: Option<Arc<Notify>>,
}

impl Reply {
    fn after(self, gate: &Arc<Notify>) -> Self {
        Self {
            gate: Some(gate.clone()),
            ..self
        }
    }
}

fn ok(data: Value) -> Reply {
    Reply {
        status: 200,
        headers: "",
        body: json!({ "data": data }).to_string(),
        gate: None,
    }
}

fn error(status: u16, headers: &'static str, code: &str, message: &str) -> Reply {
    let body = json!({ "errors": [{ "message": message, "extensions": { "code": code } }] });
    Reply {
        status,
        headers,
        body: body.to_string(),
        gate: None,
    }
}

fn viewer() -> Reply {
    viewer_named("Ada")
}

fn viewer_named(name: &str) -> Reply {
    ok(json!({ "viewer": { "name": name, "organization": { "name": "Acme" } } }))
}

fn issue(number: usize) -> Value {
    json!({
        "id": format!("u{number}"),
        "identifier": format!("ENG-{number}"),
        "title": format!("Issue {number}"),
        "url": format!("https://linear.app/acme/issue/ENG-{number}/issue"),
        "updatedAt": "2026-12-24T10:00:00.000Z",
        "state": { "name": "Todo", "type": "unstarted" },
        "creator": { "name": "Mallory", "isMe": false },
        "labels": { "nodes": [] },
        "description": format!("Text {number}"),
    })
}

fn page(numbers: impl IntoIterator<Item = usize>, next: Option<&str>) -> Reply {
    ok(json!({ "found": {
        "nodes": numbers.into_iter().map(issue).collect::<Vec<_>>(),
        "pageInfo": { "hasNextPage": next.is_some(), "endCursor": next.unwrap_or("end") },
    } }))
}

struct Asked {
    key: String,
    body: Value,
}

struct Fake {
    connections: Connections,
    asked: Arc<Mutex<Vec<Asked>>>,
    dir: tempfile::TempDir,
}

async fn answer(
    listener: TcpListener,
    mut replies: VecDeque<Reply>,
    asked: Arc<Mutex<Vec<Asked>>>,
) {
    while let Some(reply) = replies.pop_front() {
        let (mut socket, _) = listener.accept().await.unwrap();
        let mut head = Vec::new();
        while !head.ends_with(b"\r\n\r\n") {
            head.push(socket.read_u8().await.unwrap());
        }
        let head = String::from_utf8(head).unwrap();
        let header = |name: &str| {
            head.lines()
                .filter_map(|line| line.split_once(": "))
                .find(|(key, _)| key.eq_ignore_ascii_case(name))
                .map(|(_, value)| value.to_string())
                .unwrap()
        };
        let mut body = vec![0; header("content-length").parse().unwrap()];
        socket.read_exact(&mut body).await.unwrap();
        asked.lock().unwrap().push(Asked {
            key: header("authorization"),
            body: serde_json::from_slice(&body).unwrap(),
        });
        let text = format!(
            "HTTP/1.1 {} X\r\n{}content-length: {}\r\nconnection: close\r\n\r\n{}",
            reply.status,
            reply.headers,
            reply.body.len(),
            reply.body
        );
        tokio::spawn(async move {
            if let Some(gate) = reply.gate {
                gate.notified().await;
            }
            socket.write_all(text.as_bytes()).await.unwrap();
        });
    }
}

impl Fake {
    async fn new(replies: Vec<Reply>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let asked = Arc::<Mutex<Vec<Asked>>>::default();
        tokio::spawn(answer(listener, replies.into(), asked.clone()));
        let dir = tempfile::tempdir().unwrap();
        let connections = Connections {
            linear_endpoint: format!("http://{address}/graphql"),
            stores: KeyStore::file,
            ..Connections::default()
        };
        connections.lock().unwrap().data_dir = Some(dir.path().into());
        Self {
            connections,
            asked,
            dir,
        }
    }

    async fn connected(replies: Vec<Reply>) -> Self {
        let fake = Self::new(std::iter::once(viewer()).chain(replies).collect()).await;
        fake.connect(KEY).await.unwrap();
        fake
    }

    async fn connect(&self, key: &str) -> AppResult<()> {
        let keys = HashMap::from([("apiKey".to_string(), Zeroizing::new(key.to_string()))]);
        self.connections.connect(Service::Linear, keys).await
    }

    // Returns once the fake has the request, so what follows is certain to happen before its answer.
    async fn start_connect(&self, key: &'static str) -> tokio::task::JoinHandle<AppResult<()>> {
        let before = self.asked_with().len();
        let connections = self.connections.clone();
        let connecting = tokio::spawn(async move {
            let keys = HashMap::from([("apiKey".to_string(), Zeroizing::new(key.to_string()))]);
            connections.connect(Service::Linear, keys).await
        });
        while self.asked_with().len() == before {
            tokio::time::sleep(std::time::Duration::from_millis(2)).await;
        }
        connecting
    }

    fn status(&self) -> Option<ConnectionStatus> {
        self.connections.list().unwrap().into_iter().next()
    }

    fn asked_with(&self) -> Vec<String> {
        let asked = self.asked.lock().unwrap();
        asked.iter().map(|asked| asked.key.clone()).collect()
    }

    fn key_file(&self) -> PathBuf {
        self.dir.path().join("linear-key")
    }

    fn assert_kept_secret(&self, told: &[String]) {
        let status = serde_json::to_string(&self.connections.list().unwrap()).unwrap();
        let saved = std::fs::read_to_string(self.dir.path().join("connections.json")).unwrap();
        for text in told.iter().chain([&status, &saved]) {
            assert!(!text.contains(KEY) && !text.contains(NEW_KEY), "{text}");
        }
    }
}

fn query(after: Option<&str>) -> LinearQuery {
    serde_json::from_value(json!({
        "teamId": "t1", "search": "", "status": "active", "assignedToMe": false, "createdByMe": false,
        "after": after,
    }))
    .unwrap()
}

#[tokio::test]
async fn a_good_key_connects_and_is_kept_apart_from_what_is_known_about_it() {
    let fake = Fake::new(vec![viewer()]).await;
    fake.connect(&format!("  {KEY}\n")).await.unwrap();
    assert_eq!(fake.asked_with(), [KEY]);
    assert_eq!(std::fs::read_to_string(fake.key_file()).unwrap(), KEY);
    let status = fake.status().unwrap();
    assert_eq!(status.account.name, "Ada");
    assert_eq!(status.account.workspace, "Acme");
    assert!(status.last_contact_at.is_some() && status.refused_at.is_none());
    fake.assert_kept_secret(&[]);
    assert_eq!(
        Records::load(fake.dir.path())
            .get(Service::Linear)
            .unwrap()
            .account,
        status.account
    );
}

#[tokio::test]
async fn a_wrong_key_is_neither_kept_nor_takes_the_place_of_a_good_one() {
    let refused = || {
        error(
            401,
            "",
            "AUTHENTICATION_ERROR",
            &format!("{NEW_KEY} is wrong"),
        )
    };
    let fake = Fake::new(vec![refused(), viewer(), refused()]).await;
    let first = fake.connect(NEW_KEY).await.unwrap_err().to_string();
    assert!(first.contains("does not accept this key"), "{first}");
    assert!(!fake.key_file().exists());
    assert_eq!(fake.status(), None);
    fake.connect(KEY).await.unwrap();
    let second = fake.connect(NEW_KEY).await.unwrap_err().to_string();
    assert_eq!(std::fs::read_to_string(fake.key_file()).unwrap(), KEY);
    assert!(fake.status().unwrap().refused_at.is_none());
    for text in ["", "  ", "two words", "a\nb", "schlüssel"] {
        assert!(fake.connect(text).await.is_err(), "{text}");
    }
    assert_eq!(fake.asked_with().len(), 3);
    fake.assert_kept_secret(&[first, second]);
}

#[tokio::test]
async fn a_key_revoked_later_is_told_once_and_not_tried_again_until_the_user_does() {
    let revoked = || error(400, "", "AUTHENTICATION_ERROR", KEY);
    let fake = Fake::connected(vec![revoked(), revoked(), viewer(), page([1], None)]).await;
    let ask = async || {
        issues(&fake.connections, &query(None))
            .await
            .map(|page| page.issues().len())
            .map_err(|error| error.to_string())
    };
    let first = ask().await.unwrap_err();
    let since = fake.status().unwrap().refused_at.unwrap();
    let second = ask().await.unwrap_err();
    assert_eq!(fake.asked_with().len(), 2);
    let tested = fake.connections.test(Service::Linear).await;
    assert!(tested.is_err());
    assert_eq!(fake.asked_with().len(), 3);
    assert_eq!(fake.status().unwrap().refused_at, Some(since));
    assert_eq!(
        Records::load(fake.dir.path())
            .get(Service::Linear)
            .unwrap()
            .refused_at,
        Some(since)
    );
    fake.assert_kept_secret(&[first, second]);
    fake.connect(NEW_KEY).await.unwrap();
    assert_eq!(fake.status().unwrap().refused_at, None);
    assert_eq!(ask().await, Ok(1));
    assert_eq!(fake.asked_with().last().unwrap(), NEW_KEY);
}

#[tokio::test]
async fn a_key_that_somebody_deleted_counts_as_refused() {
    let fake = Fake::connected(vec![]).await;
    std::fs::remove_file(fake.key_file()).unwrap();
    assert!(issues(&fake.connections, &query(None)).await.is_err());
    assert!(fake.status().unwrap().refused_at.is_some());
}

#[tokio::test]
async fn a_rate_limit_holds_every_request_back_for_as_long_as_linear_says() {
    let limited = error(429, "retry-after: 90\r\n", "RATELIMITED", "Too many");
    let fake = Fake::connected(vec![limited]).await;
    let before = now_ms();
    let told = teams(&fake.connections).await.unwrap_err().to_string();
    assert!(told.contains("Try again in 2 min"), "{told}");
    let status = fake.status().unwrap();
    let wait = status.waits_until.unwrap() - before;
    assert!((90_000..95_000).contains(&wait), "{wait}");
    assert!(status.refused_at.is_none());
    assert!(issues(&fake.connections, &query(None)).await.is_err());
    assert!(fake.connections.test(Service::Linear).await.is_err());
    assert_eq!(fake.asked_with().len(), 2);
}

#[tokio::test]
async fn an_error_with_status_200_and_a_missing_field_are_told_without_the_key() {
    let mut nameless = issue(1);
    nameless.as_object_mut().unwrap().remove("identifier");
    let missing = ok(json!({ "found": {
        "nodes": [nameless], "pageInfo": { "hasNextPage": false, "endCursor": null },
    } }));
    let fake = Fake::connected(vec![
        error(200, "", "INPUT_ERROR", &format!("Bad argument for {KEY}")),
        missing,
        page([], None),
    ])
    .await;
    let mut told = Vec::new();
    for _ in 0..2 {
        let failure = issues(&fake.connections, &query(None)).await.unwrap_err();
        assert_eq!(fake.status().unwrap().problem, Some(failure.to_string()));
        told.push(failure.to_string());
    }
    assert_eq!(told[0], "Linear says: Bad argument for [key]");
    assert!(
        told[1].contains("missing field `identifier`"),
        "{}",
        told[1]
    );
    fake.assert_kept_secret(&told);
    let empty = issues(&fake.connections, &query(None)).await.unwrap();
    assert_eq!((empty.issues().len(), empty.next_cursor()), (0, None));
    assert_eq!(fake.status().unwrap().problem, None);
}

#[tokio::test]
async fn pages_follow_the_cursor_and_texts_come_in_the_order_asked_for() {
    let fake = Fake::connected(vec![
        page(1..=50, Some("c50")),
        page(51..=60, None),
        page([1, 2, 3], None),
    ])
    .await;
    let first = issues(&fake.connections, &query(None)).await.unwrap();
    assert_eq!(
        (first.issues().len(), first.next_cursor()),
        (50, Some("c50"))
    );
    let second = issues(&fake.connections, &query(first.next_cursor()))
        .await
        .unwrap();
    assert_eq!((second.issues().len(), second.next_cursor()), (10, None));
    let ids = ["u3", "u1", "gone"].map(String::from);
    let read = read_issues(&fake.connections, &ids).await.unwrap();
    let json = serde_json::to_value(&read).unwrap();
    assert_eq!(
        (&json[0]["body"], &json[1]["key"]),
        (&json!("Text 3"), &json!("ENG-1"))
    );
    let asked = fake.asked.lock().unwrap();
    assert_eq!(asked[2].body["variables"]["after"], "c50");
    assert_eq!(asked[3].body["variables"]["filter"]["id"]["in"], json!(ids));
}

#[tokio::test]
async fn disconnecting_deletes_the_key_and_an_answer_still_on_its_way_changes_nothing() {
    let fake = Fake::connected(vec![]).await;
    let generation = fake.connections.may_ask(Service::Linear, false).unwrap();
    fake.connections.disconnect(Service::Linear).await.unwrap();
    assert!(!fake.key_file().exists());
    fake.connections
        .note(Service::Linear, generation, Some(&Failure::Refused))
        .unwrap();
    assert_eq!(fake.status(), None);
    assert!(teams(&fake.connections).await.is_err());
    assert_eq!(fake.asked_with().len(), 1);
}

#[tokio::test]
async fn a_disconnect_stops_a_connect_that_is_still_waiting() {
    let gate = Arc::default();
    let fake = Fake::new(vec![viewer().after(&gate)]).await;
    let connecting = fake.start_connect(KEY).await;
    fake.connections.disconnect(Service::Linear).await.unwrap();
    gate.notify_one();
    let told = connecting.await.unwrap().unwrap_err().to_string();
    assert!(told.contains("was not saved"), "{told}");
    assert!(!fake.key_file().exists());
    assert_eq!(fake.status(), None);
}

#[tokio::test]
async fn the_connect_that_started_last_wins_whichever_answers_last() {
    for is_older_first in [true, false] {
        let (older, newer) = (Arc::<Notify>::default(), Arc::<Notify>::default());
        let fake = Fake::new(vec![
            viewer().after(&older),
            viewer_named("Bob").after(&newer),
        ])
        .await;
        let first = fake.start_connect(KEY).await;
        let second = fake.start_connect(NEW_KEY).await;
        if is_older_first {
            older.notify_one();
            assert!(first.await.unwrap().is_ok());
            newer.notify_one();
            assert!(second.await.unwrap().is_ok());
        } else {
            newer.notify_one();
            assert!(second.await.unwrap().is_ok());
            older.notify_one();
            assert!(first.await.unwrap().is_err());
        }
        assert_eq!(std::fs::read_to_string(fake.key_file()).unwrap(), NEW_KEY);
        assert_eq!(fake.status().unwrap().account.name, "Bob");
    }
}

#[tokio::test]
async fn a_late_success_leaves_what_was_learned_after_it_began() {
    let fake = Fake::connected(vec![]).await;
    let note = |began, failure: Option<Failure>| {
        fake.connections
            .note(Service::Linear, began, failure.as_ref())
            .unwrap();
    };
    let ask = || fake.connections.may_ask(Service::Linear, true).unwrap();
    let (slow, quick) = (ask(), ask());
    note(quick, Some(Failure::Refused));
    note(slow, None);
    assert!(fake.status().unwrap().refused_at.is_some());
    note(ask(), None);
    assert!(fake.status().unwrap().refused_at.is_none());

    let (slow, quick) = (ask(), ask());
    note(quick, Some(Failure::Other("offline".into())));
    note(slow, None);
    assert!(fake.status().unwrap().problem.is_some());
    let (slow, quick, last) = (ask(), ask(), ask());
    let until = now_ms() + 60_000;
    note(quick, Some(Failure::Limited { until }));
    note(slow, None);
    let status = fake.status().unwrap();
    assert_eq!((status.waits_until, status.problem), (Some(until), None));
    note(last, None);
    assert_eq!(fake.status().unwrap().waits_until, Some(until));
}

#[tokio::test]
async fn a_key_without_a_readable_record_is_listed_and_can_be_tested_or_deleted() {
    let fake = Fake::new(vec![viewer()]).await;
    let file = fake.dir.path().join("connections.json");
    std::fs::write(&file, r#"{"linear":"damaged","slack":7}"#).unwrap();
    std::fs::write(fake.key_file(), KEY).unwrap();
    let find = || {
        fake.connections.lock().unwrap().records = Records::load(fake.dir.path());
        fake.connections.find_keys().unwrap();
    };
    find();
    assert_eq!(fake.status().unwrap().account, Account::default());
    fake.connections.test(Service::Linear).await.unwrap();
    find();
    assert_eq!(fake.status().unwrap().account.name, "Ada");

    std::fs::write(&file, r#"{"linear":"damaged","slack":7}"#).unwrap();
    find();
    fake.connections.disconnect(Service::Linear).await.unwrap();
    assert!(!fake.key_file().exists());
    find();
    assert_eq!(fake.status(), None);
    let saved: Value = serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
    assert_eq!(saved, json!({ "slack": 7 }));
}

#[tokio::test]
async fn issues_with_a_link_or_key_that_is_not_linears_are_counted() {
    let mut bad = issue(2);
    bad["url"] = json!("https://evil.dev/ENG-2");
    let sent = ok(json!({ "found": {
        "nodes": [issue(1), bad],
        "pageInfo": { "hasNextPage": false, "endCursor": null },
    } }));
    let fake = Fake::connected(vec![sent]).await;
    let page = issues(&fake.connections, &query(None)).await.unwrap();
    let page = serde_json::to_value(page).unwrap();
    assert_eq!(page["leftOut"], 1);
    assert_eq!(page["issues"].as_array().unwrap().len(), 1);
}
