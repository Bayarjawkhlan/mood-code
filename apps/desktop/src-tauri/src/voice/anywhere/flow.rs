use std::time::Duration;

use serde::Serialize;

use super::key::{Gesture, Key, KeyEvent};
use super::paste::{Delivery, Why};
use super::transcript::Transcript;
use crate::voice::dictation::{DictationEvent, Outcome};
use crate::voice::microphone::Refusal;

const DONE: Duration = Duration::from_millis(800);
const COPIED: Duration = Duration::from_secs(4);
const NOTHING_HEARD: Duration = Duration::from_secs(2);
// The page answers within a few milliseconds. One that never does shows nothing, and nobody would see the microphone.
const PILL_ANSWERS: Duration = Duration::from_secs(2);
// The system can be a moment behind its own key event, so one look is not enough.
const LOOKS_WITHOUT_KEY: u8 = 2;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Trouble {
    MicrophoneNotAllowed,
    NoMicrophone,
    MicrophoneBusy,
    AlreadyRecording,
    NoModel,
    Other { message: String },
}

impl From<Refusal> for Trouble {
    fn from(refusal: Refusal) -> Self {
        match refusal {
            Refusal::NotAllowed => Self::MicrophoneNotAllowed,
            Refusal::NoMicrophone => Self::NoMicrophone,
            Refusal::MicrophoneBusy => Self::MicrophoneBusy,
            Refusal::AlreadyRecording => Self::AlreadyRecording,
        }
    }
}

// Everything the pill's page is told. The dictated text is not part of it.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum View {
    Listening { level: f32 },
    Writing,
    Done,
    Copied,
    NothingHeard,
    Kept { why: Why },
    Failed { trouble: Trouble },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Look {
    pub is_key_held: bool,
    // The screen is locked, or somebody else uses the computer.
    pub is_away: bool,
    pub has_slept: bool,
    pub is_pill_shown: bool,
}

#[derive(Debug)]
pub enum Event {
    Key(KeyEvent),
    // The pill's X and the Escape key.
    Dismiss,
    // The pill's red button.
    Stop,
    // The pill's button for a text that is on no clipboard yet.
    Copy,
    PillFailed,
    PillSaw(u64),
    Heard { run: u64, event: DictationEvent },
    // The microphone did not open.
    NotStarted { run: u64, trouble: Option<Trouble> },
    Delivered { run: u64, delivery: Delivery },
    Looked(Look),
    SwitchedOff,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Act {
    Start {
        run: u64,
    },
    Stop {
        id: u64,
    },
    Cancel {
        id: u64,
    },
    Deliver {
        run: u64,
        text: String,
        may_paste: bool,
    },
    Copy {
        run: u64,
        text: String,
    },
    CancelDelivery,
    PillFailed,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
enum Stage {
    #[default]
    Idle,
    Listening,
    Writing,
    Delivering,
}

#[derive(Debug, Default)]
pub struct Flow {
    key: Key,
    stage: Stage,
    run: u64,
    // The dictation's own id, known before its microphone opens.
    id: Option<u64>,
    transcript: Transcript,
    copy_only: bool,
    // On its way out, until it is known where it went.
    sent: String,
    kept: Option<(String, Why)>,
    looks_without_key: u8,
    seen_by: Option<Duration>,
    first_version: u64,
    view: Option<View>,
    version: u64,
    view_until: Option<Duration>,
}

impl Flow {
    pub fn after(run: u64) -> Self {
        Self {
            run,
            ..Self::default()
        }
    }

    pub fn view(&self) -> Option<&View> {
        self.view.as_ref()
    }

    // Goes up with every change of the view.
    pub fn version(&self) -> u64 {
        self.version
    }

    pub fn wants_escape(&self) -> bool {
        self.stage != Stage::Idle
    }

    // A microphone or its engine works for the current run.
    pub(super) fn is_dictating(&self) -> bool {
        matches!(self.stage, Stage::Listening | Stage::Writing)
    }

    // While this is true somebody has to send `Looked` a few times a second.
    pub fn wants_looks(&self) -> bool {
        self.key.is_down() || self.is_dictating()
    }

    pub fn next_wake(&self) -> Option<Duration> {
        [self.key.deadline(), self.view_until, self.seen_by]
            .into_iter()
            .flatten()
            .min()
    }

    pub fn wake(&mut self, now: Duration) -> Vec<Act> {
        if self.view_until.is_some_and(|until| now >= until) {
            self.rest();
        }
        if self.seen_by.is_some_and(|until| now >= until) {
            return self.pill_failed();
        }
        let gesture = self.key.due(now);
        self.follow(gesture, now)
    }

    // Call `wake` with the same time first.
    pub fn handle(&mut self, event: Event, now: Duration) -> Vec<Act> {
        match event {
            Event::Key(event) => {
                self.looks_without_key = 0;
                let gesture = self.key.hear(event, now);
                self.follow(gesture, now)
            }
            Event::Dismiss => match self.stage {
                Stage::Listening | Stage::Writing => self.drop_dictation(),
                Stage::Delivering => vec![Act::CancelDelivery],
                Stage::Idle => {
                    if matches!(self.view, Some(View::Kept { .. })) {
                        self.kept = None;
                    }
                    self.rest();
                    Vec::new()
                }
            },
            Event::Copy => {
                if self.stage != Stage::Idle {
                    return Vec::new();
                }
                let Some((text, _)) = self.kept.take() else {
                    return Vec::new();
                };
                self.run += 1;
                self.stage = Stage::Delivering;
                self.sent.clone_from(&text);
                vec![Act::Copy {
                    run: self.run,
                    text,
                }]
            }
            Event::PillFailed => self.pill_failed(),
            Event::Stop => {
                self.key.over();
                self.finish(now)
            }
            Event::PillSaw(version) => {
                if version >= self.first_version {
                    self.seen_by = None;
                }
                Vec::new()
            }
            Event::Heard { run, event } if run == self.run && self.is_dictating() => {
                self.heard(event, now)
            }
            // Nobody waits for this one any more, and its microphone may be about to open.
            Event::Heard {
                event: DictationEvent::Starting { id },
                ..
            } => vec![Act::Cancel { id }],
            Event::NotStarted { run, trouble } if run == self.run && self.is_dictating() => {
                self.end();
                match trouble {
                    Some(trouble) => self.show(Some(View::Failed { trouble })),
                    None => self.show_for(View::NothingHeard, NOTHING_HEARD, now),
                }
                Vec::new()
            }
            Event::Delivered { run, delivery }
                if run == self.run && self.stage == Stage::Delivering =>
            {
                let sent = std::mem::take(&mut self.sent);
                self.end();
                match delivery {
                    Delivery::Pasted => self.show_for(View::Done, DONE, now),
                    Delivery::Copied => self.show_for(View::Copied, COPIED, now),
                    Delivery::Kept { why } => {
                        let text = match self.kept.take() {
                            Some((before, _)) => format!("{before} {sent}"),
                            None => sent,
                        };
                        self.kept = Some((text, why));
                        self.rest();
                    }
                    Delivery::Cancelled => self.rest(),
                }
                Vec::new()
            }
            Event::Heard { .. } | Event::NotStarted { .. } | Event::Delivered { .. } => Vec::new(),
            Event::Looked(look) => self.looked(look, now),
            Event::SwitchedOff => {
                let mut acts = self.drop_dictation();
                if self.stage == Stage::Delivering {
                    self.end();
                    acts.push(Act::CancelDelivery);
                }
                self.key = Key::default();
                self.rest();
                acts
            }
        }
    }

    fn follow(&mut self, gesture: Option<Gesture>, now: Duration) -> Vec<Act> {
        match gesture {
            None => Vec::new(),
            Some(Gesture::Finish) => self.finish(now),
            Some(Gesture::Cancel) => self.drop_dictation(),
            Some(Gesture::Talk { .. }) if self.stage != Stage::Idle => {
                self.key.over();
                Vec::new()
            }
            Some(Gesture::Talk { .. }) => {
                self.run += 1;
                self.stage = Stage::Listening;
                self.id = None;
                self.transcript = Transcript::default();
                self.copy_only = false;
                self.show(Some(View::Listening { level: 0.0 }));
                self.first_version = self.version;
                self.seen_by = Some(now + PILL_ANSWERS);
                vec![Act::Start { run: self.run }]
            }
        }
    }

    fn heard(&mut self, event: DictationEvent, now: Duration) -> Vec<Act> {
        match event {
            DictationEvent::Starting { id } => self.id = Some(id),
            DictationEvent::Level { level } => {
                if self.stage == Stage::Listening {
                    self.show(Some(View::Listening { level }));
                }
            }
            DictationEvent::Piece { text, revised } => self.transcript.add(text, revised),
            // Quiet, the length limit or a lost microphone can end it while the key is still down.
            DictationEvent::Stopped => self.write(),
            DictationEvent::Finished { outcome } => {
                let text = self.transcript.text();
                if outcome == Outcome::Text && !text.is_empty() {
                    return self.deliver(text, !self.copy_only);
                }
                self.end();
                self.show_for(View::NothingHeard, NOTHING_HEARD, now);
            }
            DictationEvent::Failed { message } => {
                let text = self.transcript.text();
                if !text.is_empty() {
                    return self.deliver(text, false);
                }
                self.end();
                self.show(Some(View::Failed {
                    trouble: Trouble::Other { message },
                }));
            }
        }
        Vec::new()
    }

    fn looked(&mut self, look: Look, now: Duration) -> Vec<Act> {
        let is_listening = self.stage == Stage::Listening;
        if look.is_away || look.has_slept {
            self.copy_only = true;
            self.key.over();
            if is_listening {
                return self.finish(now);
            }
        }
        if is_listening && self.seen_by.is_none() && !look.is_pill_shown {
            self.copy_only = true;
            self.key.over();
            return self.finish(now);
        }
        if look.is_key_held || !self.key.is_down() {
            self.looks_without_key = 0;
            return Vec::new();
        }
        self.looks_without_key += 1;
        if self.looks_without_key < LOOKS_WITHOUT_KEY {
            return Vec::new();
        }
        self.looks_without_key = 0;
        let gesture = self.key.hear(KeyEvent::Up, now);
        self.follow(gesture, now)
    }

    fn write(&mut self) {
        self.stage = Stage::Writing;
        self.seen_by = None;
        self.key.over();
        self.show(Some(View::Writing));
    }

    fn finish(&mut self, now: Duration) -> Vec<Act> {
        if self.stage != Stage::Listening {
            return Vec::new();
        }
        if let Some(id) = self.id {
            self.write();
            return vec![Act::Stop { id }];
        }
        // The microphone is not open. `Starting` finds nobody waiting and cancels it.
        self.end();
        self.show_for(View::NothingHeard, NOTHING_HEARD, now);
        Vec::new()
    }

    fn deliver(&mut self, text: String, may_paste: bool) -> Vec<Act> {
        self.stage = Stage::Delivering;
        self.sent.clone_from(&text);
        vec![Act::Deliver {
            run: self.run,
            text,
            may_paste,
        }]
    }

    fn drop_dictation(&mut self) -> Vec<Act> {
        if !self.is_dictating() {
            return Vec::new();
        }
        let id = self.id;
        self.end();
        self.rest();
        id.map(|id| Act::Cancel { id }).into_iter().collect()
    }

    fn pill_failed(&mut self) -> Vec<Act> {
        let mut acts = self.drop_dictation();
        acts.push(Act::PillFailed);
        acts
    }

    // A text that has no place yet stays in view until somebody decides.
    fn rest(&mut self) {
        let kept = self.kept.as_ref();
        self.show(kept.map(|(_, why)| View::Kept { why: why.clone() }));
    }

    fn end(&mut self) {
        self.stage = Stage::Idle;
        self.id = None;
        self.seen_by = None;
        self.transcript = Transcript::default();
        self.key.over();
    }

    fn show(&mut self, view: Option<View>) {
        self.view_until = None;
        if self.view != view {
            self.view = view;
            self.version += 1;
        }
    }

    fn show_for(&mut self, view: View, time: Duration, now: Duration) {
        self.show(Some(view));
        self.view_until = Some(now + time);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FINE: Look = Look {
        is_key_held: true,
        is_away: false,
        has_slept: false,
        is_pill_shown: true,
    };

    struct Play {
        flow: Flow,
        now: u64,
    }

    impl Play {
        fn new() -> Self {
            Self {
                flow: Flow::default(),
                now: 0,
            }
        }

        fn at(&mut self, now: u64, event: Event) -> Vec<Act> {
            let mut acts = self.wake(now);
            acts.extend(self.flow.handle(event, Duration::from_millis(now)));
            acts
        }

        fn wake(&mut self, now: u64) -> Vec<Act> {
            self.now = now;
            self.flow.wake(Duration::from_millis(now))
        }

        fn key(&mut self, now: u64, event: KeyEvent) -> Vec<Act> {
            self.at(now, Event::Key(event))
        }

        fn heard(&mut self, event: DictationEvent) -> Vec<Act> {
            let run = self.flow.run;
            self.at(self.now, Event::Heard { run, event })
        }

        fn says(&mut self, text: &str) {
            self.heard(DictationEvent::Piece {
                text: text.to_owned(),
                revised: None,
            });
        }

        fn sees(&mut self) {
            let version = self.flow.version();
            self.at(self.now, Event::PillSaw(version));
        }

        // Held since 0, with the microphone open and the pill on screen.
        fn talking() -> Self {
            let mut play = Self::new();
            play.key(0, KeyEvent::Down);
            assert_eq!(play.wake(250), [Act::Start { run: 1 }]);
            play.sees();
            play.heard(DictationEvent::Starting { id: 7 });
            play.heard(DictationEvent::Level { level: 0.5 });
            assert_eq!(play.view(), Some(&View::Listening { level: 0.5 }));
            play
        }

        fn view(&self) -> Option<&View> {
            self.flow.view()
        }
    }

    fn finished(outcome: Outcome) -> DictationEvent {
        DictationEvent::Finished { outcome }
    }

    fn deliver(run: u64, text: &str, may_paste: bool) -> Act {
        Act::Deliver {
            run,
            text: text.to_owned(),
            may_paste,
        }
    }

    #[test]
    fn a_hold_ends_in_a_paste_and_a_check_mark() {
        let mut play = Play::talking();
        play.says("Hello");
        assert_eq!(play.key(2000, KeyEvent::Up), [Act::Stop { id: 7 }]);
        assert_eq!(play.view(), Some(&View::Writing));
        play.heard(DictationEvent::Stopped);
        play.says("world.");
        assert_eq!(
            play.heard(finished(Outcome::Text)),
            [deliver(1, "Hello world.", true)]
        );
        play.at(
            2500,
            Event::Delivered {
                run: 1,
                delivery: Delivery::Pasted,
            },
        );
        assert_eq!(play.view(), Some(&View::Done));
        assert_eq!(play.flow.next_wake(), Some(Duration::from_millis(3300)));
        play.wake(3299);
        assert_eq!(play.view(), Some(&View::Done));
        play.wake(3300);
        assert_eq!(play.view(), None);
        assert_eq!(play.flow.next_wake(), None);
        assert!(!play.flow.wants_looks());
    }

    #[test]
    fn copied_and_nothing_heard_go_away_and_an_error_stays() {
        let mut copied = Play::talking();
        copied.says("Hello");
        copied.key(2000, KeyEvent::Up);
        copied.heard(finished(Outcome::Text));
        let delivery = Delivery::Copied;
        copied.at(3000, Event::Delivered { run: 1, delivery });
        copied.wake(6999);
        assert_eq!(copied.view(), Some(&View::Copied));
        copied.wake(7000);
        assert_eq!(copied.view(), None);

        let mut quiet = Play::talking();
        quiet.key(2000, KeyEvent::Up);
        assert_eq!(quiet.heard(finished(Outcome::NoSpeech)), []);
        assert_eq!(quiet.view(), Some(&View::NothingHeard));
        quiet.wake(4000);
        assert_eq!(quiet.view(), None);

        let mut refused = Play::new();
        refused.key(0, KeyEvent::Down);
        refused.wake(250);
        let trouble = Some(Trouble::NoMicrophone);
        refused.at(300, Event::NotStarted { run: 1, trouble });
        refused.wake(90_000);
        assert!(matches!(refused.view(), Some(View::Failed { .. })));
        assert!(!refused.flow.wants_escape());
        assert_eq!(refused.at(90_001, Event::Dismiss), []);
        assert_eq!(refused.view(), None);
    }

    #[test]
    fn x_and_another_key_throw_the_dictation_away() {
        let mut play = Play::talking();
        assert_eq!(play.at(1000, Event::Dismiss), [Act::Cancel { id: 7 }]);
        assert_eq!(play.view(), None);
        assert_eq!(play.key(1500, KeyEvent::Up), []);
        assert_eq!(
            play.at(
                1600,
                Event::Heard {
                    run: 1,
                    event: finished(Outcome::Text)
                }
            ),
            []
        );

        let mut typed = Play::talking();
        assert_eq!(typed.key(1000, KeyEvent::OtherKey), [Act::Cancel { id: 7 }]);

        let mut writing = Play::talking();
        writing.key(1000, KeyEvent::Up);
        assert_eq!(writing.at(1100, Event::Dismiss), [Act::Cancel { id: 7 }]);
    }

    #[test]
    fn letting_go_before_the_microphone_opens_never_leaves_it_on() {
        let mut play = Play::new();
        play.key(0, KeyEvent::Down);
        play.wake(250);
        assert_eq!(play.key(260, KeyEvent::Up), []);
        assert_eq!(play.view(), Some(&View::NothingHeard));
        assert_eq!(
            play.heard(DictationEvent::Starting { id: 7 }),
            [Act::Cancel { id: 7 }]
        );

        let mut known = Play::new();
        known.key(0, KeyEvent::Down);
        known.wake(250);
        known.heard(DictationEvent::Starting { id: 8 });
        assert_eq!(known.key(260, KeyEvent::Up), [Act::Stop { id: 8 }]);
        let trouble = None;
        known.at(270, Event::NotStarted { run: 1, trouble });
        assert_eq!(known.view(), Some(&View::NothingHeard));
    }

    #[test]
    fn a_lost_key_up_ends_it_after_two_looks() {
        let mut play = Play::talking();
        let gone = Look {
            is_key_held: false,
            ..FINE
        };
        assert_eq!(play.at(1000, Event::Looked(gone)), []);
        assert_eq!(play.at(1250, Event::Looked(FINE)), []);
        assert_eq!(play.at(1500, Event::Looked(gone)), []);
        assert_eq!(play.at(1750, Event::Looked(gone)), [Act::Stop { id: 7 }]);
        assert_eq!(play.view(), Some(&View::Writing));
    }

    #[test]
    fn a_lock_or_sleep_ends_it_and_nothing_is_pasted() {
        for look in [
            Look {
                is_away: true,
                ..FINE
            },
            Look {
                has_slept: true,
                ..FINE
            },
        ] {
            let mut play = Play::talking();
            play.says("Secret");
            assert_eq!(play.at(1000, Event::Looked(look)), [Act::Stop { id: 7 }]);
            assert_eq!(
                play.heard(finished(Outcome::Text)),
                [deliver(1, "Secret", false)]
            );
        }
    }

    #[test]
    fn a_locked_dictation_ends_on_a_lost_pill_and_not_on_a_free_key() {
        let mut play = Play::new();
        play.key(0, KeyEvent::Down);
        play.key(50, KeyEvent::Up);
        play.key(200, KeyEvent::Down);
        assert_eq!(play.key(250, KeyEvent::Up), [Act::Start { run: 1 }]);
        play.sees();
        play.heard(DictationEvent::Starting { id: 7 });
        let free = Look {
            is_key_held: false,
            ..FINE
        };
        for at in 1..20 {
            assert_eq!(play.at(250 + at * 250, Event::Looked(free)), []);
        }
        let hidden = Look {
            is_pill_shown: false,
            ..free
        };
        assert_eq!(play.at(9000, Event::Looked(hidden)), [Act::Stop { id: 7 }]);
    }

    #[test]
    fn a_pill_that_never_shows_turns_the_microphone_off() {
        let mut play = Play::new();
        play.key(0, KeyEvent::Down);
        play.wake(250);
        play.heard(DictationEvent::Starting { id: 7 });
        play.heard(DictationEvent::Level { level: 0.2 });
        assert_eq!(play.at(1000, Event::PillSaw(0)), []);
        assert_eq!(play.wake(2250), [Act::Cancel { id: 7 }, Act::PillFailed]);
        assert_eq!(play.key(3000, KeyEvent::Up), []);
    }

    #[test]
    fn a_dictation_that_stops_by_itself_ignores_the_held_key() {
        let mut play = Play::talking();
        play.says("Long");
        play.heard(DictationEvent::Stopped);
        assert_eq!(play.view(), Some(&View::Writing));
        assert_eq!(play.key(3000, KeyEvent::Up), []);
        assert_eq!(
            play.heard(finished(Outcome::Text)),
            [deliver(1, "Long", true)]
        );
    }

    #[test]
    fn words_heard_before_the_engine_failed_are_copied() {
        let failed = || DictationEvent::Failed {
            message: "Broken".to_owned(),
        };
        let mut play = Play::talking();
        play.says("Kept");
        assert_eq!(play.heard(failed()), [deliver(1, "Kept", false)]);
        let mut empty = Play::talking();
        assert_eq!(empty.heard(failed()), []);
        assert!(matches!(empty.view(), Some(View::Failed { .. })));
    }

    #[test]
    fn a_press_while_the_last_text_is_written_starts_nothing() {
        let mut play = Play::talking();
        play.key(1000, KeyEvent::Up);
        play.key(1100, KeyEvent::Down);
        assert_eq!(play.wake(1400), []);
        assert_eq!(play.key(1500, KeyEvent::Up), []);
        assert_eq!(play.view(), Some(&View::Writing));
    }

    #[test]
    fn switching_it_off_ends_everything() {
        let mut play = Play::talking();
        assert_eq!(play.at(1000, Event::SwitchedOff), [Act::Cancel { id: 7 }]);
        assert_eq!(play.view(), None);
        assert!(!play.flow.wants_looks());
        assert_eq!(play.flow.next_wake(), None);
    }

    fn delivering() -> Play {
        let mut play = Play::talking();
        play.says("Hello");
        play.key(2000, KeyEvent::Up);
        play.heard(finished(Outcome::Text));
        play
    }

    fn delivered(run: u64, delivery: Delivery) -> Event {
        Event::Delivered { run, delivery }
    }

    #[test]
    fn a_delivery_can_be_cancelled_and_ends_when_it_is_switched_off() {
        let mut play = delivering();
        assert!(play.flow.wants_escape());
        assert_eq!(play.at(2010, Event::Dismiss), [Act::CancelDelivery]);
        // The keys may be out already, so what it says next decides.
        play.at(2020, delivered(1, Delivery::Pasted));
        assert_eq!(play.view(), Some(&View::Done));

        let mut cancelled = delivering();
        cancelled.at(2010, Event::Dismiss);
        cancelled.at(2010, delivered(1, Delivery::Cancelled));
        assert_eq!(cancelled.view(), None);
        assert!(!cancelled.flow.wants_escape());

        let mut off = delivering();
        assert_eq!(off.at(2010, Event::SwitchedOff), [Act::CancelDelivery]);
        assert_eq!(off.view(), None);
        assert!(!off.flow.wants_escape());
    }

    #[test]
    fn a_text_without_a_place_stays_until_it_is_copied_or_closed() {
        let why = Why::Password;
        let kept = || Delivery::Kept { why: why.clone() };
        let view = View::Kept { why: why.clone() };
        let mut play = delivering();
        play.at(2100, delivered(1, kept()));
        assert_eq!(play.flow.next_wake(), None);
        assert_eq!(play.view(), Some(&view));

        // Another dictation does not throw it away.
        play.key(3000, KeyEvent::Down);
        assert_eq!(play.wake(3250), [Act::Start { run: 2 }]);
        play.sees();
        play.says("again");
        play.key(4000, KeyEvent::Up);
        play.wake(6000);
        assert_eq!(play.view(), Some(&view));

        let run = play.flow.run + 1;
        let text = "Hello".to_owned();
        assert_eq!(play.at(7000, Event::Copy), [Act::Copy { run, text }]);
        assert_eq!(play.at(7001, Event::Copy), []);
        play.at(7010, delivered(run, kept()));
        assert_eq!(play.view(), Some(&view));
        play.at(7020, Event::Copy);
        play.at(7030, delivered(run + 1, Delivery::Copied));
        assert_eq!(play.view(), Some(&View::Copied));
        play.wake(12_000);
        assert_eq!(play.view(), None);

        let mut closed = delivering();
        closed.at(2100, delivered(1, kept()));
        assert_eq!(closed.at(2200, Event::Dismiss), []);
        assert_eq!(closed.view(), None);
        assert_eq!(closed.at(2300, Event::Copy), []);
    }

    #[test]
    fn a_pill_that_does_not_open_ends_the_dictation_before_the_microphone() {
        let mut play = Play::new();
        play.key(0, KeyEvent::Down);
        assert_eq!(play.wake(250), [Act::Start { run: 1 }]);
        assert_eq!(play.at(250, Event::PillFailed), [Act::PillFailed]);
        assert_eq!(play.view(), None);
        assert_eq!(
            play.heard(DictationEvent::Starting { id: 7 }),
            [Act::Cancel { id: 7 }]
        );
    }

    #[test]
    fn a_dictation_of_an_earlier_runner_is_cancelled_and_not_followed() {
        let mut flow = Flow::after(1 << 32);
        let event = DictationEvent::Starting { id: 9 };
        let now = Duration::ZERO;
        assert_eq!(
            flow.handle(Event::Heard { run: 1, event }, now),
            [Act::Cancel { id: 9 }]
        );
        flow.handle(Event::Key(KeyEvent::Down), now);
        assert_eq!(
            flow.wake(Duration::from_millis(250)),
            [Act::Start { run: (1 << 32) + 1 }]
        );
    }

    #[test]
    fn the_pill_is_never_told_the_text() {
        let view = View::Failed {
            trouble: Trouble::Other {
                message: "Broken".to_owned(),
            },
        };
        assert_eq!(
            serde_json::to_value(view).unwrap(),
            serde_json::json!({ "type": "failed", "trouble": { "type": "other", "message": "Broken" } })
        );
        assert_eq!(
            serde_json::to_value(View::Listening { level: 0.5 }).unwrap(),
            serde_json::json!({ "type": "listening", "level": 0.5 })
        );
    }
}
