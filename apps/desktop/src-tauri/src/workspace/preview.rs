use std::collections::{HashMap, HashSet};
use std::io::{Read, Seek, SeekFrom};
use std::ops::RangeInclusive;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use percent_encoding::percent_decode_str;
use serde::Serialize;
use tauri::http::{Request, Response, StatusCode, header};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State, UriSchemeContext, UriSchemeResponder};
use tauri_plugin_opener::OpenerExt;

use crate::environments::Environments;
use crate::environments::copies::{self, Copies, Loaded, Place, Version};
use crate::error::{AppError, AppResult, blocking};
use crate::workspace::fs::{FileRead, read_for_editor};

pub const SCHEME: &str = "mood-preview";

const MAX_PREVIEW_BYTES: u64 = 20 * 1024 * 1024;
// Matches MAX_MODEL_BYTES in `src/features/previews/constants.ts`.
const MAX_MODEL_BYTES: u64 = 100 * 1024 * 1024;
// A player asks for the rest of the file, and gets this much of it at a time.
const MAX_PIECE_BYTES: u64 = 4 * 1024 * 1024;
// A file on another computer up to this size is fetched without asking.
const MAX_UNASKED_BYTES: u64 = 10 * 1024 * 1024;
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

// For a page the person allowed to use the internet. Files beside it still load, and `connect-src` leaves out
// `mood-preview:`, so its scripts cannot read them as text and send them away.
const NETWORK_CSP: &str = "default-src 'none'; \
    script-src 'unsafe-inline' 'unsafe-eval' blob: data: https: mood-preview: http://mood-preview.localhost; \
    style-src 'unsafe-inline' blob: data: https: mood-preview: http://mood-preview.localhost; \
    img-src blob: data: https: mood-preview: http://mood-preview.localhost; \
    font-src blob: data: https: mood-preview: http://mood-preview.localhost; \
    media-src blob: data: https: mood-preview: http://mood-preview.localhost; \
    worker-src blob:; connect-src https: wss:; frame-src https:; object-src 'none'; \
    form-action 'none'; base-uri 'none'";

// Reports the page's height to the thread; only in the served copy, never in the file.
const PAGE_SCRIPT: &str = include_str!("preview_page.js");

#[derive(Default)]
struct Shared {
    roots: HashSet<PathBuf>,
    // Text the editor has not saved yet, by file.
    drafts: HashMap<PathBuf, String>,
    // A page sees neither the token of its own file nor how to ask for one, so it cannot let itself out.
    network: HashMap<String, PathBuf>,
}

#[derive(Default)]
pub struct Previews(Mutex<Shared>);

impl Previews {
    fn change<T>(&self, change: impl FnOnce(&mut Shared) -> T) -> AppResult<T> {
        self.0
            .lock()
            .map(|mut shared| change(&mut shared))
            .map_err(|_| AppError::msg("Preview folders are unavailable"))
    }

    fn allow(&self, root: PathBuf) -> AppResult<()> {
        self.change(|shared| {
            shared.roots.insert(root);
        })
    }

    fn roots(&self) -> Vec<PathBuf> {
        self.change(|shared| shared.roots.iter().cloned().collect())
            .unwrap_or_default()
    }

    fn draft(&self, file: &Path) -> Option<String> {
        self.change(|shared| shared.drafts.get(file).cloned())
            .ok()
            .flatten()
    }

    fn has_network(&self, token: &str, file: &Path) -> bool {
        self.change(|shared| shared.network.get(token).is_some_and(|known| known == file))
            .unwrap_or(false)
    }
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PreviewInfo {
    size: u64,
    is_too_large: bool,
    // It is on another computer, and big enough that the person decides whether to fetch it.
    needs_load: bool,
    modified_ms: u64,
    // The HTML `<title>`; files drawn from their text send its start in `text`.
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

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PreviewKind {
    Html,
    Svg,
    Image,
    Pdf,
    Markdown,
    Video,
    Audio,
    Model,
    Table,
    Notebook,
    Database,
    Diagram,
    Font,
}

// Matches PREVIEW_EXTENSIONS in `src/features/previews/constants.ts`.
fn preview_kind(path: &Path) -> Option<PreviewKind> {
    match extension(path).as_str() {
        "html" | "htm" => Some(PreviewKind::Html),
        "svg" => Some(PreviewKind::Svg),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif" | "ico" | "bmp" | "heic" | "tif"
        | "tiff" => Some(PreviewKind::Image),
        "pdf" => Some(PreviewKind::Pdf),
        "md" | "markdown" => Some(PreviewKind::Markdown),
        "mp4" | "webm" | "mov" => Some(PreviewKind::Video),
        "mp3" | "wav" | "m4a" => Some(PreviewKind::Audio),
        "glb" | "gltf" | "stl" | "obj" => Some(PreviewKind::Model),
        "csv" | "tsv" => Some(PreviewKind::Table),
        "ipynb" => Some(PreviewKind::Notebook),
        "sqlite" | "sqlite3" | "db" => Some(PreviewKind::Database),
        "mmd" | "mermaid" => Some(PreviewKind::Diagram),
        "ttf" | "otf" | "woff" | "woff2" => Some(PreviewKind::Font),
        _ => None,
    }
}

// None for files that are read piece by piece and never as a whole.
fn max_bytes(path: &Path) -> Option<u64> {
    match preview_kind(path) {
        Some(PreviewKind::Video | PreviewKind::Audio | PreviewKind::Database) => None,
        Some(PreviewKind::Model) => Some(MAX_MODEL_BYTES),
        // The geometry of a `gltf` file.
        None if extension(path) == "bin" => Some(MAX_MODEL_BYTES),
        _ => Some(MAX_PREVIEW_BYTES),
    }
}

fn checked_file(path: &Path) -> AppResult<u64> {
    let metadata = std::fs::metadata(path)?;
    if !metadata.is_file() {
        return Err(AppError::msg("Not a regular file: no preview"));
    }
    let size = metadata.len();
    if max_bytes(path).is_some_and(|max| size > max) {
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
    if !std::fs::metadata(&file)?.is_file() {
        return Err(AppError::msg("Not a regular file: no preview"));
    }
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
    let is_too_large = max_bytes(path).is_some_and(|max| metadata.len() > max);
    let text = match preview_kind(path) {
        Some(PreviewKind::Markdown | PreviewKind::Table | PreviewKind::Diagram) => {
            Some(read_head(path, MAX_TEXT_BYTES)?)
        }
        // Half a notebook is not JSON any more.
        Some(PreviewKind::Notebook) if !is_too_large => Some(read_head(path, MAX_PREVIEW_BYTES)?),
        _ => None,
    };
    Ok(PreviewInfo {
        size: metadata.len(),
        is_too_large,
        needs_load: false,
        modified_ms,
        title,
        text,
    })
}

fn info_without_text(version: Version, max: Option<u64>) -> PreviewInfo {
    PreviewInfo {
        size: version.size,
        is_too_large: max.is_some_and(|max| version.size > max),
        needs_load: false,
        modified_ms: version.modified_ms,
        title: None,
        text: None,
    }
}

async fn remote_info<R: Runtime>(app: &AppHandle<R>, path: &str) -> AppResult<PreviewInfo> {
    let place = Place::of(path)?;
    let kind = preview_kind(place.name()).ok_or_else(|| AppError::msg("No preview"))?;
    let (copies, environments) = (app.state::<Copies>(), app.state::<Environments>());
    let max = max_bytes(place.name());
    // Its rows are read over there.
    if kind == PreviewKind::Database {
        let version = copies.version(&environments, &place).await?;
        return Ok(info_without_text(version, max));
    }
    let limit = max.map_or(MAX_UNASKED_BYTES, |max| max.min(MAX_UNASKED_BYTES));
    match copies.load(&environments, &place, limit, |_| ()).await? {
        Loaded::Here(file, version) => {
            let root = copies.root_of(&place)?;
            let (root, info) =
                blocking(move || Ok((root.canonicalize()?, read_info(&file)?))).await?;
            app.state::<Previews>().allow(root)?;
            Ok(PreviewInfo {
                modified_ms: version.modified_ms,
                ..info
            })
        }
        Loaded::TooLarge(version) => {
            let info = info_without_text(version, max);
            Ok(PreviewInfo {
                needs_load: !info.is_too_large,
                ..info
            })
        }
        Loaded::Cancelled => Err(AppError::msg("The file was not loaded.")),
    }
}

// The file itself, or the copy of one on another computer, with the folder it has to be in.
async fn on_this_computer<R: Runtime>(
    app: &AppHandle<R>,
    root: &str,
    path: &str,
) -> AppResult<(PathBuf, PathBuf)> {
    let (root, path) = if copies::is_remote(path) {
        let place = Place::of(path)?;
        let copies = app.state::<Copies>();
        let loaded = copies
            .load(&app.state::<Environments>(), &place, u64::MAX, |_| ())
            .await?;
        let Loaded::Here(file, _) = loaded else {
            return Err(AppError::msg("The file was not loaded."));
        };
        (copies.root_of(&place)?, file)
    } else {
        (PathBuf::from(root), PathBuf::from(path))
    };
    blocking(move || contained(&root, &path)).await
}

fn local_path<R: Runtime>(app: &AppHandle<R>, path: String) -> AppResult<PathBuf> {
    if copies::is_remote(&path) {
        app.state::<Copies>().path_of(&Place::of(&path)?)
    } else {
        Ok(path.into())
    }
}

// The text of a file on another computer that is too long for one answer.
#[tauri::command]
pub async fn preview_text(
    copies: State<'_, Copies>,
    environments: State<'_, Environments>,
    path: String,
) -> AppResult<FileRead> {
    let place = Place::of(&path)?;
    match copies
        .load(&environments, &place, MAX_UNASKED_BYTES, |_| ())
        .await?
    {
        Loaded::Here(file, _) => blocking(move || read_for_editor(&file, None)).await,
        Loaded::TooLarge(version) => Ok(FileRead::TooLarge { size: version.size }),
        Loaded::Cancelled => Err(AppError::msg("The file was not loaded.")),
    }
}

// False when it was cancelled.
#[tauri::command]
pub async fn preview_load(
    copies: State<'_, Copies>,
    environments: State<'_, Environments>,
    path: String,
    on_progress: Channel<u64>,
) -> AppResult<bool> {
    let place = Place::of(&path)?;
    let max = max_bytes(place.name()).unwrap_or(u64::MAX);
    let loaded = copies
        .load(&environments, &place, max, |bytes| {
            let _ = on_progress.send(bytes);
        })
        .await?;
    match loaded {
        Loaded::Here(..) => Ok(true),
        Loaded::Cancelled => Ok(false),
        Loaded::TooLarge(_) => Err(AppError::msg("File is too large to preview")),
    }
}

#[tauri::command]
pub async fn preview_cancel_load(copies: State<'_, Copies>, path: String) -> AppResult<()> {
    copies.cancel(&Place::of(&path)?)
}

#[tauri::command]
pub async fn preview_read(
    app: AppHandle,
    previews: State<'_, Previews>,
    root: String,
    path: String,
) -> AppResult<PreviewInfo> {
    if copies::is_remote(&path) {
        return remote_info(&app, &path).await;
    }
    let (root, file) = blocking(move || contained(Path::new(&root), Path::new(&path))).await?;
    previews.allow(root)?;
    blocking(move || read_info(&file)).await
}

// A file without a project is allowed alone: its folder may be the home folder.
#[tauri::command]
pub async fn preview_file(
    app: AppHandle,
    previews: State<'_, Previews>,
    path: String,
) -> AppResult<PreviewInfo> {
    if copies::is_remote(&path) {
        return remote_info(&app, &path).await;
    }
    let file = blocking(move || alone(Path::new(&path))).await?;
    previews.allow(file.clone())?;
    blocking(move || read_info(&file)).await
}

fn alone(path: &Path) -> AppResult<PathBuf> {
    let folder = path
        .parent()
        .ok_or_else(|| AppError::msg("The folder no longer exists."))?;
    // The folder's own links are followed on both sides, and a link to a file elsewhere is refused.
    contained(folder, path).map(|(_, file)| file)
}

#[tauri::command]
pub async fn preview_draft(
    app: AppHandle,
    previews: State<'_, Previews>,
    path: String,
    text: Option<String>,
) -> AppResult<()> {
    let path = local_path(&app, path)?;
    let file = blocking(move || Ok(path.canonicalize()?)).await?;
    previews.change(|shared| match text {
        Some(text) if text.len() as u64 <= MAX_PREVIEW_BYTES => {
            shared.drafts.insert(file, text);
        }
        _ => {
            shared.drafts.remove(&file);
        }
    })
}

#[tauri::command]
pub async fn preview_allow_network(
    app: AppHandle,
    previews: State<'_, Previews>,
    path: String,
) -> AppResult<String> {
    let path = local_path(&app, path)?;
    let file = blocking(move || alone(&path)).await?;
    let token = uuid::Uuid::new_v4().simple().to_string();
    previews.change(|shared| {
        shared.network.retain(|_, known| *known != file);
        shared.network.insert(token.clone(), file);
    })?;
    Ok(token)
}

#[tauri::command]
pub async fn preview_open<R: Runtime>(
    app: AppHandle<R>,
    root: String,
    path: String,
) -> AppResult<()> {
    let (_, file) = on_this_computer(&app, &root, &path).await?;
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
pub async fn preview_export(
    app: AppHandle,
    root: String,
    path: String,
    destination: String,
) -> AppResult<()> {
    let (_, file) = on_this_computer(&app, &root, &path).await?;
    blocking(move || export(&file, Path::new(&destination))).await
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
        "bmp" => "image/bmp",
        "heic" => "image/heic",
        "tif" | "tiff" => "image/tiff",
        "pdf" => "application/pdf",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "m4a" => "audio/mp4",
        "glb" => "model/gltf-binary",
        "gltf" => "model/gltf+json",
        "md" | "markdown" | "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn meta_tag(csp: &str) -> String {
    format!(r#"<meta http-equiv="Content-Security-Policy" content="{csp}">"#)
}

// Also in the page itself, after the doctype so it stays in standards mode, in case a web view skips the header.
fn with_csp_meta(html: &[u8], csp: &str, in_thread: bool) -> Vec<u8> {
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
    format!("{}{}{script}{}", &body[..at], meta_tag(csp), &body[at..]).into_bytes()
}

fn is_in_thread(query: Option<&str>) -> bool {
    query_value(query, "thread") == Some("1")
}

fn query_value<'a>(query: Option<&'a str>, key: &str) -> Option<&'a str> {
    query?
        .split('&')
        .find_map(|pair| pair.strip_prefix(key)?.strip_prefix('='))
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

fn sandboxed(csp: &str) -> String {
    format!("{csp}; sandbox allow-scripts")
}

fn sandboxed_csp() -> String {
    sandboxed(PREVIEW_CSP)
}

// Only a single range, which is all a media player asks for.
fn asked_range(value: &str, size: u64) -> Option<RangeInclusive<u64>> {
    let (from, to) = value.strip_prefix("bytes=")?.split_once('-')?;
    let last = size.checked_sub(1)?;
    let (start, end) = if from.is_empty() {
        (size.saturating_sub(to.parse().ok()?), last)
    } else {
        let end = if to.is_empty() {
            last
        } else {
            to.parse().ok()?
        };
        (from.parse().ok()?, end)
    };
    let end = end.min(last).min(start.saturating_add(MAX_PIECE_BYTES - 1));
    (start <= end).then_some(start..=end)
}

fn piece(file: &Path, range: &RangeInclusive<u64>) -> std::io::Result<Vec<u8>> {
    let mut opened = crate::system::guarded::open(file)?;
    opened.seek(SeekFrom::Start(*range.start()))?;
    let mut bytes = Vec::new();
    opened
        .take(range.end() - range.start() + 1)
        .read_to_end(&mut bytes)?;
    Ok(bytes)
}

fn media_response(file: &Path, mime: &str, asked: Option<&str>) -> Option<Response<Vec<u8>>> {
    let size = std::fs::metadata(file).ok()?.len();
    let whole = || format!("bytes=0-{}", size.saturating_sub(1));
    let is_small = size <= MAX_PIECE_BYTES;
    let mut response = match asked.map_or_else(|| is_small.then(whole), |asked| Some(asked.into()))
    {
        Some(asked_for) => match asked_range(&asked_for, size) {
            Some(range) => {
                let bytes = piece(file, &range).ok()?;
                let status = if asked.is_some() {
                    StatusCode::PARTIAL_CONTENT
                } else {
                    StatusCode::OK
                };
                let mut response = respond(status, mime, &sandboxed_csp(), bytes);
                if asked.is_some() {
                    let text = format!("bytes {}-{}/{size}", range.start(), range.end());
                    response
                        .headers_mut()
                        .insert(header::CONTENT_RANGE, text.parse().ok()?);
                }
                response
            }
            None => respond(
                StatusCode::RANGE_NOT_SATISFIABLE,
                mime,
                &sandboxed_csp(),
                Vec::new(),
            ),
        },
        None => respond(
            StatusCode::PAYLOAD_TOO_LARGE,
            mime,
            &sandboxed_csp(),
            Vec::new(),
        ),
    };
    response.headers_mut().insert(
        header::ACCEPT_RANGES,
        header::HeaderValue::from_static("bytes"),
    );
    Some(response)
}

#[cfg(windows)]
const APP_ORIGIN: &str = "http://tauri.localhost";
#[cfg(not(windows))]
const APP_ORIGIN: &str = "tauri://localhost";

// Matches `devUrl` in `tauri.conf.json`.
const DEV_ORIGIN: &str = "http://localhost:1420";

// Module scripts and fonts load with CORS from the page's opaque origin. With the same leave for the rest, a page that
// may use the internet could read a style's text or a picture's pixels and send them away.
fn readers_of(mime: &str) -> &'static str {
    if mime.starts_with("text/javascript") || mime.starts_with("font/") {
        "*"
    } else if tauri::is_dev() {
        DEV_ORIGIN
    } else {
        APP_ORIGIN
    }
}

fn respond(status: StatusCode, mime: &str, csp: &str, body: Vec<u8>) -> Response<Vec<u8>> {
    let built = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CONTENT_SECURITY_POLICY, csp)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, readers_of(mime))
        .body(body);
    built.unwrap_or_else(|_| Response::new(Vec::new()))
}

struct Asked<'a> {
    path: PathBuf,
    query: Option<&'a str>,
    range: Option<&'a str>,
}

// The PDF card's frame has no `sandbox`, so only a real PDF is served without the header's sandbox.
fn preview_response(previews: &Previews, asked: &Asked<'_>) -> Response<Vec<u8>> {
    let missing = || {
        respond(
            StatusCode::NOT_FOUND,
            "text/plain",
            &sandboxed_csp(),
            Vec::new(),
        )
    };
    let requested = &asked.path;
    let Some(file) = served_file(&previews.roots(), requested) else {
        return missing();
    };
    let token = query_value(asked.query, "net");
    let has_network =
        is_html(&file) && token.is_some_and(|token| previews.has_network(token, &file));
    // `user_plugins/lockdown.rs` opens the network to any frame by its address alone, so nothing at all is served for a
    // made-up token.
    if token.is_some() && !has_network {
        return missing();
    }
    let mime = mime_type(&file);
    if mime_type(requested) != mime || checked_file(&file).is_err() {
        return missing();
    }
    match preview_kind(&file) {
        Some(PreviewKind::Video | PreviewKind::Audio) => {
            return media_response(&file, mime, asked.range).unwrap_or_else(missing);
        }
        // Its rows go through `preview_rows`, and it has no size limit that would stop it here.
        Some(PreviewKind::Database) => return missing(),
        _ => {}
    }
    let draft = query_value(asked.query, "draft")
        .filter(|_| is_html(&file))
        .and_then(|_| previews.draft(&file));
    let bytes = match draft {
        Some(text) => text.into_bytes(),
        None => match crate::system::guarded::read(&file) {
            Ok(bytes) => bytes,
            Err(_) => return missing(),
        },
    };
    if mime == "application/pdf" {
        if !bytes.starts_with(b"%PDF-") {
            return missing();
        }
        return respond(StatusCode::OK, mime, PREVIEW_CSP, bytes);
    }
    if !is_html(&file) {
        return respond(StatusCode::OK, mime, &sandboxed_csp(), bytes);
    }
    let csp = if has_network {
        NETWORK_CSP
    } else {
        PREVIEW_CSP
    };
    let body = with_csp_meta(&bytes, csp, is_in_thread(asked.query));
    respond(StatusCode::OK, mime, &sandboxed(csp), body)
}

// What lies beside a page or a model is fetched as it is asked for. Only from a project that has an open preview.
async fn remote_file<R: Runtime>(
    app: &AppHandle<R>,
    place: &Place,
    query: Option<&str>,
) -> Option<PathBuf> {
    let copies = app.state::<Copies>();
    let root = copies.root_of(place).ok()?.canonicalize().ok()?;
    if !app.state::<Previews>().roots().contains(&root) {
        return None;
    }
    let version = query_value(query, "v").and_then(|version| version.parse().ok());
    if let Some(file) = version.and_then(|version| copies.at_version(place, version)) {
        return Some(file);
    }
    let environments = app.state::<Environments>();
    match copies
        .load(&environments, place, MAX_UNASKED_BYTES, |_| ())
        .await
    {
        Ok(Loaded::Here(file, _)) => Some(file),
        _ => None,
    }
}

pub fn handle<R: Runtime>(
    context: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let app = context.app_handle().clone();
    tauri::async_runtime::spawn(async move {
        let mut path = request_path(request.uri().path());
        if let Some(place) = path.to_str().and_then(Place::of_uri) {
            // Without a copy the path stays one that does not exist.
            if let Some(file) = remote_file(&app, &place, request.uri().query()).await {
                path = file;
            }
        }
        tauri::async_runtime::spawn_blocking(move || {
            let range = request
                .headers()
                .get(header::RANGE)
                .and_then(|value| value.to_str().ok());
            let asked = Asked {
                path,
                query: request.uri().query(),
                range,
            };
            responder.respond(preview_response(&app.state::<Previews>(), &asked));
        });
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

    fn previews_of(roots: &[PathBuf]) -> Previews {
        let previews = Previews::default();
        for root in roots {
            previews.allow(root.clone()).unwrap();
        }
        previews
    }

    fn asked<'a>(uri_path: &'a str, query: Option<&'a str>) -> Asked<'a> {
        Asked {
            path: request_path(uri_path),
            query,
            range: None,
        }
    }

    fn csp_of(response: &Response<Vec<u8>>) -> &str {
        response.headers()[header::CONTENT_SECURITY_POLICY]
            .to_str()
            .unwrap()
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
        let previews = previews_of(std::slice::from_ref(&root));
        let file = root.join("site/index.html");
        let before = std::fs::read(&file).unwrap();
        let serve = |path: &str, in_thread: bool| {
            let path = root.join(path);
            preview_response(
                &previews,
                &asked(&path.to_string_lossy(), in_thread.then_some("thread=1")),
            )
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
        let with_meta =
            |html: &[u8]| String::from_utf8(with_csp_meta(html, PREVIEW_CSP, false)).unwrap();
        let tag = meta_tag(PREVIEW_CSP);
        assert_eq!(
            with_meta(b"\xef\xbb\xbf\n<!DOCTYPE html><p>Hi"),
            format!("\n<!DOCTYPE html>{tag}<p>Hi")
        );
        assert_eq!(with_meta(b"<p>Hi"), format!("{tag}<p>Hi"));
    }

    #[test]
    fn the_scheme_serves_registered_folders_only() {
        let (_dir, root) = project();
        let previews = previews_of(&[root.join("site")]);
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

        let page = preview_response(
            &previews,
            &asked(&encoded(&root.join("site/index.html")), None),
        );
        assert_eq!(page.status(), StatusCode::OK);
        assert_eq!(
            page.headers()[header::CONTENT_SECURITY_POLICY],
            sandboxed_csp().as_str()
        );
        assert!(
            String::from_utf8_lossy(page.body()).contains("http-equiv=\"Content-Security-Policy\"")
        );

        let style = preview_response(
            &previews,
            &asked(&encoded(&root.join("site/style.css")), None),
        );
        assert_eq!(style.status(), StatusCode::OK);
        assert_eq!(
            style.headers()[header::CONTENT_TYPE],
            "text/css; charset=utf-8"
        );
        assert_eq!(style.body(), b"body{}");

        let outside = preview_response(&previews, &asked(&encoded(&root.join("notes.md")), None));
        assert_eq!(outside.status(), StatusCode::NOT_FOUND);
        let escaped = preview_response(
            &previews,
            &asked(&encoded(&root.join("site/../notes.md")), None),
        );
        assert_eq!(escaped.status(), StatusCode::NOT_FOUND);
    }

    fn served(roots: &[PathBuf], path: &Path) -> Response<Vec<u8>> {
        preview_response(&previews_of(roots), &asked(&path.to_string_lossy(), None))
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

    #[test]
    fn a_player_gets_the_piece_it_asks_for() {
        assert_eq!(asked_range("bytes=0-1", 10), Some(0..=1));
        assert_eq!(asked_range("bytes=4-", 10), Some(4..=9));
        assert_eq!(asked_range("bytes=-3", 10), Some(7..=9));
        assert_eq!(asked_range("bytes=2-99", 10), Some(2..=9));
        assert_eq!(asked_range("bytes=10-", 10), None);
        assert_eq!(asked_range("bytes=5-2", 10), None);
        assert_eq!(asked_range("bytes=0-", 0), None);
        assert_eq!(asked_range("items=0-1", 10), None);
        assert_eq!(
            asked_range("bytes=1-", MAX_PIECE_BYTES * 3),
            Some(1..=MAX_PIECE_BYTES)
        );

        let (_dir, root) = project();
        std::fs::write(root.join("clip.mp4"), b"0123456789").unwrap();
        let path = root.join("clip.mp4").to_string_lossy().into_owned();
        let previews = previews_of(&[root]);
        let part = preview_response(
            &previews,
            &Asked {
                range: Some("bytes=2-4"),
                ..asked(&path, None)
            },
        );
        assert_eq!(part.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(part.headers()[header::CONTENT_RANGE], "bytes 2-4/10");
        assert_eq!(part.body(), b"234");
        let whole = preview_response(&previews, &asked(&path, None));
        assert_eq!(whole.status(), StatusCode::OK);
        assert_eq!(whole.body(), b"0123456789");
    }

    #[test]
    fn only_the_token_of_a_page_lets_it_use_the_network() {
        let (_dir, root) = project();
        let page = root.join("site/index.html");
        std::fs::write(root.join("other.html"), "<p>Other").unwrap();
        let previews = previews_of(std::slice::from_ref(&root));
        previews
            .change(|shared| shared.network.insert("t0ken".into(), page.clone()))
            .unwrap();
        let csp = |path: &Path, query| {
            let path = path.to_string_lossy();
            csp_of(&preview_response(&previews, &asked(&path, query))).to_string()
        };
        assert_eq!(csp(&page, Some("v=1&net=t0ken")), sandboxed(NETWORK_CSP));
        let status = |path: &Path, query| {
            let path = path.to_string_lossy();
            preview_response(&previews, &asked(&path, Some(query))).status()
        };
        assert_eq!(status(&page, "v=1&net=1"), StatusCode::NOT_FOUND);
        assert_eq!(status(&page, "v=1&net="), StatusCode::NOT_FOUND);
        let picture = root.join("a.svg");
        std::fs::write(&picture, "<svg/>").unwrap();
        assert_eq!(status(&picture, "v=1"), StatusCode::OK);
        assert_eq!(status(&picture, "v=1&net=00"), StatusCode::NOT_FOUND);
        assert_eq!(status(&picture, "v=1&net=t0ken"), StatusCode::NOT_FOUND);
        assert_eq!(csp(&page, None), sandboxed_csp());
        assert_eq!(
            status(&root.join("other.html"), "net=t0ken"),
            StatusCode::NOT_FOUND
        );
    }

    #[test]
    fn only_scripts_and_fonts_may_be_read_by_a_page() {
        let (_dir, root) = project();
        std::fs::write(root.join("site/app.js"), "go()").unwrap();
        let previews = previews_of(std::slice::from_ref(&root));
        let readers = |name: &str| {
            let path = root.join(name).to_string_lossy().into_owned();
            let response = preview_response(&previews, &asked(&path, None));
            response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN].clone()
        };
        assert_eq!(readers("site/app.js"), "*");
        assert_ne!(readers("site/style.css"), "*");
        assert_ne!(readers("site/index.html"), "*");
    }

    #[test]
    fn a_page_with_the_network_still_cannot_read_files_as_text() {
        let connect = NETWORK_CSP
            .split(';')
            .find(|directive| directive.trim().starts_with("connect-src"))
            .unwrap();
        assert_eq!(connect.trim(), "connect-src https: wss:");
        assert!(NETWORK_CSP.contains("form-action 'none'"));
    }

    #[test]
    fn unsaved_text_shows_only_where_it_is_asked_for() {
        let (_dir, root) = project();
        let page = root.join("site/index.html");
        let previews = previews_of(&[root]);
        previews
            .change(|shared| shared.drafts.insert(page.clone(), "<p>Unsaved".into()))
            .unwrap();
        let body = |query| {
            let path = page.to_string_lossy();
            let response = preview_response(&previews, &asked(&path, query));
            String::from_utf8(response.body().clone()).unwrap()
        };
        assert!(body(Some("draft=1")).contains("Unsaved"));
        assert!(!body(None).contains("Unsaved"));
    }

    #[test]
    fn a_large_file_says_so_and_is_not_served() {
        let (_dir, root) = project();
        let image = root.join("big.png");
        std::fs::File::create(&image)
            .unwrap()
            .set_len(MAX_PREVIEW_BYTES + 1)
            .unwrap();
        assert!(read_info(&image).unwrap().is_too_large);
        assert_eq!(
            served(std::slice::from_ref(&root), &image).status(),
            StatusCode::NOT_FOUND
        );
        let clip = root.join("big.mp4");
        std::fs::rename(&image, &clip).unwrap();
        assert!(!read_info(&clip).unwrap().is_too_large);
    }

    #[test]
    fn a_file_without_a_project_is_allowed_alone() {
        let (_dir, root) = project();
        let page = alone(&root.join("site/index.html")).unwrap();
        let previews = previews_of(std::slice::from_ref(&page));
        let status = |path: &Path| {
            preview_response(&previews, &asked(&path.to_string_lossy(), None)).status()
        };
        assert_eq!(status(&page), StatusCode::OK);
        assert_eq!(status(&root.join("site/style.css")), StatusCode::NOT_FOUND);
    }
}
