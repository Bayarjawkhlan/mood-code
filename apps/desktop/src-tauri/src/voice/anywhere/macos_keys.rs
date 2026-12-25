use std::cell::{Cell, OnceCell};
use std::ffi::c_void;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::Duration;

use objc2_core_foundation::{
    CFBoolean, CFDictionary, CFMachPort, CFNumber, CFRetained, CFRunLoop, CFString,
    kCFRunLoopDefaultMode,
};
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventFlags, CGEventSource, CGEventSourceStateID, CGEventTapLocation,
    CGEventTapOptions, CGEventTapPlacement, CGEventTapProxy, CGEventType, CGMouseButton,
};
use tauri::AppHandle;

use super::key::KeyEvent;
use super::{Blocked, Hear, Heard, TriggerKey, pill};

// Also how soon a permission given or taken away in System Settings is noticed.
const LOOK: Duration = Duration::from_secs(2);

#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXIsProcessTrusted() -> bool;
}

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGSessionCopyCurrentDictionary() -> Option<NonNull<CFDictionary>>;
}

pub fn is_allowed() -> bool {
    // SAFETY: a plain C call with no arguments, which never asks the user.
    unsafe { AXIsProcessTrusted() }
}

pub fn support() -> Result<(), Blocked> {
    Ok(())
}

pub fn asks_for_key() -> bool {
    false
}

// Each key's code and the bit that is set in an event's flags while exactly this key is down (IOLLEvent.h).
const MODIFIERS: [(u16, u64); 9] = [
    (59, 0x0001),
    (62, 0x2000),
    (58, 0x0020),
    (61, 0x0040),
    (55, 0x0008),
    (54, 0x0010),
    (56, 0x0002),
    (60, 0x0004),
    // The key with the globe, which has no left and right.
    (63, 0x80_0000),
];

fn code_and_bit(key: TriggerKey) -> (u16, u64) {
    match key {
        TriggerKey::ControlLeft => MODIFIERS[0],
        TriggerKey::ControlRight => MODIFIERS[1],
        TriggerKey::AltLeft => MODIFIERS[2],
        TriggerKey::AltRight => MODIFIERS[3],
        TriggerKey::MetaLeft => MODIFIERS[4],
        TriggerKey::MetaRight => MODIFIERS[5],
    }
}

// `CGEventSource::key_state` lists a right-hand modifier as its left twin, so asking it for the right one always says no.
// These flags are set for either side.
fn is_down_in(flags: CGEventFlags, key: TriggerKey) -> bool {
    flags.contains(match key {
        TriggerKey::ControlLeft | TriggerKey::ControlRight => CGEventFlags::MaskControl,
        TriggerKey::AltLeft | TriggerKey::AltRight => CGEventFlags::MaskAlternate,
        TriggerKey::MetaLeft | TriggerKey::MetaRight => CGEventFlags::MaskCommand,
    })
}

// Letting go of another modifier is no use of the trigger as a modifier.
fn is_press(kind: CGEventType, code: i64, flags: u64) -> bool {
    match kind {
        CGEventType::FlagsChanged => MODIFIERS
            .iter()
            .find(|(modifier, _)| i64::from(*modifier) == code)
            .is_none_or(|(_, bit)| flags & bit != 0),
        CGEventType::KeyDown
        | CGEventType::LeftMouseDown
        | CGEventType::RightMouseDown
        | CGEventType::OtherMouseDown => true,
        _ => false,
    }
}

pub struct Keys {
    key: TriggerKey,
    is_off: Arc<AtomicBool>,
    // Dropping it wakes the thread while it waits for the permission.
    _stop: Sender<()>,
    app: AppHandle,
}

struct Watch {
    key: TriggerKey,
    code: u16,
    bit: u64,
    is_down: Cell<bool>,
    is_off: Arc<AtomicBool>,
    hear: Hear,
    modifiers: OnceCell<CFRetained<CFMachPort>>,
    // Sees ordinary keys and mouse buttons, and is switched on only while the trigger is held.
    others: OnceCell<CFRetained<CFMachPort>>,
}

impl Watch {
    fn change(&self, is_down: bool) {
        if self.is_down.replace(is_down) == is_down {
            return;
        }
        if let Some(others) = self.others.get() {
            CGEvent::tap_enable(others, is_down);
        }
        (self.hear)(Heard::Key(if is_down {
            KeyEvent::Down
        } else {
            KeyEvent::Up
        }));
        // The key was added to a drag that runs already.
        if is_down && is_button_held() {
            self.other_key();
        }
    }

    fn other_key(&self) {
        if !self.is_down.get() {
            return;
        }
        // One is enough, so the rest of the typing is not seen.
        if let Some(others) = self.others.get() {
            CGEvent::tap_enable(others, false);
        }
        (self.hear)(Heard::Key(KeyEvent::OtherKey));
    }

    fn take(&self, kind: CGEventType, event: &CGEvent) {
        if self.is_off.load(Ordering::SeqCst) {
            return;
        }
        let code = CGEvent::integer_value_field(Some(event), CGEventField::KeyboardEventKeycode);
        let flags = CGEvent::flags(Some(event)).0;
        match kind {
            // The key may have come up while the system had the tap switched off.
            CGEventType::TapDisabledByTimeout | CGEventType::TapDisabledByUserInput => {
                self.wake_taps();
            }
            CGEventType::FlagsChanged if code == i64::from(self.code) => {
                self.change(flags & self.bit != 0);
            }
            CGEventType::FlagsChanged | CGEventType::KeyDown => {
                if is_press(kind, code, flags) {
                    self.other_key();
                }
            }
            _ if is_press(kind, code, flags) => {
                let at = CGEvent::location(Some(event));
                if !pill::is_at(at.x, at.y) {
                    self.other_key();
                }
            }
            _ => {}
        }
    }

    fn wake_taps(&self) {
        if !is_allowed() {
            return;
        }
        if let Some(modifiers) = self.modifiers.get() {
            CGEvent::tap_enable(modifiers, true);
        }
        self.change(self.is_down.get() && is_held(self.key));
    }

    fn is_awake(&self) -> bool {
        self.modifiers
            .get()
            .is_some_and(|tap| CGEvent::tap_is_enabled(tap))
    }
}

// SAFETY: `watch` is the `Watch` its tap was made with, which outlives the tap (see `watch_until_lost`).
unsafe extern "C-unwind" fn on_event(
    _proxy: CGEventTapProxy,
    kind: CGEventType,
    event: NonNull<CGEvent>,
    watch: *mut c_void,
) -> *mut CGEvent {
    unsafe { (*watch.cast::<Watch>()).take(kind, event.as_ref()) };
    event.as_ptr()
}

fn tap(watch: &Watch, kinds: &[CGEventType]) -> Option<CFRetained<CFMachPort>> {
    // SAFETY: the callback matches, and `watch` lives until the tap is invalidated.
    unsafe {
        CGEvent::tap_create(
            CGEventTapLocation::SessionEventTap,
            CGEventTapPlacement::TailAppendEventTap,
            CGEventTapOptions::ListenOnly,
            kinds.iter().fold(0, |mask, kind| mask | 1 << kind.0),
            Some(on_event),
            std::ptr::from_ref(watch).cast_mut().cast(),
        )
    }
}

// Runs on its own thread. False when the system does not let the app listen.
fn watch_until_lost(watch: &Watch) -> bool {
    let (Some(modifiers), Some(others), Some(run_loop)) = (
        tap(watch, &[CGEventType::FlagsChanged]),
        tap(
            watch,
            &[
                CGEventType::KeyDown,
                CGEventType::LeftMouseDown,
                CGEventType::RightMouseDown,
                CGEventType::OtherMouseDown,
            ],
        ),
        CFRunLoop::current(),
    ) else {
        return false;
    };
    CGEvent::tap_enable(&others, false);
    // SAFETY: an immutable constant of the framework.
    let mode = unsafe { kCFRunLoopDefaultMode };
    let sources =
        [&modifiers, &others].map(|tap| CFMachPort::new_run_loop_source(None, Some(tap), 0));
    for source in sources.iter().flatten() {
        run_loop.add_source(Some(source), mode);
    }
    let _ = watch.modifiers.set(modifiers);
    let _ = watch.others.set(others);
    (watch.hear)(Heard::Ready);
    while !watch.is_off.load(Ordering::SeqCst) && is_allowed() {
        CFRunLoop::run_in_mode(mode, LOOK.as_secs_f64(), false);
        if !watch.is_awake() {
            watch.wake_taps();
        }
    }
    for source in sources.iter().flatten() {
        run_loop.remove_source(Some(source), mode);
    }
    for tap in [&watch.modifiers, &watch.others] {
        if let Some(tap) = tap.get() {
            tap.invalidate();
        }
    }
    watch.is_off.load(Ordering::SeqCst)
}

fn is_held(key: TriggerKey) -> bool {
    is_down_in(
        CGEventSource::flags_state(CGEventSourceStateID::HIDSystemState),
        key,
    )
}

fn is_button_held() -> bool {
    [
        CGMouseButton::Left,
        CGMouseButton::Right,
        CGMouseButton::Center,
    ]
    .into_iter()
    .any(|button| CGEventSource::button_state(CGEventSourceStateID::HIDSystemState, button))
}

impl Keys {
    pub fn listen(app: &AppHandle, key: TriggerKey, hear: Hear) -> Self {
        let (code, bit) = code_and_bit(key);
        let is_off = Arc::new(AtomicBool::new(false));
        let (stop, stopped) = channel();
        let watched = Arc::clone(&is_off);
        escape::hear_with(&hear);
        std::thread::spawn(move || {
            let mut was_told = false;
            while !watched.load(Ordering::SeqCst) {
                if is_allowed() {
                    was_told = false;
                    let watch = Watch {
                        key,
                        code,
                        bit,
                        is_down: Cell::new(false),
                        is_off: Arc::clone(&watched),
                        hear: Arc::clone(&hear),
                        modifiers: OnceCell::new(),
                        others: OnceCell::new(),
                    };
                    if watch_until_lost(&watch) {
                        return;
                    }
                }
                if !was_told {
                    hear(Heard::Lost(Blocked::NotAllowed));
                    was_told = true;
                }
                // Looking whether the permission is there shows nothing to the user; only a button in Settings asks.
                if stopped.recv_timeout(LOOK) == Err(RecvTimeoutError::Disconnected) {
                    return;
                }
            }
        });
        Self {
            key,
            is_off,
            _stop: stop,
            app: app.clone(),
        }
    }

    pub fn is_held(&self) -> bool {
        is_held(self.key)
    }

    pub fn watch_escape(&self, is_on: bool) {
        let _ = self.app.run_on_main_thread(move || escape::set(is_on));
    }
}

impl Drop for Keys {
    fn drop(&mut self) {
        self.is_off.store(true, Ordering::SeqCst);
        self.watch_escape(false);
    }
}

pub fn is_away() -> bool {
    // SAFETY: follows the create rule, so the dictionary is ours to release.
    let Some(session) =
        (unsafe { CGSessionCopyCurrentDictionary().map(|session| CFRetained::from_raw(session)) })
    else {
        return true;
    };
    let is_true = |name: &str| {
        let key = CFString::from_str(name);
        // SAFETY: the dictionary's keys are strings, and the value is only borrowed while the dictionary lives.
        let value = unsafe { session.value(CFRetained::as_ptr(&key).as_ptr().cast()) };
        let value = NonNull::new(value.cast_mut())?;
        let value = unsafe { value.cast::<objc2_core_foundation::CFType>().as_ref() };
        value
            .downcast_ref::<CFBoolean>()
            .map(|flag| flag.as_bool())
            .or_else(|| Some(value.downcast_ref::<CFNumber>()?.as_i64()? != 0))
    };
    is_true("CGSSessionScreenIsLocked") == Some(true)
        || is_true("kCGSSessionOnConsoleKey") == Some(false)
}

// Escape is taken as a hot key while a dictation runs. That needs no look at the other keys, and the app in front does
// not get it, so its own dialog stays open.
mod escape {
    use super::*;

    const ESCAPE: u32 = 53;
    const HOT_KEY_CLASS: u32 = u32::from_be_bytes(*b"keyb");
    const HOT_KEY_PRESSED: u32 = 5;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct HotKeyId {
        signature: u32,
        id: u32,
    }

    #[repr(C)]
    struct EventTypeSpec {
        class: u32,
        kind: u32,
    }

    type Handler = unsafe extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> i32;

    #[link(name = "Carbon", kind = "framework")]
    unsafe extern "C" {
        fn GetApplicationEventTarget() -> *mut c_void;
        fn InstallEventHandler(
            target: *mut c_void,
            handler: Handler,
            count: usize,
            types: *const EventTypeSpec,
            data: *mut c_void,
            installed: *mut *mut c_void,
        ) -> i32;
        fn RegisterEventHotKey(
            code: u32,
            modifiers: u32,
            id: HotKeyId,
            target: *mut c_void,
            options: u32,
            hot_key: *mut *mut c_void,
        ) -> i32;
        fn UnregisterEventHotKey(hot_key: *mut c_void) -> i32;
    }

    static HEAR: OnceLock<Mutex<Option<Hear>>> = OnceLock::new();

    thread_local! {
        static HOT_KEY: Cell<*mut c_void> = const { Cell::new(std::ptr::null_mut()) };
        static IS_INSTALLED: Cell<bool> = const { Cell::new(false) };
    }

    pub fn hear_with(hear: &Hear) {
        let slot = HEAR.get_or_init(Mutex::default);
        *slot.lock().unwrap_or_else(PoisonError::into_inner) = Some(Arc::clone(hear));
    }

    unsafe extern "C" fn pressed(_: *mut c_void, _: *mut c_void, _: *mut c_void) -> i32 {
        let hear = HEAR
            .get()
            .and_then(|slot| slot.lock().unwrap_or_else(PoisonError::into_inner).clone());
        if let Some(hear) = hear {
            hear(Heard::Escape);
        }
        0
    }

    // Carbon's event functions belong to the main thread.
    pub fn set(is_on: bool) {
        let current = HOT_KEY.get();
        if is_on != current.is_null() {
            return;
        }
        // SAFETY: on the main thread, with the signatures of CarbonEvents.h; the handler stays for the app's life.
        unsafe {
            if !is_on {
                UnregisterEventHotKey(current);
                HOT_KEY.set(std::ptr::null_mut());
                return;
            }
            let target = GetApplicationEventTarget();
            if !IS_INSTALLED.replace(true) {
                let kind = EventTypeSpec {
                    class: HOT_KEY_CLASS,
                    kind: HOT_KEY_PRESSED,
                };
                InstallEventHandler(
                    target,
                    pressed,
                    1,
                    &raw const kind,
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                );
            }
            let id = HotKeyId {
                signature: u32::from_be_bytes(*b"mood"),
                id: 1,
            };
            let mut hot_key = std::ptr::null_mut();
            if RegisterEventHotKey(ESCAPE, 0, id, target, 0, &raw mut hot_key) == 0 {
                HOT_KEY.set(hot_key);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn left_and_right_are_told_apart() {
        let all = [
            TriggerKey::ControlLeft,
            TriggerKey::ControlRight,
            TriggerKey::AltLeft,
            TriggerKey::AltRight,
            TriggerKey::MetaLeft,
            TriggerKey::MetaRight,
        ]
        .map(code_and_bit);
        for (at, (code, bit)) in all.iter().enumerate() {
            assert_eq!(bit.count_ones(), 1);
            assert!(
                all[at + 1..]
                    .iter()
                    .all(|other| other.0 != *code && other.1 != *bit)
            );
        }
    }

    #[test]
    fn a_click_and_a_pressed_modifier_cancel_and_a_released_one_does_not() {
        const SHIFT: i64 = 56;
        const CAPS_LOCK: i64 = 57;
        let changed = CGEventType::FlagsChanged;
        assert!(is_press(changed, SHIFT, 0x0002 | 0x0040));
        assert!(!is_press(changed, SHIFT, 0x0040));
        assert!(is_press(changed, CAPS_LOCK, 0));
        for kind in [
            CGEventType::KeyDown,
            CGEventType::LeftMouseDown,
            CGEventType::RightMouseDown,
            CGEventType::OtherMouseDown,
        ] {
            assert!(is_press(kind, 0, 0));
        }
        assert!(!is_press(CGEventType::LeftMouseUp, 0, 0));
    }

    #[test]
    fn a_held_trigger_is_seen_on_both_sides() {
        use TriggerKey::{AltLeft, AltRight, ControlRight, MetaLeft, MetaRight};
        let is_down = |flags, key| is_down_in(CGEventFlags(flags), key);
        for left_right_or_no_side in [0x8_0120, 0x8_0140, 0x8_0000] {
            assert!(is_down(left_right_or_no_side, AltRight));
            assert!(is_down(left_right_or_no_side, AltLeft));
            assert!(!is_down(left_right_or_no_side, MetaRight));
        }
        assert!(is_down(0x10_0108, MetaLeft));
        assert!(is_down(0x4_2100, ControlRight));
        for nothing_held in [0, 0x100] {
            assert!(!is_down(nothing_held, AltRight));
        }
    }
}
