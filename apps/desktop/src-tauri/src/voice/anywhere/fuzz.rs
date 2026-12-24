use std::time::Duration;

use super::flow::{Act, Event, Flow, Look};
use super::key::KeyEvent;
use super::paste::{Delivery, Why};
use crate::voice::dictation::{DictationEvent, Outcome};

const SEEDS: u64 = 1500;
// How long a microphone may be open that no dictation belongs to, while its cancel is on the way.
const UNOWNED: u64 = 800;

pub struct Chance(u64);

impl Chance {
    pub fn new(seed: u64) -> Self {
        Self(seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1)
    }

    pub fn below(&mut self, limit: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % limit
    }

    pub fn one_in(&mut self, times: u64) -> bool {
        self.below(times) == 0
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Stage {
    Asked,
    Named { is_stopped: bool },
    Open,
    Stopping,
    Stopped,
    Gone,
}

// As `Dictations` does it: one that is stopped before it opened never opens, and a cancelled one says nothing more.
struct Microphone {
    run: u64,
    id: u64,
    stage: Stage,
}

impl Microphone {
    fn next(&mut self, chance: &mut Chance) -> Option<Event> {
        let run = self.run;
        let heard = |event| Some(Event::Heard { run, event });
        let (stage, event) = match self.stage {
            Stage::Asked => (
                Stage::Named { is_stopped: false },
                heard(DictationEvent::Starting { id: self.id }),
            ),
            Stage::Named { is_stopped } if is_stopped || chance.one_in(8) => {
                (Stage::Gone, Some(Event::NotStarted { run, trouble: None }))
            }
            Stage::Named { .. } => (Stage::Open, None),
            Stage::Open if chance.one_in(3) => {
                let (text, revised) = ("hi".to_owned(), None);
                (Stage::Open, heard(DictationEvent::Piece { text, revised }))
            }
            Stage::Open => (Stage::Open, heard(DictationEvent::Level { level: 0.5 })),
            Stage::Stopping => (Stage::Stopped, heard(DictationEvent::Stopped)),
            Stage::Stopped if chance.one_in(6) => {
                let message = "Broken".to_owned();
                (Stage::Gone, heard(DictationEvent::Failed { message }))
            }
            Stage::Stopped => {
                let outcome = Outcome::Text;
                (Stage::Gone, heard(DictationEvent::Finished { outcome }))
            }
            Stage::Gone => (Stage::Gone, None),
        };
        self.stage = stage;
        event
    }
}

struct Play {
    flow: Flow,
    now: u64,
    microphones: Vec<Microphone>,
    delivery: Option<(u64, u64)>,
}

impl Play {
    fn act(&mut self, acts: Vec<Act>) {
        for act in acts {
            match act {
                Act::Start { run } => self.microphones.push(Microphone {
                    run,
                    id: run + 100,
                    stage: Stage::Asked,
                }),
                Act::Stop { id } => {
                    if let Some(one) = self.microphones.iter_mut().find(|one| one.id == id) {
                        one.stage = match one.stage {
                            Stage::Open => Stage::Stopping,
                            Stage::Named { .. } => Stage::Named { is_stopped: true },
                            stage => stage,
                        };
                    }
                }
                Act::Cancel { id } => self.microphones.retain(|one| one.id != id),
                Act::Deliver { run, .. } | Act::Copy { run, .. } => {
                    self.delivery = Some((run, self.now + 200));
                }
                Act::CancelDelivery => {
                    if let Some((run, _)) = self.delivery.take() {
                        let delivery = Delivery::Cancelled;
                        self.tell(Event::Delivered { run, delivery });
                    }
                }
                Act::PillFailed => {}
            }
        }
    }

    fn time(&self) -> Duration {
        Duration::from_millis(self.now)
    }

    fn tell(&mut self, event: Event) {
        let acts = self.flow.handle(event, self.time());
        self.act(acts);
    }

    fn wake(&mut self) {
        let acts = self.flow.wake(self.time());
        self.act(acts);
    }

    fn open(&self) -> usize {
        self.microphones
            .iter()
            .filter(|one| one.stage == Stage::Open)
            .count()
    }
}

#[test]
fn whatever_happens_the_microphone_has_an_owner_and_goes_off() {
    let mut starts = 0;
    for seed in 1..=SEEDS {
        let mut chance = Chance::new(seed);
        let mut play = Play {
            flow: Flow::default(),
            now: 0,
            microphones: Vec::new(),
            delivery: None,
        };
        let mut is_held = false;
        let (mut looked_at, mut unowned_since) = (0, None);
        let busy = 40 + chance.below(80);
        for step in 0..busy + 100 {
            // Then the person walks away, and the last key comes up without anybody being told.
            let is_busy = step < busy;
            play.now += if is_busy { chance.below(180) } else { 100 };
            play.wake();
            is_held &= is_busy;
            let event = match chance.below(20) {
                _ if !is_busy => None,
                0..=2 => {
                    is_held = true;
                    Some(Event::Key(KeyEvent::Down))
                }
                3..=5 => {
                    is_held = false;
                    (!chance.one_in(6)).then_some(Event::Key(KeyEvent::Up))
                }
                6 => Some(Event::Key(KeyEvent::OtherKey)),
                7 if chance.one_in(4) => Some(Event::Dismiss),
                8 if chance.one_in(4) => Some(Event::Stop),
                9 if chance.one_in(8) => Some(Event::SwitchedOff),
                10 => Some(Event::Copy),
                11 if chance.one_in(8) => Some(Event::PillFailed),
                _ => None,
            };
            if let Some(event) = event {
                play.tell(event);
            }
            if !chance.one_in(3) {
                play.tell(Event::PillSaw(play.flow.version()));
            }
            for at in 0..play.microphones.len() {
                if is_busy && chance.one_in(2) {
                    continue;
                }
                let next = play
                    .microphones
                    .get_mut(at)
                    .and_then(|one| one.next(&mut chance));
                if let Some(event) = next {
                    play.tell(event);
                }
            }
            if let Some((run, _)) = play.delivery.take_if(|(_, at)| play.now > *at) {
                let delivery = match chance.below(3) {
                    0 => Delivery::Pasted,
                    1 => Delivery::Copied,
                    _ => Delivery::Kept { why: Why::Password },
                };
                play.tell(Event::Delivered { run, delivery });
            }
            if play.flow.wants_looks() && play.now >= looked_at + 250 {
                looked_at = play.now;
                play.tell(Event::Looked(Look {
                    is_key_held: is_held,
                    is_away: is_busy && chance.one_in(60),
                    has_slept: false,
                    is_pill_shown: true,
                }));
            }
            assert!(play.open() <= 1, "two microphones, seed {seed}");
            if play.open() == 1 && !play.flow.is_dictating() {
                let since = *unowned_since.get_or_insert(play.now);
                assert!(play.now - since < UNOWNED, "no owner, seed {seed}");
            } else {
                unowned_since = None;
            }
        }
        starts += play.flow.version();
        // Hands-free goes on until it is quiet, and one tap has to end it.
        if play.open() == 1 {
            for (after, event) in [(10, KeyEvent::Down), (90, KeyEvent::Up)] {
                play.now += after;
                play.wake();
                play.tell(Event::Key(event));
            }
            assert_eq!(play.open(), 0, "a tap does not end it, seed {seed}");
        }
        assert!(play.delivery.is_none(), "still delivering, seed {seed}");
    }
    assert!(starts > SEEDS);
}
