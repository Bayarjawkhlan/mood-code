use std::time::Duration;

const HOLD: Duration = Duration::from_millis(250);
const DOUBLE_TAP: Duration = Duration::from_millis(400);

// All a system's listener may say. Which other key it was is never passed on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyEvent {
    Down,
    Up,
    OtherKey,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gesture {
    Talk { hands_free: bool },
    Finish,
    Cancel,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum Phase {
    #[default]
    Idle,
    Pressed {
        at: Duration,
        is_second: bool,
    },
    Tapped {
        at: Duration,
    },
    Holding,
    // The key is down for something else, such as a character, until it comes up.
    Spent,
    Locked,
    LockedPressed,
    LockedSpent,
}

// Times are measured from any fixed moment. Call `due` with the time of an event before `hear`.
#[derive(Debug, Default)]
pub struct Key {
    phase: Phase,
}

impl Key {
    pub fn hear(&mut self, event: KeyEvent, now: Duration) -> Option<Gesture> {
        use KeyEvent::{Down, OtherKey, Up};
        let (phase, gesture) = match (self.phase, event) {
            (Phase::Idle, Down) => (
                Phase::Pressed {
                    at: now,
                    is_second: false,
                },
                None,
            ),
            (Phase::Tapped { at }, Down) => (
                Phase::Pressed {
                    at: now,
                    is_second: now.saturating_sub(at) <= DOUBLE_TAP,
                },
                None,
            ),
            (
                Phase::Pressed {
                    is_second: true, ..
                },
                Up,
            ) => (Phase::Locked, Some(Gesture::Talk { hands_free: true })),
            (Phase::Pressed { at, .. }, Up) => (Phase::Tapped { at }, None),
            (Phase::Pressed { .. }, OtherKey) => (Phase::Spent, None),
            (Phase::Holding, Up) => (Phase::Idle, Some(Gesture::Finish)),
            (Phase::Holding, OtherKey) => (Phase::Spent, Some(Gesture::Cancel)),
            (Phase::Spent, Up) => (Phase::Idle, None),
            (Phase::Locked, Down) => (Phase::LockedPressed, None),
            (Phase::LockedPressed, Up) => (Phase::Idle, Some(Gesture::Finish)),
            (Phase::LockedPressed, OtherKey) => (Phase::LockedSpent, None),
            (Phase::LockedSpent, Up) => (Phase::Locked, None),
            (phase, _) => (phase, None),
        };
        self.phase = phase;
        gesture
    }

    pub fn deadline(&self) -> Option<Duration> {
        match self.phase {
            Phase::Pressed { at, .. } => Some(at + HOLD),
            _ => None,
        }
    }

    pub fn due(&mut self, now: Duration) -> Option<Gesture> {
        if self.deadline().is_none_or(|deadline| now < deadline) {
            return None;
        }
        self.phase = Phase::Holding;
        Some(Gesture::Talk { hands_free: false })
    }

    pub fn is_down(&self) -> bool {
        !matches!(
            self.phase,
            Phase::Idle | Phase::Tapped { .. } | Phase::Locked
        )
    }

    // The dictation ended some other way, so letting go of the key must not end it again.
    pub fn over(&mut self) {
        self.phase = if self.is_down() {
            Phase::Spent
        } else {
            Phase::Idle
        };
    }
}

#[cfg(test)]
mod tests {
    use super::KeyEvent::{Down, OtherKey, Up};
    use super::*;

    const TALK: Gesture = Gesture::Talk { hands_free: false };
    const LOCK: Gesture = Gesture::Talk { hands_free: true };

    fn after(key: &mut Key, events: &[(u64, KeyEvent)]) -> Vec<Gesture> {
        events
            .iter()
            .flat_map(|&(at, event)| {
                let now = Duration::from_millis(at);
                [key.due(now), key.hear(event, now)]
            })
            .flatten()
            .collect()
    }

    fn play(events: &[(u64, KeyEvent)]) -> Vec<Gesture> {
        after(&mut Key::default(), events)
    }

    #[test]
    fn a_hold_talks_until_the_key_comes_up() {
        let mut key = Key::default();
        assert_eq!(after(&mut key, &[(0, Down)]), []);
        assert_eq!(key.deadline(), Some(HOLD));
        assert_eq!(key.due(Duration::from_millis(249)), None);
        assert_eq!(key.due(HOLD), Some(TALK));
        assert_eq!(key.due(HOLD * 4), None);
        assert_eq!(after(&mut key, &[(2000, Up)]), [Gesture::Finish]);
        assert!(!key.is_down());
    }

    #[test]
    fn a_late_look_at_the_clock_still_sees_the_hold() {
        assert_eq!(play(&[(0, Down), (900, Up)]), [TALK, Gesture::Finish]);
    }

    #[test]
    fn one_tap_does_nothing_and_two_lock() {
        assert_eq!(play(&[(0, Down), (100, Up)]), []);
        assert_eq!(play(&[(0, Down), (90, Up), (400, Down), (480, Up)]), [LOCK]);
        assert_eq!(play(&[(0, Down), (90, Up), (401, Down), (480, Up)]), []);
    }

    #[test]
    fn a_second_press_that_is_held_talks_without_a_lock() {
        assert_eq!(
            play(&[(0, Down), (90, Up), (200, Down), (900, Up)]),
            [TALK, Gesture::Finish]
        );
    }

    #[test]
    fn a_tap_ends_a_locked_dictation_and_typing_does_not() {
        let mut key = Key::default();
        after(&mut key, &[(0, Down), (90, Up), (200, Down), (280, Up)]);
        assert_eq!(
            after(&mut key, &[(5000, Down), (5050, OtherKey), (5100, Up)]),
            []
        );
        assert_eq!(
            after(&mut key, &[(6000, Down), (7000, Up)]),
            [Gesture::Finish]
        );
    }

    #[test]
    fn another_key_makes_it_a_character() {
        assert_eq!(play(&[(0, Down), (100, OtherKey), (900, Up)]), []);
        assert_eq!(
            play(&[(0, Down), (600, OtherKey), (700, OtherKey), (900, Up)]),
            [TALK, Gesture::Cancel]
        );
        let typed_twice = [
            (0, Down),
            (50, OtherKey),
            (90, Up),
            (150, Down),
            (190, OtherKey),
            (220, Up),
        ];
        assert_eq!(play(&typed_twice), []);
    }

    #[test]
    fn a_dictation_that_ended_by_itself_is_not_ended_again() {
        let mut key = Key::default();
        after(&mut key, &[(0, Down), (300, Down)]);
        key.over();
        assert!(key.is_down());
        assert_eq!(after(&mut key, &[(900, Up)]), []);
        assert_eq!(after(&mut key, &[(1000, Down), (1500, Up)]).len(), 2);
    }

    #[test]
    fn repeated_presses_of_a_held_key_change_nothing() {
        assert_eq!(
            play(&[(0, Down), (300, Down), (330, Down), (900, Up)]),
            [TALK, Gesture::Finish]
        );
    }
}
