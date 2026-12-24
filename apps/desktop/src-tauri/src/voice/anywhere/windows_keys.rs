use std::cell::RefCell;
use std::sync::Arc;
use std::sync::mpsc::channel;

use tauri::AppHandle;
use windows::Win32::Foundation::{HANDLE, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::StationsAndDesktops::{
    CloseDesktop, DESKTOP_CONTROL_FLAGS, DESKTOP_READOBJECTS, GetUserObjectInformationW,
    OpenInputDesktop, UOI_NAME,
};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, MOD_NOREPEAT, RegisterHotKey, UnregisterHotKey, VIRTUAL_KEY, VK_ESCAPE,
    VK_LBUTTON, VK_LCONTROL, VK_LMENU, VK_LWIN, VK_MBUTTON, VK_RBUTTON, VK_RCONTROL, VK_RMENU,
    VK_RWIN, VK_XBUTTON1, VK_XBUTTON2,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, GetCursorPos, GetMessageW, HHOOK, KBDLLHOOKSTRUCT, KillTimer, MSG, PM_NOREMOVE,
    PeekMessageW, PostThreadMessageW, SetTimer, SetWindowsHookExW, UnhookWindowsHookEx,
    WH_KEYBOARD_LL, WM_APP, WM_HOTKEY, WM_KEYDOWN, WM_QUIT, WM_SYSKEYDOWN, WM_TIMER,
};

use super::key::KeyEvent;
use super::{Blocked, Hear, Heard, TriggerKey, pill};

// Marks the keys this app presses itself.
pub const OWN_KEYS: usize = 0x4d4f_4f44;
// Windows drops a hook that was slow once too often, and does not say so.
const HOOK_AGAIN: u32 = 60_000;
// A hook for the mouse would be called for every move of it, so its buttons are looked at while the trigger is down.
const LOOK_AT_BUTTONS: u32 = 15;
const BUTTONS: [VIRTUAL_KEY; 5] = [VK_LBUTTON, VK_RBUTTON, VK_MBUTTON, VK_XBUTTON1, VK_XBUTTON2];
const SET_ESCAPE: u32 = WM_APP + 1;
const ESCAPE_ID: i32 = 1;
// AltGr arrives as a left Ctrl with this scan code, followed by the right Alt.
const ALT_GR_CONTROL: u32 = 0x21d;

pub fn support() -> Result<(), Blocked> {
    Ok(())
}

pub fn asks_for_key() -> bool {
    false
}

fn code(key: TriggerKey) -> VIRTUAL_KEY {
    match key {
        TriggerKey::ControlLeft => VK_LCONTROL,
        TriggerKey::ControlRight => VK_RCONTROL,
        TriggerKey::AltLeft => VK_LMENU,
        TriggerKey::AltRight => VK_RMENU,
        TriggerKey::MetaLeft => VK_LWIN,
        TriggerKey::MetaRight => VK_RWIN,
    }
}

struct Watch {
    code: u32,
    is_down: bool,
    timer: usize,
    hear: Hear,
}

impl Watch {
    // The low level hook is the only way to hear of a modifier alone, and it is called for every key. Whatever is not
    // the trigger is dropped here, and while the trigger is down only the fact that a key was pressed goes on.
    fn take(&mut self, is_press: bool, key: &KBDLLHOOKSTRUCT) {
        if key.dwExtraInfo == OWN_KEYS {
            return;
        }
        if key.vkCode == self.code {
            if self.is_down != is_press {
                self.is_down = is_press;
                (self.hear)(Heard::Key(if is_press {
                    KeyEvent::Down
                } else {
                    KeyEvent::Up
                }));
                self.look_at_buttons(is_press);
            }
        } else if self.is_down && is_press && key.scanCode != ALT_GR_CONTROL {
            (self.hear)(Heard::Key(KeyEvent::OtherKey));
        }
    }

    fn look_at_buttons(&mut self, is_on: bool) {
        // SAFETY: a timer of this thread, whose messages `watch` takes.
        unsafe {
            if self.timer != 0 {
                let _ = KillTimer(None, self.timer);
                self.timer = 0;
            }
            if is_on {
                self.timer = SetTimer(None, 0, LOOK_AT_BUTTONS, None);
                // Forgets the clicks from before, and keeps a drag that runs already.
                let states = BUTTONS.map(|button| GetAsyncKeyState(i32::from(button.0)));
                if states.into_iter().any(|state| state < 0) {
                    (self.hear)(Heard::Key(KeyEvent::OtherKey));
                }
            }
        }
    }

    fn click(&self) {
        // SAFETY: plain calls. Not 0 means down now, or pressed since the last look.
        let is_clicked = unsafe { BUTTONS.map(|button| GetAsyncKeyState(i32::from(button.0))) }
            .into_iter()
            .any(|state| state != 0);
        if !self.is_down || !is_clicked {
            return;
        }
        let mut at = POINT::default();
        // SAFETY: writes one point.
        let is_known = unsafe { GetCursorPos(&raw mut at) }.is_ok();
        if !is_known || !pill::is_at(f64::from(at.x), f64::from(at.y)) {
            (self.hear)(Heard::Key(KeyEvent::OtherKey));
        }
    }
}

thread_local! {
    static WATCH: RefCell<Option<Watch>> = const { RefCell::new(None) };
}

unsafe extern "system" fn on_key(code: i32, kind: WPARAM, data: LPARAM) -> LRESULT {
    if code >= 0 {
        // SAFETY: for this hook `data` points at a KBDLLHOOKSTRUCT while the call lasts.
        let key = unsafe { &*(data.0 as *const KBDLLHOOKSTRUCT) };
        let is_press = matches!(kind.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
        WATCH.with_borrow_mut(|watch| {
            if let Some(watch) = watch {
                watch.take(is_press, key);
            }
        });
    }
    // SAFETY: passes the key on unchanged, so it types as normal.
    unsafe { CallNextHookEx(None, code, kind, data) }
}

fn hook() -> windows::core::Result<HHOOK> {
    // SAFETY: the callback matches the hook, and the module is this program.
    unsafe {
        let module = GetModuleHandleW(None)?;
        SetWindowsHookExW(WH_KEYBOARD_LL, Some(on_key), Some(module.into()), 0)
    }
}

pub struct Keys {
    code: VIRTUAL_KEY,
    thread: u32,
}

impl Keys {
    pub fn listen(_app: &AppHandle, key: TriggerKey, hear: Hear) -> Self {
        let code = code(key);
        let (started, thread) = channel();
        std::thread::spawn(move || {
            let mut message = MSG::default();
            // SAFETY: plain calls on this thread. The first one gives it the queue that `PostThreadMessageW` needs.
            unsafe {
                let _ = PeekMessageW(&raw mut message, None, 0, 0, PM_NOREMOVE);
                let _ = started.send(GetCurrentThreadId());
            }
            watch(code, &hear);
        });
        Self {
            code,
            thread: thread.recv().unwrap_or_default(),
        }
    }

    pub fn is_held(&self) -> bool {
        is_down(self.code)
    }

    pub fn watch_escape(&self, is_on: bool) {
        self.post(SET_ESCAPE, usize::from(is_on));
    }

    fn post(&self, message: u32, value: usize) {
        // SAFETY: a thread that is gone only makes the call fail.
        let _ = unsafe { PostThreadMessageW(self.thread, message, WPARAM(value), LPARAM(0)) };
    }
}

impl Drop for Keys {
    fn drop(&mut self) {
        self.post(WM_QUIT, 0);
    }
}

pub fn is_down(code: VIRTUAL_KEY) -> bool {
    // SAFETY: a plain call. The high bit says whether the key is down now.
    unsafe { GetAsyncKeyState(i32::from(code.0)) < 0 }
}

fn watch(code: VIRTUAL_KEY, hear: &Hear) {
    WATCH.set(Some(Watch {
        code: u32::from(code.0),
        is_down: false,
        timer: 0,
        hear: Arc::clone(hear),
    }));
    let mut hooked = match hook() {
        Ok(hooked) => hooked,
        Err(error) => {
            hear(Heard::Lost(Blocked::Other(error.message())));
            return;
        }
    };
    hear(Heard::Ready);
    let mut message = MSG::default();
    // SAFETY: this thread owns the hook, the timer and the hot key, and takes its own messages.
    unsafe {
        let hook_again = SetTimer(None, 0, HOOK_AGAIN, None);
        while GetMessageW(&raw mut message, None, 0, 0).0 > 0 {
            match message.message {
                WM_HOTKEY => hear(Heard::Escape),
                SET_ESCAPE if message.wParam.0 != 0 => {
                    let _ = RegisterHotKey(None, ESCAPE_ID, MOD_NOREPEAT, u32::from(VK_ESCAPE.0));
                }
                SET_ESCAPE => {
                    let _ = UnregisterHotKey(None, ESCAPE_ID);
                }
                WM_TIMER if message.wParam.0 != hook_again => {
                    WATCH.with_borrow(|watch| {
                        if let Some(watch) = watch {
                            watch.click();
                        }
                    });
                }
                WM_TIMER if !is_down(code) => {
                    if let Ok(next) = hook() {
                        let _ = UnhookWindowsHookEx(hooked);
                        hooked = next;
                    }
                    WATCH.with_borrow_mut(|watch| {
                        if let Some(watch) = watch {
                            watch.is_down = false;
                            watch.look_at_buttons(false);
                        }
                    });
                }
                _ => {}
            }
        }
        let _ = UnregisterHotKey(None, ESCAPE_ID);
        let _ = UnhookWindowsHookEx(hooked);
    }
    WATCH.set(None);
}

// The lock screen and the prompt for administrator rights run on a desktop of their own.
pub fn is_away() -> bool {
    // SAFETY: the handle is closed again, and the name is read into a buffer of the given size.
    unsafe {
        let Ok(desktop) = OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_READOBJECTS)
        else {
            return true;
        };
        let mut name = [0u16; 32];
        let is_named = GetUserObjectInformationW(
            HANDLE(desktop.0),
            UOI_NAME,
            Some(name.as_mut_ptr().cast()),
            size_of_val(&name) as u32,
            None,
        );
        let _ = CloseDesktop(desktop);
        let end = name
            .iter()
            .position(|&unit| unit == 0)
            .unwrap_or(name.len());
        is_named.is_err() || !String::from_utf16_lossy(&name[..end]).eq_ignore_ascii_case("default")
    }
}
