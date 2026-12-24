use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use tauri::ipc::Invoke;
use tauri::{AppHandle, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use super::Rect;
use super::flow::View;
use crate::error::{AppError, AppResult};

pub const WINDOW: &str = "voice-pill";
const PAGE: &str = "pill.html";
const HEIGHT: f64 = 44.0;
const ABOVE_EDGE: f64 = 24.0;
const LOOK: Duration = Duration::from_millis(10);
const GONE: Duration = Duration::from_secs(2);

// Every other command of the app is closed to the pill's page. Its capability file grants no plugin command either.
const COMMANDS: [&str; 5] = [
    "voice_pill_watch",
    "voice_pill_seen",
    "voice_pill_stop",
    "voice_pill_copy",
    "voice_pill_cancel",
];

fn may_call(window: &str, command: &str) -> bool {
    window != WINDOW || COMMANDS.contains(&command)
}

pub fn guard<R: Runtime>(
    handler: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        let message = &invoke.message;
        if may_call(message.webview_ref().label(), message.command()) {
            return handler(invoke);
        }
        invoke.resolver.reject("The voice pill cannot do this.");
        true
    }
}

pub fn size(view: &View) -> (f64, f64) {
    let width = match view {
        View::Listening { .. } | View::Writing | View::Done => 168.0,
        View::NothingHeard => 240.0,
        View::Copied => 300.0,
        View::Kept { .. } | View::Failed { .. } => 420.0,
    };
    (width, HEIGHT)
}

// The bottom centre of a screen whose y grows downwards.
fn place(screen: Rect, (width, height): (f64, f64), scale: f64) -> Rect {
    let (width, height) = (width * scale, height * scale);
    Rect {
        x: (screen.x + (screen.width - width) / 2.0).round(),
        y: (screen.y + screen.height - height - ABOVE_EDGE * scale).round(),
        width,
        height,
    }
}

static AT: Mutex<Option<Rect>> = Mutex::new(None);

fn set_place(place: Option<Rect>) {
    *AT.lock().unwrap_or_else(PoisonError::into_inner) = place;
}

// A click on the pill while the key is held is meant for the pill, so it is no use of the key for something else.
pub fn is_at(x: f64, y: f64) -> bool {
    AT.lock()
        .unwrap_or_else(PoisonError::into_inner)
        .is_some_and(|place| place.holds(x, y))
}

// `destroy` only asks for it. A new window made too early would find this one, and lose its page a moment later.
fn wait_until_gone(is_there: impl Fn() -> bool, longest: Duration) -> bool {
    let started = Instant::now();
    while is_there() {
        if started.elapsed() >= longest {
            return false;
        }
        std::thread::sleep(LOOK);
    }
    true
}

pub fn close(app: &AppHandle) {
    hide(app);
    if let Some(window) = window(app) {
        let _ = window.destroy();
    }
    #[cfg(target_os = "macos")]
    os::drop_panel(app);
    wait_until_gone(|| window(app).is_some(), GONE);
}

pub fn hide(app: &AppHandle) {
    set_place(None);
    os::hide(app);
}

pub fn open(app: &AppHandle) -> AppResult<()> {
    if window(app).is_some() {
        return Err(AppError::msg("The last voice pill did not close."));
    }
    os::open(app)
}

fn builder(app: &AppHandle) -> WebviewWindowBuilder<'_, tauri::Wry, AppHandle> {
    let (width, height) = size(&View::Writing);
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App(PAGE.into()))
        .title("Mood Code")
        .inner_size(width, height)
        .visible(false)
        .focused(false)
        .focusable(false)
        .decorations(false)
        .resizable(false)
        .skip_taskbar(true)
        .accept_first_mouse(true)
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .on_navigation(|url| url.path().ends_with(PAGE))
}

fn window(app: &AppHandle) -> Option<WebviewWindow> {
    tauri::Manager::get_webview_window(app, WINDOW)
}

pub use os::{is_shown, show};

// Tauri's own windows are no panels, and clicking anything but a non-activating panel brings its app to the front. The
// page is moved into one, and the window it came from stays hidden.
#[cfg(target_os = "macos")]
mod os {
    use std::cell::RefCell;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};

    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::{MainThreadMarker, MainThreadOnly, msg_send};
    use objc2_app_kit::{
        NSAutoresizingMaskOptions, NSBackingStoreType, NSColor, NSPanel, NSScreen,
        NSStatusWindowLevel, NSView, NSWindowCollectionBehavior, NSWindowStyleMask,
    };
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    use super::*;

    thread_local! {
        static PANEL: RefCell<Option<Retained<NSPanel>>> = const { RefCell::new(None) };
    }

    static IS_SHOWN: AtomicBool = AtomicBool::new(false);
    const SHOWN: Duration = Duration::from_millis(500);

    fn panel(marker: MainThreadMarker, page: &NSView) -> Retained<NSPanel> {
        let (width, height) = size(&View::Writing);
        let frame = NSRect::new(NSPoint::ZERO, NSSize::new(width, height));
        let panel = NSPanel::initWithContentRect_styleMask_backing_defer(
            NSPanel::alloc(marker),
            frame,
            NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel,
            NSBackingStoreType::Buffered,
            false,
        );
        // SAFETY: the panel is kept in `PANEL`, so closing it must not release it.
        unsafe { panel.setReleasedWhenClosed(false) };
        panel.setLevel(NSStatusWindowLevel);
        panel.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
        panel.setHidesOnDeactivate(false);
        // Hiding Mood Code with ⌘H would hide the pill of a running dictation.
        panel.setCanHide(false);
        panel.setBecomesKeyOnlyIfNeeded(true);
        panel.setOpaque(false);
        panel.setBackgroundColor(Some(&NSColor::clearColor()));
        panel.setHasShadow(true);
        if let Some(content) = panel.contentView() {
            content.setWantsLayer(true);
            // SAFETY: a view that wants a layer has a CALayer, which answers to both.
            unsafe {
                let layer: Option<Retained<AnyObject>> = msg_send![&content, layer];
                if let Some(layer) = layer {
                    let _: () = msg_send![&layer, setCornerRadius: HEIGHT / 2.0];
                    let _: () = msg_send![&layer, setMasksToBounds: true];
                }
            }
            page.setFrame(content.bounds());
            page.setAutoresizingMask(
                NSAutoresizingMaskOptions::ViewWidthSizable
                    | NSAutoresizingMaskOptions::ViewHeightSizable,
            );
            content.addSubview(page);
        }
        panel
    }

    pub fn open(app: &AppHandle) -> AppResult<()> {
        let window = builder(app).build()?;
        window.with_webview(|webview| {
            let Some(marker) = MainThreadMarker::new() else {
                return;
            };
            // SAFETY: on macOS `inner` is the window's live WKWebView, and this closure runs on the main thread.
            let page: &NSView = unsafe { &*webview.inner().cast() };
            PANEL.set(Some(panel(marker, page)));
        })?;
        Ok(())
    }

    // The main screen's top left corner is where the focused window is measured from; AppKit counts from the bottom.
    fn flipped(rect: Rect, main_height: f64) -> Rect {
        Rect {
            y: main_height - rect.y - rect.height,
            ..rect
        }
    }

    fn rect(frame: NSRect) -> Rect {
        Rect {
            x: frame.origin.x,
            y: frame.origin.y,
            width: frame.size.width,
            height: frame.size.height,
        }
    }

    fn frame(
        marker: MainThreadMarker,
        near: Option<Rect>,
        size: (f64, f64),
    ) -> Option<(Rect, NSRect)> {
        let screens = NSScreen::screens(marker);
        let main_height = screens.firstObject()?.frame().size.height;
        let near = near.map(|window| flipped(window, main_height));
        let screen = near
            .and_then(|window| {
                screens
                    .iter()
                    .find(|screen| rect(screen.frame()).holds_middle_of(window))
            })
            .or_else(|| NSScreen::mainScreen(marker))
            .or_else(|| screens.firstObject())?;
        let area = flipped(rect(screen.visibleFrame()), main_height);
        let place = place(area, size, 1.0);
        let at = flipped(place, main_height);
        let frame = NSRect::new(NSPoint::new(at.x, at.y), NSSize::new(at.width, at.height));
        Some((place, frame))
    }

    fn with_panel<T: Send + 'static>(
        app: &AppHandle,
        change: impl FnOnce(MainThreadMarker, &NSPanel) -> T + Send + 'static,
    ) -> Receiver<T> {
        let (answer, answered) = channel();
        let _ = app.run_on_main_thread(move || {
            let Some(marker) = MainThreadMarker::new() else {
                return;
            };
            PANEL.with_borrow(|panel| {
                if let Some(panel) = panel {
                    let _ = answer.send(change(marker, panel));
                }
            });
        });
        answered
    }

    fn is_visible(panel: &NSPanel) -> bool {
        let is_visible = panel.isVisible() && panel.screen().is_some();
        IS_SHOWN.store(is_visible, Ordering::SeqCst);
        is_visible
    }

    pub fn show(app: &AppHandle, near: Option<Rect>, size: (f64, f64)) -> AppResult<()> {
        let shown = with_panel(app, move |marker, panel| {
            if let Some((place, frame)) = frame(marker, near, size) {
                panel.setFrame_display(frame, true);
                panel.invalidateShadow();
                panel.orderFrontRegardless();
                set_place(Some(place));
            }
            is_visible(panel)
        });
        match shown.recv_timeout(SHOWN) {
            // A busy main thread shows it later, and the page has to report that.
            Ok(true) | Err(RecvTimeoutError::Timeout) => Ok(()),
            Ok(false) => Err(AppError::msg("No screen shows the voice pill.")),
            Err(RecvTimeoutError::Disconnected) => {
                Err(AppError::msg("The voice pill is not there."))
            }
        }
    }

    pub fn hide(app: &AppHandle) {
        with_panel(app, |_, panel| panel.orderOut(None));
    }

    // The answer is the one from the last call, because only the main thread may ask the panel.
    pub fn is_shown(app: &AppHandle) -> bool {
        with_panel(app, |_, panel| is_visible(panel));
        IS_SHOWN.load(Ordering::SeqCst)
    }

    pub fn drop_panel(app: &AppHandle) {
        let _ = app.run_on_main_thread(|| PANEL.set(None));
    }
}

#[cfg(not(target_os = "macos"))]
mod os {
    use tauri::{Monitor, PhysicalPosition, PhysicalSize};

    use super::*;

    pub fn open(app: &AppHandle) -> AppResult<()> {
        let window = builder(app)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .visible_on_all_workspaces(true)
            .build()?;
        super::super::desk::never_focus(app, &window);
        Ok(())
    }

    fn area(monitor: &Monitor) -> Rect {
        let area = monitor.work_area();
        Rect {
            x: f64::from(area.position.x),
            y: f64::from(area.position.y),
            width: f64::from(area.size.width),
            height: f64::from(area.size.height),
        }
    }

    pub fn show(app: &AppHandle, near: Option<Rect>, size: (f64, f64)) -> AppResult<()> {
        let window =
            super::window(app).ok_or_else(|| AppError::msg("The voice pill is not there."))?;
        let monitors = window.available_monitors()?;
        let monitor = near
            .and_then(|near| {
                monitors
                    .iter()
                    .find(|monitor| area(monitor).holds_middle_of(near))
            })
            .cloned()
            .or(window.primary_monitor()?)
            .or_else(|| monitors.first().cloned())
            .ok_or_else(|| AppError::msg("No screen is connected."))?;
        let at = place(area(&monitor), size, monitor.scale_factor());
        window.set_size(PhysicalSize::new(at.width as u32, at.height as u32))?;
        window.set_position(PhysicalPosition::new(at.x as i32, at.y as i32))?;
        super::super::desk::show_without_focus(&window)?;
        set_place(Some(at));
        Ok(())
    }

    pub fn hide(app: &AppHandle) {
        if let Some(window) = super::window(app) {
            let _ = window.hide();
        }
    }

    pub fn is_shown(app: &AppHandle) -> bool {
        super::window(app).is_some_and(|window| {
            window.is_visible().unwrap_or(false)
                && window
                    .current_monitor()
                    .is_ok_and(|monitor| monitor.is_some())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_pill_can_only_stop_cancel_and_read_its_state() {
        for command in COMMANDS {
            assert!(may_call(WINDOW, command));
        }
        for command in ["read_file", "voice_dictation_start", "dictate_anywhere_set"] {
            assert!(!may_call(WINDOW, command), "{command}");
            assert!(may_call("main", command));
        }
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../../../capabilities/voice-pill.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!([WINDOW]));
        assert_eq!(capability["permissions"], serde_json::json!([]));
        let others = include_str!("../../../capabilities/default.json");
        assert!(!others.contains(WINDOW) && !others.contains("\"*\""));
    }

    #[test]
    fn a_new_pill_waits_for_the_last_one_to_be_gone() {
        let looks = std::cell::Cell::new(0);
        let is_there = || {
            looks.set(looks.get() + 1);
            looks.get() < 4
        };
        assert!(wait_until_gone(is_there, Duration::from_secs(60)));
        assert_eq!(looks.get(), 4);
        assert!(!wait_until_gone(|| true, Duration::from_millis(20)));
    }

    #[test]
    fn the_pill_sits_at_the_bottom_centre_of_its_screen() {
        let second = Rect {
            x: -1920.0,
            y: 100.0,
            width: 1920.0,
            height: 1080.0,
        };
        let at = place(second, (168.0, 44.0), 1.0);
        assert_eq!((at.x, at.y), (-1044.0, 1112.0));
        let sharp = place(second, (168.0, 44.0), 2.0);
        assert_eq!((sharp.width, sharp.height), (336.0, 88.0));
        assert_eq!((sharp.x, sharp.y), (-1128.0, 1044.0));
    }
}
