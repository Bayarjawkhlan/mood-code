use std::collections::BTreeMap;
use std::io::{Cursor, Read};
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
    // Theme-shaped text files of the package by their path in the VSIX (`extension/themes/x.json`).
    files: BTreeMap<String, String>,
}

fn network(error: reqwest::Error) -> AppError {
    AppError::msg(format!("Could not reach Open VSX: {error}"))
}

fn client(timeout: Duration) -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(timeout)
        .https_only(true)
        .user_agent("Mood Code")
        .build()
        .map_err(network)
}

async fn get(client: &reqwest::Client, url: &str, cap: usize, what: &str) -> AppResult<Vec<u8>> {
    let mut response = client
        .get(url)
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| AppError::msg(format!("Could not download {what}: {error}")))?;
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
    verify(&bytes, &get(&client, &checksum, 256, "checksum").await?)?;
    let files = blocking(move || package_files(bytes)).await?;
    let manifest: Value = files
        .get("extension/package.json")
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
    Ok(ThemePackage {
        themes: contributions(&manifest)?,
        id,
        display_name,
        version,
        files,
    })
}

#[tauri::command]
pub async fn themes_fetch_url(url: String) -> AppResult<String> {
    let parsed = reqwest::Url::parse(url.trim())
        .ok()
        .filter(|url| url.scheme() == "https" && url.host_str().is_some())
        .ok_or_else(|| AppError::msg("Paste an https:// link to a theme .json file."))?;
    let client = client(Duration::from_secs(30))?;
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
