use std::time::Duration;

use reqwest::{StatusCode, Url};

use super::package::{EXTENSION, MAX_BYTES};
use crate::appearance::themes::{cause, is_public_host, url_client};
use crate::error::{AppError, AppResult};

const TIMEOUT: Duration = Duration::from_secs(30);
const REDIRECTS_MAX: usize = 5;

fn checked(url: Url) -> AppResult<Url> {
    if url.scheme() != "https" {
        return Err(AppError::msg("The link must start with https://"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(AppError::msg(
            "The link has a sign-in in it. Paste one without",
        ));
    }
    if !is_public_host(&url) {
        return Err(AppError::msg(
            "Mood Code only opens bots from public https links, not from this computer or a private network",
        ));
    }
    Ok(url)
}

// The page a person copies from the browser, turned into the file behind it.
fn raw_url(url: Url) -> Url {
    let parts: Vec<&str> = url
        .path_segments()
        .map(|parts| parts.filter(|part| !part.is_empty()).collect())
        .unwrap_or_default();
    let raw = match (url.host_str(), parts.as_slice()) {
        (Some("github.com" | "www.github.com"), [owner, repo, "blob" | "raw", rest @ ..])
            if rest.len() > 1 =>
        {
            Some(format!(
                "https://raw.githubusercontent.com/{owner}/{repo}/{}",
                rest.join("/")
            ))
        }
        (Some("gist.github.com"), [user, id]) => {
            Some(format!("https://gist.github.com/{user}/{id}/raw"))
        }
        (Some("gist.github.com"), [user, id, revision]) if *revision != "raw" => Some(format!(
            "https://gist.github.com/{user}/{id}/raw/{revision}"
        )),
        _ => None,
    };
    raw.and_then(|raw| Url::parse(&raw).ok()).unwrap_or(url)
}

pub fn file_url(link: &str) -> AppResult<Url> {
    let link = link.trim();
    let url = Url::parse(link)
        .or_else(|_| Url::parse(&format!("https://{link}")))
        .map_err(|_| AppError::msg(format!("Paste an https link to a {EXTENSION} file")))?;
    checked(raw_url(checked(url)?))
}

fn next_hop(from: &Url, location: Option<&str>) -> AppResult<Url> {
    let to = location
        .and_then(|location| from.join(location).ok())
        .ok_or_else(|| AppError::msg("The link redirects to nowhere"))?;
    checked(to)
}

pub async fn fetch(link: &str) -> AppResult<(Vec<u8>, String)> {
    let client = url_client(TIMEOUT)?;
    let mut url = file_url(link)?;
    for _ in 0..=REDIRECTS_MAX {
        let mut response = client.get(url.clone()).send().await.map_err(|error| {
            AppError::msg(format!("Could not download the bot: {}", cause(&error)))
        })?;
        let status = response.status();
        if status.is_redirection() {
            let location = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok());
            url = next_hop(&url, location)?;
            continue;
        }
        if status == StatusCode::NOT_FOUND {
            return Err(AppError::msg(
                "Nothing was found at this link. A private repository needs its file downloaded first",
            ));
        }
        if !status.is_success() {
            return Err(AppError::msg(format!("The link answered {status}")));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|error| {
            AppError::msg(format!("Could not download the bot: {}", cause(&error)))
        })? {
            if bytes.len() + chunk.len() > MAX_BYTES {
                return Err(AppError::msg("A bot file can have at most 1 MB"));
            }
            bytes.extend_from_slice(&chunk);
        }
        return Ok((bytes, url.host_str().unwrap_or_default().to_owned()));
    }
    Err(AppError::msg("The link redirects too many times"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turned(link: &str) -> String {
        file_url(link).unwrap().into()
    }

    #[test]
    fn pages_become_the_file_behind_them() {
        assert_eq!(
            turned("https://github.com/rs/cors/blob/main/bots/moss.moodbot.json?plain=1#L3"),
            "https://raw.githubusercontent.com/rs/cors/main/bots/moss.moodbot.json"
        );
        assert_eq!(
            turned("github.com/rs/cors/raw/feat/x/a%20b.moodbot.json"),
            "https://raw.githubusercontent.com/rs/cors/feat/x/a%20b.moodbot.json"
        );
        assert_eq!(
            turned("https://gist.github.com/ana/0123abcd"),
            "https://gist.github.com/ana/0123abcd/raw"
        );
        assert_eq!(
            turned("https://gist.github.com/ana/0123abcd/9f"),
            "https://gist.github.com/ana/0123abcd/raw/9f"
        );
        assert_eq!(
            turned("https://example.com/moss.moodbot.json"),
            "https://example.com/moss.moodbot.json"
        );
    }

    #[test]
    fn only_public_https_links_are_opened() {
        for bad in [
            "http://example.com/x.json",
            "file:///etc/passwd",
            "ftp://example.com/x",
            "https://localhost/x",
            "localhost:3000/x",
            "https://127.0.0.1/x",
            "https://[::1]/x",
            "https://10.0.0.8/x",
            "https://169.254.169.254/latest",
            "https://me:secret@example.com/x",
            "https://0x7f.1/x",
            "",
        ] {
            assert!(file_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn every_redirect_is_checked_again() {
        let from = Url::parse("https://example.com/a/b").unwrap();
        assert_eq!(
            next_hop(&from, Some("../c")).unwrap().as_str(),
            "https://example.com/c"
        );
        for bad in [
            None,
            Some("http://example.com/c"),
            Some("https://127.0.0.1/c"),
            Some("https://192.168.1.1/c"),
            Some("//localhost/c"),
            Some("file:///etc/passwd"),
        ] {
            assert!(next_hop(&from, bad).is_err(), "{bad:?}");
        }
    }
}
