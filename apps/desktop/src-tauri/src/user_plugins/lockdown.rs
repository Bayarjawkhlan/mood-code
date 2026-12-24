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
// The app's own page loads nothing over http, so the whole window is closed; only the dev server stays reachable.
#[cfg_attr(not(target_os = "macos"), allow(dead_code, reason = "WebKit only"))]
fn rules(dev_url: Option<&str>) -> String {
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
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_foundation::{NSError, NSString, ns_string};
    use objc2_web_kit::{WKContentRuleList, WKContentRuleListStore, WKWebView};
    use tauri::Manager;

    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    app.state::<super::UserPlugins>()
        .lockdown
        .set(&label, false);
    let dev_url = tauri::is_dev()
        .then(|| app.config().build.dev_url.as_ref().map(ToString::to_string))
        .flatten();
    let rules = rules(dev_url.as_deref());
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
            let done = RcBlock::new(move |list: *mut WKContentRuleList, error: *mut NSError| {
                match list.as_ref() {
                    Some(list) => {
                        controller.addContentRuleList(list);
                        app.state::<super::UserPlugins>().lockdown.set(&label, true);
                    }
                    None => eprintln!(
                        "Plugin tools stay closed, the network block failed: {:?}",
                        error.as_ref()
                    ),
                }
            });
            store.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(
                Some(ns_string!("mood-plugin-network")),
                Some(&NSString::from_str(&rules)),
                Some(&done),
            );
        }
    });
    if let Err(error) = applied {
        eprintln!("Plugin tools stay closed, the web view did not answer: {error}");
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
        let release: serde_json::Value = serde_json::from_str(&rules(None)).unwrap();
        assert_eq!(release.as_array().unwrap().len(), 2);
        assert!(!rules(None).contains("ignore-previous-rules"));
        let dev = rules(Some("http://localhost:1420/"));
        assert!(dev.contains("^http://localhost:1420/") && dev.contains("^ws://localhost:1420/"));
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
