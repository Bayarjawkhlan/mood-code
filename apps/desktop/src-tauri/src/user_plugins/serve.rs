use std::path::Path;

use percent_encoding::percent_decode_str;
use tauri::http::{Request, Response, StatusCode, Uri, header};
use tauri::{Manager, Runtime, UriSchemeContext, UriSchemeResponder};

use super::library::Library;
use super::{UserPlugins, manifest};
use crate::workspace::preview::mime_type;

pub const SCHEME: &str = "mood-plugin";

const MAX_FILE_BYTES: u64 = 20 * 1024 * 1024;
const BRIDGE: &str = include_str!("bridge.js");
const BASE_CSS: &str = include_str!("base.css");

// Each plugin gets a policy naming only itself, so a tool cannot load another plugin's files either.
// The id is kebab-case by the time it comes here, so it cannot add to the policy.
fn csp(id: &str) -> String {
    let own = if cfg!(any(windows, target_os = "android")) {
        format!("http://{SCHEME}.localhost/{id}/")
    } else {
        format!("{SCHEME}://{id}")
    };
    format!(
        "default-src 'none'; script-src 'unsafe-inline' {own}; style-src 'unsafe-inline' {own}; \
         img-src data: blob: {own}; font-src data: {own}; media-src data: blob: {own}; \
         connect-src 'none'; worker-src 'none'; frame-src 'none'; object-src 'none'; \
         form-action 'none'; base-uri 'none'; webrtc 'block'; sandbox allow-scripts"
    )
}

// `mood-plugin://<id>/<path>`; Windows has one host for the scheme, so the id leads the path there.
fn address(uri: &Uri) -> Option<(String, String)> {
    let path = percent_decode_str(uri.path().trim_start_matches('/'))
        .decode_utf8()
        .ok()?;
    let (id, path) = match uri.host()? {
        "localhost" => path.split_once('/')?,
        host => (host, path.as_ref()),
    };
    manifest::is_kebab(id, 64).then(|| (id.to_owned(), path.to_owned()))
}

// After the doctype, so the page stays in standards mode, and before anything of the plugin's own.
fn with_bridge(html: &[u8], policy: &str) -> Vec<u8> {
    let text = String::from_utf8_lossy(html);
    let body = text.trim_start_matches('\u{feff}').trim_start();
    let at = if body
        .get(..9)
        .is_some_and(|head| head.eq_ignore_ascii_case("<!doctype"))
    {
        body.find('>').map_or(0, |end| end + 1)
    } else {
        0
    };
    format!(
        "{}<meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"{}\">\
         <style>{BASE_CSS}</style><script>{BRIDGE}</script>{}",
        if at == 0 {
            "<!doctype html>"
        } else {
            &body[..at]
        },
        policy.trim_end_matches("; sandbox allow-scripts"),
        &body[at..]
    )
    .into_bytes()
}

fn respond(status: StatusCode, mime: &str, policy: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_SECURITY_POLICY, policy)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::REFERRER_POLICY, "no-referrer")
        .header("X-DNS-Prefetch-Control", "off")
        // Module scripts load with CORS from the frame's opaque origin; `connect-src 'none'` still blocks fetch.
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body)
        .unwrap_or_else(|_| Response::new(Vec::new()))
}

fn plugin_response(library: Option<&Library>, uri: &Uri, is_closed: bool) -> Response<Vec<u8>> {
    let missing = |id: &str| respond(StatusCode::NOT_FOUND, "text/plain", &csp(id), Vec::new());
    let Some((id, path)) = address(uri) else {
        return missing("none");
    };
    let mime = mime_type(Path::new(&path));
    let Some(bytes) = library
        .and_then(|library| library.active(&id).ok())
        .and_then(|plugin| plugin.read_file(&path, MAX_FILE_BYTES).ok())
    else {
        return missing(&id);
    };
    let policy = csp(&id);
    if mime.starts_with("text/html") {
        if !is_closed {
            return respond(
                StatusCode::SERVICE_UNAVAILABLE,
                "text/plain",
                &policy,
                Vec::new(),
            );
        }
        return respond(StatusCode::OK, mime, &policy, with_bridge(&bytes, &policy));
    }
    respond(StatusCode::OK, mime, &policy, bytes)
}

pub fn handle<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = context.app_handle().clone();
    let label = context.webview_label().to_owned();
    tauri::async_runtime::spawn(async move {
        let plugins = app.state::<UserPlugins>();
        let is_html = mime_type(Path::new(request.uri().path())).starts_with("text/html");
        // A tab restored at startup asks for its page before the window's network block is in place.
        let is_closed = !is_html || plugins.lockdown.wait(&label).await;
        let library = plugins.library().ok();
        let uri = request.uri().clone();
        let response = tauri::async_runtime::spawn_blocking(move || {
            plugin_response(library.as_deref(), &uri, is_closed)
        })
        .await
        .unwrap_or_else(|_| Response::new(Vec::new()));
        responder.respond(response);
    });
}

#[cfg(test)]
mod tests {
    use super::super::library::tests::{Fixture, manifest, write_manifest};
    use super::*;

    fn get(library: &Library, uri: &str) -> Response<Vec<u8>> {
        plugin_response(Some(library), &uri.parse().unwrap(), true)
    }

    fn status(library: &Library, uri: &str) -> StatusCode {
        get(library, uri).status()
    }

    #[test]
    fn the_policy_names_only_the_plugin_itself() {
        let policy = csp("one");
        let own = if cfg!(windows) {
            "http://mood-plugin.localhost/one/"
        } else {
            "mood-plugin://one"
        };
        let allowed = [
            "'none'",
            "'unsafe-inline'",
            "'block'",
            "data:",
            "blob:",
            "allow-scripts",
            own,
        ];
        for directive in policy.split(';') {
            for source in directive.split_whitespace().skip(1) {
                assert!(allowed.contains(&source), "{source}");
            }
        }
        for closed in [
            "default-src",
            "connect-src",
            "frame-src",
            "form-action",
            "base-uri",
            "worker-src",
        ] {
            assert!(policy.contains(&format!("{closed} 'none'")), "{closed}");
        }
        let script = policy
            .split(';')
            .find(|directive| directive.contains("script-src"))
            .unwrap();
        assert!(!script.contains("data:") && !script.contains("blob:"));
        assert!(policy.ends_with("sandbox allow-scripts"));
    }

    #[test]
    fn a_tool_page_gets_the_policy_and_the_bridge_before_its_own_code() {
        let fixture = Fixture::new();
        let root = fixture.add_folder("one", &manifest("one"));
        std::fs::write(
            root.join("index.html"),
            "\u{feff}<!DOCTYPE html><script>own()</script>",
        )
        .unwrap();
        for uri in [
            "mood-plugin://one/index.html",
            "mood-plugin://localhost/one/index.html",
        ] {
            let page = get(&fixture.library, uri);
            assert_eq!(page.status(), StatusCode::OK, "{uri}");
            assert_eq!(page.headers()[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
            assert_eq!(
                page.headers()[header::CONTENT_SECURITY_POLICY],
                csp("one").as_str()
            );
            let html = String::from_utf8(page.into_body()).unwrap();
            assert!(html.starts_with("<!DOCTYPE html><meta charset"));
            assert!(html.find("window, 'mood'").unwrap() < html.find("own()").unwrap());
        }
        let without = String::from_utf8(with_bridge(b"<p>Hi", "x")).unwrap();
        assert!(without.starts_with("<!doctype html><meta") && without.ends_with("<p>Hi"));
        assert!(!BRIDGE.contains("</script") && !BASE_CSS.contains("</style"));
    }

    #[test]
    fn only_files_of_an_active_plugin_are_served() {
        let fixture = Fixture::new();
        let mut value = manifest("one");
        let root = fixture.add_folder("one", &value);
        std::fs::write(root.join("a b.css"), "b{}").unwrap();
        std::fs::write(root.join(".env"), "TOKEN").unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::write(root.join(".git/config"), "x").unwrap();
        std::fs::write(fixture.temp.path().join("outside.txt"), "x").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(
            fixture.temp.path().join("outside.txt"),
            root.join("link.txt"),
        )
        .unwrap();
        let library = &fixture.library;
        let page = "mood-plugin://one/index.html";
        assert_eq!(
            status(library, "mood-plugin://one/a%20b.css"),
            StatusCode::OK
        );
        for uri in [
            "mood-plugin://one/",
            "mood-plugin://one/missing.html",
            "mood-plugin://one/../outside.txt",
            "mood-plugin://one/%2e%2e/outside.txt",
            "mood-plugin://one/..%2foutside.txt",
            "mood-plugin://one/link.txt",
            "mood-plugin://one/.env",
            "mood-plugin://one/.git/config",
            "mood-plugin://two/index.html",
            "mood-plugin://localhost/index.html",
            "mood-plugin://localhost/two/index.html",
            "mood-plugin://ONE.x/index.html",
        ] {
            assert_eq!(status(library, uri), StatusCode::NOT_FOUND, "{uri}");
        }

        fixture.library.set_enabled("one", false).unwrap();
        assert_eq!(status(library, page), StatusCode::NOT_FOUND);
        fixture.library.set_enabled("one", true).unwrap();
        assert_eq!(status(library, page), StatusCode::OK);
        value["permissions"] = serde_json::json!(["workspace:write"]);
        write_manifest(&root, &value);
        assert_eq!(status(library, page), StatusCode::NOT_FOUND);
    }

    #[test]
    fn a_page_waits_for_the_network_block() {
        let fixture = Fixture::new();
        fixture.add_folder("one", &manifest("one"));
        let uri = "mood-plugin://one/index.html".parse().unwrap();
        let response = plugin_response(Some(&fixture.library), &uri, false);
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        assert!(response.body().is_empty());
        assert_eq!(
            plugin_response(None, &uri, true).status(),
            StatusCode::NOT_FOUND
        );
    }
}
