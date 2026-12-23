use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Read};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs};
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::error::{AppError, AppResult, blocking};

const API: &str = "https://open-vsx.org/api";
const OPEN_VSX_HOST: &str = "open-vsx.org";
const SORTS: [&str; 4] = ["downloadCount", "relevance", "averageRating", "timestamp"];
// The licences T3 Code accepts for imported themes.
const LICENSES: [&str; 9] = [
    "0BSD",
    "Apache-2.0",
    "BSD-2-Clause",
    "BSD-3-Clause",
    "CC0-1.0",
    "ISC",
    "MIT",
    "MPL-2.0",
    "Unlicense",
];
const SEARCH_SIZE: usize = 16;
const RESULTS: usize = 8;
const MAX_SEARCH_BYTES: usize = 512 * 1024;
const MAX_DETAIL_BYTES: usize = 256 * 1024;
const MAX_ICON_BYTES: usize = 64 * 1024;
const MAX_VSIX_BYTES: usize = 20 * 1024 * 1024;
const MAX_FILE_BYTES: usize = 1024 * 1024;
const MAX_PACKAGE_TEXT_BYTES: usize = 16 * 1024 * 1024;
const MAX_ZIP_ENTRIES: usize = 5_000;
const MAX_THEMES: usize = 40;
const TEXT_EXTENSIONS: [&str; 5] = [".json", ".jsonc", ".tmtheme", ".plist", ".xml"];
const MANIFEST: &str = "extension/package.json";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeExtension {
    id: String,
    namespace: String,
    name: String,
    display_name: String,
    description: String,
    downloads: u64,
    version: String,
    license: String,
    icon: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeContribution {
    label: Option<String>,
    ui_theme: Option<String>,
    path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemePackage {
    id: String,
    display_name: String,
    version: String,
    themes: Vec<ThemeContribution>,
    files: BTreeMap<String, String>,
}

fn network(error: reqwest::Error) -> AppError {
    AppError::msg(format!("Could not reach Open VSX: {error}"))
}

fn builder(timeout: Duration) -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(timeout)
        .https_only(true)
        .user_agent("Mood Code")
}

fn client(timeout: Duration) -> AppResult<reqwest::Client> {
    builder(timeout).build().map_err(network)
}

// A proxy would resolve the host itself and bypass `PublicResolver`, so URL imports connect directly.
pub(crate) fn url_client(timeout: Duration) -> AppResult<reqwest::Client> {
    builder(timeout)
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .dns_resolver(PublicResolver)
        .build()
        .map_err(network)
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [first, second, ..] = ip.octets();
    !(ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || first == 0
        || first >= 240
        || (first == 100 && (64..128).contains(&second))
        || (first == 198 && (second == 18 || second == 19))
        || (first == 192 && second == 0 && ip.octets()[2] == 0))
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_public_v4(v4);
    }
    // NAT64, 6to4 and Teredo addresses carry an IPv4 one, which may be private.
    let segments = ip.segments();
    let embeds_v4 = segments[..6] == [0; 6]
        || segments[0] == 0x2002
        || (segments[0] == 0x64 && segments[1] == 0xff9b)
        || (segments[0] == 0x2001 && segments[1] == 0);
    !(embeds_v4
        || ip.is_loopback()
        || ip.is_unspecified()
        || ip.is_unique_local()
        || ip.is_unicast_link_local()
        || ip.is_multicast()
        || segments[0] & 0xffc0 == 0xfec0)
}

fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => is_public_v4(ip),
        IpAddr::V6(ip) => is_public_v6(ip),
    }
}

fn public_addrs(addrs: impl IntoIterator<Item = SocketAddr>) -> Vec<SocketAddr> {
    addrs
        .into_iter()
        .filter(|addr| is_public(addr.ip()))
        .collect()
}

// Checks addresses after lookup, so a public name that resolves to a private address (DNS rebinding) is refused.
pub(crate) struct PublicResolver;

impl reqwest::dns::Resolve for PublicResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let found = tauri::async_runtime::spawn_blocking(move || {
                (host.as_str(), 0).to_socket_addrs().map(Vec::from_iter)
            })
            .await
            .map_err(|error| std::io::Error::other(error.to_string()))??;
            let public = public_addrs(found);
            if public.is_empty() {
                return Err(std::io::Error::other("that host is on a private network").into());
            }
            Ok(Box::new(public.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

pub(crate) fn is_public_host(url: &reqwest::Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    let unbracketed = host.trim_start_matches('[').trim_end_matches(']');
    match unbracketed.parse::<IpAddr>() {
        Ok(ip) => is_public(ip),
        Err(_) => {
            let domain = host.trim_end_matches('.').to_ascii_lowercase();
            !domain.is_empty() && domain != "localhost" && !domain.ends_with(".localhost")
        }
    }
}

fn import_url(url: &str) -> AppResult<reqwest::Url> {
    let parsed = reqwest::Url::parse(url.trim())
        .ok()
        .filter(|url| url.scheme() == "https")
        .ok_or_else(|| AppError::msg("Paste an https:// link to a theme .json file."))?;
    if !is_public_host(&parsed) {
        return Err(AppError::msg(
            "Mood Code only imports themes from public https links, not from this computer or a private network.",
        ));
    }
    Ok(parsed)
}

// reqwest's own message stops at "error sending request"; the reason is at the end of its source chain.
pub(crate) fn cause(error: &reqwest::Error) -> String {
    let mut root: &dyn std::error::Error = error;
    while let Some(inner) = root.source() {
        root = inner;
    }
    let (outer, inner) = (error.to_string(), root.to_string());
    if outer == inner {
        outer
    } else {
        format!("{outer}: {inner}")
    }
}

async fn get(client: &reqwest::Client, url: &str, cap: usize, what: &str) -> AppResult<Vec<u8>> {
    let mut response = client
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| AppError::msg(format!("Could not download {what}: {}", cause(&error))))?;
    if response.status().is_redirection() {
        return Err(AppError::msg(format!(
            "The link to the {what} redirects elsewhere. Paste the final https:// link instead."
        )));
    }
    let too_large = || AppError::msg(format!("The {what} is larger than Mood Code accepts."));
    if response
        .content_length()
        .is_some_and(|length| length > cap as u64)
    {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        if bytes.len() + chunk.len() > cap {
            return Err(too_large());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn get_json(client: &reqwest::Client, url: &str, cap: usize, what: &str) -> AppResult<Value> {
    let bytes = get(client, url, cap, what).await?;
    serde_json::from_slice(strip_bom(&bytes))
        .map_err(|_| AppError::msg(format!("Open VSX returned an unreadable {what}.")))
}

fn strip_bom(bytes: &[u8]) -> &[u8] {
    bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes)
}

fn text(value: &Value, key: &str) -> String {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default()
        .to_owned()
}

// Only Open VSX's own https URLs are followed from its answers.
fn open_vsx_url(value: &Value, key: &str) -> Option<String> {
    let url = reqwest::Url::parse(value.get("files")?.get(key)?.as_str()?).ok()?;
    (url.scheme() == "https" && url.host_str() == Some(OPEN_VSX_HOST)).then(|| url.into())
}

fn is_identifier(value: &str) -> bool {
    !value.is_empty()
        && value != "."
        && value != ".."
        && value.len() <= 128
        && value
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '-' | '_' | '.'))
}

fn detail_url(namespace: &str, name: &str) -> AppResult<String> {
    if !is_identifier(namespace) || !is_identifier(name) {
        return Err(AppError::msg("That is not an Open VSX extension name."));
    }
    Ok(format!("{API}/{namespace}/{name}"))
}

fn has_color_themes(manifest: &Value) -> bool {
    manifest
        .pointer("/contributes/themes")
        .and_then(Value::as_array)
        .is_some_and(|themes| !themes.is_empty())
}

fn licensed(detail: &Value) -> Option<String> {
    let license = text(detail, "license");
    LICENSES.contains(&license.as_str()).then_some(license)
}

async fn icon(client: &reqwest::Client, detail: &Value) -> Option<String> {
    let url = open_vsx_url(detail, "icon")?;
    let bytes = get(client, &url, MAX_ICON_BYTES, "icon").await.ok()?;
    let mime = match url.rsplit('.').next()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return None,
    };
    Some(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

// Search results carry no licence, and the Themes category also holds icon themes, so each hit is checked.
async fn checked_extension(
    client: reqwest::Client,
    namespace: String,
    name: String,
) -> Option<ThemeExtension> {
    let detail = get_json(
        &client,
        &detail_url(&namespace, &name).ok()?,
        MAX_DETAIL_BYTES,
        "detail",
    )
    .await
    .ok()?;
    let license = licensed(&detail)?;
    let manifest_url = open_vsx_url(&detail, "manifest")?;
    let manifest = get_json(&client, &manifest_url, MAX_DETAIL_BYTES, "manifest")
        .await
        .ok()?;
    if !has_color_themes(&manifest) {
        return None;
    }
    let display_name = Some(text(&detail, "displayName"))
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| name.clone());
    Some(ThemeExtension {
        id: format!("{namespace}.{name}"),
        display_name,
        description: text(&detail, "description"),
        downloads: detail
            .get("downloadCount")
            .and_then(Value::as_u64)
            .unwrap_or(0),
        version: text(&detail, "version"),
        license,
        icon: icon(&client, &detail).await,
        namespace,
        name,
    })
}

#[tauri::command]
pub async fn themes_search(query: String, sort: String) -> AppResult<Vec<ThemeExtension>> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let sort = SORTS
        .iter()
        .find(|item| **item == sort)
        .copied()
        .unwrap_or(SORTS[0]);
    let client = client(Duration::from_secs(15))?;
    let mut url = reqwest::Url::parse(&format!("{API}/-/search"))
        .map_err(|error| AppError::msg(error.to_string()))?;
    url.query_pairs_mut()
        .append_pair("query", query)
        .append_pair("category", "Themes")
        .append_pair("sortBy", sort)
        .append_pair("sortOrder", "desc")
        .append_pair("size", &SEARCH_SIZE.to_string());
    let found = get_json(&client, url.as_str(), MAX_SEARCH_BYTES, "search").await?;
    let hits = found
        .get("extensions")
        .and_then(Value::as_array)
        .ok_or_else(|| AppError::msg("Open VSX returned an unreadable search."))?;
    let tasks: Vec<_> = hits
        .iter()
        .take(SEARCH_SIZE)
        .filter_map(|hit| {
            let (namespace, name) = (text(hit, "namespace"), text(hit, "name"));
            (!namespace.is_empty() && !name.is_empty()).then(|| {
                tauri::async_runtime::spawn(checked_extension(client.clone(), namespace, name))
            })
        })
        .collect();
    let mut results = Vec::new();
    for task in tasks {
        if let Ok(Some(extension)) = task.await {
            results.push(extension);
        }
    }
    results.truncate(RESULTS);
    Ok(results)
}

fn verify(bytes: &[u8], checksum: &[u8]) -> AppResult<()> {
    let expected = std::str::from_utf8(checksum)
        .ok()
        .and_then(|text| text.split_whitespace().next())
        .filter(|hash| hash.len() == 64 && hash.chars().all(|char| char.is_ascii_hexdigit()))
        .ok_or_else(|| AppError::msg("That Open VSX theme has an invalid checksum."))?;
    let actual: String = Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if !actual.eq_ignore_ascii_case(expected) {
        return Err(AppError::msg(
            "That Open VSX theme failed its integrity check, so nothing was added.",
        ));
    }
    Ok(())
}

fn unreadable() -> AppError {
    AppError::msg("That extension package could not be opened.")
}

fn is_safe_entry(name: &str) -> bool {
    name.starts_with("extension/")
        && !name.contains('\0')
        && !name.contains('\\')
        && !name.split('/').any(|segment| segment == "..")
        && !name.starts_with("extension/node_modules/")
}

fn package_files(bytes: Vec<u8>) -> AppResult<BTreeMap<String, String>> {
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| unreadable())?;
    if zip.len() > MAX_ZIP_ENTRIES {
        return Err(AppError::msg("That extension package has too many files."));
    }
    let mut files = BTreeMap::new();
    let mut total = 0;
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(|_| unreadable())?;
        let Ok(name) = entry.name().map(|name| name.into_owned()) else {
            continue;
        };
        let lower = name.to_ascii_lowercase();
        if !entry.is_file()
            || !is_safe_entry(&name)
            || !TEXT_EXTENSIONS
                .iter()
                .any(|extension| lower.ends_with(extension))
            || entry.size() > MAX_FILE_BYTES as u64
        {
            continue;
        }
        let mut content = Vec::new();
        (&mut entry)
            .take(MAX_FILE_BYTES as u64 + 1)
            .read_to_end(&mut content)?;
        total += content.len();
        if content.len() > MAX_FILE_BYTES || total > MAX_PACKAGE_TEXT_BYTES {
            return Err(AppError::msg(
                "That extension package is too large to import safely.",
            ));
        }
        if let Ok(text) = String::from_utf8(strip_bom(&content).to_vec()) {
            files.insert(name, text);
        }
    }
    Ok(files)
}

pub(crate) fn parse_jsonc(text: &str) -> Option<Value> {
    serde_json::from_str(&strip_jsonc(text.trim_start_matches('\u{feff}'))?).ok()
}

// The same JSONC rules as `stripJsonc` in `src/lib/theme-map.ts`, so both sides read a theme file alike.
fn strip_jsonc(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut comma = None;
    let mut index = 0;
    while index < bytes.len() {
        match (bytes[index], bytes.get(index + 1)) {
            (b'"', _) => {
                let mut end = index + 1;
                while end < bytes.len() && bytes[end] != b'"' {
                    end += if bytes[end] == b'\\' { 2 } else { 1 };
                }
                let end = (end + 1).min(bytes.len());
                out.extend_from_slice(&bytes[index..end]);
                comma = None;
                index = end;
            }
            (b'/', Some(b'/')) => {
                index = bytes[index..]
                    .iter()
                    .position(|byte| *byte == b'\n')
                    .map_or(bytes.len(), |offset| index + offset);
            }
            (b'/', Some(b'*')) => {
                let offset = bytes[index + 2..]
                    .windows(2)
                    .position(|pair| pair == b"*/")?;
                index += offset + 4;
            }
            (byte, _) => {
                if matches!(byte, b'}' | b']')
                    && let Some(at) = comma.take()
                {
                    out[at] = b' ';
                }
                if byte == b',' {
                    comma = Some(out.len());
                } else if !byte.is_ascii_whitespace() {
                    comma = None;
                }
                out.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

// The same rules as `joinRelative` in `src/lib/theme-map.ts`.
fn join_relative(from_file: &str, relative: &str) -> Option<String> {
    let mut segments: Vec<&str> = from_file.split('/').collect();
    segments.pop();
    let relative = relative.replace('\\', "/");
    for segment in relative.split('/') {
        match segment {
            "" | "." => {}
            ".." => {
                segments.pop()?;
            }
            _ => segments.push(segment),
        }
    }
    Some(segments.join("/"))
}

fn theme_references(path: &str, text: &str) -> Vec<String> {
    let Some(file) = strip_jsonc(text).and_then(|text| serde_json::from_str::<Value>(&text).ok())
    else {
        return Vec::new();
    };
    ["include", "tokenColors"]
        .iter()
        .filter_map(|key| join_relative(path, file.get(key)?.as_str()?))
        .collect()
}

// A theme and the files it includes, keyed the way `ThemePackage.files` is.
pub(crate) fn theme_files(
    path: &str,
    read: impl Fn(&str) -> Option<String>,
) -> BTreeMap<String, String> {
    const MAX_FILES: usize = 16;
    let mut pending = vec![path.to_owned()];
    let mut files = BTreeMap::new();
    while let Some(path) = pending.pop() {
        let key = format!("extension/{path}");
        if files.len() < MAX_FILES
            && !files.contains_key(&key)
            && let Some(text) = read(&path)
        {
            pending.extend(theme_references(&path, &text));
            files.insert(key, text);
        }
    }
    files
}

fn referenced_files(
    mut files: BTreeMap<String, String>,
    themes: &[ThemeContribution],
) -> BTreeMap<String, String> {
    let mut pending: Vec<String> = themes
        .iter()
        .filter_map(|theme| join_relative(MANIFEST, &theme.path))
        .collect();
    let mut seen = BTreeSet::new();
    let mut kept = BTreeMap::new();
    while let Some(path) = pending.pop() {
        if !seen.insert(path.clone()) {
            continue;
        }
        if let Some(text) = files.remove(&path) {
            pending.extend(theme_references(&path, &text));
            kept.insert(path, text);
        }
    }
    kept
}

fn contributions(manifest: &Value) -> AppResult<Vec<ThemeContribution>> {
    let themes = manifest
        .pointer("/contributes/themes")
        .and_then(Value::as_array)
        .filter(|themes| !themes.is_empty())
        .ok_or_else(|| AppError::msg("That extension does not contain colour themes."))?;
    if themes.len() > MAX_THEMES {
        return Err(AppError::msg(
            "That extension contains too many colour themes to import.",
        ));
    }
    Ok(themes
        .iter()
        .filter_map(|theme| {
            Some(ThemeContribution {
                label: theme
                    .get("label")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                ui_theme: theme
                    .get("uiTheme")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
                path: theme.get("path")?.as_str()?.to_owned(),
            })
        })
        .collect())
}

#[tauri::command]
pub async fn themes_install(namespace: String, name: String) -> AppResult<ThemePackage> {
    let client = client(Duration::from_secs(120))?;
    let detail = get_json(
        &client,
        &detail_url(&namespace, &name)?,
        MAX_DETAIL_BYTES,
        "detail",
    )
    .await?;
    let license = licensed(&detail).ok_or_else(|| {
        AppError::msg("That extension's licence does not allow Mood Code to import it.")
    })?;
    let (Some(download), Some(checksum)) = (
        open_vsx_url(&detail, "download"),
        open_vsx_url(&detail, "sha256"),
    ) else {
        return Err(AppError::msg("Open VSX returned malformed theme details."));
    };
    let version = text(&detail, "version");
    let bytes = get(&client, &download, MAX_VSIX_BYTES, "theme extension").await?;
    let checksum = get(&client, &checksum, 256, "checksum").await?;
    let files = blocking(move || {
        verify(&bytes, &checksum)?;
        package_files(bytes)
    })
    .await?;
    let manifest: Value = files
        .get(MANIFEST)
        .and_then(|text| serde_json::from_str(text).ok())
        .ok_or_else(|| AppError::msg("That extension package has no readable manifest."))?;
    let id = format!("{namespace}.{name}");
    let packaged = format!(
        "{}.{}",
        text(&manifest, "publisher"),
        text(&manifest, "name")
    );
    if !packaged.eq_ignore_ascii_case(&id) || text(&manifest, "version") != version {
        return Err(AppError::msg(
            "That extension package does not match the selected Open VSX theme.",
        ));
    }
    if !text(&manifest, "license").eq_ignore_ascii_case(&license) {
        return Err(AppError::msg(
            "That extension package does not match its advertised licence.",
        ));
    }
    let display_name = Some(text(&detail, "displayName"))
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| name.clone());
    let themes = contributions(&manifest)?;
    Ok(ThemePackage {
        files: referenced_files(files, &themes),
        themes,
        id,
        display_name,
        version,
    })
}

#[tauri::command]
pub async fn themes_fetch_url(url: String) -> AppResult<String> {
    let parsed = import_url(&url)?;
    let client = url_client(Duration::from_secs(30))?;
    let bytes = get(&client, parsed.as_str(), MAX_FILE_BYTES, "theme file").await?;
    String::from_utf8(strip_bom(&bytes).to_vec())
        .map_err(|_| AppError::msg("That link is not a text file."))
}

#[cfg(test)]
mod tests {
    use std::io::Write;

    use super::*;

    #[test]
    fn checksums_must_match_the_package() {
        let digest: String = Sha256::digest(b"vsix")
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        assert!(verify(b"vsix", format!("{digest}  file.vsix").as_bytes()).is_ok());
        assert!(verify(b"other", digest.as_bytes()).is_err());
        assert!(verify(b"vsix", b"not-a-hash").is_err());
    }

    #[test]
    fn only_open_vsx_https_urls_are_followed() {
        let detail = |url: &str| serde_json::json!({ "files": { "download": url } });
        assert!(
            open_vsx_url(
                &detail("https://open-vsx.org/api/a/b/file/x.vsix"),
                "download"
            )
            .is_some()
        );
        assert!(
            open_vsx_url(
                &detail("http://open-vsx.org/api/a/b/file/x.vsix"),
                "download"
            )
            .is_none()
        );
        assert!(open_vsx_url(&detail("https://example.com/x.vsix"), "download").is_none());
        assert!(detail_url("enkia", "tokyo-night").is_ok());
        assert!(detail_url("../x", "y").is_err());
        assert!(detail_url("..", "y").is_err());
        assert!(detail_url("x", ".").is_err());
        assert!(detail_url("x", "a.b").is_ok());
    }

    #[test]
    fn url_imports_refuse_local_and_private_hosts() {
        for url in [
            "https://example.com/theme.json",
            "https://8.8.8.8/theme.json",
            "https://[2606:4700::1111]/theme.json",
        ] {
            assert!(import_url(url).is_ok(), "{url}");
        }
        for url in [
            "http://example.com/theme.json",
            "https://localhost/theme.json",
            "https://LOCALHOST./theme.json",
            "https://api.localhost/theme.json",
            "https://127.0.0.1/theme.json",
            "https://2130706433/theme.json",
            "https://10.0.0.8/theme.json",
            "https://172.16.4.1/theme.json",
            "https://192.168.1.1/theme.json",
            "https://169.254.169.254/latest",
            "https://100.64.0.1/theme.json",
            "https://0.0.0.0/theme.json",
            "https://[::1]/theme.json",
            "https://[::]/theme.json",
            "https://[fd00::1]/theme.json",
            "https://[fe80::1]/theme.json",
            "https://[::ffff:127.0.0.1]/theme.json",
        ] {
            assert!(import_url(url).is_err(), "{url}");
        }
    }

    #[test]
    fn resolved_addresses_keep_only_public_ones() {
        let addr = |text: &str| text.parse::<SocketAddr>().unwrap();
        let found = public_addrs([
            addr("93.184.215.14:443"),
            addr("127.0.0.1:443"),
            addr("192.168.0.2:443"),
            addr("100.127.255.255:443"),
            addr("[fc00::1]:443"),
            addr("[2606:4700::1111]:443"),
        ]);
        assert_eq!(
            found,
            vec![addr("93.184.215.14:443"), addr("[2606:4700::1111]:443")]
        );
        assert!(is_public_v4(Ipv4Addr::new(100, 128, 0, 1)));
        for private in [
            "0.0.0.0:443",
            "10.0.0.1:443",
            "169.254.169.254:443",
            "192.0.0.8:443",
            "198.18.0.1:443",
            "224.0.0.1:443",
            "240.0.0.1:443",
            "255.255.255.255:443",
            "[::1]:443",
            "[::]:443",
            "[::7f00:1]:443",
            "[fec0::1]:443",
            "[::ffff:127.0.0.1]:443",
            "[::ffff:10.0.0.1]:443",
            "[64:ff9b::7f00:1]:443",
            "[2002:7f00:1::]:443",
            "[2001:0:7f00:1::]:443",
            "[fe80::1]:443",
            "[ff02::1]:443",
        ] {
            assert_eq!(public_addrs([addr(private)]), vec![], "{private}");
        }
    }

    #[test]
    fn the_resolver_refuses_names_that_resolve_to_this_computer() {
        let name = "localhost".parse::<reqwest::dns::Name>().unwrap();
        let resolved =
            tauri::async_runtime::block_on(reqwest::dns::Resolve::resolve(&PublicResolver, name));
        let error = resolved.err().map(|error| error.to_string());
        assert_eq!(error.as_deref(), Some("that host is on a private network"));
    }

    #[test]
    fn jsonc_strips_comments_and_trailing_commas_outside_strings() {
        let text = "{ // note\n \"a\": \"x, } // y /* z\", /* c */ \"b\": [1, 2,], }";
        let value: Value = serde_json::from_str(&strip_jsonc(text).unwrap()).unwrap();
        assert_eq!(
            value,
            serde_json::json!({ "a": "x, } // y /* z", "b": [1, 2] })
        );
        assert!(strip_jsonc("{ /* open").is_none());
        assert_eq!(strip_jsonc("\"a\\\"b\"").unwrap(), "\"a\\\"b\"");
    }

    #[test]
    fn packages_return_only_the_files_their_themes_reference() {
        let files: BTreeMap<String, String> = [
            (MANIFEST, "{}"),
            (
                "extension/themes/night.json",
                "{ // base\n \"include\": \"./base.json\", \"tokenColors\": \"../syntax/night.tmTheme\", }",
            ),
            (
                "extension/themes/base.json",
                "{ \"include\": \"./night.json\" }",
            ),
            ("extension/syntax/night.tmTheme", "<plist/>"),
            ("extension/themes/unused.json", "{}"),
            ("extension/secret.json", "{}"),
        ]
        .into_iter()
        .map(|(path, text)| (path.to_owned(), text.to_owned()))
        .collect();
        let themes = [
            ThemeContribution {
                label: None,
                ui_theme: None,
                path: "./themes/night.json".to_owned(),
            },
            ThemeContribution {
                label: None,
                ui_theme: None,
                path: "../../outside.json".to_owned(),
            },
        ];
        assert_eq!(
            referenced_files(files, &themes).keys().collect::<Vec<_>>(),
            vec![
                "extension/syntax/night.tmTheme",
                "extension/themes/base.json",
                "extension/themes/night.json",
            ]
        );
    }

    #[test]
    fn package_files_keep_theme_text_inside_the_extension_folder() {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default();
        for (name, body) in [
            ("extension/package.json", "{}"),
            ("extension/themes/night.json", "{\"colors\":{}}"),
            ("extension/node_modules/x/package.json", "{}"),
            ("extension/../evil.json", "{}"),
            ("extension/icon.png", "png"),
            ("other/theme.json", "{}"),
        ] {
            zip.start_file(name, options).unwrap();
            zip.write_all(body.as_bytes()).unwrap();
        }
        let bytes = zip.finish().unwrap().into_inner();
        let files = package_files(bytes).unwrap();
        assert_eq!(
            files.keys().collect::<Vec<_>>(),
            vec!["extension/package.json", "extension/themes/night.json"]
        );
    }

    #[test]
    fn contributions_need_a_path() {
        let manifest = serde_json::json!({ "contributes": { "themes": [
            { "label": "Night", "uiTheme": "vs-dark", "path": "./themes/night.json" },
            { "label": "Broken" }
        ] } });
        let themes = contributions(&manifest).unwrap();
        assert_eq!(themes.len(), 1);
        assert_eq!(themes[0].path, "./themes/night.json");
        assert!(contributions(&serde_json::json!({})).is_err());
    }
}
