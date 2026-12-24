use std::cell::RefCell;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use tauri::{AppHandle, WebviewWindow};
use windows::Win32::Foundation::{
    GlobalFree, HANDLE, HGLOBAL, HWND, LPARAM, LRESULT, RECT, WPARAM,
};
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, CoUninitialize,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, CountClipboardFormats, EmptyClipboard, EnumClipboardFormats, GetClipboardData,
    GetClipboardFormatNameW, GetClipboardOwner, GetClipboardSequenceNumber, GetOpenClipboardWindow,
    OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Memory::{
    GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock,
};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationValuePattern,
    UIA_ComboBoxControlTypeId, UIA_DocumentControlTypeId, UIA_EditControlTypeId, UIA_TextPatternId,
    UIA_ValuePatternId,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    INPUT, INPUT_0, INPUT_KEYBOARD, KEYBD_EVENT_FLAGS, KEYBDINPUT, KEYEVENTF_KEYUP, SendInput,
    VIRTUAL_KEY, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT, VK_V,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DispatchMessageW, GetForegroundWindow, GetMessageW,
    GetWindowRect, GetWindowThreadProcessId, HWND_MESSAGE, HWND_TOPMOST, MSG, RegisterClassW,
    SMTO_ABORTIFHUNG, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SendMessageTimeoutW,
    SendMessageW, SetWindowPos, WINDOW_EX_STYLE, WINDOW_STYLE, WM_APP, WM_NULL, WM_RENDERFORMAT,
    WNDCLASSW,
};
use windows::core::{PCWSTR, w};

use super::Rect;
use super::paste::{Desk, Field, LARGEST_SAVED};
use super::windows_keys::{OWN_KEYS, is_down};
use crate::error::{AppError, AppResult};

const PUT: u32 = WM_APP + 1;
const RESTORE: u32 = WM_APP + 2;
const SAVE: Duration = Duration::from_secs(1);
const OWNER_ANSWERS: u32 = 100;
const TRIES: u32 = 10;
const BETWEEN_TRIES: Duration = Duration::from_millis(20);

const CF_BITMAP: u32 = 2;
const CF_METAFILEPICT: u32 = 3;
const CF_DIB: u32 = 8;
const CF_PALETTE: u32 = 9;
const CF_UNICODETEXT: u32 = 13;
const CF_ENHMETAFILE: u32 = 14;
const CF_DIBV5: u32 = 17;
const FIRST_OWN_FORMAT: u32 = 0x80;
const FIRST_NAMED_FORMAT: u32 = 0xc000;

pub fn can_paste() -> bool {
    true
}

// Windows builds a field's description when somebody asks for it.
pub fn prepare(_app: u32, _ended: &Receiver<()>) {}

fn front_window() -> Option<HWND> {
    // SAFETY: a plain call.
    let window = unsafe { GetForegroundWindow() };
    (!window.is_invalid()).then_some(window)
}

fn process_of(window: HWND) -> Option<u32> {
    let mut process = 0;
    // SAFETY: a window that is gone leaves `process` at 0.
    unsafe { GetWindowThreadProcessId(window, Some(&raw mut process)) };
    (process != 0).then_some(process)
}

pub fn front() -> Option<u32> {
    process_of(front_window()?)
}

pub fn focused_window(_app: u32) -> Option<Rect> {
    let mut rect = RECT::default();
    // SAFETY: a window that is gone makes the call fail.
    unsafe { GetWindowRect(front_window()?, &raw mut rect).ok()? };
    Some(Rect {
        x: f64::from(rect.left),
        y: f64::from(rect.top),
        width: f64::from(rect.right - rect.left),
        height: f64::from(rect.bottom - rect.top),
    })
}

// The builder's `focusable(false)` sets WS_EX_NOACTIVATE.
pub fn never_focus(_app: &AppHandle, _window: &WebviewWindow) {}

// Tauri's own `show` would bring the window to the front.
pub fn show_without_focus(window: &WebviewWindow) -> AppResult<()> {
    let hwnd = HWND(window.hwnd()?.0);
    let flags = SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW;
    // SAFETY: the handle belongs to a window that lives as long as `window`.
    unsafe { SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, flags) }.map_err(windows_error)
}

fn windows_error(error: windows::core::Error) -> AppError {
    AppError::msg(error.message())
}

fn field_of(element: &IUIAutomationElement) -> windows::core::Result<Field> {
    // SAFETY: calls on a live COM object.
    unsafe {
        if element.CurrentIsPassword()?.as_bool() {
            return Ok(Field::Password);
        }
        let kind = element.CurrentControlType()?;
        let value: Option<IUIAutomationValuePattern> =
            element.GetCurrentPatternAs(UIA_ValuePatternId).ok();
        let takes_text = match &value {
            Some(value) => !value.CurrentIsReadOnly()?.as_bool(),
            None => false,
        };
        let is_text = kind == UIA_EditControlTypeId
            || kind == UIA_ComboBoxControlTypeId
            || kind == UIA_DocumentControlTypeId;
        // Windows Terminal and editors that draw their own text offer the text and no value.
        let is_own_text = value.is_none() && element.GetCurrentPattern(UIA_TextPatternId).is_ok();
        Ok(
            if is_text && (takes_text || value.is_none()) || is_own_text {
                Field::Text
            } else {
                Field::NotText
            },
        )
    }
}

fn focused_field() -> Field {
    // SAFETY: COM is started and ended on this thread, and everything in between is dropped before.
    unsafe {
        let is_started = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let field = (|| {
            let automation: IUIAutomation =
                CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
            field_of(&automation.GetFocusedElement()?)
        })();
        if is_started {
            CoUninitialize();
        }
        field.unwrap_or(Field::Unknown)
    }
}

struct OpenBoard;

impl OpenBoard {
    // Another program may have it open for a moment.
    fn open(owner: Option<HWND>) -> AppResult<Self> {
        let mut last = None;
        for _ in 0..TRIES {
            // SAFETY: closed again when `Self` is dropped.
            match unsafe { OpenClipboard(owner) } {
                Ok(()) => return Ok(Self),
                Err(error) => last = Some(error),
            }
            std::thread::sleep(BETWEEN_TRIES);
        }
        Err(last.map_or_else(|| AppError::msg("The clipboard is busy."), windows_error))
    }

    fn formats(&self) -> Vec<u32> {
        let mut formats = Vec::new();
        let mut format = 0;
        loop {
            // SAFETY: the clipboard is open.
            format = unsafe { EnumClipboardFormats(format) };
            if format == 0 {
                return formats;
            }
            formats.push(format);
        }
    }

    fn data(&self, format: u32) -> Option<Vec<u8>> {
        // SAFETY: the clipboard is open, and it owns the memory, which is copied while it is locked.
        unsafe {
            let memory = HGLOBAL(GetClipboardData(format).ok()?.0);
            let start = GlobalLock(memory);
            if start.is_null() {
                return None;
            }
            let data = std::slice::from_raw_parts(start.cast::<u8>(), GlobalSize(memory)).to_vec();
            let _ = GlobalUnlock(memory);
            Some(data)
        }
    }

    fn set(&self, format: u32, data: &[u8]) -> windows::core::Result<()> {
        // SAFETY: `memory` holds at least `data.len()` bytes, and the clipboard owns it once it took it.
        unsafe {
            let memory = GlobalAlloc(GMEM_MOVEABLE, data.len().max(1))?;
            let start = GlobalLock(memory);
            if !start.is_null() {
                std::ptr::copy_nonoverlapping(data.as_ptr(), start.cast(), data.len());
                let _ = GlobalUnlock(memory);
            }
            if let Err(error) = SetClipboardData(format, Some(HANDLE(memory.0))) {
                let _ = GlobalFree(Some(memory));
                return Err(error);
            }
        }
        Ok(())
    }
}

impl Drop for OpenBoard {
    fn drop(&mut self) {
        // SAFETY: this value exists only while the clipboard is open.
        let _ = unsafe { CloseClipboard() };
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Keep {
    Yes,
    // Windows makes it again from another format, or it names an object that only its app has.
    Skip,
    CannotRestore,
}

fn keep(format: u32, name: &str, all: &[u32]) -> Keep {
    let has_picture = all.contains(&CF_DIB) || all.contains(&CF_DIBV5);
    match format {
        CF_BITMAP | CF_PALETTE if has_picture => Keep::Skip,
        CF_BITMAP | CF_PALETTE | CF_METAFILEPICT | CF_ENHMETAFILE => Keep::CannotRestore,
        FIRST_NAMED_FORMAT.. if matches!(name, "DataObject" | "Ole Private Data") => Keep::Skip,
        FIRST_OWN_FORMAT..FIRST_NAMED_FORMAT => Keep::CannotRestore,
        _ => Keep::Yes,
    }
}

fn format_name(format: u32) -> String {
    let mut name = [0u16; 128];
    // SAFETY: writes at most the buffer's length.
    let length = unsafe { GetClipboardFormatNameW(format, &mut name) };
    String::from_utf16_lossy(&name[..usize::try_from(length).unwrap_or_default()])
}

type Saved = Vec<(u32, Vec<u8>)>;

// https://learn.microsoft.com/windows/win32/dataxchg/clipboard-formats#cloud-clipboard-and-clipboard-history-formats
const NOT_MONITORED: &str = "ExcludeClipboardContentFromMonitorProcessing";
const IN_HISTORY: &str = "CanIncludeInClipboardHistory";
const IN_CLOUD: &str = "CanUploadToCloudClipboard";
// Older than the ones of Windows, and what KeePass and Ditto agreed on.
const NOT_VIEWED: &str = "Clipboard Viewer Ignore";

fn marks_a_secret(name: &str, value: impl FnOnce() -> Option<Vec<u8>>) -> bool {
    match name {
        NOT_MONITORED | NOT_VIEWED => true,
        // One that cannot be read counts as set to 0.
        IN_HISTORY | IN_CLOUD => {
            value().is_none_or(|value| value.iter().take(4).all(|&byte| byte == 0))
        }
        _ => false,
    }
}

fn is_ours(window: Option<HWND>) -> bool {
    // SAFETY: a plain call.
    let owner = unsafe { GetClipboardOwner() }.ok();
    owner.is_some() && owner == window
}

fn is_secret() -> bool {
    let Ok(board) = OpenBoard::open(None) else {
        return false;
    };
    board.formats().into_iter().any(|format| {
        marks_a_secret(&format_name(format), || {
            does_owner_answer().then(|| board.data(format)).flatten()
        })
    })
}

// `GetClipboardData` waits for the app that promised a format, and the clipboard stays open for everybody meanwhile.
fn does_owner_answer() -> bool {
    // SAFETY: plain calls; a window that is gone makes the second one fail.
    unsafe {
        let Ok(owner) = GetClipboardOwner() else {
            return true;
        };
        let (nothing, flags) = ((WPARAM(0), LPARAM(0)), SMTO_ABORTIFHUNG);
        SendMessageTimeoutW(
            owner,
            WM_NULL,
            nothing.0,
            nothing.1,
            flags,
            OWNER_ANSWERS,
            None,
        )
        .0 != 0
    }
}

fn save(until: Instant) -> Option<Saved> {
    // SAFETY: a plain call.
    if unsafe { CountClipboardFormats() } == 0 {
        return Some(Vec::new());
    }
    let board = OpenBoard::open(None).ok()?;
    let all = board.formats();
    let mut saved = Saved::new();
    let mut size = 0;
    for &format in &all {
        match keep(format, &format_name(format), &all) {
            Keep::Yes => {
                if Instant::now() >= until || !does_owner_answer() {
                    return None;
                }
                let data = board.data(format)?;
                size += data.len();
                if size > LARGEST_SAVED {
                    return None;
                }
                saved.push((format, data));
            }
            Keep::Skip => {}
            Keep::CannotRestore => return None,
        }
    }
    Some(saved)
}

fn utf16(text: &str) -> Vec<u8> {
    text.encode_utf16()
        .chain([0])
        .flat_map(u16::to_le_bytes)
        .collect()
}

static READS: AtomicU32 = AtomicU32::new(0);
// The process the paste keys went to. 0 before that.
static READER: AtomicU32 = AtomicU32::new(0);

thread_local! {
    static PROMISED: RefCell<String> = const { RefCell::new(String::new()) };
}

struct Put {
    text: String,
    is_watched: bool,
    over: u32,
}

fn register(name: &str) -> u32 {
    let name: Vec<u16> = name.encode_utf16().chain([0]).collect();
    // SAFETY: the name ends in a zero and lives through the call.
    unsafe { RegisterClipboardFormatW(PCWSTR(name.as_ptr())) }
}

fn put(owner: HWND, put: &Put) -> AppResult<bool> {
    let board = OpenBoard::open(Some(owner))?;
    // SAFETY: a plain call. Nobody can write while the clipboard is open here.
    if unsafe { GetClipboardSequenceNumber() } != put.over && !is_ours(Some(owner)) {
        return Ok(false);
    }
    READER.store(0, Ordering::SeqCst);
    READS.store(0, Ordering::SeqCst);
    // SAFETY: the clipboard is open. Emptying it makes `owner` its owner, which a promised format needs.
    unsafe {
        EmptyClipboard().map_err(windows_error)?;
        if put.is_watched {
            PROMISED.set(put.text.clone());
            // Its answer is empty on success too, so the last error decides.
            windows::Win32::Foundation::SetLastError(windows::Win32::Foundation::WIN32_ERROR(0));
            if let Err(error) = SetClipboardData(CF_UNICODETEXT, None)
                && error.code().is_err()
            {
                return Err(windows_error(error));
            }
        } else {
            board
                .set(CF_UNICODETEXT, &utf16(&put.text))
                .map_err(windows_error)?;
        }
    }
    for (name, value) in [
        (NOT_MONITORED, 1u32),
        (NOT_VIEWED, 1),
        (IN_HISTORY, 0),
        (IN_CLOUD, 0),
    ] {
        let _ = board.set(register(name), &value.to_le_bytes());
    }
    Ok(true)
}

fn restore(owner: HWND, saved: &Saved) -> AppResult<bool> {
    let board = OpenBoard::open(Some(owner))?;
    if !is_ours(Some(owner)) {
        return Ok(false);
    }
    // SAFETY: the clipboard is open.
    unsafe { EmptyClipboard() }.map_err(windows_error)?;
    for (format, data) in saved {
        board.set(*format, data).map_err(windows_error)?;
    }
    Ok(true)
}

// An app may open the clipboard without a window, and then nobody can say who it is.
fn is_the_reader() -> bool {
    // SAFETY: a plain call.
    let window = unsafe { GetOpenClipboardWindow() }.ok();
    let reader = READER.load(Ordering::SeqCst);
    reader != 0
        && window
            .and_then(process_of)
            .is_none_or(|process| process == reader)
}

// SAFETY: Windows calls this on the window's thread; `PUT` and `RESTORE` come from `System::ask`, which waits.
unsafe extern "system" fn on_message(
    window: HWND,
    message: u32,
    value: WPARAM,
    data: LPARAM,
) -> LRESULT {
    unsafe {
        let answer = |done: AppResult<bool>, slot: *mut AppResult<bool>| {
            *slot = done;
            LRESULT(0)
        };
        match message {
            PUT => answer(put(window, &*(value.0 as *const Put)), data.0 as *mut _),
            RESTORE => answer(
                restore(window, &*(value.0 as *const Saved)),
                data.0 as *mut _,
            ),
            // The clipboard is open already: the program that reads it opened it.
            WM_RENDERFORMAT if value.0 as u32 == CF_UNICODETEXT => {
                let board = std::mem::ManuallyDrop::new(OpenBoard);
                let _ = PROMISED.with_borrow(|text| board.set(CF_UNICODETEXT, &utf16(text)));
                if is_the_reader() {
                    READS.fetch_add(1, Ordering::SeqCst);
                }
                LRESULT(0)
            }
            _ => DefWindowProcW(window, message, value, data),
        }
    }
}

fn open_window() -> windows::core::Result<HWND> {
    // SAFETY: registers a class of this program and makes a window that is never shown.
    unsafe {
        let module = GetModuleHandleW(None)?;
        let class = WNDCLASSW {
            lpfnWndProc: Some(on_message),
            hInstance: module.into(),
            lpszClassName: w!("MoodCodeDictationClipboard"),
            ..Default::default()
        };
        // Fails when an earlier window registered it, which is fine.
        RegisterClassW(&raw const class);
        CreateWindowExW(
            WINDOW_EX_STYLE(0),
            class.lpszClassName,
            PCWSTR::null(),
            WINDOW_STYLE(0),
            0,
            0,
            0,
            0,
            Some(HWND_MESSAGE),
            None,
            Some(module.into()),
            None,
        )
    }
}

// A window of its own, because a promised text is asked for by a message to the clipboard's owner. It stays open as long
// as the app runs.
pub struct System {
    // The handle as a number, so that threads can share it.
    window: Option<isize>,
}

impl System {
    pub fn new(_app: &AppHandle) -> Self {
        let (opened, window) = channel();
        std::thread::spawn(move || {
            let window = open_window().ok();
            let _ = opened.send(window.map(|window| window.0 as isize));
            if window.is_none() {
                return;
            }
            let mut message = MSG::default();
            // SAFETY: this thread made the window and takes its messages.
            unsafe {
                while GetMessageW(&raw mut message, None, 0, 0).0 > 0 {
                    DispatchMessageW(&raw const message);
                }
            }
        });
        Self {
            window: window.recv().ok().flatten(),
        }
    }

    fn window(&self) -> Option<HWND> {
        self.window.map(|window| HWND(window as *mut _))
    }

    fn ask<T>(&self, message: u32, value: &T) -> AppResult<bool> {
        let window = self
            .window()
            .ok_or_else(|| AppError::msg("Windows did not open the clipboard."))?;
        let mut answer: AppResult<bool> = Err(AppError::msg("The clipboard did not answer."));
        // SAFETY: the call returns after the window's thread is done with both pointers.
        unsafe {
            SendMessageW(
                window,
                message,
                Some(WPARAM(std::ptr::from_ref(value) as usize)),
                Some(LPARAM(&raw mut answer as isize)),
            )
        };
        answer
    }
}

fn key(code: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: code,
                dwFlags: flags,
                dwExtraInfo: OWN_KEYS,
                ..Default::default()
            },
        },
    }
}

impl Desk for System {
    type Saved = Saved;
    // The clipboard's sequence number, which every write raises.
    type Mark = u32;

    fn front(&self) -> Option<u32> {
        front()
    }

    fn field(&self) -> Field {
        focused_field()
    }

    fn mark(&self) -> u32 {
        // SAFETY: a plain call.
        unsafe { GetClipboardSequenceNumber() }
    }

    fn is_secret(&self) -> bool {
        !self.is_ours() && is_secret()
    }

    // On a thread of its own: an app that promised a format and hangs would hold it up.
    fn save(&self) -> Option<Self::Saved> {
        let (answer, answered) = channel();
        std::thread::spawn(move || {
            let _ = answer.send(save(Instant::now() + SAVE));
        });
        answered.recv_timeout(SAVE).ok().flatten()
    }

    fn put(&self, text: &str, is_watched: bool, over: u32) -> AppResult<bool> {
        let text = text.to_owned();
        self.ask(
            PUT,
            &Put {
                text,
                is_watched,
                over,
            },
        )
    }

    fn is_ours(&self) -> bool {
        is_ours(self.window())
    }

    fn reads(&self) -> u32 {
        READS.load(Ordering::SeqCst)
    }

    fn restore(&self, saved: Self::Saved) -> AppResult<()> {
        self.ask(RESTORE, &saved).map(drop)
    }

    fn are_modifiers_up(&self) -> bool {
        ![VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN]
            .into_iter()
            .any(is_down)
    }

    fn press_paste(&self, _field: Field, may_press: &dyn Fn() -> bool) -> AppResult<bool> {
        let down = KEYBD_EVENT_FLAGS(0);
        let keys = [
            key(VK_CONTROL, down),
            key(VK_V, down),
            key(VK_V, KEYEVENTF_KEYUP),
            key(VK_CONTROL, KEYEVENTF_KEYUP),
        ];
        if !may_press() {
            return Ok(false);
        }
        READER.store(front().unwrap_or_default(), Ordering::SeqCst);
        // SAFETY: the size is that of one entry.
        let sent = unsafe { SendInput(&keys, size_of::<INPUT>() as i32) };
        if sent as usize == keys.len() {
            Ok(true)
        } else {
            // An app that runs as administrator takes no keys from one that does not.
            Err(AppError::msg("The app did not take the paste keys."))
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
    fn a_format_that_cannot_come_back_is_known() {
        assert_eq!(keep(CF_UNICODETEXT, "", &[CF_UNICODETEXT]), Keep::Yes);
        assert_eq!(keep(CF_BITMAP, "", &[CF_BITMAP, CF_DIB]), Keep::Skip);
        assert_eq!(keep(CF_BITMAP, "", &[CF_BITMAP]), Keep::CannotRestore);
        assert_eq!(keep(CF_ENHMETAFILE, "", &[]), Keep::CannotRestore);
        assert_eq!(keep(0x0201, "", &[]), Keep::CannotRestore);
        assert_eq!(keep(0xc010, "HTML Format", &[]), Keep::Yes);
        assert_eq!(keep(0xc011, "Ole Private Data", &[]), Keep::Skip);
    }

    #[test]
    fn a_password_managers_marks_are_known() {
        let value = |value: u32| move || Some(value.to_le_bytes().to_vec());
        assert!(marks_a_secret(NOT_MONITORED, || None));
        assert!(marks_a_secret(NOT_VIEWED, || None));
        assert!(marks_a_secret(IN_HISTORY, value(0)));
        assert!(!marks_a_secret(IN_HISTORY, value(1)));
        assert!(marks_a_secret(IN_CLOUD, || None));
        assert!(!marks_a_secret("HTML Format", value(0)));
    }
}
