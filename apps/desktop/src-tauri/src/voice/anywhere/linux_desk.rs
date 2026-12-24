use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};

use arboard::SetExtLinux;
use gtk::prelude::GtkWindowExt;
use tauri::{AppHandle, WebviewWindow};
use x11rb::connection::{Connection as _, RequestConnection as _};
use x11rb::protocol::Event;
use x11rb::protocol::xproto::{
    Atom, AtomEnum, ConnectionExt as _, CreateWindowAux, EventMask, KEY_PRESS_EVENT,
    KEY_RELEASE_EVENT, PropMode, SelectionNotifyEvent, SelectionRequestEvent, WindowClass,
};
use x11rb::protocol::xtest::ConnectionExt as _;
use x11rb::rust_connection::RustConnection;
use x11rb::wrapper::ConnectionExt as _;
use zbus::blocking::{Connection, connection};
use zbus::zvariant::OwnedObjectPath;

use super::Rect;
use super::linux_keys::{codes_of, is_pressed, is_wayland};
use super::paste::{Desk, Field, LARGEST_SAVED};
use crate::error::{AppError, AppResult};

const SAVE: Duration = Duration::from_secs(1);
const TARGETS: Duration = Duration::from_millis(300);
// Set by KeePassXC and others, and KDE's clipboard history leaves such text alone.
const SECRET: &str = "x-kde-passwordManagerHint";
const HAND_OVER: Duration = Duration::from_millis(500);
const OWN: &str = "MOOD_CODE_DICTATION";
const FIND_FIELD: Duration = Duration::from_millis(400);
const LOOK: Duration = Duration::from_millis(2);
const NONE: u32 = x11rb::NONE;
const NOW: u32 = x11rb::CURRENT_TIME;
const SHIFT: u32 = 0xffe1;
const CONTROL: u32 = 0xffe3;
const LETTER_V: u32 = 0x76;

type Answer<T> = Result<T, Box<dyn std::error::Error>>;

struct Display {
    connection: RustConnection,
    root: u32,
}

impl Display {
    fn open() -> Answer<Self> {
        let (connection, screen) = RustConnection::connect(None)?;
        let root = connection.setup().roots[screen].root;
        Ok(Self { connection, root })
    }

    fn atom(&self, name: &str) -> Answer<Atom> {
        Ok(self
            .connection
            .intern_atom(false, name.as_bytes())?
            .reply()?
            .atom)
    }

    fn window(&self) -> Answer<u32> {
        let window = self.connection.generate_id()?;
        self.connection.create_window(
            0,
            window,
            self.root,
            0,
            0,
            1,
            1,
            0,
            WindowClass::INPUT_ONLY,
            x11rb::COPY_FROM_PARENT,
            &CreateWindowAux::new().event_mask(EventMask::PROPERTY_CHANGE),
        )?;
        self.connection.flush()?;
        Ok(window)
    }

    fn number(&self, window: u32, name: &str) -> Answer<Option<u32>> {
        let property = self.atom(name)?;
        let value = self
            .connection
            .get_property(false, window, property, AtomEnum::ANY, 0, 1)?
            .reply()?;
        Ok(value.value32().and_then(|mut values| values.next()))
    }

    fn active_window(&self) -> Answer<u32> {
        self.number(self.root, "_NET_ACTIVE_WINDOW")?
            .filter(|&window| window != NONE)
            .ok_or_else(|| "No window is active.".into())
    }

    // The server names its time only in events, such as the one for a changed property.
    fn time(&self) -> Answer<u32> {
        let window = self.window()?;
        let property = self.atom(OWN)?;
        self.connection.change_property8(
            PropMode::APPEND,
            window,
            property,
            AtomEnum::STRING,
            &[],
        )?;
        self.connection.flush()?;
        let until = Instant::now() + TARGETS;
        while Instant::now() < until {
            match self.connection.poll_for_event()? {
                Some(Event::PropertyNotify(notice)) if notice.window == window => {
                    return Ok(notice.time);
                }
                Some(_) => {}
                None => std::thread::sleep(LOOK),
            }
        }
        Err("The display did not answer.".into())
    }
}

fn display() -> Option<&'static Display> {
    static DISPLAY: OnceLock<Option<Display>> = OnceLock::new();
    if is_wayland() {
        return None;
    }
    DISPLAY.get_or_init(|| Display::open().ok()).as_ref()
}

// Wayland tells no app which other one is in front, so there the text is only copied.
pub fn can_paste() -> bool {
    !is_wayland()
}

pub fn prepare(_app: u32, _ended: &Receiver<()>) {}

pub fn front() -> Option<u32> {
    let display = display()?;
    display
        .number(display.active_window().ok()?, "_NET_WM_PID")
        .ok()?
}

pub fn focused_window(_app: u32) -> Option<Rect> {
    let display = display()?;
    let window = display.active_window().ok()?;
    let connection = &display.connection;
    let size = connection.get_geometry(window).ok()?.reply().ok()?;
    let at = connection
        .translate_coordinates(window, display.root, 0, 0)
        .ok()?
        .reply()
        .ok()?;
    Some(Rect {
        x: f64::from(at.dst_x),
        y: f64::from(at.dst_y),
        width: f64::from(size.width),
        height: f64::from(size.height),
    })
}

pub fn never_focus(app: &AppHandle, window: &WebviewWindow) {
    let window = window.clone();
    let _ = app.run_on_main_thread(move || {
        if let Ok(window) = window.gtk_window() {
            window.set_accept_focus(false);
            window.set_focus_on_map(false);
            window.set_type_hint(gtk::gdk::WindowTypeHint::Notification);
        }
    });
}

pub fn show_without_focus(window: &WebviewWindow) -> AppResult<()> {
    Ok(window.show()?)
}

// The accessibility bus. The numbers are those of AtspiRole and AtspiStateType.
mod field {
    use super::*;

    const ACCESSIBLE: &str = "org.a11y.atspi.Accessible";
    const PASSWORD_TEXT: u32 = 40;
    const TERMINAL: u32 = 60;
    const ACTIVE: u32 = 1;
    const EDITABLE: u32 = 7;
    const FOCUSED: u32 = 12;

    type Node = (String, OwnedObjectPath);

    pub fn of(role: u32, is_editable: bool) -> Field {
        match role {
            PASSWORD_TEXT => Field::Password,
            TERMINAL => Field::Terminal,
            _ if is_editable => Field::Text,
            _ => Field::NotText,
        }
    }

    pub fn has(states: &[u32], state: u32) -> bool {
        states
            .get(state as usize / 32)
            .is_some_and(|bits| bits & (1 << (state % 32)) != 0)
    }

    fn ask<T>(bus: &Connection, (name, path): &Node, method: &str) -> zbus::Result<T>
    where
        T: serde::de::DeserializeOwned + zbus::zvariant::Type,
    {
        bus.call_method(Some(name.as_str()), path, Some(ACCESSIBLE), method, &())?
            .body()
            .deserialize()
    }

    fn bus() -> zbus::Result<Connection> {
        let address: String = Connection::session()?
            .call_method(
                Some("org.a11y.Bus"),
                "/org/a11y/bus",
                Some("org.a11y.Bus"),
                "GetAddress",
                &(),
            )?
            .body()
            .deserialize()?;
        connection::Builder::address(address.as_str())?
            .method_timeout(FIND_FIELD)
            .build()
    }

    fn process(bus: &Connection, name: &str) -> zbus::Result<u32> {
        let dbus = Some("org.freedesktop.DBus");
        bus.call_method(
            dbus,
            "/org/freedesktop/DBus",
            dbus,
            "GetConnectionUnixProcessID",
            &name,
        )?
        .body()
        .deserialize()
    }

    fn find(app: u32) -> zbus::Result<Option<Field>> {
        let started = Instant::now();
        let bus = bus()?;
        let root = (
            "org.a11y.atspi.Registry".to_owned(),
            OwnedObjectPath::try_from("/org/a11y/atspi/accessible/root")?,
        );
        let apps: Vec<Node> = ask(&bus, &root, "GetChildren")?;
        let mut left = Vec::new();
        for node in apps {
            if process(&bus, &node.0).is_ok_and(|process| process == app) {
                for window in ask::<Vec<Node>>(&bus, &node, "GetChildren")? {
                    if has(&ask::<Vec<u32>>(&bus, &window, "GetState")?, ACTIVE) {
                        left.push(window);
                    }
                }
            }
        }
        while let Some(node) = left.pop() {
            if started.elapsed() > FIND_FIELD {
                break;
            }
            let states: Vec<u32> = ask(&bus, &node, "GetState")?;
            if has(&states, FOCUSED) {
                let role = ask(&bus, &node, "GetRole")?;
                return Ok(Some(of(role, has(&states, EDITABLE))));
            }
            left.extend(ask::<Vec<Node>>(&bus, &node, "GetChildren")?);
        }
        Ok(None)
    }

    pub fn focused(app: u32) -> Field {
        find(app).ok().flatten().unwrap_or(Field::Unknown)
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Format {
    target: Atom,
    kind: Atom,
    // Bits in one unit: 8, 16 or 32.
    unit: u8,
    data: Vec<u8>,
}

#[derive(Default)]
struct Held {
    formats: Vec<Format>,
    text_targets: Vec<Atom>,
    is_ours: bool,
    owned_at: u32,
    reads: u32,
    // The program the paste keys went to, as the part of its windows' numbers that they share.
    reader: Option<u32>,
}

// On X11 a clipboard is a window that answers for as long as its app runs.
struct Clipboard {
    display: Display,
    window: u32,
    selection: Atom,
    targets: Atom,
    held: Mutex<Held>,
}

impl Clipboard {
    fn open() -> Answer<Arc<Self>> {
        let display = Display::open()?;
        let clipboard = Arc::new(Self {
            window: display.window()?,
            selection: display.atom("CLIPBOARD")?,
            targets: display.atom("TARGETS")?,
            held: Mutex::default(),
            display,
        });
        let served = Arc::clone(&clipboard);
        std::thread::spawn(move || {
            while let Ok(event) = served.display.connection.wait_for_event() {
                match event {
                    Event::SelectionRequest(request) => {
                        let _ = served.answer(&request);
                    }
                    Event::SelectionClear(_) => served.held().is_ours = false,
                    _ => {}
                }
            }
        });
        Ok(clipboard)
    }

    fn held(&self) -> MutexGuard<'_, Held> {
        self.held.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn answer(&self, request: &SelectionRequestEvent) -> Answer<()> {
        let connection = &self.display.connection;
        // Old programs leave the property out and mean the target.
        let property = if request.property == NONE {
            request.target
        } else {
            request.property
        };
        let is_written = {
            let mut held = self.held();
            if request.target == self.targets {
                let names: Vec<Atom> = [self.targets]
                    .into_iter()
                    .chain(held.formats.iter().map(|format| format.target))
                    .collect();
                connection.change_property32(
                    PropMode::REPLACE,
                    request.requestor,
                    property,
                    AtomEnum::ATOM,
                    &names,
                )?;
                true
            } else if let Some(format) = held
                .formats
                .iter()
                .find(|format| format.target == request.target)
            {
                let length = format.data.len() / usize::from(format.unit / 8).max(1);
                connection.change_property(
                    PropMode::REPLACE,
                    request.requestor,
                    property,
                    format.kind,
                    format.unit,
                    u32::try_from(length)?,
                    &format.data,
                )?;
                if held.reader == Some(self.program_of(request.requestor))
                    && held.text_targets.contains(&request.target)
                {
                    held.reads += 1;
                }
                true
            } else {
                false
            }
        };
        let notice = SelectionNotifyEvent {
            response_type: x11rb::protocol::xproto::SELECTION_NOTIFY_EVENT,
            sequence: 0,
            time: request.time,
            requestor: request.requestor,
            selection: request.selection,
            target: request.target,
            property: if is_written { property } else { NONE },
        };
        connection.send_event(false, request.requestor, EventMask::NO_EVENT, notice)?;
        connection.flush()?;
        Ok(())
    }

    fn program_of(&self, window: u32) -> u32 {
        window & !self.display.connection.setup().resource_id_mask
    }

    // The server refuses an owner from before the last change, so nothing copied after `time` is lost.
    fn own(&self, formats: Vec<Format>, text_targets: Vec<Atom>, time: u32) -> Answer<bool> {
        let connection = &self.display.connection;
        *self.held() = Held {
            formats,
            text_targets,
            is_ours: true,
            owned_at: time,
            ..Held::default()
        };
        connection
            .set_selection_owner(self.window, self.selection, time)?
            .check()?;
        let is_ours = self.owner()? == self.window;
        if !is_ours {
            self.held().is_ours = false;
        }
        Ok(is_ours)
    }

    fn owner(&self) -> Answer<u32> {
        let connection = &self.display.connection;
        Ok(connection
            .get_selection_owner(self.selection)?
            .reply()?
            .owner)
    }

    fn put(&self, text: &str, over: u32) -> Answer<bool> {
        let utf8 = self.display.atom("UTF8_STRING")?;
        let mut text_targets = vec![utf8];
        for name in ["text/plain;charset=utf-8", "text/plain"] {
            text_targets.push(self.display.atom(name)?);
        }
        let format = |target, data: &[u8]| Format {
            target,
            kind: if target == utf8 { utf8 } else { target },
            unit: 8,
            data: data.to_vec(),
        };
        let mut formats: Vec<Format> = text_targets
            .iter()
            .map(|&target| format(target, text.as_bytes()))
            .collect();
        formats.push(format(self.display.atom(SECRET)?, b"secret"));
        let (is_ours, owned_at) = {
            let held = self.held();
            (held.is_ours, held.owned_at)
        };
        self.own(formats, text_targets, if is_ours { owned_at } else { over })
    }

    fn restore(&self, formats: Vec<Format>) -> Answer<()> {
        let time = {
            let held = self.held();
            if !held.is_ours {
                return Ok(());
            }
            held.owned_at
        };
        if !formats.is_empty() {
            return self.own(formats, Vec::new(), time).map(drop);
        }
        self.held().is_ours = false;
        self.display
            .connection
            .set_selection_owner(NONE, self.selection, time)?
            .check()?;
        Ok(())
    }

    // What this app hands out is gone with it, unless the desktop's clipboard manager takes a copy (ICCCM 2.8).
    fn hand_over(&self) -> Answer<()> {
        if self.owner()? != self.window {
            return Ok(());
        }
        let reader = Reader::open("CLIPBOARD_MANAGER", HAND_OVER)?;
        reader.read(reader.display.atom("SAVE_TARGETS")?).map(drop)
    }
}

// These ask the owner to do something, or describe the other targets.
fn is_no_format(name: &[u8]) -> bool {
    matches!(
        name,
        b"TARGETS"
            | b"TIMESTAMP"
            | b"MULTIPLE"
            | b"SAVE_TARGETS"
            | b"DELETE"
            | b"INSERT_SELECTION"
            | b"INSERT_PROPERTY"
    )
}

struct Reader {
    display: Display,
    window: u32,
    selection: Atom,
    property: Atom,
    until: Instant,
}

impl Reader {
    fn open(selection: &str, longest: Duration) -> Answer<Self> {
        let display = Display::open()?;
        Ok(Self {
            window: display.window()?,
            selection: display.atom(selection)?,
            property: display.atom("MOOD_CODE_CLIPBOARD")?,
            until: Instant::now() + longest,
            display,
        })
    }

    fn owner(&self) -> Answer<u32> {
        let connection = &self.display.connection;
        Ok(connection
            .get_selection_owner(self.selection)?
            .reply()?
            .owner)
    }

    fn targets(&self) -> Answer<Vec<Atom>> {
        let targets = self.read(self.display.atom("TARGETS")?)?;
        let names = targets.data.as_chunks().0;
        Ok(names.iter().copied().map(Atom::from_ne_bytes).collect())
    }

    fn read(&self, target: Atom) -> Answer<Format> {
        let connection = &self.display.connection;
        connection.convert_selection(self.window, self.selection, target, self.property, NOW)?;
        connection.flush()?;
        while Instant::now() < self.until {
            let Some(event) = connection.poll_for_event()? else {
                std::thread::sleep(LOOK);
                continue;
            };
            let Event::SelectionNotify(notice) = event else {
                continue;
            };
            if notice.property == NONE {
                return Err("The clipboard's app did not give the format.".into());
            }
            let longest = u32::try_from(LARGEST_SAVED / 4)?;
            let value = connection
                .get_property(true, self.window, self.property, AtomEnum::ANY, 0, longest)?
                .reply()?;
            if value.bytes_after > 0 {
                return Err("The clipboard holds too much.".into());
            }
            return Ok(Format {
                target,
                kind: value.type_,
                unit: value.format,
                data: value.value,
            });
        }
        Err("The clipboard's app did not answer.".into())
    }
}

// Something that comes in parts (INCR) would have to go out in parts again, so it counts as not saved.
fn save() -> Answer<Vec<Format>> {
    let reader = Reader::open("CLIPBOARD", SAVE)?;
    if reader.owner()? == NONE {
        return Ok(Vec::new());
    }
    let connection = &reader.display.connection;
    let parts = reader.display.atom("INCR")?;
    let largest = connection.maximum_request_bytes().saturating_sub(1024);
    let mut formats = Vec::new();
    for target in reader.targets()? {
        if is_no_format(&connection.get_atom_name(target)?.reply()?.name) {
            continue;
        }
        let format = reader.read(target)?;
        if format.kind == parts || format.data.len() > largest {
            return Err("The clipboard holds too much.".into());
        }
        formats.push(format);
    }
    Ok(formats)
}

fn is_secret() -> Answer<bool> {
    let reader = Reader::open("CLIPBOARD", TARGETS)?;
    let secret = reader.display.atom(SECRET)?;
    Ok(reader.owner()? != NONE && reader.targets()?.contains(&secret))
}

enum Board {
    X11(Arc<Clipboard>),
    // Kept, because the text is gone from the clipboard once this value is.
    Wayland(Box<Mutex<arboard::Clipboard>>),
    Broken(String),
}

pub struct System {
    board: Board,
}

fn readable(error: impl std::fmt::Display) -> AppError {
    AppError::msg(error.to_string())
}

impl System {
    pub fn new(_app: &AppHandle) -> Self {
        let board = if is_wayland() {
            arboard::Clipboard::new()
                .map(|clipboard| Board::Wayland(Box::new(Mutex::new(clipboard))))
                .map_err(|error| error.to_string())
        } else {
            Clipboard::open()
                .map(Board::X11)
                .map_err(|error| error.to_string())
        };
        Self {
            board: board.unwrap_or_else(Board::Broken),
        }
    }

    fn x11(&self) -> Option<&Clipboard> {
        match &self.board {
            Board::X11(clipboard) => Some(clipboard),
            _ => None,
        }
    }
}

fn press(clipboard: &Clipboard, symbols: &[u32], may_press: &dyn Fn() -> bool) -> Answer<bool> {
    let display = &clipboard.display;
    let connection = &display.connection;
    let codes: Vec<u8> = symbols
        .iter()
        .map(|&symbol| {
            let codes = codes_of(connection, &[symbol])?;
            codes
                .first()
                .copied()
                .ok_or_else(|| "This keyboard has no key for it.".into())
        })
        .collect::<Answer<_>>()?;
    let downs = codes.iter().map(|&code| (KEY_PRESS_EVENT, code));
    let ups = codes.iter().rev().map(|&code| (KEY_RELEASE_EVENT, code));
    if !may_press() {
        return Ok(false);
    }
    let reader = clipboard.program_of(display.active_window()?);
    clipboard.held().reader = Some(reader);
    for (kind, code) in downs.chain(ups) {
        connection.xtest_fake_input(kind, code, NOW, NONE, 0, 0, 0)?;
    }
    connection.flush()?;
    Ok(true)
}

fn has_modifier(display: &Display) -> Answer<bool> {
    let connection = &display.connection;
    let keymap = connection.query_keymap()?.reply()?.keys;
    let modifiers = connection.get_modifier_mapping()?.reply()?.keycodes;
    Ok(modifiers
        .into_iter()
        .any(|code| code != 0 && is_pressed(&keymap, code)))
}

impl Desk for System {
    type Saved = Vec<Format>;
    // The server's time.
    type Mark = u32;

    fn front(&self) -> Option<u32> {
        front()
    }

    fn field(&self) -> Field {
        front().map_or(Field::Unknown, field::focused)
    }

    fn mark(&self) -> u32 {
        if is_wayland() {
            return NOW;
        }
        Display::open()
            .and_then(|display| display.time())
            .unwrap_or(NOW)
    }

    // Wayland shows an app without the focus nothing of the clipboard.
    fn is_secret(&self) -> bool {
        !is_wayland() && !self.is_ours() && is_secret().unwrap_or(false)
    }

    fn save(&self) -> Option<Self::Saved> {
        save().ok()
    }

    fn put(&self, text: &str, _is_watched: bool, over: u32) -> AppResult<bool> {
        match &self.board {
            Board::X11(clipboard) => clipboard.put(text, over).map_err(readable),
            Board::Wayland(clipboard) => clipboard
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .set()
                .exclude_from_history()
                .text(text)
                .map(|()| true)
                .map_err(readable),
            Board::Broken(reason) => Err(AppError::msg(reason.clone())),
        }
    }

    fn is_ours(&self) -> bool {
        self.x11().is_some_and(|clipboard| clipboard.held().is_ours)
    }

    fn reads(&self) -> u32 {
        self.x11().map_or(0, |clipboard| clipboard.held().reads)
    }

    fn restore(&self, saved: Self::Saved) -> AppResult<()> {
        self.x11()
            .map_or(Ok(()), |clipboard| clipboard.restore(saved))
            .map_err(readable)
    }

    fn are_modifiers_up(&self) -> bool {
        display().is_some_and(|display| matches!(has_modifier(display), Ok(false)))
    }

    fn press_paste(&self, field: Field, may_press: &dyn Fn() -> bool) -> AppResult<bool> {
        let clipboard = self.x11().ok_or_else(|| AppError::msg("No display."))?;
        let keys: &[u32] = if field == Field::Terminal {
            &[CONTROL, SHIFT, LETTER_V]
        } else {
            &[CONTROL, LETTER_V]
        };
        press(clipboard, keys, may_press).map_err(readable)
    }

    fn leave(&self) {
        if let Some(clipboard) = self.x11() {
            let _ = clipboard.hand_over();
        }
    }

    fn wait(&self, time: Duration) {
        std::thread::sleep(time);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_password_field_is_known_by_its_role_even_when_it_is_editable() {
        assert_eq!(field::of(40, true), Field::Password);
        assert_eq!(field::of(60, false), Field::Terminal);
        assert_eq!(field::of(79, true), Field::Text);
        assert_eq!(field::of(43, false), Field::NotText);
    }

    #[test]
    fn states_are_bits_in_two_numbers() {
        assert!(field::has(&[1 << 12, 0], 12));
        assert!(field::has(&[0, 1 << 1], 33));
        assert!(!field::has(&[0], 33));
    }

    #[test]
    fn asking_a_clipboard_to_delete_is_not_reading_it() {
        assert!(is_no_format(b"DELETE"));
        assert!(!is_no_format(b"text/html"));
    }
}
