use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;

use mood_protocol::{Envelope, Event};

use super::hub::{ConnId, Hub};

// Enough for a few screens, so a phone that opens or attaches to a terminal sees its prompt and recent output.
const SCROLLBACK_BYTES: usize = 64 * 1024;

#[derive(Default)]
struct Stream {
    scrollback: VecDeque<u8>,
    // The start of a UTF-8 character the pty split across two reads; it goes out with the next read.
    carry: Vec<u8>,
}

#[derive(Default)]
pub struct Mirror {
    streams: Mutex<HashMap<u32, Stream>>,
}

fn output(terminal: u32, data: String) -> Event {
    Event::TerminalOutput {
        terminal_id: terminal.to_string(),
        data,
    }
}

// Bytes at the end that start a character the read did not finish.
fn incomplete_tail(bytes: &[u8]) -> usize {
    for back in 1..=bytes.len().min(3) {
        let byte = bytes[bytes.len() - back];
        if byte & 0xC0 == 0x80 {
            continue;
        }
        let needed = match byte {
            0xC0..=0xDF => 2,
            0xE0..=0xEF => 3,
            0xF0..=0xF7 => 4,
            _ => 1,
        };
        return if needed > back { back } else { 0 };
    }
    0
}

fn text(bytes: &[u8]) -> String {
    let start = bytes
        .iter()
        .position(|byte| byte & 0xC0 != 0x80)
        .unwrap_or(bytes.len());
    String::from_utf8_lossy(&bytes[start..]).into_owned()
}

impl Mirror {
    // Sends under the lock, so a phone subscribing at the same time gets the scrollback and then every later read once.
    pub fn output(&self, hub: &Hub, terminal: u32, bytes: &[u8]) {
        let Ok(mut streams) = self.streams.lock() else {
            return;
        };
        if hub.count() == 0 {
            streams.clear();
            return;
        }
        let stream = streams.entry(terminal).or_default();
        stream.scrollback.extend(bytes);
        let excess = stream.scrollback.len().saturating_sub(SCROLLBACK_BYTES);
        stream.scrollback.drain(..excess);
        stream.carry.extend_from_slice(bytes);
        let cut = stream.carry.len() - incomplete_tail(&stream.carry);
        let complete: Vec<u8> = stream.carry.drain(..cut).collect();
        if !complete.is_empty() && hub.has_terminal_watchers(terminal) {
            hub.send_to_terminal(terminal, &output(terminal, text(&complete)));
        }
    }

    pub fn subscribe(&self, hub: &Hub, conn: ConnId, terminal: u32) {
        let Ok(streams) = self.streams.lock() else {
            return;
        };
        if !hub.subscribe_terminal(conn, terminal) {
            return;
        }
        let Some(stream) = streams.get(&terminal) else {
            return;
        };
        let sent = stream.scrollback.len() - stream.carry.len().min(stream.scrollback.len());
        let (front, back) = stream.scrollback.as_slices();
        let mut bytes = Vec::with_capacity(sent);
        bytes.extend_from_slice(front);
        bytes.extend_from_slice(back);
        bytes.truncate(sent);
        if !bytes.is_empty() {
            hub.send(conn, Envelope::event(output(terminal, text(&bytes))));
        }
    }

    pub fn exited(&self, hub: &Hub, terminal: u32, code: Option<u32>) {
        let Ok(mut streams) = self.streams.lock() else {
            return;
        };
        streams.remove(&terminal);
        hub.send_to_terminal(
            terminal,
            &Event::TerminalExited {
                terminal_id: terminal.to_string(),
                code: code.and_then(|code| i32::try_from(code).ok()),
            },
        );
        hub.forget_terminal(terminal);
    }
}

#[cfg(test)]
mod tests {
    use tokio::sync::{mpsc, watch};

    use super::super::hub::{ConnHandle, Outgoing, QUEUE_LEN};
    use super::super::net::PeerKind;
    use super::*;

    fn register(hub: &Hub, id: ConnId) -> mpsc::Receiver<Outgoing> {
        let (tx, rx) = mpsc::channel(QUEUE_LEN);
        let (close, _) = watch::channel(None);
        hub.register(
            id,
            ConnHandle::new(
                format!("d{id}"),
                PeerKind::Local,
                false,
                tx,
                close,
                Default::default(),
            ),
        );
        rx
    }

    fn outputs(rx: &mut mpsc::Receiver<Outgoing>) -> Vec<String> {
        let mut found = Vec::new();
        while let Ok(Outgoing::Frame(frame)) = rx.try_recv() {
            let envelope: mood_protocol::Envelope = serde_json::from_slice(&frame).unwrap();
            if let mood_protocol::envelope::Body::Event { event } = envelope.body
                && let Event::TerminalOutput { data, .. } = event
            {
                found.push(data);
            }
        }
        found
    }

    #[test]
    fn a_split_character_is_held_until_it_is_complete() {
        assert_eq!(incomplete_tail(b"abc"), 0);
        assert_eq!(incomplete_tail(&[b'a', 0xE2, 0x82]), 2);
        assert_eq!(incomplete_tail(&[0xE2, 0x82, 0xAC]), 0);
        assert_eq!(incomplete_tail(&[0xF0]), 1);
        assert_eq!(text(&[0x82, 0xAC, b'o', b'k']), "ok");

        let hub = Hub::default();
        let mirror = Mirror::default();
        let mut rx = register(&hub, 1);
        mirror.subscribe(&hub, 1, 7);
        mirror.output(&hub, 7, &[b'1', 0xE2, 0x82]);
        mirror.output(&hub, 7, &[0xAC, b'2']);
        assert_eq!(outputs(&mut rx), vec!["1".to_string(), "€2".to_string()]);
    }

    #[test]
    fn a_new_subscriber_gets_the_scrollback_once_then_only_new_output() {
        let hub = Hub::default();
        let mirror = Mirror::default();
        let mut rx = register(&hub, 1);
        mirror.output(&hub, 3, b"prompt$ ");
        assert!(outputs(&mut rx).is_empty(), "nobody subscribed yet");

        mirror.subscribe(&hub, 1, 3);
        mirror.subscribe(&hub, 1, 3);
        mirror.output(&hub, 3, b"ls\r\n");
        assert_eq!(
            outputs(&mut rx),
            vec!["prompt$ ".to_string(), "ls\r\n".to_string()]
        );
    }

    #[test]
    fn scrollback_keeps_only_the_newest_bytes() {
        let hub = Hub::default();
        let mirror = Mirror::default();
        let mut rx = register(&hub, 1);
        mirror.output(&hub, 3, &vec![b'a'; SCROLLBACK_BYTES]);
        mirror.output(&hub, 3, b"tail");
        mirror.subscribe(&hub, 1, 3);
        let sent = outputs(&mut rx);
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].len(), SCROLLBACK_BYTES);
        assert!(sent[0].ends_with("tail"));
    }

    #[test]
    fn nothing_is_kept_while_no_phone_is_connected() {
        let hub = Hub::default();
        let mirror = Mirror::default();
        mirror.output(&hub, 3, b"secret");
        let mut rx = register(&hub, 1);
        mirror.subscribe(&hub, 1, 3);
        assert!(outputs(&mut rx).is_empty());
    }

    #[test]
    fn exit_tells_subscribers_and_drops_the_subscription() {
        let hub = Hub::default();
        let mirror = Mirror::default();
        let mut rx = register(&hub, 1);
        mirror.subscribe(&hub, 1, 3);
        mirror.exited(&hub, 3, Some(0));
        assert!(!hub.has_terminal_watchers(3));
        let Ok(Outgoing::Frame(frame)) = rx.try_recv() else {
            panic!("no exit event");
        };
        let envelope: mood_protocol::Envelope = serde_json::from_slice(&frame).unwrap();
        assert!(matches!(
            envelope.body,
            mood_protocol::envelope::Body::Event {
                event: Event::TerminalExited { code: Some(0), .. }
            }
        ));
    }
}
