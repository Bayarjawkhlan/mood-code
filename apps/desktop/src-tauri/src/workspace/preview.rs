use std::collections::HashSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use percent_encoding::percent_decode_str;
use serde::Serialize;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::{AppHandle, Manager, Runtime, State, UriSchemeContext, UriSchemeResponder};
use tauri_plugin_opener::OpenerExt;

use crate::error::{AppError, AppResult, blocking};

pub const SCHEME: &str = "mood-preview";

const MAX_PREVIEW_BYTES: u64 = 20 * 1024 * 1024;
const MAX_TEXT_BYTES: u64 = 512 * 1024;
const TITLE_SCAN_BYTES: u64 = 64 * 1024;
const MAX_TITLE_CHARS: usize = 200;

// Only inline code, blob: and data: URLs and files beside the page: a preview never reaches the network.
// `mood-preview:` is the scheme on macOS and Linux, the `.localhost` host its form on Windows.
const PREVIEW_CSP: &str = "default-src 'none'; \
    script-src 'unsafe-inline' 'unsafe-eval' blob: data: mood-preview: http://mood-preview.localhost; \
    style-src 'unsafe-inline' blob: data: mood-preview: http://mood-preview.localhost; \
    img-src blob: data: mood-preview: http://mood-preview.localhost; \
    font-src blob: data: mood-preview: http://mood-preview.localhost; \
    media-src blob: data: mood-preview: http://mood-preview.localhost; \
    worker-src blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; \
    form-action 'none'; base-uri 'none'";

// Reports the page's height to the thread; only in the served copy, never in the file.
const PAGE_SCRIPT: &str = include_str!("preview_page.js");

#[derive(Default)]
pub struct Previews(Mutex<HashSet<PathBuf>>);

impl Previews {
    fn allow(&self, root: PathBuf) -> AppResult<()> {
        self.0
            .lock()
            .map_err(|_| AppError::msg("Preview folders are unavailable"))?
            .insert(root);
        Ok(())
    }

    fn roots(&self) -> Vec<PathBuf> {
        self.0
            .lock()
            .map(|roots| roots.iter().cloned().collect())
            .unwrap_or_default()
    }
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PreviewInfo {
    size: u64,
    modified_ms: u64,
    // The HTML `<title>`; Markdown files send `text` and the page finds its heading.
    title: Option<String>,
    text: Option<String>,
}

fn extension(path: &Path) -> String {
    path.extension()
        .and_then(|extension| extension.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase()
}

fn is_html(path: &Path) -> bool {
    matches!(extension(path).as_str(), "html" | "htm")
}

fn is_markdown(path: &Path) -> bool {
    matches!(extension(path).as_str(), "md" | "markdown")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PreviewKind {
    Html,
    Svg,
    Image,
    Pdf,
    Markdown,
}

// Matches PREVIEW_EXTENSIONS in `src/features/previews/constants.ts`.
fn preview_kind(path: &Path) -> Option<PreviewKind> {
    match extension(path).as_str() {
        "html" | "htm" => Some(PreviewKind::Html),
        "svg" => Some(PreviewKind::Svg),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" => Some(PreviewKind::Image),
        "pdf" => Some(PreviewKind::Pdf),
        "md" | "markdown" => Some(PreviewKind::Markdown),
        _ => None,
    }
}

fn checked_file(path: &Path) -> AppResult<u64> {
    let metadata = std::fs::metadata(path)?;
    if !metadata.is_file() {
        return Err(AppError::msg("Not a regular file: no preview"));
    }
    let size = metadata.len();
    if size > MAX_PREVIEW_BYTES {
        return Err(AppError::msg(format!(
            "File is too large to preview ({size} bytes)"
        )));
    }
    Ok(size)
}

// Both sides canonical, so `..` and links cannot lead out of the thread's folder.
// The card picks its kind from the name it was given, so a link must lead to a file of that same kind.
fn contained(root: &Path, path: &Path) -> AppResult<(PathBuf, PathBuf)> {
    let root = root
        .canonicalize()
        .map_err(|_| AppError::msg("The folder no longer exists."))?;
    let file = path
        .canonicalize()
        .map_err(|_| AppError::msg("The file no longer exists."))?;
    if file == root || !file.starts_with(&root) {
        return Err(AppError::msg(
            "Only files inside the thread's folder have a preview.",
        ));
    }
    let kind = preview_kind(path);
    if kind.is_none() || preview_kind(&file) != kind {
        return Err(AppError::msg(
            "The file leads to a different kind of file: no preview.",
        ));
    }
    checked_file(&file)?;
    Ok((root, file))
}

fn read_head(path: &Path, limit: u64) -> AppResult<String> {
    let mut bytes = Vec::new();
    crate::system::guarded::open(path)?
        .take(limit)
        .read_to_end(&mut bytes)?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

fn decode_entities(text: &str) -> String {
    text.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
}

fn html_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let open = lower.find("<title")?;
    let start = open + lower[open..].find('>')? + 1;
    let end = start + lower[start..].find("</title")?;
    let title = decode_entities(&html[start..end])
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    (!title.is_empty()).then(|| title.chars().take(MAX_TITLE_CHARS).collect())
}

fn read_info(path: &Path) -> AppResult<PreviewInfo> {
    let metadata = std::fs::metadata(path)?;
    let modified_ms = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |since| since.as_millis() as u64);
    let title = if is_html(path) {
        html_title(&read_head(path, TITLE_SCAN_BYTES)?)
    } else {
        None
    };
    let text = if is_markdown(path) {
        Some(read_head(path, MAX_TEXT_BYTES)?)
    } else {
        None
    };
    Ok(PreviewInfo {
        size: metadata.len(),
        modified_ms,
        title,
        text,
    })
}

#[tauri::command]
pub async fn preview_read(
    previews: State<'_, Previews>,
    root: String,
    path: String,
) -> AppResult<PreviewInfo> {
    let (root, file) = blocking(move || contained(Path::new(&root), Path::new(&path))).await?;
    previews.allow(root)?;
    blocking(move || read_info(&file)).await
}

#[tauri::command]
pub async fn preview_open<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    path: String,
) -> AppResult<()> {
    let (_, file) = blocking(move || contained(Path::new(&root), Path::new(&path))).await?;
    app.opener()
        .open_path(file.to_string_lossy(), None::<&str>)
        .map_err(|error| AppError::msg(format!("Could not open the file: {error}")))
}

fn export(file: &Path, destination: &Path) -> AppResult<()> {
    // Copying a file onto itself would empty it.
    if destination
        .canonicalize()
        .is_ok_and(|target| target == file)
    {
        return Ok(());
    }
    crate::system::guarded::copy(file, destination)?;
    Ok(())
}

#[tauri::command]
pub async fn preview_export(root: String, path: String, destination: String) -> AppResult<()> {
    blocking(move || {
        let (_, file) = contained(Path::new(&root), Path::new(&path))?;
        export(&file, Path::new(&destination))
    })
    .await
}

pub(crate) fn mime_type(path: &Path) -> &'static str {
    match extension(path).as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "pdf" => "application/pdf",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "md" | "markdown" | "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn meta_tag() -> String {
    format!(r#"<meta http-equiv="Content-Security-Policy" content="{PREVIEW_CSP}">"#)
}

// Also in the page itself, after the doctype so it stays in standards mode, in case a web view skips the header.
fn with_csp_meta(html: &[u8], in_thread: bool) -> Vec<u8> {
    let text = String::from_utf8_lossy(html);
    let body = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let start = body.len() - body.trim_start().len();
    let rest = &body[start..];
    let at = if rest
        .get(..9)
        .is_some_and(|head| head.eq_ignore_ascii_case("<!doctype"))
    {
        rest.find('>').map_or(start, |end| start + end + 1)
    } else {
        start
    };
    let script = if in_thread {
        format!("<script>{PAGE_SCRIPT}</script>")
    } else {
        String::new()
    };
    format!("{}{}{script}{}", &body[..at], meta_tag(), &body[at..]).into_bytes()
}

fn is_in_thread(query: Option<&str>) -> bool {
    query.is_some_and(|query| query.split('&').any(|pair| pair == "thread=1"))
}

fn request_path(uri_path: &str) -> PathBuf {
    let decoded = percent_decode_str(uri_path).decode_utf8_lossy();
    let path: &str = &decoded;
    #[cfg(windows)]
    let path = path.trim_start_matches('/');
    PathBuf::from(path)
}

fn served_file(roots: &[PathBuf], path: &Path) -> Option<PathBuf> {
    let file = path.canonicalize().ok()?;
    roots
        .iter()
        .any(|root| file.starts_with(root))
        .then_some(file)
}

fn sandboxed_csp() -> String {
    format!("{PREVIEW_CSP}; sandbox allow-scripts")
}

fn respond(status: StatusCode, mime: &str, csp: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    let built = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_SECURITY_POLICY, csp)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CACHE_CONTROL, "no-store")
        // Module scripts load with CORS from the page's opaque origin; `connect-src 'none'` still blocks fetch.
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(body);
    built.unwrap_or_else(|_| Response::new(Vec::new()))
}

// The PDF card's frame has no `sandbox`, so only a real PDF is served without the header's sandbox.
fn preview_response(roots: &[PathBuf], uri_path: &str, in_thread: bool) -> Response<Vec<u8>> {
    let missing = || {
        respond(
            StatusCode::NOT_FOUND,
            "text/plain",
            &sandboxed_csp(),
            Vec::new(),
        )
    };
    let requested = request_path(uri_path);
    let Some(file) = served_file(roots, &requested) else {
        return missing();
    };
    let mime = mime_type(&file);
    if mime_type(&requested) != mime || checked_file(&file).is_err() {
        return missing();
    }
    let Ok(bytes) = crate::system::guarded::read(&file) else {
        return missing();
    };
    if mime == "application/pdf" {
        if !bytes.starts_with(b"%PDF-") {
            return missing();
        }
        return respond(StatusCode::OK, mime, PREVIEW_CSP, bytes);
    }
    let body = if is_html(&file) {
        with_csp_meta(&bytes, in_thread)
    } else {
        bytes
    };
    respond(StatusCode::OK, mime, &sandboxed_csp(), body)
}

pub fn handle<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let roots = context.app_handle().state::<Previews>().roots();
    let uri_path = request.uri().path().to_string();
    let in_thread = is_in_thread(request.uri().query());
    tauri::async_runtime::spawn_blocking(move || {
        responder.respond(preview_response(&roots, &uri_path, in_thread));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("site")).unwrap();
        std::fs::write(
            root.join("site/index.html"),
            "<!DOCTYPE html><html><head><title> Shared &amp; budgets </title></head><body></body></html>",
        )
        .unwrap();
        std::fs::write(root.join("site/style.css"), "body{}").unwrap();
        std::fs::write(root.join("notes.md"), "# Plan\n\nText").unwrap();
        (dir, root)
    }

    #[test]
    fn contained_accepts_files_inside_the_root_only() {
        let (_dir, root) = project();
        let (canonical, file) = contained(&root, &root.join("site/../site/index.html")).unwrap();
        assert_eq!(canonical, root);
        assert_eq!(file, root.join("site/index.html"));

        let outside = tempfile::NamedTempFile::new().unwrap();
        assert!(contained(&root.join("site"), &root.join("notes.md")).is_err());
        assert!(contained(&root, outside.path()).is_err());
        assert!(contained(&root, &root.join("site")).is_err());
        assert!(contained(&root, &root.join("missing.html")).is_err());
    }

    #[test]
    fn read_info_finds_the_html_title_and_sends_markdown_text() {
        let (_dir, root) = project();
        let html = read_info(&root.join("site/index.html")).unwrap();
        assert_eq!(html.title.as_deref(), Some("Shared & budgets"));
        assert_eq!(html.text, None);
        let markdown = read_info(&root.join("notes.md")).unwrap();
        assert_eq!(markdown.title, None);
        assert_eq!(markdown.text.as_deref(), Some("# Plan\n\nText"));
    }

    #[test]
    fn html_title_is_none_without_a_title() {
        assert_eq!(html_title("<html><body>Hi</body></html>"), None);
        assert_eq!(html_title("<TITLE>  </TITLE>"), None);
        assert_eq!(
            html_title("<title lang=\"en\">A\n b</title>").as_deref(),
            Some("A b")
        );
    }

    #[test]
    fn the_csp_blocks_the_network_and_ipc() {
        assert!(PREVIEW_CSP.starts_with("default-src 'none';"));
        assert!(PREVIEW_CSP.contains("connect-src 'none'"));
        assert!(PREVIEW_CSP.contains("frame-src 'none'"));
        assert!(PREVIEW_CSP.contains("form-action 'none'"));
        let allowed = [
            "'none'",
            "'unsafe-inline'",
            "'unsafe-eval'",
            "blob:",
            "data:",
            "mood-preview:",
            "http://mood-preview.localhost",
        ];
        for directive in PREVIEW_CSP.split(';') {
            for source in directive.split_whitespace().skip(1) {
                assert!(
                    allowed.contains(&source),
                    "{source} reaches outside the preview"
                );
            }
        }
    }

    #[test]
    fn the_app_csp_frames_only_previews_and_plugin_tools() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let csp = &config["app"]["security"]["csp"];
        assert_eq!(
            csp["frame-src"].as_str(),
            Some(
                "mood-preview: http://mood-preview.localhost mood-plugin: http://mood-plugin.localhost"
            )
        );
    }

    #[test]
    fn only_a_page_in_the_thread_gets_the_height_script() {
        let (_dir, root) = project();
        let roots = [root.clone()];
        let file = root.join("site/index.html");
        let before = std::fs::read(&file).unwrap();
        let serve = |path: &str, in_thread| {
            preview_response(&roots, &root.join(path).to_string_lossy(), in_thread)
        };
        let page = serve("site/index.html", true);
        let body = String::from_utf8(page.body().clone()).unwrap();
        let script = body.find("<script>").unwrap();
        assert!(body.find("Content-Security-Policy").unwrap() < script);
        assert!(body[script..].starts_with(&format!("<script>{PAGE_SCRIPT}</script>")));
        let card = serve("site/index.html", false);
        assert!(!String::from_utf8_lossy(card.body()).contains("moodPage"));
        assert_eq!(page.headers(), card.headers());
        assert!(
            page.headers()[header::CONTENT_SECURITY_POLICY]
                .to_str()
                .unwrap()
                .ends_with("sandbox allow-scripts")
        );
        assert!(
            !String::from_utf8_lossy(serve("site/style.css", true).body()).contains("moodPage")
        );
        assert_eq!(std::fs::read(&file).unwrap(), before);
        assert!(!PAGE_SCRIPT.contains("</script"));
    }

    #[test]
    fn the_query_says_whether_the_page_is_in_the_thread() {
        assert!(is_in_thread(Some("v=1&thread=1&scheme=dark")));
        assert!(!is_in_thread(Some("v=1&thread=10")));
        assert!(!is_in_thread(Some("v=1")));
        assert!(!is_in_thread(None));
    }

    #[test]
    fn with_csp_meta_goes_after_the_doctype() {
        let page =
            String::from_utf8(with_csp_meta(b"\xef\xbb\xbf\n<!DOCTYPE html><p>Hi", false)).unwrap();
        assert_eq!(page, format!("\n<!DOCTYPE html>{}<p>Hi", meta_tag()));
        let bare = String::from_utf8(with_csp_meta(b"<p>Hi", false)).unwrap();
        assert_eq!(bare, format!("{}<p>Hi", meta_tag()));
    }

    #[test]
    fn the_scheme_serves_registered_folders_only() {
        let (_dir, root) = project();
        let roots = vec![root.join("site")];
        let encoded = |path: &Path| {
            path.to_string_lossy()
                .split('/')
                .map(|part| {
                    percent_encoding::utf8_percent_encode(part, percent_encoding::NON_ALPHANUMERIC)
                        .to_string()
                })
                .collect::<Vec<_>>()
                .join("/")
        };

        let page = preview_response(&roots, &encoded(&root.join("site/index.html")), false);
        assert_eq!(page.status(), StatusCode::OK);
        assert_eq!(
            page.headers()[header::CONTENT_SECURITY_POLICY],
            sandboxed_csp().as_str()
        );
        assert!(
            String::from_utf8_lossy(page.body()).contains("http-equiv=\"Content-Security-Policy\"")
        );

        let style = preview_response(&roots, &encoded(&root.join("site/style.css")), false);
        assert_eq!(style.status(), StatusCode::OK);
        assert_eq!(
            style.headers()[header::CONTENT_TYPE],
            "text/css; charset=utf-8"
        );
        assert_eq!(style.body(), b"body{}");

        let outside = preview_response(&roots, &encoded(&root.join("notes.md")), false);
        assert_eq!(outside.status(), StatusCode::NOT_FOUND);
        let escaped = preview_response(&roots, &encoded(&root.join("site/../notes.md")), false);
        assert_eq!(escaped.status(), StatusCode::NOT_FOUND);
    }

    fn served(roots: &[PathBuf], path: &Path) -> Response<Vec<u8>> {
        preview_response(roots, &path.to_string_lossy(), false)
    }

    #[cfg(unix)]
    #[test]
    fn a_link_must_lead_to_the_kind_its_name_says() {
        use std::os::unix::fs::symlink;
        let (_dir, root) = project();
        std::fs::write(root.join("run.command"), "#!/bin/sh\necho hi").unwrap();
        symlink(root.join("site/index.html"), root.join("x.pdf")).unwrap();
        symlink(root.join("run.command"), root.join("a.html")).unwrap();
        symlink(root.join("site/index.html"), root.join("b.htm")).unwrap();

        assert!(contained(&root, &root.join("x.pdf")).is_err());
        assert!(contained(&root, &root.join("a.html")).is_err());
        assert!(contained(&root, &root.join("run.command")).is_err());
        let (_, file) = contained(&root, &root.join("b.htm")).unwrap();
        assert_eq!(file, root.join("site/index.html"));

        let roots = vec![root.clone()];
        assert_eq!(
            served(&roots, &root.join("x.pdf")).status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            served(&roots, &root.join("a.html")).status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(served(&roots, &root.join("b.htm")).status(), StatusCode::OK);
    }

    #[test]
    fn only_a_real_pdf_is_served_without_the_sandbox() {
        let (_dir, root) = project();
        std::fs::write(root.join("fake.pdf"), "<script>alert(1)</script>").unwrap();
        std::fs::write(root.join("real.pdf"), "%PDF-1.7\n%%EOF").unwrap();
        let roots = vec![root.clone()];

        assert_eq!(
            served(&roots, &root.join("fake.pdf")).status(),
            StatusCode::NOT_FOUND
        );
        let pdf = served(&roots, &root.join("real.pdf"));
        assert_eq!(pdf.status(), StatusCode::OK);
        assert_eq!(pdf.headers()[header::CONTENT_TYPE], "application/pdf");
        assert_eq!(pdf.headers()[header::CONTENT_SECURITY_POLICY], PREVIEW_CSP);

        let page = served(&roots, &root.join("site/index.html"));
        let csp = page.headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap();
        assert!(csp.ends_with("; sandbox allow-scripts"));
    }

    #[test]
    fn export_copies_and_never_empties_the_source() {
        let (_dir, root) = project();
        let file = root.join("notes.md");
        export(&file, &file).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "# Plan\n\nText");
        let target = root.join("copy.md");
        export(&file, &target).unwrap();
        assert_eq!(std::fs::read_to_string(target).unwrap(), "# Plan\n\nText");
    }
}
