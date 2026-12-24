use std::time::Duration;

use reqwest::header::HeaderMap;

use super::Failure;
use crate::appearance::themes::cause;

const TIMEOUT: Duration = Duration::from_secs(30);
const BODY_MAX_BYTES: usize = 16 * 1024 * 1024;
const MESSAGE_MAX_CHARS: usize = 300;

pub fn client(name: &str) -> Result<reqwest::Client, Failure> {
    // A redirect would carry the key to another address, so none is followed.
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .https_only(!cfg!(test))
        .user_agent("Mood Code")
        .build()
        .map_err(|error| Failure::Other(format!("Could not reach {name}: {error}")))
}

pub struct Answer {
    pub status: u16,
    pub headers: HeaderMap,
    pub body: Vec<u8>,
}

pub async fn send(name: &str, request: reqwest::RequestBuilder) -> Result<Answer, Failure> {
    let unreachable = |error: reqwest::Error| {
        let text = format!("Could not reach {name}: {}", cause(&error));
        if error.is_connect() || error.is_builder() {
            Failure::Other(text)
        } else {
            Failure::Unsure(text)
        }
    };
    let mut response = request.send().await.map_err(unreachable)?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(unreachable)? {
        if body.len() + chunk.len() > BODY_MAX_BYTES {
            return Err(Failure::Unsure(format!(
                "{name} sent more than Mood Code reads at once."
            )));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(Answer {
        status: response.status().as_u16(),
        headers: response.headers().clone(),
        body,
    })
}

pub fn without_key(failure: Failure, key: &str) -> Failure {
    let clean = |text: String| {
        text.replace(key, "[key]")
            .chars()
            .take(MESSAGE_MAX_CHARS)
            .collect()
    };
    match failure {
        Failure::Other(text) => Failure::Other(clean(text)),
        Failure::Unsure(text) => Failure::Unsure(clean(text)),
        Failure::NotThere(text) => Failure::NotThere(clean(text)),
        known => known,
    }
}

pub fn number(headers: &HeaderMap, name: &str) -> Option<i64> {
    headers.get(name)?.to_str().ok()?.trim().parse().ok()
}
