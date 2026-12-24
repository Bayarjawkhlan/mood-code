use std::cell::Cell;
use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::Serialize;

use crate::error::{AppError, AppResult};

const LOOK: Duration = Duration::from_millis(20);
const MODIFIERS_UP: Duration = Duration::from_secs(1);
const NEVER_READ: Duration = Duration::from_secs(2);
// macOS does not say who read the text. After a clipboard manager did, a slow app must still find it there.
const HOLD: Duration = Duration::from_secs(5);
const HOLD_LEAVING: Duration = Duration::from_secs(1);
const TRIES: u32 = 3;
// Together with what is on the clipboard now, both copies are in memory.
pub const LARGEST_SAVED: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Field {
    Text,
    #[cfg_attr(
        any(target_os = "macos", target_os = "windows"),
        allow(
            dead_code,
            reason = "only Linux terminals have a paste key of their own"
        )
    )]
    Terminal,
    Password,
    NotText,
    // The system does not say, so it may be a password.
    Unknown,
}

// Why the text is on no clipboard and in no field, so that Mood Code still holds it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Why {
    Password,
    Changed,
    Failed { message: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Delivery {
    Pasted,
    Copied,
    Kept { why: Why },
    Cancelled,
}

// What each system has to offer. Everything that decides is in `Clerk`.
pub trait Desk {
    type Saved;
    // Another one after everything anybody writes to the clipboard.
    type Mark: Copy;
    // The process of the app in front.
    fn front(&self) -> Option<u32>;
    fn field(&self) -> Field;
    fn mark(&self) -> Self::Mark;
    // Marked by a password manager. False for what `put` wrote.
    fn is_secret(&self) -> bool;
    // None when something on the clipboard could not be put back later.
    fn save(&self) -> Option<Self::Saved>;
    // False, and nothing written, when the clipboard is neither the one of `over` nor ours. That is checked together
    // with the write, or something copied in between would be lost. `reads` only counts for a watched text.
    fn put(&self, text: &str, is_watched: bool, over: Self::Mark) -> AppResult<bool>;
    // Whether the clipboard still holds what `put` wrote last.
    fn is_ours(&self) -> bool;
    fn reads(&self) -> u32;
    // Writes nothing when the clipboard is no longer ours, checked together with the write.
    fn restore(&self, saved: Self::Saved) -> AppResult<()>;
    // A held Shift would turn the paste keys into other ones.
    fn are_modifiers_up(&self) -> bool;
    // `may_press` is asked right before the keys go out, after everything that can take time.
    fn press_paste(&self, field: Field, may_press: &dyn Fn() -> bool) -> AppResult<bool>;
    // The app ends, and with it what only it can hand out.
    fn leave(&self) {}
    fn wait(&self, time: Duration);
}

fn may_paste_into(field: Field) -> bool {
    matches!(field, Field::Text | Field::Terminal)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Taken {
    Yes,
    // No message box has the focus.
    No,
    // It may still take the text, so a paste could write it twice.
    NoAnswer,
}

// Either the text goes out or the delivery is cancelled, whichever comes first.
#[derive(Debug, Default)]
pub struct Ticket(AtomicU8);

impl Ticket {
    const OPEN: u8 = 0;
    const SENT: u8 = 1;
    const CANCELLED: u8 = 2;

    fn turn_to(&self, state: u8) -> bool {
        let (before, after) = (Ordering::SeqCst, Ordering::SeqCst);
        match self.0.compare_exchange(Self::OPEN, state, before, after) {
            Ok(_) => true,
            Err(now) => now == state,
        }
    }

    // False when it is too late.
    pub fn cancel(&self) -> bool {
        self.turn_to(Self::CANCELLED)
    }

    fn send(&self) -> bool {
        self.turn_to(Self::SENT)
    }

    fn reopen(&self) {
        self.0.store(Self::OPEN, Ordering::SeqCst);
    }

    fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst) == Self::CANCELLED
    }
}

pub struct Job<'a> {
    pub text: &'a str,
    // The process of the app the dictation began in.
    pub started_in: Option<u32>,
    pub ticket: &'a Ticket,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    Written,
    Pressed,
    Read,
}

// The clipboard as it was, which has to come back.
struct Owed<D: Desk> {
    turn: u64,
    step: Step,
    saved: D::Saved,
    over: D::Mark,
    text: String,
}

// Lives as long as the app: a text it wrote can still wait for the old clipboard when the next one comes.
pub struct Clerk<D: Desk> {
    desk: D,
    // Locked over every write, so that no two of them mix.
    owed: Mutex<Option<Owed<D>>>,
    turns: AtomicU64,
    is_leaving: AtomicBool,
}

impl<D: Desk> Clerk<D> {
    pub fn new(desk: D) -> Self {
        Self {
            desk,
            owed: Mutex::new(None),
            turns: AtomicU64::new(0),
            is_leaving: AtomicBool::new(false),
        }
    }

    fn owed(&self) -> MutexGuard<'_, Option<Owed<D>>> {
        self.owed.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn is_leaving(&self) -> bool {
        self.is_leaving.load(Ordering::SeqCst)
    }

    // Reports as soon as it is known where the text went, and returns after the old clipboard is back.
    pub fn deliver(
        &self,
        job: &Job,
        insert_here: &dyn Fn(&str) -> Taken,
        report: impl FnOnce(Delivery),
    ) {
        let turn = self.turns.fetch_add(1, Ordering::SeqCst) + 1;
        report(self.run(job, turn, insert_here));
        self.settle(turn);
    }

    fn run(&self, job: &Job, turn: u64, insert_here: &dyn Fn(&str) -> Taken) -> Delivery {
        let seen = self.desk.mark();
        if self.is_there(job) {
            if job.started_in == Some(std::process::id()) {
                if !job.ticket.send() {
                    return Delivery::Cancelled;
                }
                match insert_here(job.text) {
                    Taken::Yes => return Delivery::Pasted,
                    Taken::No => job.ticket.reopen(),
                    Taken::NoAnswer => return self.copy_over(job.text, seen, job.ticket),
                }
            }
            if may_paste_into(self.desk.field())
                && let Some(delivery) = self.paste(job, turn, seen)
            {
                return delivery;
            }
        }
        self.copy_over(job.text, seen, job.ticket)
    }

    fn is_there(&self, job: &Job) -> bool {
        job.started_in.is_some() && self.desk.front() == job.started_in
    }

    pub fn copy(&self, text: &str, ticket: &Ticket) -> Delivery {
        self.copy_over(text, self.desk.mark(), ticket)
    }

    // The user asked for it, so a password may go.
    pub fn copy_over_anything(&self, text: &str, ticket: &Ticket) -> Delivery {
        self.write(text, self.desk.mark(), ticket)
    }

    fn copy_over(&self, text: &str, seen: D::Mark, ticket: &Ticket) -> Delivery {
        if !ticket.is_cancelled() && self.desk.is_secret() {
            return Delivery::Kept { why: Why::Password };
        }
        self.write(text, seen, ticket)
    }

    fn write(&self, text: &str, seen: D::Mark, ticket: &Ticket) -> Delivery {
        let mut owed = self.owed();
        if !ticket.send() {
            return Delivery::Cancelled;
        }
        match self.desk.put(text, false, seen) {
            Ok(is_written) => {
                *owed = None;
                if is_written {
                    Delivery::Copied
                } else {
                    Delivery::Kept { why: Why::Changed }
                }
            }
            Err(error) => failed(&error),
        }
    }

    // None when the text has to be copied instead.
    fn paste(&self, job: &Job, turn: u64, seen: D::Mark) -> Option<Delivery> {
        let mut over = seen;
        let mut has_changed = false;
        for _ in 0..TRIES {
            // The clipboard before the last dictation is not back yet, and is the one to save.
            let is_saved = self.owed().is_some() && self.desk.is_ours();
            let saved = if is_saved {
                None
            } else if self.desk.is_secret() {
                return Some(Delivery::Kept { why: Why::Password });
            } else {
                Some(self.desk.save()?)
            };
            if !wait_for(&self.desk, MODIFIERS_UP, || {
                job.ticket.is_cancelled() || self.desk.are_modifiers_up()
            }) {
                return None;
            }
            let mut owed = self.owed();
            if job.ticket.is_cancelled() || self.is_leaving() {
                return Some(Delivery::Cancelled);
            }
            let Some(saved) = saved.or_else(|| owed.take().map(|owed| owed.saved)) else {
                over = self.desk.mark();
                continue;
            };
            let put = self.desk.put(job.text, true, over);
            if matches!(put, Ok(false)) {
                *owed = None;
                has_changed = true;
                over = self.desk.mark();
                continue;
            }
            *owed = Some(Owed {
                turn,
                step: Step::Written,
                saved,
                over,
                text: job.text.to_owned(),
            });
            drop(owed);
            if let Err(error) = put {
                return Some(failed(&error));
            }
            let delivery = self.press(job, turn);
            if delivery.is_none() && has_changed && !job.ticket.is_cancelled() {
                // Copying it would replace what was copied during this delivery.
                self.step(turn, Step::Written);
                return Some(Delivery::Kept { why: Why::Changed });
            }
            return delivery;
        }
        Some(Delivery::Kept { why: Why::Changed })
    }

    fn press(&self, job: &Job, turn: u64) -> Option<Delivery> {
        let field = self.desk.field();
        let reads_before = Cell::new(0);
        let may_press = || {
            if self.desk.field() != field || !self.is_there(job) {
                return false;
            }
            reads_before.set(self.desk.reads());
            job.ticket.send()
        };
        let is_pressed =
            may_paste_into(field) && matches!(self.desk.press_paste(field, &may_press), Ok(true));
        if !is_pressed {
            return None;
        }
        self.step(turn, Step::Pressed);
        let mut waited = Duration::ZERO;
        while self.desk.reads() <= reads_before.get() {
            if !self.desk.is_ours() {
                *self.owed() = None;
                return Some(Delivery::Kept { why: Why::Changed });
            }
            // The app did not take it, or takes it later. The text has to stay for both.
            if waited >= NEVER_READ || self.is_leaving() {
                return None;
            }
            self.desk.wait(LOOK);
            waited += LOOK;
        }
        self.step(turn, Step::Read);
        Some(Delivery::Pasted)
    }

    fn step(&self, turn: u64, step: Step) {
        if let Some(owed) = self.owed().as_mut().filter(|owed| owed.turn == turn) {
            owed.step = step;
        }
    }

    fn settle(&self, turn: u64) {
        let mut waited = Duration::ZERO;
        loop {
            {
                let mut owed = self.owed();
                let Some(step) = owed
                    .as_ref()
                    .filter(|owed| owed.turn == turn)
                    .map(|owed| owed.step)
                else {
                    return;
                };
                let hold = if self.is_leaving() {
                    HOLD_LEAVING
                } else {
                    HOLD
                };
                if step != Step::Read || waited >= hold || !self.desk.is_ours() {
                    self.finish(&mut owed);
                    return;
                }
            }
            self.desk.wait(LOOK);
            waited += LOOK;
        }
    }

    fn finish(&self, owed: &mut Option<Owed<D>>) {
        let Some(owed) = owed.take() else {
            return;
        };
        let done = if owed.step == Step::Pressed {
            // The app may be about to read it, and must not get the old clipboard.
            self.desk.put(&owed.text, false, owed.over).map(drop)
        } else {
            self.desk.restore(owed.saved)
        };
        if let Err(error) = done {
            eprintln!("Could not put the clipboard back after a dictation: {error}");
        }
    }

    pub fn leave(&self, longest: Duration) {
        self.is_leaving.store(true, Ordering::SeqCst);
        wait_for(&self.desk, longest, || self.owed().is_none());
        // Whoever holds the lock may be waiting for the thread that is here.
        if let Ok(mut owed) = self.owed.try_lock() {
            self.finish(&mut owed);
        }
        self.is_leaving.store(false, Ordering::SeqCst);
        self.desk.leave();
    }
}

fn failed(error: &AppError) -> Delivery {
    let message = error.to_string();
    Delivery::Kept {
        why: Why::Failed { message },
    }
}

fn wait_for<D: Desk>(desk: &D, longest: Duration, is_ready: impl Fn() -> bool) -> bool {
    let mut waited = Duration::ZERO;
    while !is_ready() {
        if waited >= longest {
            return false;
        }
        desk.wait(LOOK);
        waited += LOOK;
    }
    true
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;
    use std::rc::Rc;

    use super::*;

    const APP: u32 = 1;
    const OTHER_APP: u32 = 2;
    const TEXT: &str = "dictated";
    const NEVER: u64 = u64::MAX;

    // A person, an app and a clipboard manager around one clipboard. All times are in milliseconds.
    struct World {
        time: Cell<u64>,
        clipboard: RefCell<String>,
        writes: Cell<u64>,
        is_ours: Cell<bool>,
        // As on macOS, only the first read of a promised text is noticed.
        is_promised: Cell<bool>,
        reads: Cell<u32>,
        keys_at: Cell<Option<u64>>,
        got: RefCell<Option<String>>,
        restored_at: Cell<Option<u64>>,
        ticket: Rc<Ticket>,
        front: u32,
        field: Field,
        can_save: bool,
        is_secret: Cell<bool>,
        is_full: bool,
        save_takes: u64,
        press_takes: u64,
        modifiers_until: u64,
        person_copies_at: u64,
        person_leaves_at: u64,
        person_focuses_password_at: u64,
        person_cancels_at: u64,
        // From the moment the text was written.
        manager_reads_after: u64,
        written_at: Cell<u64>,
        // From the moment the keys were pressed.
        app_reads_after: u64,
    }

    impl World {
        fn new() -> Self {
            Self {
                time: Cell::new(0),
                clipboard: RefCell::new("old".to_owned()),
                writes: Cell::new(0),
                is_ours: Cell::new(false),
                is_promised: Cell::new(false),
                reads: Cell::new(0),
                keys_at: Cell::new(None),
                got: RefCell::new(None),
                restored_at: Cell::new(None),
                ticket: Rc::default(),
                front: APP,
                field: Field::Text,
                can_save: true,
                is_secret: Cell::new(false),
                is_full: false,
                save_takes: 0,
                press_takes: 0,
                modifiers_until: 0,
                person_copies_at: NEVER,
                person_leaves_at: NEVER,
                person_focuses_password_at: NEVER,
                person_cancels_at: NEVER,
                manager_reads_after: NEVER,
                written_at: Cell::new(0),
                app_reads_after: 40,
            }
        }

        fn holds(&self) -> String {
            self.clipboard.borrow().clone()
        }

        fn write(&self, text: &str, is_ours: bool) {
            text.clone_into(&mut self.clipboard.borrow_mut());
            self.writes.set(self.writes.get() + 1);
            self.is_ours.set(is_ours);
            self.is_promised.set(false);
        }

        fn read(&self) -> String {
            if self.is_promised.replace(false) {
                self.reads.set(self.reads.get() + 1);
            }
            self.holds()
        }

        fn pass(&self, time: u64) {
            for _ in 0..time {
                let now = self.time.get() + 1;
                self.time.set(now);
                if now == self.person_copies_at {
                    self.write("new copy", false);
                }
                if now == self.person_cancels_at {
                    self.ticket.cancel();
                }
                if self.is_ours.get()
                    && now
                        == self
                            .written_at
                            .get()
                            .saturating_add(self.manager_reads_after)
                {
                    self.read();
                }
                let reads_at = self
                    .keys_at
                    .get()
                    .map(|at| at.saturating_add(self.app_reads_after));
                if reads_at.is_some_and(|at| now >= at) && self.got.borrow().is_none() {
                    let got = self.read();
                    *self.got.borrow_mut() = Some(got);
                }
            }
        }

        fn play(self) -> (Delivery, Self) {
            let clerk = Clerk::new(self);
            let delivery = deliver_with(&clerk, TEXT, Some(APP), Taken::No);
            clerk.desk.pass(10_000);
            (delivery, clerk.desk)
        }
    }

    fn deliver_with(
        clerk: &Clerk<World>,
        text: &str,
        started_in: Option<u32>,
        taken: Taken,
    ) -> Delivery {
        let ticket = Rc::clone(&clerk.desk.ticket);
        let job = Job {
            text,
            started_in,
            ticket: &ticket,
        };
        let delivered = RefCell::new(None);
        clerk.deliver(&job, &|_| taken, |delivery| {
            *delivered.borrow_mut() = Some(delivery);
        });
        delivered.take().unwrap()
    }

    impl Desk for World {
        type Saved = String;
        type Mark = u64;

        fn front(&self) -> Option<u32> {
            Some(if self.time.get() >= self.person_leaves_at {
                OTHER_APP
            } else {
                self.front
            })
        }

        fn field(&self) -> Field {
            if self.time.get() >= self.person_focuses_password_at {
                Field::Password
            } else {
                self.field
            }
        }

        fn mark(&self) -> u64 {
            self.writes.get()
        }

        fn is_secret(&self) -> bool {
            self.is_secret.get() && !self.is_ours.get()
        }

        fn save(&self) -> Option<String> {
            let saved = self.can_save.then(|| self.holds());
            self.pass(self.save_takes);
            saved
        }

        fn put(&self, text: &str, is_watched: bool, over: u64) -> AppResult<bool> {
            if self.is_full {
                return Err(AppError::msg("Full"));
            }
            if self.writes.get() != over && !self.is_ours.get() {
                return Ok(false);
            }
            self.write(text, true);
            self.is_promised.set(is_watched);
            self.reads.set(0);
            self.written_at.set(self.time.get());
            Ok(true)
        }

        fn is_ours(&self) -> bool {
            self.is_ours.get()
        }

        fn reads(&self) -> u32 {
            self.reads.get()
        }

        fn restore(&self, saved: String) -> AppResult<()> {
            if self.is_ours.get() {
                self.write(&saved, false);
                self.restored_at.set(Some(self.time.get()));
            }
            Ok(())
        }

        fn are_modifiers_up(&self) -> bool {
            self.time.get() >= self.modifiers_until
        }

        fn press_paste(&self, _field: Field, may_press: &dyn Fn() -> bool) -> AppResult<bool> {
            self.pass(self.press_takes);
            let is_pressed = may_press();
            if is_pressed {
                self.keys_at.set(Some(self.time.get()));
            }
            Ok(is_pressed)
        }

        fn wait(&self, time: Duration) {
            self.pass(u64::try_from(time.as_millis()).unwrap());
        }
    }

    fn kept(why: Why) -> Delivery {
        Delivery::Kept { why }
    }

    #[test]
    fn a_paste_puts_the_clipboard_back() {
        let (delivery, world) = World::new().play();
        assert_eq!(delivery, Delivery::Pasted);
        assert_eq!(world.got.borrow().as_deref(), Some(TEXT));
        assert_eq!(world.holds(), "old");
    }

    #[test]
    fn the_pill_does_not_wait_for_the_old_clipboard() {
        let clerk = Clerk::new(World::new());
        let ticket = Ticket::default();
        let job = Job {
            text: TEXT,
            started_in: Some(APP),
            ticket: &ticket,
        };
        clerk.deliver(&job, &|_| Taken::No, |_| {
            assert_eq!(clerk.desk.time.get(), 40);
            assert_eq!(clerk.desk.holds(), TEXT);
        });
        assert_eq!(clerk.desk.restored_at.get(), Some(5040));
    }

    #[test]
    fn an_app_that_reads_after_a_clipboard_manager_never_gets_the_old_text() {
        for (manager_reads_after, app_reads_after) in
            [(50, 450), (0, 450), (50, 4900), (1900, 1990)]
        {
            let (_, world) = World {
                manager_reads_after,
                app_reads_after,
                ..World::new()
            }
            .play();
            assert_eq!(world.got.borrow().as_deref(), Some(TEXT));
        }
    }

    #[test]
    fn a_read_from_before_the_keys_says_nothing_about_the_app() {
        let (delivery, world) = World {
            manager_reads_after: 10,
            press_takes: 100,
            app_reads_after: 9000,
            ..World::new()
        }
        .play();
        assert_eq!(delivery, Delivery::Copied);
        assert_eq!(world.got.borrow().as_deref(), Some(TEXT));
        assert_eq!(world.holds(), TEXT);
    }

    #[test]
    fn text_nobody_read_stays_on_the_clipboard() {
        let (delivery, world) = World {
            app_reads_after: NEVER,
            ..World::new()
        }
        .play();
        assert_eq!(delivery, Delivery::Copied);
        assert_eq!(world.holds(), TEXT);
    }

    #[test]
    fn something_copied_during_a_delivery_is_never_lost() {
        let copied_early = |world: World, expected: &Delivery| {
            let (delivery, world) = world.play();
            assert_eq!(&delivery, expected);
            assert_eq!(world.holds(), "new copy");
        };
        // While Shift is held, and while a slow clipboard is saved.
        copied_early(
            World {
                modifiers_until: 600,
                person_copies_at: 300,
                ..World::new()
            },
            &Delivery::Pasted,
        );
        copied_early(
            World {
                save_takes: 500,
                person_copies_at: 300,
                ..World::new()
            },
            &Delivery::Pasted,
        );
        // The text cannot be pasted, and copying it would replace the new copy.
        copied_early(
            World {
                modifiers_until: NEVER,
                person_copies_at: 300,
                ..World::new()
            },
            &kept(Why::Changed),
        );
        copied_early(
            World {
                save_takes: 500,
                person_copies_at: 300,
                person_leaves_at: 800,
                ..World::new()
            },
            &kept(Why::Changed),
        );
        // Between the keys and the read, and after the read.
        copied_early(
            World {
                person_copies_at: 100,
                app_reads_after: 450,
                ..World::new()
            },
            &kept(Why::Changed),
        );
        copied_early(
            World {
                person_copies_at: 100,
                ..World::new()
            },
            &Delivery::Pasted,
        );
    }

    #[test]
    fn keys_that_would_go_out_late_do_not_reach_another_app_or_a_password() {
        for world in [
            World {
                person_leaves_at: 1000,
                ..World::new()
            },
            World {
                person_focuses_password_at: 1000,
                ..World::new()
            },
        ] {
            let (delivery, world) = World {
                press_takes: 3000,
                ..world
            }
            .play();
            assert_eq!(delivery, Delivery::Copied);
            assert_eq!(world.keys_at.get(), None);
            assert_eq!(world.holds(), TEXT);
        }
    }

    #[test]
    fn a_delivery_is_cancelled_until_the_keys_go_out() {
        let cancelled = |world: World| {
            let (delivery, world) = world.play();
            assert_eq!(delivery, Delivery::Cancelled);
            assert_eq!(world.keys_at.get(), None);
            assert_eq!(world.holds(), "old");
        };
        let slow_save = World {
            save_takes: 500,
            person_cancels_at: 300,
            ..World::new()
        };
        cancelled(slow_save);
        cancelled(World {
            modifiers_until: 900,
            person_cancels_at: 300,
            ..World::new()
        });
        cancelled(World {
            press_takes: 500,
            person_cancels_at: 300,
            ..World::new()
        });
        let (delivery, _) = World {
            person_cancels_at: 10,
            ..World::new()
        }
        .play();
        assert_eq!(delivery, Delivery::Pasted);
    }

    #[test]
    fn a_password_on_the_clipboard_is_never_replaced_or_saved() {
        for field in [Field::Text, Field::Unknown] {
            let world = World {
                field,
                is_secret: Cell::new(true),
                ..World::new()
            };
            let (delivery, world) = world.play();
            assert_eq!(delivery, kept(Why::Password));
            assert_eq!(world.holds(), "old");
            assert_eq!(world.keys_at.get(), None);
        }
        let clerk = Clerk::new(World {
            is_secret: Cell::new(true),
            ..World::new()
        });
        let ticket = Ticket::default();
        assert_eq!(clerk.copy(TEXT, &ticket), kept(Why::Password));
        assert_eq!(clerk.copy_over_anything(TEXT, &ticket), Delivery::Copied);
        assert_eq!(clerk.desk.holds(), TEXT);
    }

    #[test]
    fn no_keys_are_pressed_where_the_text_does_not_belong() {
        let elsewhere = |world: World| {
            let (delivery, world) = world.play();
            assert_eq!(delivery, Delivery::Copied);
            assert_eq!(world.keys_at.get(), None);
            assert_eq!(world.holds(), TEXT);
        };
        for field in [Field::Password, Field::NotText, Field::Unknown] {
            elsewhere(World {
                field,
                ..World::new()
            });
        }
        elsewhere(World {
            front: OTHER_APP,
            ..World::new()
        });
        elsewhere(World {
            save_takes: 500,
            person_leaves_at: 300,
            ..World::new()
        });
        elsewhere(World {
            can_save: false,
            ..World::new()
        });
        elsewhere(World {
            modifiers_until: NEVER,
            ..World::new()
        });
    }

    #[test]
    fn a_second_dictation_brings_the_first_clipboard_back() {
        let clerk = Clerk::new(World::new());
        let ticket = Ticket::default();
        let job = |text| Job {
            text,
            started_in: Some(APP),
            ticket: &ticket,
        };
        let insert = |_: &str| Taken::No;
        clerk.deliver(&job(TEXT), &insert, |first| {
            assert_eq!(first, Delivery::Pasted);
            clerk.desk.got.take();
            clerk.deliver(&job("second"), &insert, |second| {
                assert_eq!(second, Delivery::Pasted);
                assert_eq!(clerk.desk.got.borrow().as_deref(), Some("second"));
            });
        });
        assert_eq!(clerk.desk.holds(), "old");
    }

    #[test]
    fn quitting_brings_the_old_clipboard_back_soon() {
        let clerk = Clerk::new(World::new());
        let ticket = Ticket::default();
        let job = Job {
            text: TEXT,
            started_in: Some(APP),
            ticket: &ticket,
        };
        clerk.deliver(&job, &|_| Taken::No, |_| {
            clerk.leave(Duration::from_millis(1500));
            assert_eq!(clerk.desk.holds(), "old");
            assert!(clerk.desk.time.get() < 2000);
        });
    }

    #[test]
    fn quitting_before_the_app_read_leaves_it_the_text() {
        let clerk = Clerk::new(World::new());
        assert!(clerk.desk.put(TEXT, true, 0).unwrap());
        *clerk.owed() = Some(Owed {
            turn: 1,
            step: Step::Pressed,
            saved: "old".to_owned(),
            over: 0,
            text: TEXT.to_owned(),
        });
        clerk.leave(Duration::ZERO);
        assert_eq!(clerk.desk.holds(), TEXT);
        // The promise would end with the app.
        assert!(!clerk.desk.is_promised.get());
    }

    #[test]
    fn an_app_nobody_could_name_gets_no_paste() {
        let clerk = Clerk::new(World::new());
        let delivery = deliver_with(&clerk, TEXT, None, Taken::Yes);
        assert_eq!(delivery, Delivery::Copied);
    }

    #[test]
    fn the_own_message_box_takes_the_text_without_the_clipboard() {
        let own = std::process::id();
        let play = |taken| {
            let clerk = Clerk::new(World {
                front: own,
                ..World::new()
            });
            let delivery = deliver_with(&clerk, TEXT, Some(own), taken);
            (delivery, clerk.desk)
        };
        let (delivery, world) = play(Taken::Yes);
        assert_eq!(delivery, Delivery::Pasted);
        assert_eq!((world.holds().as_str(), world.keys_at.get()), ("old", None));
        // Another field of Mood Code gets a normal paste.
        let (delivery, world) = play(Taken::No);
        assert_eq!(delivery, Delivery::Pasted);
        assert!(world.keys_at.get().is_some());
        // One that may still write the text itself gets no second copy.
        let (delivery, world) = play(Taken::NoAnswer);
        assert_eq!(delivery, Delivery::Copied);
        assert_eq!(world.keys_at.get(), None);
    }

    #[test]
    fn a_clipboard_that_takes_nothing_leaves_the_text_with_mood_code() {
        let (delivery, _) = World {
            is_full: true,
            ..World::new()
        }
        .play();
        let message = "Full".to_owned();
        assert_eq!(delivery, kept(Why::Failed { message }));
    }

    #[test]
    fn whatever_happens_at_once_neither_text_is_lost() {
        for seed in 1..=3000 {
            let mut chance = super::super::fuzz::Chance::new(seed);
            let mut at = |limit| {
                if chance.one_in(2) {
                    NEVER
                } else {
                    chance.below(limit)
                }
            };
            let world = World {
                person_copies_at: at(6000),
                person_leaves_at: at(3000),
                person_focuses_password_at: at(3000),
                person_cancels_at: at(3000),
                manager_reads_after: at(3000),
                app_reads_after: at(4000),
                save_takes: at(700).min(700),
                press_takes: at(700).min(700),
                modifiers_until: at(1200),
                ..World::new()
            };
            let (delivery, world) = world.play();
            let (got, holds) = (world.got.borrow().clone(), world.holds());
            assert_ne!(got.as_deref(), Some("old"), "seed {seed}");
            let has_copied = world.person_copies_at != NEVER;
            assert!(!has_copied || holds == "new copy", "seed {seed}");
            match delivery {
                Delivery::Pasted => assert!(has_copied || holds == "old", "seed {seed}"),
                Delivery::Copied => assert!(has_copied || holds == TEXT, "seed {seed}"),
                Delivery::Kept { why } => assert_eq!(why, Why::Changed, "seed {seed}"),
                Delivery::Cancelled => assert_eq!(world.keys_at.get(), None, "seed {seed}"),
            }
        }
    }
}
