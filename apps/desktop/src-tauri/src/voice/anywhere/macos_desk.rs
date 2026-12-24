use std::cell::RefCell;
use std::ffi::c_void;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use objc2::rc::{Retained, autoreleasepool};
use objc2::runtime::ProtocolObject;
use objc2::{AnyThread, DefinedClass, MainThreadMarker, define_class, msg_send, sel};
use objc2_app_kit::{
    NSPasteboard, NSPasteboardAccessBehavior, NSPasteboardContentsOptions, NSPasteboardItem,
    NSPasteboardItemDataProvider, NSPasteboardType, NSPasteboardTypeString, NSPasteboardWriting,
    NSWorkspace,
};
use objc2_core_foundation::{CFBoolean, CFData, CFRetained, CFString, CFType, CGPoint, CGSize};
use objc2_core_graphics::{
    CGEvent, CGEventFlags, CGEventSource, CGEventSourceStateID, CGEventTapLocation,
};
use objc2_foundation::{NSArray, NSData, NSObject, NSObjectProtocol, NSString};
use tauri::AppHandle;

use super::Rect;
use super::paste::{Desk, Field, LARGEST_SAVED};
use crate::error::{AppError, AppResult};

// https://nspasteboard.org: clipboard managers leave text with this mark alone.
const TRANSIENT: &str = "org.nspasteboard.TransientType";
// 1Password's own mark is older than the shared one.
const SECRET: [&str; 2] = [
    "org.nspasteboard.ConcealedType",
    "com.agilebits.onepassword",
];
const MAIN_THREAD: Duration = Duration::from_secs(2);
const SAVE: Duration = Duration::from_secs(1);
// An app that hangs must not hold up the pill.
const APP_ANSWERS: f32 = 0.2;

const AWAKE: &str = "AXManualAccessibility";
const AX_SUCCESS: i32 = 0;
const AX_NO_VALUE: i32 = -25212;
const AX_POINT: u32 = 1;
const AX_SIZE: u32 = 2;

#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXUIElementCreateApplication(pid: i32) -> Option<NonNull<CFType>>;
    fn AXUIElementSetMessagingTimeout(element: &CFType, seconds: f32) -> i32;
    fn AXUIElementCopyAttributeValue(
        element: &CFType,
        attribute: &CFString,
        value: *mut Option<NonNull<CFType>>,
    ) -> i32;
    fn AXUIElementIsAttributeSettable(
        element: &CFType,
        attribute: &CFString,
        is_settable: *mut u8,
    ) -> i32;
    fn AXUIElementSetAttributeValue(element: &CFType, attribute: &CFString, value: &CFType) -> i32;
    fn AXValueGetValue(value: &CFType, kind: u32, out: *mut c_void) -> u8;
}

#[link(name = "Carbon", kind = "framework")]
unsafe extern "C" {
    static kTISPropertyUnicodeKeyLayoutData: &'static CFString;
    fn IsSecureEventInputEnabled() -> u8;
    fn TISCopyCurrentKeyboardLayoutInputSource() -> Option<NonNull<CFType>>;
    fn TISGetInputSourceProperty(source: &CFType, key: &CFString) -> *const CFData;
    fn LMGetKbdType() -> u8;
    fn UCKeyTranslate(
        layout: *const u8,
        code: u16,
        action: u16,
        modifiers: u32,
        keyboard: u32,
        options: u32,
        dead_keys: *mut u32,
        longest: usize,
        length: *mut usize,
        text: *mut u16,
    ) -> i32;
}

struct Element(CFRetained<CFType>);

impl Element {
    fn app(pid: u32) -> Option<Self> {
        let pid = i32::try_from(pid).ok()?;
        // SAFETY: follows the create rule.
        let app = unsafe { CFRetained::from_raw(AXUIElementCreateApplication(pid)?) };
        // SAFETY: `app` is an accessibility element.
        unsafe { AXUIElementSetMessagingTimeout(&app, APP_ANSWERS) };
        Some(Self(app))
    }

    fn get(&self, attribute: &str) -> Result<CFRetained<CFType>, i32> {
        let mut value = None;
        // SAFETY: `self` is an accessibility element, and the value follows the copy rule.
        unsafe {
            let status = AXUIElementCopyAttributeValue(
                &self.0,
                &CFString::from_str(attribute),
                &raw mut value,
            );
            match value {
                Some(value) if status == AX_SUCCESS => Ok(CFRetained::from_raw(value)),
                _ => Err(status),
            }
        }
    }

    fn element(&self, attribute: &str) -> Result<Self, i32> {
        let element = Self(self.get(attribute)?);
        // SAFETY: these attributes hold accessibility elements.
        unsafe { AXUIElementSetMessagingTimeout(&element.0, APP_ANSWERS) };
        Ok(element)
    }

    fn text(&self, attribute: &str) -> Option<String> {
        let value = self.get(attribute).ok()?;
        Some(value.downcast_ref::<CFString>()?.to_string())
    }

    fn can_set(&self, attribute: &str) -> bool {
        let mut is_settable = 0;
        // SAFETY: `self` is an accessibility element.
        let status = unsafe {
            AXUIElementIsAttributeSettable(
                &self.0,
                &CFString::from_str(attribute),
                &raw mut is_settable,
            )
        };
        status == AX_SUCCESS && is_settable != 0
    }

    fn measure<T: Default>(&self, attribute: &str, kind: u32) -> Option<T> {
        let value = self.get(attribute).ok()?;
        let mut out = T::default();
        // SAFETY: `kind` names the C struct that `T` is, and the call checks that the value holds one.
        let is_read = unsafe { AXValueGetValue(&value, kind, (&raw mut out).cast()) };
        (is_read != 0).then_some(out)
    }
}

pub fn can_paste() -> bool {
    true
}

pub fn front() -> Option<u32> {
    autoreleasepool(|_| {
        let app = NSWorkspace::sharedWorkspace().frontmostApplication()?;
        u32::try_from(app.processIdentifier()).ok()
    })
}

// The window with the focus, measured from the top left corner of the main screen.
pub fn focused_window(pid: u32) -> Option<Rect> {
    let window = Element::app(pid)?.element("AXFocusedWindow").ok()?;
    let at: CGPoint = window.measure("AXPosition", AX_POINT)?;
    let size: CGSize = window.measure("AXSize", AX_SIZE)?;
    Some(Rect {
        x: at.x,
        y: at.y,
        width: size.width,
        height: size.height,
    })
}

// Chrome and Electron apps only build the tree that names their fields once somebody asks for it, and need a moment.
trait Tree {
    fn has_focus(&self) -> bool;
    fn is_awake(&self) -> bool;
    fn set_awake(&self, is_awake: bool) -> bool;
}

impl Tree for Element {
    fn has_focus(&self) -> bool {
        let _ = self.get("AXRole");
        self.element("AXFocusedUIElement").is_ok()
    }

    fn is_awake(&self) -> bool {
        self.get(AWAKE).is_ok_and(|value| {
            value
                .downcast_ref::<CFBoolean>()
                .is_some_and(CFBoolean::as_bool)
        })
    }

    fn set_awake(&self, is_awake: bool) -> bool {
        let value: &CFType = CFBoolean::new(is_awake);
        // SAFETY: Electron documents this attribute for tools like this one; other apps refuse it.
        let status =
            unsafe { AXUIElementSetAttributeValue(&self.0, &CFString::from_str(AWAKE), value) };
        status == AX_SUCCESS
    }
}

// The tree costs the app time and memory, so it goes back to sleep. One that somebody else woke stays awake.
fn keep_awake(tree: &impl Tree, wait: impl FnOnce()) {
    let is_ours = !tree.has_focus() && !tree.is_awake() && tree.set_awake(true);
    wait();
    if is_ours {
        tree.set_awake(false);
    }
}

pub fn prepare(pid: u32, ended: &Receiver<()>) {
    if let Some(app) = Element::app(pid) {
        keep_awake(&app, || {
            let _ = ended.recv();
        });
    }
}

fn field_of(role: Option<&str>, subrole: Option<&str>, takes_text: bool) -> Field {
    if subrole == Some("AXSecureTextField") {
        return Field::Password;
    }
    match role {
        None => Field::Unknown,
        Some("AXTextField" | "AXTextArea" | "AXComboBox" | "AXSearchField") => Field::Text,
        Some(_) if takes_text => Field::Text,
        // A browser that did not build its tree says no more than this about a password field in a page.
        Some("AXWebArea" | "AXGroup" | "AXUnknown" | "AXWindow" | "AXScrollArea") => Field::Unknown,
        Some(_) => Field::NotText,
    }
}

fn focused_field(pid: u32) -> Field {
    // SAFETY: a plain C call. It is on while any app has the focus in a password field.
    if unsafe { IsSecureEventInputEnabled() } != 0 {
        return Field::Password;
    }
    let Some(app) = Element::app(pid) else {
        return Field::Unknown;
    };
    match app.element("AXFocusedUIElement") {
        Ok(focused) => field_of(
            focused.text("AXRole").as_deref(),
            focused.text("AXSubrole").as_deref(),
            focused.can_set("AXSelectedText"),
        ),
        Err(AX_NO_VALUE) => Field::NotText,
        Err(_) => Field::Unknown,
    }
}

// The key that types a V with ⌘ held: on a Dvorak keyboard it is another one.
fn paste_key() -> u16 {
    const ANSI_V: u16 = 9;
    const COMMAND: u32 = 1;
    const NO_DEAD_KEYS: u32 = 1;
    // SAFETY: on the main thread, as this API demands. The layout is borrowed from `source`, which lives until the end.
    unsafe {
        let Some(source) = TISCopyCurrentKeyboardLayoutInputSource() else {
            return ANSI_V;
        };
        let source = CFRetained::from_raw(source);
        let layout = TISGetInputSourceProperty(&source, kTISPropertyUnicodeKeyLayoutData);
        let Some(layout) = layout.as_ref() else {
            return ANSI_V;
        };
        let keyboard = u32::from(LMGetKbdType());
        (0..128)
            .find(|&code| {
                let (mut dead, mut length, mut text) = (0, 0, [0; 4]);
                let status = UCKeyTranslate(
                    layout.byte_ptr(),
                    code,
                    0,
                    COMMAND,
                    keyboard,
                    NO_DEAD_KEYS,
                    &raw mut dead,
                    text.len(),
                    &raw mut length,
                    text.as_mut_ptr(),
                );
                status == 0 && text[..length.min(text.len())] == [u16::from(b'v')]
            })
            .unwrap_or(ANSI_V)
    }
}

struct Promise {
    text: Retained<NSString>,
    reads: Arc<AtomicU32>,
}

define_class!(
    // SAFETY: NSObject has no rules for its subclasses, and this one has no Drop.
    #[unsafe(super(NSObject))]
    #[ivars = Promise]
    struct PromisedText;

    unsafe impl NSObjectProtocol for PromisedText {}

    unsafe impl NSPasteboardItemDataProvider for PromisedText {
        #[unsafe(method(pasteboard:item:provideDataForType:))]
        fn provide(
            &self,
            _pasteboard: Option<&NSPasteboard>,
            item: &NSPasteboardItem,
            kind: &NSPasteboardType,
        ) {
            item.setString_forType(&self.ivars().text, kind);
            self.ivars().reads.fetch_add(1, Ordering::SeqCst);
        }
    }
);

impl PromisedText {
    fn new(text: &str, reads: Arc<AtomicU32>) -> Retained<Self> {
        let this = Self::alloc().set_ivars(Promise {
            text: NSString::from_str(text),
            reads,
        });
        // SAFETY: NSObject's plain initializer.
        unsafe { msg_send![super(this), init] }
    }
}

thread_local! {
    // The pasteboard does not promise to keep it.
    static PROMISED: RefCell<Option<Retained<PromisedText>>> = const { RefCell::new(None) };
}

type Board = fn() -> Retained<NSPasteboard>;
type OnMain = Box<dyn Fn(Box<dyn FnOnce() + Send>) -> AppResult<()> + Send + Sync>;

pub struct System {
    board: Board,
    on_main: OnMain,
    // The pasteboard's count after our last write; any other write raises it.
    count: Arc<AtomicIsize>,
    reads: Mutex<Arc<AtomicU32>>,
    longest: Duration,
}

type Formats = Vec<(String, Vec<u8>)>;

fn may_read(board: &NSPasteboard) -> bool {
    // Older than macOS 15.4, where every app may read.
    if !board.respondsToSelector(sel!(accessBehavior)) {
        return true;
    }
    // `Ask` would put a question in front of the user at every paste.
    !matches!(
        board.accessBehavior(),
        NSPasteboardAccessBehavior::Ask | NSPasteboardAccessBehavior::AlwaysDeny
    )
}

fn is_secret(kind: &str) -> bool {
    SECRET.contains(&kind)
}

fn save(board: &NSPasteboard) -> Option<Vec<Formats>> {
    let items = board.pasteboardItems()?;
    if !items.is_empty() && !may_read(board) {
        return None;
    }
    let mut size = 0;
    items
        .iter()
        .map(|item| {
            item.types()
                .iter()
                .map(|kind| {
                    let data = item.dataForType(&kind)?;
                    size += data.len();
                    (size <= LARGEST_SAVED).then(|| (kind.to_string(), data.to_vec()))
                })
                .collect()
        })
        .collect()
}

// Keeps what comes next off the user's other devices. Without it a password would get there on its way back.
fn clear(board: &NSPasteboard) -> isize {
    board.prepareForNewContentsWithOptions(NSPasteboardContentsOptions::CurrentHostOnly)
}

fn write(board: &NSPasteboard, items: &[Retained<NSPasteboardItem>]) -> bool {
    let items: Vec<&ProtocolObject<dyn NSPasteboardWriting>> = items
        .iter()
        .map(|item| ProtocolObject::from_ref(&**item))
        .collect();
    board.writeObjects(&NSArray::from_slice(&items))
}

impl System {
    pub fn new(app: &AppHandle) -> Self {
        let app = app.clone();
        Self::with(
            NSPasteboard::generalPasteboard,
            Box::new(move |work| {
                app.run_on_main_thread(work)
                    .map_err(|error| AppError::msg(error.to_string()))
            }),
        )
    }

    fn with(board: Board, on_main: OnMain) -> Self {
        Self {
            board,
            on_main,
            count: Arc::default(),
            reads: Mutex::default(),
            longest: MAIN_THREAD,
        }
    }

    // Work that was given up on is never done later: by then the clipboard may be somebody else's.
    fn main<T: Send + 'static>(&self, work: impl FnOnce() -> T + Send + 'static) -> AppResult<T> {
        // At the end of the app its main thread is here and takes no more work.
        if MainThreadMarker::new().is_some() {
            return Ok(work());
        }
        let busy = |_| AppError::msg("Mood Code is busy. Try again.");
        let (answer, answered) = channel();
        let is_taken = Arc::new(AtomicBool::new(false));
        let taken = Arc::clone(&is_taken);
        (self.on_main)(Box::new(move || {
            if !taken.swap(true, Ordering::SeqCst) {
                let _ = answer.send(work());
            }
        }))?;
        answered.recv_timeout(self.longest).or_else(|error| {
            if is_taken.swap(true, Ordering::SeqCst) {
                return answered.recv().map_err(|_| busy(error));
            }
            Err(busy(error))
        })
    }

    fn promise(&self) -> std::sync::MutexGuard<'_, Arc<AtomicU32>> {
        self.reads.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl Desk for System {
    type Saved = Vec<Formats>;
    // The pasteboard's count, which every write raises.
    type Mark = isize;

    fn front(&self) -> Option<u32> {
        front()
    }

    fn field(&self) -> Field {
        front().map_or(Field::Unknown, focused_field)
    }

    fn mark(&self) -> isize {
        (self.board)().changeCount()
    }

    fn is_secret(&self) -> bool {
        autoreleasepool(|_| {
            (self.board)()
                .types()
                .is_some_and(|kinds| kinds.iter().any(|kind| is_secret(&kind.to_string())))
        })
    }

    // On a thread of its own: an app that promised a format and hangs would hold it up for good.
    fn save(&self) -> Option<Self::Saved> {
        let board = self.board;
        let (answer, answered) = channel();
        std::thread::spawn(move || {
            let _ = answer.send(autoreleasepool(|_| save(&board())));
        });
        answered.recv_timeout(SAVE).ok().flatten()
    }

    fn put(&self, text: &str, is_watched: bool, over: isize) -> AppResult<bool> {
        let reads = Arc::new(AtomicU32::new(0));
        *self.promise() = Arc::clone(&reads);
        let (board, count, text) = (self.board, Arc::clone(&self.count), text.to_owned());
        let is_written = self.main(move || {
            let board = board();
            let item = NSPasteboardItem::new();
            // SAFETY: an immutable constant of the framework.
            let kind = unsafe { NSPasteboardTypeString };
            let is_set = if is_watched {
                let promised = PromisedText::new(&text, reads);
                let is_set = item.setDataProvider_forTypes(
                    ProtocolObject::from_ref(&*promised),
                    &NSArray::from_slice(&[kind]),
                );
                PROMISED.set(Some(promised));
                is_set
            } else {
                item.setString_forType(&NSString::from_str(&text), kind)
            };
            item.setData_forType(&NSData::new(), &NSString::from_str(TRANSIENT));
            let now = board.changeCount();
            if now != over && now != count.load(Ordering::SeqCst) {
                return None;
            }
            count.store(clear(&board), Ordering::SeqCst);
            Some(is_set && write(&board, &[item]))
        })?;
        match is_written {
            None => Ok(false),
            Some(true) => Ok(true),
            Some(false) => Err(AppError::msg("macOS did not take the text.")),
        }
    }

    fn is_ours(&self) -> bool {
        (self.board)().changeCount() == self.count.load(Ordering::SeqCst)
    }

    fn reads(&self) -> u32 {
        self.promise().load(Ordering::SeqCst)
    }

    fn restore(&self, saved: Self::Saved) -> AppResult<()> {
        let (board, count) = (self.board, Arc::clone(&self.count));
        let is_written = self.main(move || {
            let board = board();
            let items: Vec<_> = saved
                .into_iter()
                .map(|formats| {
                    let item = NSPasteboardItem::new();
                    for (kind, data) in formats {
                        item.setData_forType(&NSData::from_vec(data), &NSString::from_str(&kind));
                    }
                    item
                })
                .collect();
            if board.changeCount() != count.load(Ordering::SeqCst) {
                return true;
            }
            clear(&board);
            items.is_empty() || write(&board, &items)
        })?;
        if is_written {
            Ok(())
        } else {
            Err(AppError::msg("macOS did not take the old clipboard."))
        }
    }

    // The event below names its modifiers itself, whatever is held.
    fn are_modifiers_up(&self) -> bool {
        true
    }

    // Only the keyboard's layout needs the main thread. The keys go out from here, so they can never be late.
    fn press_paste(&self, _field: Field, may_press: &dyn Fn() -> bool) -> AppResult<bool> {
        let code = self.main(paste_key)?;
        let source = CGEventSource::new(CGEventSourceStateID::Private);
        let events = [true, false]
            .map(|is_down| CGEvent::new_keyboard_event(source.as_deref(), code, is_down));
        let [Some(down), Some(up)] = events else {
            return Err(AppError::msg("macOS did not take the paste keys."));
        };
        for event in [&down, &up] {
            CGEvent::set_flags(Some(event), CGEventFlags::MaskCommand);
        }
        if !may_press() {
            return Ok(false);
        }
        for event in [down, up] {
            CGEvent::post(CGEventTapLocation::SessionEventTap, Some(&event));
        }
        Ok(true)
    }

    fn wait(&self, time: Duration) {
        std::thread::sleep(time);
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::*;

    fn named(name: &str) -> Retained<NSPasteboard> {
        let name = format!("mood-code-test-{name}-{}", std::process::id());
        NSPasteboard::pasteboardWithName(&NSString::from_str(&name))
    }

    // Never the user's clipboard: a board with a name only this test knows.
    fn system(name: &str) -> (System, Board) {
        let board: Board = match name {
            "in-between" => || named("in-between"),
            "secret" => || named("secret"),
            _ => || named("formats"),
        };
        let system = System::with(
            board,
            Box::new(|work| {
                work();
                Ok(())
            }),
        );
        (system, board)
    }

    fn release(board: Board) {
        // SAFETY: nobody uses this board again.
        unsafe { msg_send![&*board(), releaseGlobally] }
    }

    fn copy(board: Board, text: &str, is_secret: bool) {
        let item = NSPasteboardItem::new();
        // SAFETY: an immutable constant of the framework.
        let kind = unsafe { NSPasteboardTypeString };
        item.setString_forType(&NSString::from_str(text), kind);
        if is_secret {
            item.setData_forType(&NSData::new(), &NSString::from_str(SECRET[0]));
        }
        let board = board();
        board.clearContents();
        assert!(write(&board, &[item]));
    }

    fn text_on(board: &NSPasteboard) -> Option<String> {
        // SAFETY: an immutable constant of the framework.
        let kind = unsafe { NSPasteboardTypeString };
        board.stringForType(kind).map(|text| text.to_string())
    }

    #[test]
    fn every_format_comes_back_and_reading_is_noticed() {
        let (system, board) = system("formats");
        let old: Vec<Formats> = vec![
            vec![
                ("public.utf8-plain-text".to_owned(), b"before".to_vec()),
                ("public.html".to_owned(), b"<b>before</b>".to_vec()),
                ("com.example.own".to_owned(), vec![0, 1, 255]),
            ],
            vec![("public.png".to_owned(), vec![9; 5000])],
        ];
        board().clearContents();
        system.count.store(system.mark(), Ordering::SeqCst);
        system.restore(old.clone()).unwrap();
        let saved = system.save().unwrap();
        assert_eq!(saved, old);

        assert!(system.put("dictated", true, system.mark()).unwrap());
        assert!(system.is_ours());
        assert_eq!(system.reads(), 0);
        let kinds = board().types().unwrap();
        assert!(kinds.iter().any(|kind| kind.to_string() == TRANSIENT));
        assert_eq!(text_on(&board()).as_deref(), Some("dictated"));
        assert_eq!(system.reads(), 1);
        assert!(system.is_ours());

        system.restore(saved).unwrap();
        assert!(!system.is_ours());
        assert_eq!(system.save().unwrap(), old);

        assert!(system.put("copied", false, system.mark()).unwrap());
        assert_eq!(text_on(&board()).as_deref(), Some("copied"));
        board().clearContents();
        assert!(!system.is_ours());
        assert_eq!(system.save().unwrap(), Vec::<Formats>::new());
        release(board);
    }

    #[test]
    fn nothing_is_written_over_what_somebody_copied_in_between() {
        let (system, board) = system("in-between");
        let before = system.mark();
        copy(board, "new copy", false);
        assert!(!system.put("dictated", false, before).unwrap());
        assert_eq!(text_on(&board()).as_deref(), Some("new copy"));

        assert!(system.put("dictated", false, system.mark()).unwrap());
        // What this desk wrote itself may go, whatever was seen before.
        assert!(system.put("dictated", false, before).unwrap());
        copy(board, "new copy", false);
        system.restore(Vec::new()).unwrap();
        assert_eq!(text_on(&board()).as_deref(), Some("new copy"));
        release(board);
    }

    #[test]
    fn a_password_managers_mark_is_seen() {
        let (system, board) = system("secret");
        copy(board, "plain", false);
        assert!(!system.is_secret());
        copy(board, "hunter2", true);
        assert!(system.is_secret());
        assert!(system.put("dictated", false, system.mark()).unwrap());
        assert!(!system.is_secret());
        release(board);
    }

    #[test]
    fn work_the_main_thread_took_too_long_for_is_never_done() {
        type Work = Box<dyn FnOnce() + Send>;
        let queue: Arc<Mutex<Vec<Work>>> = Arc::default();
        let queued = Arc::clone(&queue);
        let mut system = System::with(
            || panic!("the clipboard was touched"),
            Box::new(move |work| {
                queued.lock().unwrap().push(work);
                Ok(())
            }),
        );
        system.longest = Duration::from_millis(10);
        assert!(system.put("dictated", false, 0).is_err());
        assert!(system.restore(Vec::new()).is_err());
        for work in queue.lock().unwrap().drain(..) {
            work();
        }
    }

    #[derive(Default)]
    struct App {
        has_focus: bool,
        refuses: bool,
        is_awake: Cell<bool>,
        changes: Cell<u32>,
    }

    impl Tree for App {
        fn has_focus(&self) -> bool {
            self.has_focus
        }

        fn is_awake(&self) -> bool {
            self.is_awake.get()
        }

        fn set_awake(&self, is_awake: bool) -> bool {
            self.changes.set(self.changes.get() + 1);
            if !self.refuses {
                self.is_awake.set(is_awake);
            }
            !self.refuses
        }
    }

    #[test]
    fn an_app_is_left_as_it_was_found() {
        let asleep = App::default();
        keep_awake(&asleep, || assert!(asleep.is_awake()));
        assert!(!asleep.is_awake());

        let awake = App {
            is_awake: Cell::new(true),
            ..App::default()
        };
        keep_awake(&awake, || {});
        assert!(awake.is_awake());
        assert_eq!(awake.changes.get(), 0);

        let native = App {
            has_focus: true,
            ..App::default()
        };
        keep_awake(&native, || {});
        assert_eq!(native.changes.get(), 0);

        let refusing = App {
            refuses: true,
            ..App::default()
        };
        keep_awake(&refusing, || {});
        assert_eq!(refusing.changes.get(), 1);
    }

    #[test]
    fn a_field_that_may_be_a_password_is_never_text() {
        let secure = Some("AXSecureTextField");
        assert_eq!(field_of(Some("AXTextField"), secure, true), Field::Password);
        assert_eq!(field_of(Some("AXTextArea"), None, false), Field::Text);
        assert_eq!(field_of(Some("AXGroup"), None, true), Field::Text);
        assert_eq!(field_of(Some("AXWebArea"), None, false), Field::Unknown);
        assert_eq!(field_of(Some("AXButton"), None, false), Field::NotText);
        assert_eq!(field_of(None, None, false), Field::Unknown);
    }
}
