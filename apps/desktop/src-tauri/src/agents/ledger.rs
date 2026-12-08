use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use super::approval::{AllowRule, PendingApproval};
use super::question::PendingQuestion;

#[derive(Debug, Clone, PartialEq)]
pub enum TurnPhase {
    Idle,
    Running {
        message_id: String,
        interrupt_requested: bool,
        provider_turn_id: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub enum Anchor {
    // Uuids of the last main-chain assistant message before and after the prompt's turn.
    Claude {
        before: Option<String>,
        after: Option<String>,
    },
    Codex {
        turn_id: String,
    },
}

#[derive(Debug)]
pub struct Ledger {
    pub provider_id: Option<String>,
    pub turn: TurnPhase,
    pub last_activity: Instant,
    pub head: Option<String>,
    pub anchors: HashMap<String, Anchor>,
    pub approvals: HashMap<String, PendingApproval>,
    pub questions: HashMap<String, PendingQuestion>,
    // Kept across process restarts, for as long as the app has the session open.
    pub allowed: Vec<AllowRule>,
    // The working folder and the extra folders: where a remembered file-tool rule applies.
    pub roots: Vec<PathBuf>,
}

impl Ledger {
    pub fn is_running(&self) -> bool {
        matches!(self.turn, TurnPhase::Running { .. })
    }

    pub fn begin_turn(&mut self, message_id: &str) {
        self.turn = TurnPhase::Running {
            message_id: message_id.to_string(),
            interrupt_requested: false,
            provider_turn_id: None,
        };
        self.last_activity = Instant::now();
    }

    pub fn end_turn(&mut self) -> bool {
        let stopped = matches!(
            self.turn,
            TurnPhase::Running {
                interrupt_requested: true,
                ..
            }
        );
        if let TurnPhase::Running { message_id, .. } = &self.turn
            && let Some(Anchor::Claude { after, .. }) = self.anchors.get_mut(message_id)
        {
            *after = self.head.clone();
        }
        self.turn = TurnPhase::Idle;
        self.last_activity = Instant::now();
        stopped
    }

    pub fn request_interrupt(&mut self) -> Option<Option<String>> {
        match &mut self.turn {
            TurnPhase::Running {
                interrupt_requested,
                provider_turn_id,
                ..
            } => {
                *interrupt_requested = true;
                Some(provider_turn_id.clone())
            }
            TurnPhase::Idle => None,
        }
    }

    pub fn set_provider_turn(&mut self, turn_id: &str) {
        if let TurnPhase::Running {
            provider_turn_id,
            message_id,
            ..
        } = &mut self.turn
        {
            *provider_turn_id = Some(turn_id.to_string());
            self.anchors.insert(
                message_id.clone(),
                Anchor::Codex {
                    turn_id: turn_id.to_string(),
                },
            );
        }
    }
}

#[derive(Clone)]
pub struct SharedLedger(Arc<Mutex<Ledger>>);

impl SharedLedger {
    pub fn new(provider_id: Option<String>) -> Self {
        Self(Arc::new(Mutex::new(Ledger {
            provider_id,
            turn: TurnPhase::Idle,
            last_activity: Instant::now(),
            head: None,
            anchors: HashMap::new(),
            approvals: HashMap::new(),
            questions: HashMap::new(),
            allowed: Vec::new(),
            roots: Vec::new(),
        })))
    }

    // A poisoned lock only means a reader task panicked mid-update; the ledger is still usable.
    pub fn lock(&self) -> MutexGuard<'_, Ledger> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn end_turn_records_claude_head_and_reports_stop() {
        let ledger = SharedLedger::new(None);
        let mut state = ledger.lock();
        state.head = Some("h0".into());
        state.anchors.insert(
            "m1".into(),
            Anchor::Claude {
                before: Some("h0".into()),
                after: None,
            },
        );
        state.begin_turn("m1");
        state.head = Some("h1".into());
        assert_eq!(state.request_interrupt(), Some(None));
        assert!(state.end_turn());
        assert_eq!(
            state.anchors["m1"],
            Anchor::Claude {
                before: Some("h0".into()),
                after: Some("h1".into())
            }
        );
        assert!(!state.is_running());
        assert_eq!(state.request_interrupt(), None);
    }
}
