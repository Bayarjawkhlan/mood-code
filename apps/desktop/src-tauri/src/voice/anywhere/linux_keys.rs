use std::io::{Read as _, Write as _};
use std::os::fd::AsRawFd;
use std::os::unix::net::UnixStream;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::thread::JoinHandle;

use tauri::AppHandle;
use x11rb::connection::Connection as _;
use x11rb::protocol::Event;
use x11rb::protocol::xproto::{Allow, ConnectionExt as _, GrabMode, KeyButMask, ModMask};
use x11rb::rust_connection::RustConnection;
use zbus::blocking::Connection;

use super::key::KeyEvent;
use super::{Blocked, Hear, Heard, TriggerKey, pill, portal};

const WHILE_HELD: i32 = 15;
const WHILE_FREE: i32 = 1000;
const ESCAPE: u32 = 0xff1b;
const LOGIN: (&str, &str, &str) = (
    "org.freedesktop.login1",
    "/org/freedesktop/login1/session/auto",
    "org.freedesktop.login1.Session",
);

pub fn is_wayland() -> bool {
    let is_set = |name| std::env::var_os(name).is_some_and(|value| !value.is_empty());
    is_set("WAYLAND_DISPLAY")
        || std::env::var_os("XDG_SESSION_TYPE").is_some_and(|kind| kind == "wayland")
}

pub fn support() -> Result<(), Blocked> {
    if is_wayland() && !portal::is_there() {
        return Err(Blocked::NoPortal);
    }
    Ok(())
}

pub fn asks_for_key() -> bool {
    is_wayland()
}

pub fn is_away() -> bool {
    static SYSTEM: OnceLock<Option<Connection>> = OnceLock::new();
    let Some(system) = SYSTEM.get_or_init(|| Connection::system().ok()) else {
        return false;
    };
    let is = |name, wanted| {
        portal::property(system, LOGIN, name).is_ok_and(|value| bool::try_from(value) == Ok(wanted))
    };
    is("LockedHint", true) || is("Active", false)
}

pub enum Keys {
    X11(X11Keys),
    Portal(portal::Keys),
}

impl Keys {
    pub fn listen(_app: &AppHandle, key: TriggerKey, hear: Hear) -> Self {
        if is_wayland() {
            Self::Portal(portal::Keys::listen(key, hear))
        } else {
            Self::X11(X11Keys::listen(key, hear))
        }
    }

    pub fn is_held(&self) -> bool {
        match self {
            Self::X11(keys) => keys.state.is_held.load(Ordering::SeqCst),
            Self::Portal(keys) => keys.is_held(),
        }
    }

    // Wayland gives Escape to nobody but the app in front, so there the pill's X has to do.
    pub fn watch_escape(&self, is_on: bool) {
        if let Self::X11(keys) = self {
            keys.watch_escape(is_on);
        }
    }
}

struct Board {
    connection: RustConnection,
    root: u32,
    triggers: Vec<u8>,
    escape: Vec<u8>,
}

#[derive(Default)]
struct State {
    is_held: AtomicBool,
    wants_escape: AtomicBool,
    is_off: AtomicBool,
}

pub struct X11Keys {
    state: Arc<State>,
    wake: Option<UnixStream>,
    thread: Option<JoinHandle<()>>,
}

type X11Result<T> = Result<T, Box<dyn std::error::Error>>;

// An Alt key that types a third character has a name of its own.
fn symbols(key: TriggerKey) -> &'static [u32] {
    match key {
        TriggerKey::ControlLeft => &[0xffe3],
        TriggerKey::ControlRight => &[0xffe4],
        TriggerKey::AltLeft => &[0xffe9],
        TriggerKey::AltRight => &[0xffea, 0xfe03],
        TriggerKey::MetaLeft => &[0xffeb],
        TriggerKey::MetaRight => &[0xffec],
    }
}

pub fn codes_of(connection: &RustConnection, symbols: &[u32]) -> X11Result<Vec<u8>> {
    let setup = connection.setup();
    let (first, last) = (setup.min_keycode, setup.max_keycode);
    let mapping = connection
        .get_keyboard_mapping(first, last - first + 1)?
        .reply()?;
    let width = usize::from(mapping.keysyms_per_keycode).max(1);
    Ok((first..=last)
        .zip(mapping.keysyms.chunks(width))
        .filter(|(_, names)| names.first().is_some_and(|name| symbols.contains(name)))
        .map(|(code, _)| code)
        .collect())
}

pub fn is_pressed(keymap: &[u8; 32], code: u8) -> bool {
    keymap[usize::from(code / 8)] & (1 << (code % 8)) != 0
}

// Escape alone, also while Caps Lock (Lock) or Num Lock (Mod2) is on.
fn plain_masks() -> [ModMask; 4] {
    let none = ModMask::from(0u16);
    [
        none,
        ModMask::LOCK,
        ModMask::M2,
        ModMask::LOCK | ModMask::M2,
    ]
}

impl Board {
    fn open(key: TriggerKey) -> X11Result<Self> {
        let (connection, screen) = RustConnection::connect(None)?;
        let root = connection.setup().roots[screen].root;
        let triggers = codes_of(&connection, symbols(key))?;
        if triggers.is_empty() {
            return Err("This keyboard does not have the key.".into());
        }
        let escape = codes_of(&connection, &[ESCAPE])?;
        Ok(Self {
            connection,
            root,
            triggers,
            escape,
        })
    }

    // The keyboard waits at a press of the trigger until `follow` replays it, so the app in front gets the key too and
    // no other key is ever reported here.
    fn grab(&self) -> X11Result<()> {
        for &code in &self.triggers {
            self.connection
                .grab_key(
                    true,
                    self.root,
                    ModMask::ANY,
                    code,
                    GrabMode::ASYNC,
                    GrabMode::SYNC,
                )?
                .check()
                .map_err(|_| "Another app already uses this key.")?;
        }
        Ok(())
    }

    // Everything about this connection happens on one thread. An answer that another one reads can bring a key press with
    // it, which then lies unseen while this one sleeps and the whole keyboard waits.
    fn follow(&self, hear: &Hear, state: &State, woken: &mut UnixStream) -> X11Result<()> {
        let mut before: Option<[u8; 32]> = None;
        let mut has_other_key = false;
        let mut has_escape = false;
        let mut early = None;
        while !state.is_off.load(Ordering::SeqCst) {
            while let Some(event) = match early.take() {
                Some(event) => Some(event),
                None => self.connection.poll_for_event()?,
            } {
                let Event::KeyPress(press) = event else {
                    continue;
                };
                if self.triggers.contains(&press.detail) {
                    self.connection
                        .allow_events(Allow::REPLAY_KEYBOARD, press.time)?;
                    self.connection.flush()?;
                    if before.is_none() {
                        before = Some(self.keymap()?);
                        has_other_key = false;
                        state.is_held.store(true, Ordering::SeqCst);
                        hear(Heard::Key(KeyEvent::Down));
                    }
                } else if self.escape.contains(&press.detail) {
                    hear(Heard::Escape);
                }
            }
            let wants_escape = state.wants_escape.load(Ordering::SeqCst);
            if has_escape != wants_escape {
                has_escape = wants_escape;
                self.take_escape(wants_escape)?;
            }
            // After the replay the server reports nothing more, so the keyboard is looked at while the key is down.
            if let Some(then) = &before {
                let now = self.keymap()?;
                if !self.triggers.iter().any(|&code| is_pressed(&now, code)) {
                    before = None;
                    state.is_held.store(false, Ordering::SeqCst);
                    hear(Heard::Key(KeyEvent::Up));
                } else if !has_other_key
                    && (self.has_new_key(then, &now) || self.is_clicked_elsewhere()?)
                {
                    has_other_key = true;
                    hear(Heard::Key(KeyEvent::OtherKey));
                }
            }
            // The answers above can have brought events with them, which the socket does not show any more.
            early = self.connection.poll_for_event()?;
            if early.is_some() {
                continue;
            }
            let wait = if before.is_some() {
                WHILE_HELD
            } else {
                WHILE_FREE
            };
            wait_for(&self.connection, woken, wait);
        }
        Ok(())
    }

    fn keymap(&self) -> X11Result<[u8; 32]> {
        Ok(self.connection.query_keymap()?.reply()?.keys)
    }

    fn is_clicked_elsewhere(&self) -> X11Result<bool> {
        let pointer = self.connection.query_pointer(self.root)?.reply()?;
        let buttons = KeyButMask::BUTTON1 | KeyButMask::BUTTON2 | KeyButMask::BUTTON3;
        Ok(u16::from(pointer.mask) & u16::from(buttons) != 0
            && !pill::is_at(f64::from(pointer.root_x), f64::from(pointer.root_y)))
    }

    fn take_escape(&self, is_on: bool) -> X11Result<()> {
        let (connection, root, mode) = (&self.connection, self.root, GrabMode::ASYNC);
        for &code in &self.escape {
            for mask in plain_masks() {
                if is_on {
                    connection.grab_key(true, root, mask, code, mode, mode)?;
                } else {
                    connection.ungrab_key(code, root, mask)?;
                }
            }
        }
        connection.flush()?;
        Ok(())
    }

    fn has_new_key(&self, then: &[u8; 32], now: &[u8; 32]) -> bool {
        (u8::MIN..=u8::MAX).any(|code| {
            is_pressed(now, code) && !is_pressed(then, code) && !self.triggers.contains(&code)
        })
    }
}

fn wait_for(connection: &RustConnection, woken: &mut UnixStream, milliseconds: i32) {
    let mut sockets = [connection.stream().as_raw_fd(), woken.as_raw_fd()].map(|fd| libc::pollfd {
        fd,
        events: libc::POLLIN,
        revents: 0,
    });
    // SAFETY: two entries, which live through the call.
    unsafe { libc::poll(sockets.as_mut_ptr(), 2, milliseconds) };
    if sockets[1].revents != 0 {
        let _ = woken.read(&mut [0; 16]);
    }
}

impl X11Keys {
    fn listen(key: TriggerKey, hear: Hear) -> Self {
        let state = Arc::<State>::default();
        let opened = Board::open(key).and_then(|board| {
            board.grab()?;
            let (wake, woken) = UnixStream::pair()?;
            woken.set_nonblocking(true)?;
            Ok((board, wake, woken))
        });
        let (board, wake, mut woken) = match opened {
            Ok(opened) => opened,
            Err(error) => {
                hear(Heard::Lost(Blocked::Other(error.to_string())));
                return Self {
                    state,
                    wake: None,
                    thread: None,
                };
            }
        };
        hear(Heard::Ready);
        let watched = Arc::clone(&state);
        let thread = std::thread::spawn(move || {
            if let Err(error) = board.follow(&hear, &watched, &mut woken) {
                hear(Heard::Lost(Blocked::Other(error.to_string())));
            }
        });
        Self {
            state,
            wake: Some(wake),
            thread: Some(thread),
        }
    }

    fn wake(&self) {
        if let Some(mut wake) = self.wake.as_ref() {
            let _ = wake.write(&[0]);
        }
    }

    fn watch_escape(&self, is_on: bool) {
        self.state.wants_escape.store(is_on, Ordering::SeqCst);
        self.wake();
    }
}

// The grabs end with the connection, and the next listener may want the same key.
impl Drop for X11Keys {
    fn drop(&mut self) {
        self.state.is_off.store(true, Ordering::SeqCst);
        self.wake();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_key_is_one_bit_of_the_keymap() {
        let mut keymap = [0; 32];
        keymap[13] = 0b10;
        assert!(is_pressed(&keymap, 105));
        assert!(!is_pressed(&keymap, 104));
    }
}
