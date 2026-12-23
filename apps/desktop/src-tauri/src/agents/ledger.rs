use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Instant;

use super::ApprovalDecision;
use super::approval::{AllowRule, PendingApproval};
use super::question::PendingQuestion;
use crate::automation::rules::{Reach, StandingRule};
use crate::memory::ProjectInput;

const READ_ONLY_REFUSAL: &str = "This is a read-only look around. Read files, or use git -C <project> with log, status, diff or show, and gh issue, \
     pr and run with list or view and --repo, one command at a time without pipes.";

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
    // The automation this session is a run of, and what its owner always allows in it.
    pub automation: Option<String>,
    pub standing: Vec<StandingRule>,
    // A bot's chat works for other people too, and what the owner always allows is not theirs.
    pub is_own_turn: bool,
    // A bot looking around: nobody is asked, and only a few reading commands run, inside this reach.
    pub read_only: Option<Reach>,
    // People other than the owner read what this thread answers, so the owner's notes stay out of it.
    pub is_shared: bool,
    // The turn works for someone other than the owner, so it reads only in its own folders unless the owner approves.
    pub is_limited: bool,
    // The working folder and the extra folders: where a remembered file-tool rule applies.
    pub roots: Vec<PathBuf>,
    pub is_locked: bool,
    // The project it answers another one's question about; every turn stays limited to that project's folder.
    pub asks: Option<ProjectInput>,
}

const LOCKED_REFUSAL: &str = "This thread is read only. Work with the files you can read.";

impl Ledger {
    // Every adapter hands its requests in here. False when a standing rule or a read-only thread answered, so nobody is
    // asked.
    pub fn ask(&mut self, request_id: String, pending: PendingApproval) -> bool {
        if self.is_locked {
            let _ = pending.answer(ApprovalDecision::Deny, Some(LOCKED_REFUSAL));
            return false;
        }
        if let Some(reach) = &self.read_only {
            let answer = if crate::bots::may_run(&pending.facts, reach) {
                pending.answer(ApprovalDecision::Once, None)
            } else {
                pending.answer(ApprovalDecision::Deny, Some(READ_ONLY_REFUSAL))
            };
            if let Err(error) = answer {
                eprintln!("A look around could not be answered: {error}");
            }
            return false;
        }
        if self.is_own_turn
            && self
                .standing
                .iter()
                .any(|standing| standing.rule.allows(&pending.facts))
        {
            let _ = pending.answer(ApprovalDecision::Once, None);
            return false;
        }
        self.approvals.insert(request_id, pending);
        true
    }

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
            automation: None,
            standing: Vec::new(),
            is_own_turn: true,
            read_only: None,
            is_shared: false,
            is_limited: false,
            roots: Vec::new(),
            is_locked: false,
            asks: None,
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
    use serde_json::json;
    use tokio::sync::mpsc;

    use super::*;
    use crate::agents::approval::{Replies, claude_facts};
    use crate::automation::rules::RuleKind;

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

    #[test]
    fn a_locked_session_refuses_everything_and_asks_nobody() {
        let ledger = SharedLedger::new(None);
        let mut state = ledger.lock();
        state.is_locked = true;
        state.standing = vec![push_rule()];
        let (stdin, mut sent) = mpsc::unbounded_channel();
        assert!(!state.ask("a".into(), pending("git push", &stdin)));
        assert!(state.approvals.is_empty());
        assert_eq!(sent.try_recv().unwrap(), "deny");
        assert!(sent.try_recv().is_err());
    }

    fn pending(command: &str, stdin: &mpsc::UnboundedSender<String>) -> PendingApproval {
        PendingApproval {
            facts: claude_facts("Bash", &json!({ "command": command }), &[]),
            replies: Replies {
                once: "once".into(),
                session: "session".into(),
                deny: "deny".into(),
                reason_at: None,
            },
            remember: None,
            stdin: stdin.clone(),
        }
    }

    fn push_rule() -> StandingRule {
        StandingRule {
            id: "r1".into(),
            created_at: 1,
            rule: RuleKind::CommandPrefix {
                tool: "Bash".into(),
                prefix: "git push".into(),
            },
        }
    }

    #[test]
    fn a_standing_rule_answers_once_and_anything_else_waits() {
        let ledger = SharedLedger::new(None);
        let mut state = ledger.lock();
        state.standing = vec![push_rule()];
        let (stdin, mut sent) = mpsc::unbounded_channel();
        let mut ask = |command: &str| state.ask(command.into(), pending(command, &stdin));
        assert!(!ask("git push origin main"));
        assert!(ask("git push origin main && rm -rf ~"));
        assert_eq!(sent.try_recv().unwrap(), "once");
        assert!(sent.try_recv().is_err());
        assert_eq!(state.approvals.len(), 1);
    }

    #[test]
    fn what_the_owner_always_allows_does_not_count_for_someone_elses_request() {
        let ledger = SharedLedger::new(None);
        let mut state = ledger.lock();
        state.standing = vec![push_rule()];
        state.is_own_turn = false;
        let (stdin, mut sent) = mpsc::unbounded_channel();
        assert!(state.ask("1".into(), pending("git push origin main", &stdin)));
        assert!(sent.try_recv().is_err());
    }

    #[test]
    fn a_look_around_asks_nobody_and_changes_nothing() {
        let ledger = SharedLedger::new(None);
        let mut state = ledger.lock();
        state.standing = vec![push_rule()];
        state.read_only = Some(Reach::default());
        let (stdin, mut sent) = mpsc::unbounded_channel();
        assert!(!state.ask("1".into(), pending("git push origin main", &stdin)));
        assert!(!state.ask("2".into(), pending("git log --oneline", &stdin)));
        assert_eq!(sent.try_recv().unwrap(), "deny");
        assert_eq!(sent.try_recv().unwrap(), "once");
        assert!(state.approvals.is_empty());
    }
}
