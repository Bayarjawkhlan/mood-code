use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

use mood_protocol::envelope::close_code;
use mood_protocol::{Envelope, Event};
use tokio::sync::{mpsc, watch};

use super::net::PeerKind;

pub type ConnId = u64;
pub const QUEUE_LEN: usize = 256;

pub enum Outgoing {
    Envelope(Box<Envelope>),
    Close(u16),
}

pub struct ConnHandle {
    pub device_id: String,
    pub peer: PeerKind,
    tx: mpsc::Sender<Outgoing>,
    close: watch::Sender<Option<u16>>,
    watched: HashSet<String>,
    terminals: HashSet<u32>,
}

impl ConnHandle {
    pub fn new(
        device_id: String,
        peer: PeerKind,
        tx: mpsc::Sender<Outgoing>,
        close: watch::Sender<Option<u16>>,
    ) -> Self {
        Self {
            device_id,
            peer,
            tx,
            close,
            watched: HashSet::new(),
            terminals: HashSet::new(),
        }
    }

    fn close_now(&self, code: u16) {
        let _ = self.close.send(Some(code));
    }

    // Queued after what is already waiting, so a notice sent just before still goes out first.
    fn close_after_queue(&self, code: u16) {
        if self.tx.try_send(Outgoing::Close(code)).is_err() {
            self.close_now(code);
        }
    }

    fn push(&self, envelope: Envelope) -> bool {
        match self.tx.try_send(Outgoing::Envelope(Box::new(envelope))) {
            Ok(()) => true,
            Err(mpsc::error::TrySendError::Full(_)) => {
                self.close_now(close_code::TOO_SLOW);
                false
            }
            Err(mpsc::error::TrySendError::Closed(_)) => false,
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

    pub fn count(&self) -> usize {
        self.conns().map_or(0, |conns| conns.len())
    }

    pub fn send(&self, id: ConnId, envelope: Envelope) {
        let Some(mut conns) = self.conns() else {
            return;
        };
        let full = conns.get(&id).is_some_and(|conn| !conn.push(envelope));
        if full && conns.get(&id).is_some_and(|conn| conn.tx.capacity() == 0) {
            conns.remove(&id);
        }
    }

    fn send_where(&self, event: &Event, keep: impl Fn(&ConnHandle) -> bool) {
        let Some(mut conns) = self.conns() else {
            return;
        };
        let mut slow = Vec::new();
        for (id, conn) in conns.iter() {
            if keep(conn) && !conn.push(Envelope::event(event.clone())) && conn.tx.capacity() == 0 {
                slow.push(*id);
            }
        }
        for id in slow {
            conns.remove(&id);
        }
    }

    pub fn broadcast(&self, event: &Event) {
        self.send_where(event, |_| true);
    }

    pub fn send_to_watchers(&self, thread_id: &str, event: &Event) {
        self.send_where(event, |conn| conn.watched.contains(thread_id));
    }

    pub fn set_watch(&self, id: ConnId, thread_id: &str, on: bool) {
        if let Some(conn) = self.conns().as_mut().and_then(|conns| conns.get_mut(&id)) {
            if on {
                conn.watched.insert(thread_id.to_owned());
            } else {
                conn.watched.remove(thread_id);
            }
        }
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
        for id in &ids {
            if let Some(conn) = conns.remove(id) {
                if let Some(event) = notice {
                    conn.push(Envelope::event(event.clone()));
                }
                conn.close_after_queue(code);
            }
        }
        ids.len()
    }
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
        (
            ConnHandle::new(device.into(), PeerKind::Local, tx, close),
            rx,
            close_rx,
        )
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
        hub.set_watch(1, "t1", true);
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
        assert!(matches!(rx.try_recv(), Ok(Outgoing::Envelope(_))));
        assert!(matches!(
            rx.try_recv(),
            Ok(Outgoing::Close(close_code::REVOKED))
        ));
        assert_eq!(hub.count(), 0);
    }
}
