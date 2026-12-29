use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;

use tauri::WebviewWindow;
use tokio::sync::Notify;

const WAIT: Duration = Duration::from_secs(10);

// CSP has no say over WebRTC in WebKit: a frame could send data to any STUN server.
pub const FRAME_SCRIPT: &str = "if (window !== window.top) {
  for (const name of Object.getOwnPropertyNames(window)) {
    if (/^(webkit|moz)?RTC|^WebTransport/.test(name)) delete window[name]
  }
}";

// CSP does not cover `<link rel=preconnect>` and `rel=dns-prefetch` either, and a looked-up host name can carry data.
// The app's own page loads nothing over http, so the whole window is closed; only the dev server stays reachable, and
// a previewed page the person allowed: `workspace/preview.rs` serves nothing for a `net` token it did not give out.
const ALLOWED_PAGE: &str = "^mood-preview://localhost/[^?#]*\\?[^#]*&net=[0-9a-f]+$";

#[cfg_attr(not(target_os = "macos"), allow(dead_code, reason = "WebKit only"))]
fn rules(dev_url: Option<&str>, has_pages: bool) -> String {
    let rule = |filter: &str, action: &str| {
        serde_json::json!({
            "trigger": { "url-filter": filter },
            "action": { "type": action }
        })
    };
    let mut rules = vec![rule("^https?://", "block"), rule("^wss?://", "block")];
    if let Some(address) = dev_url.and_then(|url| url.trim_end_matches('/').strip_prefix("http://"))
    {
        let address = address.replace('.', "\\.");
        for scheme in ["http", "ws"] {
            rules.push(rule(
                &format!("^{scheme}://{address}/"),
                "ignore-previous-rules",
            ));
        }
    }
    if has_pages {
        for scheme in ["https", "wss"] {
            rules.push(serde_json::json!({
                "trigger": {
                    "url-filter": format!("^{scheme}://"),
                    "if-frame-url": [ALLOWED_PAGE]
                },
                "action": { "type": "ignore-previous-rules" }
            }));
        }
    }
    serde_json::Value::Array(rules).to_string()
}

#[derive(Default)]
pub struct Lockdown {
    closed: Mutex<HashSet<String>>,
    changed: Notify,
}

impl Lockdown {
    fn set(&self, label: &str, is_closed: bool) {
        let mut closed = self
            .closed
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if is_closed {
            closed.insert(label.to_owned());
        } else {
            closed.remove(label);
        }
        drop(closed);
        self.changed.notify_waiters();
    }

    fn is_closed(&self, label: &str) -> bool {
        self.closed
            .lock()
            .is_ok_and(|closed| closed.contains(label))
    }

    pub async fn wait(&self, label: &str) -> bool {
        let closed = async {
            loop {
                let changed = self.changed.notified();
                if self.is_closed(label) {
                    return;
                }
                changed.await;
            }
        };
        tokio::time::timeout(WAIT, closed).await.is_ok()
    }
}

#[cfg(target_os = "macos")]
pub fn install(window: &WebviewWindow) {
    use objc2::MainThreadMarker;
    use objc2_web_kit::{WKContentRuleListStore, WKWebView};
    use tauri::Manager;

    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    app.state::<super::UserPlugins>()
        .lockdown
        .set(&label, false);
    let dev_url = tauri::is_dev()
        .then(|| app.config().build.dev_url.as_ref().map(ToString::to_string))
        .flatten();
    // An older WebKit does not know `if-frame-url` and refuses the whole list, so the list without it comes next.
    let lists = [true, false].map(|has_pages| rules(dev_url.as_deref(), has_pages));
    let applied = window.with_webview(move |webview| {
        let Some(marker) = MainThreadMarker::new() else {
            return;
        };
        // SAFETY: on macOS `inner` is the window's live WKWebView, and this closure runs on the main thread.
        unsafe {
            let view: &WKWebView = &*webview.inner().cast();
            let controller = view.configuration().userContentController();
            let Some(store) = WKContentRuleListStore::defaultStore(marker) else {
                return;
            };
            let done = std::rc::Rc::new(move || {
                app.state::<super::UserPlugins>().lockdown.set(&label, true);
            });
            add_first(store, controller, lists.into(), done);
        }
    });
    if let Err(error) = applied {
        eprintln!("Plugin tools stay closed, the web view did not answer: {error}");
    }
}

// SAFETY: call it on the main thread, which WebKit also answers on.
#[cfg(target_os = "macos")]
unsafe fn add_first(
    store: objc2::rc::Retained<objc2_web_kit::WKContentRuleListStore>,
    controller: objc2::rc::Retained<objc2_web_kit::WKUserContentController>,
    mut lists: std::collections::VecDeque<String>,
    on_added: std::rc::Rc<dyn Fn()>,
) {
    use block2::RcBlock;
    use objc2_foundation::{NSError, NSString, ns_string};
    use objc2_web_kit::WKContentRuleList;

    let Some(rules) = lists.pop_front() else {
        eprintln!("Plugin tools stay closed, the network block failed");
        return;
    };
    let again = store.clone();
    let done = RcBlock::new(move |list: *mut WKContentRuleList, error: *mut NSError| {
        // SAFETY: WebKit passes a live list or null, on the main thread.
        unsafe {
            if let Some(list) = list.as_ref() {
                controller.addContentRuleList(list);
                on_added();
                return;
            }
            eprintln!("A network block was refused: {:?}", error.as_ref());
            add_first(
                again.clone(),
                controller.clone(),
                lists.clone(),
                std::rc::Rc::clone(&on_added),
            );
        }
    });
    // SAFETY: the store copies the text and the block.
    unsafe {
        store.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(
            Some(ns_string!("mood-plugin-network")),
            Some(&NSString::from_str(&rules)),
            Some(&done),
        );
    }
}

#[cfg(not(target_os = "macos"))]
pub fn install(window: &WebviewWindow) {
    use tauri::Manager;
    window
        .state::<super::UserPlugins>()
        .lockdown
        .set(window.label(), true);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everything_but_the_dev_server_is_blocked() {
        let release: serde_json::Value = serde_json::from_str(&rules(None, false)).unwrap();
        assert_eq!(release.as_array().unwrap().len(), 2);
        assert!(!rules(None, false).contains("ignore-previous-rules"));
        let dev = rules(Some("http://localhost:1420/"), false);
        assert!(dev.contains("^http://localhost:1420/") && dev.contains("^ws://localhost:1420/"));
    }

    #[test]
    fn only_an_allowed_page_gets_out_and_never_over_http() {
        let list: serde_json::Value = serde_json::from_str(&rules(None, true)).unwrap();
        let open: Vec<_> = list
            .as_array()
            .unwrap()
            .iter()
            .filter(|rule| rule["action"]["type"] == "ignore-previous-rules")
            .collect();
        assert_eq!(open.len(), 2);
        for rule in open {
            assert_eq!(rule["trigger"]["if-frame-url"][0], ALLOWED_PAGE);
            assert_ne!(rule["trigger"]["url-filter"], "^http://");
        }
        let pattern = regex::Regex::new(ALLOWED_PAGE).unwrap();
        assert!(pattern.is_match("mood-preview://localhost/a/b.html?v=1&net=0a1b"));
        for url in [
            "mood-preview://localhost/a/b.html?v=1",
            "mood-preview://localhost/a/b.html?v=1#&net=0a1b",
            "mood-preview://localhost/a/b.html#?v=1&net=0a1b",
            "mood-plugin://localhost/a?v=1&net=0a1b",
            "http://localhost:1420/?v=1&net=0a1b",
        ] {
            assert!(!pattern.is_match(url), "{url}");
        }
    }

    #[tokio::test]
    async fn a_window_is_ready_once_it_is_closed_to_the_network() {
        let lockdown = std::sync::Arc::new(Lockdown::default());
        let waiting = tokio::spawn({
            let lockdown = std::sync::Arc::clone(&lockdown);
            async move { lockdown.wait("main").await }
        });
        tokio::task::yield_now().await;
        lockdown.set("ide-1", true);
        tokio::task::yield_now().await;
        assert!(!waiting.is_finished());
        lockdown.set("main", true);
        assert!(waiting.await.unwrap());
        lockdown.set("main", false);
        assert!(!lockdown.is_closed("main"));
    }
}
