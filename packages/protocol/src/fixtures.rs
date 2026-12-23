use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::views::{ThreadSummary, TurnSubThreadsView};
use crate::{Command, CommandResult, Envelope, Event, HandshakeFrame};

fn round_trip<T: Serialize + DeserializeOwned + PartialEq + std::fmt::Debug>(file: &str) {
    let path = format!("{}/fixtures/{file}", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{path}: {error}"));
    let values: Vec<Value> = serde_json::from_str(&text).unwrap();
    assert!(!values.is_empty(), "{file} has no examples");
    for value in values {
        let parsed: T = serde_json::from_value(value.clone())
            .unwrap_or_else(|error| panic!("{file}: {error}\n{value}"));
        let written = serde_json::to_value(&parsed).unwrap();
        assert_eq!(written, value, "{file}: serializing changed the JSON");
        let reparsed: T = serde_json::from_value(written).unwrap();
        assert_eq!(reparsed, parsed);
    }
}

#[test]
fn commands_round_trip() {
    round_trip::<Command>("commands.json");
}

#[test]
fn results_round_trip() {
    round_trip::<CommandResult>("results.json");
}

#[test]
fn events_round_trip() {
    round_trip::<Event>("events.json");
}

#[test]
fn envelopes_round_trip() {
    round_trip::<Envelope>("envelopes.json");
}

#[test]
fn handshake_frames_round_trip() {
    round_trip::<HandshakeFrame>("handshake.json");
}

#[test]
fn unknown_commands_and_events_still_parse() {
    let envelope: Envelope = serde_json::from_str(
        r#"{"protocolVersion":1,"kind":"request","id":"r1","command":{"type":"teleport","to":"mars"}}"#,
    )
    .unwrap();
    assert_eq!(envelope, Envelope::request("r1", Command::Unknown));
    let event: Event = serde_json::from_str(r#"{"type":"somethingNew","x":1}"#).unwrap();
    assert_eq!(event, Event::Unknown);
}

#[test]
fn unknown_fields_are_ignored() {
    let command: Command =
        serde_json::from_str(r#"{"type":"getThread","threadId":"t","later":true}"#).unwrap();
    assert_eq!(
        command,
        Command::GetThread {
            thread_id: "t".into()
        }
    );
}

#[test]
fn turn_sub_threads_stay_optional() {
    let older = r#"{"id":"t","projectId":null,"title":"T","agent":"claude","status":"running","turnStartedAt":1,
        "lastActivityAt":2,"unread":false,"pinned":false,"snoozedUntil":null,"settledAt":null,"pendingApprovals":0,
        "queued":0,"subThreadsRunning":1,"limit":null,"preview":""}"#;
    let mut summary: ThreadSummary = serde_json::from_str(older).unwrap();
    assert_eq!(summary.turn_sub_threads, None);
    assert!(
        !serde_json::to_string(&summary)
            .unwrap()
            .contains("turnSubThreads")
    );

    summary.turn_sub_threads = Some(TurnSubThreadsView {
        running: 1,
        started: 4,
    });
    let written = serde_json::to_value(&summary).unwrap();
    assert_eq!(
        written["turnSubThreads"],
        serde_json::json!({ "running": 1, "started": 4 })
    );
}

fn examples<T: DeserializeOwned>(file: &str) -> Vec<(String, T)> {
    let path = format!("{}/fixtures/{file}", env!("CARGO_MANIFEST_DIR"));
    let values: Vec<Value> =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
    values
        .into_iter()
        .map(|value| {
            let name = value["type"].as_str().unwrap().to_owned();
            (name, serde_json::from_value(value).unwrap())
        })
        .collect()
}

fn assert_desktop_only(found: Vec<(String, bool)>, desktop_only: &[&str]) {
    for name in desktop_only {
        assert!(
            found.iter().any(|(seen, _)| seen == name),
            "{name} has no fixture"
        );
    }
    for (name, is_desktop_only) in found {
        assert_eq!(
            is_desktop_only,
            desktop_only.contains(&name.as_str()),
            "{name}"
        );
    }
}

#[test]
fn exactly_the_desktop_commands_are_desktop_only() {
    let found = examples::<Command>("commands.json")
        .into_iter()
        .map(|(name, command)| (name, command.is_desktop_only()))
        .collect();
    assert_desktop_only(
        found,
        &[
            "desktopSync",
            "desktopThread",
            "desktopSend",
            "desktopStart",
            "desktopSetChoice",
            "desktopAnswerQuestion",
            "fileWrite",
            "desktopTerminalOpen",
            "fileCreate",
            "fileRename",
            "fileTrash",
            "projectSearch",
            "fileTransfer",
            "fileWatch",
            "fileUnwatch",
            "desktopFolderList",
            "desktopProjectAdd",
            "desktopMirror",
            "desktopLoad",
            "appUpdate",
            "desktopUnpair",
        ],
    );
    assert!(!Command::Unknown.is_desktop_only());
}

#[test]
fn exactly_the_desktop_events_are_desktop_only() {
    let found = examples::<Event>("events.json")
        .into_iter()
        .map(|(name, event)| (name, event.is_desktop_only()))
        .collect();
    assert_desktop_only(
        found,
        &[
            "desktopThreadChanged",
            "desktopThreadRemoved",
            "desktopItems",
            "desktopPending",
            "desktopProjects",
            "desktopProviders",
            "filesChanged",
        ],
    );
}
