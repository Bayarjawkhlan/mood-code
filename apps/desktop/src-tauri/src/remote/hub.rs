use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use mood_protocol::cipher::MAX_PLAINTEXT_BYTES;
use mood_protocol::envelope::close_code;
use mood_protocol::{Body, Envelope, ErrorCode, Event, Outcome, ProtocolError};
use tokio::sync::{Notify, mpsc, oneshot, watch};

use super::net::PeerKind;
use super::now_millis;

pub type ConnId = u64;
pub const QUEUE_LEN: usize = 256;
// On top of QUEUE_LEN: 256 transcript pages near the frame limit would otherwise sit in memory for one slow phone.
pub const MAX_QUEUED_BYTES: usize = 16 * 1024 * 1024;
// Pieces of files that wait behind everything else; a client asks for the next one when it has the last.
pub const MAX_WAITING_PIECES: usize = 8;
pub const MAX_WATCHED: usize = 64;

pub type Frame = Arc<[u8]>;

pub enum Outgoing {
    Frame(Frame),
    Close(u16),
}

// A picture of a simulator. It has its own place of one beside the queue, so it never holds up another message.
pub struct PictureFrame {
    pub frame: Frame,
    pub received: oneshot::Sender<()>,
}

#[derive(Clone)]
pub struct Pictures(mpsc::Sender<PictureFrame>);

impl Pictures {
    // Resolves once the phone has it; false when the connection is gone.
    pub async fn send(&self, event: &Event) -> bool {
        let Some(frame) = encode(&Envelope::event(event.clone())) else {
            return false;
        };
        let (received, arrived) = oneshot::channel();
        self.0.send(PictureFrame { frame, received }).await.is_ok() && arrived.await.is_ok()
    }
}

// A reply too large for one frame becomes a tooLarge error for the same request, so the phone is not left waiting.
pub fn encode(envelope: &Envelope) -> Option<Frame> {
    let json = serde_json::to_vec(envelope).ok()?;
    if json.len() <= MAX_PLAINTEXT_BYTES {
        return Some(json.into());
    }
    let Body::Reply { id, .. } = &envelope.body else {
        eprintln!("A mobile event was too large to send and was dropped.");
        return None;
    };
    let error = ProtocolError::new(
        ErrorCode::TooLarge,
        "The answer was too large to send to the phone.",
    );
    serde_json::to_vec(&Envelope::reply(id.clone(), Outcome::Error { error }))
        .ok()
        .map(Into::into)
}

pub struct Pulse {
    heard: AtomicU64,
    last: AtomicU64,
    pub ping: Notify,
}

impl Default for Pulse {
    fn default() -> Self {
        Self {
            heard: AtomicU64::new(0),
            last: AtomicU64::new(now_millis()),
            ping: Notify::new(),
        }
    }
}

impl Pulse {
    pub fn beat(&self) {
        self.last.store(now_millis(), Ordering::Release);
        self.heard.fetch_add(1, Ordering::AcqRel);
    }

    pub fn silent_ms(&self) -> u64 {
        now_millis().saturating_sub(self.last.load(Ordering::Acquire))
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Mark(Option<(ConnId, u64)>);

pub struct ConnHandle {
    pub device_id: String,
    pub peer: PeerKind,
    pub desktop: bool,
    tx: mpsc::Sender<Outgoing>,
    close: watch::Sender<Option<u16>>,
    queued: Arc<AtomicUsize>,
    pictures: Option<mpsc::Sender<PictureFrame>>,
    pieces: Option<mpsc::Sender<Frame>>,
    pulse: Arc<Pulse>,
    is_away: bool,
    watched: HashSet<String>,
    terminals: HashSet<u32>,
}

impl ConnHandle {
    pub fn new(
        device_id: String,
        peer: PeerKind,
        desktop: bool,
        tx: mpsc::Sender<Outgoing>,
        close: watch::Sender<Option<u16>>,
        queued: Arc<AtomicUsize>,
    ) -> Self {
        Self {
            device_id,
            peer,
            desktop,
            tx,
            close,
            queued,
            pictures: None,
            pieces: None,
            pulse: Arc::default(),
            is_away: false,
            watched: HashSet::new(),
            terminals: HashSet::new(),
        }
    }

    pub fn with_pictures(mut self, pictures: mpsc::Sender<PictureFrame>) -> Self {
        self.pictures = Some(pictures);
        self
    }

    pub fn with_pieces(mut self, pieces: mpsc::Sender<Frame>) -> Self {
        self.pieces = Some(pieces);
        self
    }

    pub fn with_pulse(mut self, pulse: Arc<Pulse>) -> Self {
        self.pulse = pulse;
        self
    }

    pub fn close_now(&self, code: u16) {
        let _ = self.close.send(Some(code));
    }

    // Queued after what is already waiting, so a notice sent just before still goes out first.
    fn close_after_queue(&self, code: u16) {
        if self.tx.try_send(Outgoing::Close(code)).is_err() {
            self.close_now(code);
        }
    }

    fn push(&self, frame: Frame) -> bool {
        let size = frame.len();
        if self.queued.fetch_add(size, Ordering::AcqRel) + size > MAX_QUEUED_BYTES {
            self.queued.fetch_sub(size, Ordering::AcqRel);
            self.close_now(close_code::TOO_SLOW);
            return false;
        }
        match self.tx.try_send(Outgoing::Frame(frame)) {
            Ok(()) => true,
            Err(error) => {
                self.queued.fetch_sub(size, Ordering::AcqRel);
                if matches!(error, mpsc::error::TrySendError::Full(_)) {
                    self.close_now(close_code::TOO_SLOW);
                }
                false
            }
        }
    }
}

#[derive(Default)]
pub struct Hub {
    conns: Mutex<HashMap<ConnId, ConnHandle>>,
    next: AtomicU64,
}

impl Hub {
    fn conns(&self) -> Option<MutexGuard<'_, HashMap<ConnId, ConnHandle>>> {
        self.conns.lock().ok()
    }

    pub fn next_id(&self) -> ConnId {
        self.next.fetch_add(1, Ordering::Relaxed) + 1
    }

    // A device has one live connection: a new one replaces the old with 4409.
    pub fn register(&self, id: ConnId, handle: ConnHandle) {
        let Some(mut conns) = self.conns() else {
            handle.close_now(close_code::GOING_AWAY);
            return;
        };
        let replaced: Vec<ConnId> = conns
            .iter()
            .filter(|(_, conn)| conn.device_id == handle.device_id)
            .map(|(id, _)| *id)
            .collect();
        for old in replaced {
            if let Some(conn) = conns.remove(&old) {
                conn.close_now(close_code::REPLACED);
            }
        }
        conns.insert(id, handle);
    }

    pub fn remove(&self, id: ConnId) -> bool {
        self.conns()
            .and_then(|mut conns| conns.remove(&id))
            .is_some()
    }

    pub fn conn_of(&self, device_id: &str) -> Option<ConnId> {
        self.conns()?
            .iter()
            .find(|(_, conn)| conn.device_id == device_id)
            .map(|(id, _)| *id)
    }

    // Pings the device too, so one that is there answers.
    pub fn mark(&self, device_id: &str) -> Mark {
        Mark(self.conns().and_then(|conns| {
            let (id, conn) = conns.iter().find(|(_, conn)| conn.device_id == device_id)?;
            conn.pulse.ping.notify_one();
            Some((*id, conn.pulse.heard.load(Ordering::Acquire)))
        }))
    }

    // Whether the device was heard since the mark. A connection that opened after it counts.
    pub fn is_here(&self, device_id: &str, since: Mark) -> bool {
        self.conns().is_some_and(|conns| {
            conns
                .iter()
                .find(|(_, conn)| conn.device_id == device_id)
                .is_some_and(|(id, conn)| {
                    let before = since.0.filter(|(marked, _)| marked == id);
                    !conn.is_away
                        && before.is_none_or(|(_, heard)| {
                            conn.pulse.heard.load(Ordering::Acquire) > heard
                        })
                })
        })
    }

    pub fn set_away(&self, id: ConnId, is_away: bool) {
        if let Some(mut conns) = self.conns()
            && let Some(conn) = conns.get_mut(&id)
        {
            conn.is_away = is_away;
        }
    }

    pub fn pictures(&self, id: ConnId) -> Option<Pictures> {
        self.conns()?.get(&id)?.pictures.clone().map(Pictures)
    }

    pub fn count(&self) -> usize {
        self.conns().map_or(0, |conns| conns.len())
    }

    pub fn desktop_count(&self) -> usize {
        self.conns().map_or(0, |conns| {
            conns.values().filter(|conn| conn.desktop).count()
        })
    }

    pub fn send(&self, id: ConnId, envelope: Envelope) {
        let Some(frame) = encode(&envelope) else {
            return;
        };
        let Some(mut conns) = self.conns() else {
            return;
        };
        if conns.get(&id).is_some_and(|conn| !conn.push(frame)) {
            conns.remove(&id);
        }
    }

    // For a reply that may wait until nothing else has to go out.
    pub fn send_later(&self, id: ConnId, envelope: Envelope) {
        let pieces = self
            .conns()
            .and_then(|conns| conns.get(&id)?.pieces.clone());
        let Some(pieces) = pieces else {
            return self.send(id, envelope);
        };
        let Some(frame) = encode(&envelope) else {
            return;
        };
        let Body::Reply { id: request, .. } = envelope.body else {
            return;
        };
        if let Err(mpsc::error::TrySendError::Full(_)) = pieces.try_send(frame) {
            let error = ProtocolError::new(
                ErrorCode::RateLimited,
                "Ask for fewer pieces of files at once.",
            );
            self.send(id, Envelope::reply(request, Outcome::Error { error }));
        }
    }

    fn send_where(&self, event: &Event, keep: impl Fn(&ConnHandle) -> bool) {
        let Some(frame) = encode(&Envelope::event(event.clone())) else {
            return;
        };
        let Some(mut conns) = self.conns() else {
            return;
        };
        let dropped: Vec<ConnId> = conns
            .iter()
            .filter(|(_, conn)| keep(conn) && !conn.push(Arc::clone(&frame)))
            .map(|(id, _)| *id)
            .collect();
        for id in dropped {
            conns.remove(&id);
        }
    }

    // Desktop-only events never reach a phone, so routing by kind lives here rather than in every caller.
    pub fn broadcast(&self, event: &Event) {
        let desktops_only = event.is_desktop_only();
        self.send_where(event, |conn| conn.desktop || !desktops_only);
    }

    pub fn send_to_watchers(&self, thread_id: &str, event: &Event) {
        let desktops_only = event.is_desktop_only();
        self.send_where(event, |conn| {
            (conn.desktop || !desktops_only) && conn.watched.contains(thread_id)
        });
    }

    // None when the connection already watches MAX_WATCHED threads; otherwise whether the set changed.
    pub fn watch(&self, id: ConnId, thread_id: &str) -> Option<bool> {
        let mut conns = self.conns()?;
        let conn = conns.get_mut(&id)?;
        if conn.watched.contains(thread_id) {
            return Some(false);
        }
        if conn.watched.len() >= MAX_WATCHED {
            return None;
        }
        Some(conn.watched.insert(thread_id.to_owned()))
    }

    pub fn unwatch(&self, id: ConnId, thread_id: &str) -> bool {
        self.conns()
            .as_mut()
            .and_then(|conns| conns.get_mut(&id))
            .is_some_and(|conn| conn.watched.remove(thread_id))
    }

    pub fn watch_set(&self) -> Vec<String> {
        self.conns()
            .map(|conns| {
                conns
                    .values()
                    .flat_map(|conn| conn.watched.iter().cloned())
                    .collect::<BTreeSet<_>>()
                    .into_iter()
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn subscribe_terminal(&self, id: ConnId, terminal: u32) -> bool {
        self.conns()
            .as_mut()
            .and_then(|conns| conns.get_mut(&id))
            .is_some_and(|conn| conn.terminals.insert(terminal))
    }

    pub fn has_terminal_watchers(&self, terminal: u32) -> bool {
        self.conns().is_some_and(|conns| {
            conns
                .values()
                .any(|conn| conn.terminals.contains(&terminal))
        })
    }

    pub fn send_to_terminal(&self, terminal: u32, event: &Event) {
        self.send_where(event, |conn| conn.terminals.contains(&terminal));
    }

    pub fn forget_terminal(&self, terminal: u32) {
        if let Some(mut conns) = self.conns() {
            for conn in conns.values_mut() {
                conn.terminals.remove(&terminal);
            }
        }
    }

    pub fn peers(&self) -> HashMap<String, PeerKind> {
        self.conns()
            .map(|conns| {
                conns
                    .values()
                    .map(|conn| (conn.device_id.clone(), conn.peer))
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn close_device(&self, device_id: &str, code: u16, notice: Option<&Event>) -> usize {
        self.close_matching(|conn| conn.device_id == device_id, code, notice)
    }

    pub fn close_all(&self, code: u16, notice: Option<&Event>) -> usize {
        self.close_matching(|_| true, code, notice)
    }

    fn close_matching(
        &self,
        matches: impl Fn(&ConnHandle) -> bool,
        code: u16,
        notice: Option<&Event>,
    ) -> usize {
        let Some(mut conns) = self.conns() else {
            return 0;
        };
        let ids: Vec<ConnId> = conns
            .iter()
            .filter(|(_, conn)| matches(conn))
            .map(|(id, _)| *id)
            .collect();
        let notice = notice.and_then(|event| encode(&Envelope::event(event.clone())));
        for id in &ids {
            if let Some(conn) = conns.remove(id) {
                if let Some(frame) = &notice {
                    conn.push(Arc::clone(frame));
                }
                conn.close_after_queue(code);
            }
        }
        ids.len()
    }
}

#[cfg(test)]
pub fn test_conn(device: &str) -> (ConnHandle, mpsc::Receiver<PictureFrame>) {
    let (tx, _) = mpsc::channel(QUEUE_LEN);
    let (close, _) = watch::channel(None);
    let (pictures, frames) = mpsc::channel(1);
    let conn = ConnHandle::new(
        device.into(),
        PeerKind::Local,
        false,
        tx,
        close,
        Arc::default(),
    );
    (conn.with_pictures(pictures), frames)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn conn(
        device: &str,
    ) -> (
        ConnHandle,
        mpsc::Receiver<Outgoing>,
        watch::Receiver<Option<u16>>,
    ) {
        let (tx, rx) = mpsc::channel(QUEUE_LEN);
        let (close, close_rx) = watch::channel(None);
        let queued = Arc::new(AtomicUsize::new(0));
        (
            ConnHandle::new(device.into(), PeerKind::Local, false, tx, close, queued),
            rx,
            close_rx,
        )
    }

    #[test]
    fn desktop_events_reach_only_desktops() {
        let hub = Hub::default();
        let (phone, mut phone_rx, _) = conn("phone");
        let (tx, mut desktop_rx) = mpsc::channel(QUEUE_LEN);
        let (close, _close_rx) = watch::channel(None);
        let desktop = ConnHandle::new(
            "mac".into(),
            PeerKind::Local,
            true,
            tx,
            close,
            Arc::default(),
        );
        hub.register(1, phone);
        hub.register(2, desktop);
        hub.watch(1, "t1");
        hub.watch(2, "t1");
        hub.broadcast(&Event::DesktopProjects { projects: vec![] });
        let items = Event::DesktopItems {
            thread_id: "t1".into(),
            sub_thread_id: None,
            items: vec![],
            removed: vec![],
            reset: false,
        };
        hub.send_to_watchers("t1", &items);
        hub.broadcast(&Event::DesktopStatus { ready: true });
        assert_eq!(hub.desktop_count(), 1);
        let received =
            |rx: &mut mpsc::Receiver<Outgoing>| std::iter::from_fn(|| rx.try_recv().ok()).count();
        assert_eq!(received(&mut phone_rx), 1);
        assert_eq!(received(&mut desktop_rx), 3);
    }

    #[test]
    fn a_second_connection_replaces_the_first() {
        let hub = Hub::default();
        let (first, _rx1, close1) = conn("d1");
        let (second, _rx2, close2) = conn("d1");
        hub.register(1, first);
        hub.register(2, second);
        assert_eq!(*close1.borrow(), Some(close_code::REPLACED));
        assert_eq!(*close2.borrow(), None);
        assert_eq!(hub.count(), 1);
    }

    #[test]
    fn a_full_queue_closes_with_4408() {
        let hub = Hub::default();
        let (handle, _rx, close) = conn("d1");
        hub.register(1, handle);
        for _ in 0..QUEUE_LEN {
            hub.broadcast(&Event::DesktopStatus { ready: true });
        }
        assert_eq!(*close.borrow(), None);
        hub.broadcast(&Event::DesktopStatus { ready: true });
        assert_eq!(*close.borrow(), Some(close_code::TOO_SLOW));
        assert_eq!(hub.count(), 0);
    }

    #[test]
    fn transcript_events_reach_only_watchers() {
        let hub = Hub::default();
        let (watching, mut rx1, _c1) = conn("d1");
        let (other, mut rx2, _c2) = conn("d2");
        hub.register(1, watching);
        hub.register(2, other);
        assert_eq!(hub.watch(1, "t1"), Some(true));
        assert_eq!(hub.watch_set(), vec!["t1".to_string()]);
        let event = Event::ThreadRemoved {
            thread_id: "t1".into(),
        };
        hub.send_to_watchers("t1", &event);
        assert!(rx1.try_recv().is_ok());
        assert!(rx2.try_recv().is_err());
    }

    #[test]
    fn closing_a_device_sends_the_notice_first() {
        let hub = Hub::default();
        let (handle, mut rx, _close) = conn("d1");
        hub.register(1, handle);
        let notice = Event::DesktopStatus { ready: false };
        assert_eq!(
            hub.close_device("d1", close_code::REVOKED, Some(&notice)),
            1
        );
        assert!(matches!(rx.try_recv(), Ok(Outgoing::Frame(_))));
        assert!(matches!(
            rx.try_recv(),
            Ok(Outgoing::Close(close_code::REVOKED))
        ));
        assert_eq!(hub.count(), 0);
    }

    #[test]
    fn queued_bytes_are_capped_too() {
        let hub = Hub::default();
        let (handle, _rx, close) = conn("d1");
        hub.register(1, handle);
        let big = Event::TerminalOutput {
            terminal_id: "1".into(),
            data: "x".repeat(1024 * 1024),
        };
        for _ in 0..15 {
            hub.broadcast(&big);
        }
        assert_eq!(*close.borrow(), None);
        hub.broadcast(&big);
        hub.broadcast(&big);
        assert_eq!(*close.borrow(), Some(close_code::TOO_SLOW));
        assert_eq!(hub.count(), 0);
    }

    #[test]
    fn a_reply_too_large_for_a_frame_becomes_too_large() {
        let huge = Event::TerminalOutput {
            terminal_id: "1".into(),
            data: "x".repeat(MAX_PLAINTEXT_BYTES),
        };
        assert!(encode(&Envelope::event(huge)).is_none());
        let reply = Envelope::reply(
            "r7",
            Outcome::Ok {
                result: Box::new(mood_protocol::CommandResult::TerminalOpen {
                    terminal_id: "x".repeat(MAX_PLAINTEXT_BYTES),
                }),
            },
        );
        let frame = encode(&reply).unwrap();
        let back: Envelope = serde_json::from_slice(&frame).unwrap();
        let Body::Reply {
            id,
            outcome: Outcome::Error { error },
        } = back.body
        else {
            panic!("expected an error reply");
        };
        assert_eq!(id, "r7");
        assert_eq!(error.code, ErrorCode::TooLarge);
    }

    #[test]
    fn a_connection_watches_at_most_the_cap() {
        let hub = Hub::default();
        let (handle, _rx, _close) = conn("d1");
        hub.register(1, handle);
        for index in 0..MAX_WATCHED {
            assert_eq!(hub.watch(1, &format!("t{index}")), Some(true));
        }
        assert_eq!(hub.watch(1, "t0"), Some(false));
        assert_eq!(hub.watch(1, "one-more"), None);
        assert!(hub.unwatch(1, "t0"));
        assert_eq!(hub.watch(1, "one-more"), Some(true));
    }

    #[tokio::test]
    async fn pieces_wait_beside_the_queue_and_too_many_are_refused() {
        let (tx, mut queue) = mpsc::channel(QUEUE_LEN);
        let (close, _closed) = watch::channel(None);
        let (pieces, mut waiting) = mpsc::channel(MAX_WAITING_PIECES);
        let conn = ConnHandle::new(
            "phone".into(),
            PeerKind::Local,
            false,
            tx,
            close,
            Arc::default(),
        );
        let hub = Hub::default();
        let id = hub.next_id();
        hub.register(id, conn.with_pieces(pieces));
        let reply = |name: usize| {
            let result = Box::new(mood_protocol::CommandResult::WatchThread);
            Envelope::reply(name.to_string(), Outcome::Ok { result })
        };
        for name in 0..MAX_WAITING_PIECES {
            hub.send_later(id, reply(name));
        }
        assert!(queue.try_recv().is_err());
        hub.send_later(id, reply(99));
        let Ok(Outgoing::Frame(refused)) = queue.try_recv() else {
            panic!("no answer");
        };
        let refused = String::from_utf8_lossy(&refused).into_owned();
        assert!(refused.contains("\"99\"") && refused.contains("rateLimited"));
        assert!(waiting.try_recv().is_ok());
    }
}
