use std::collections::BTreeMap;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderName, HeaderValue, LOCATION};
use reqwest::{Client, Method, Url};
use serde::{Deserialize, Serialize};

use super::MAX_REPLY_BYTES;
use crate::appearance::themes::{PublicResolver, cause, is_public_host};
use crate::error::{AppError, AppResult};

const TIMEOUT: Duration = Duration::from_secs(25);
const MAX_REDIRECTS: usize = 5;
const MAX_HEADERS: usize = 50;
const METHODS: [Method; 6] = [
    Method::GET,
    Method::HEAD,
    Method::POST,
    Method::PUT,
    Method::PATCH,
    Method::DELETE,
];
// The request line and the connection are Mood Code's, and a cookie would act as somebody.
const REFUSED_HEADERS: [&str; 13] = [
    "host",
    "cookie",
    "cookie2",
    "connection",
    "content-length",
    "transfer-encoding",
    "te",
    "trailer",
    "upgrade",
    "keep-alive",
    "expect",
    "origin",
    "referer",
];

#[derive(Deserialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Args {
    url: String,
    method: Option<String>,
    #[serde(default)]
    headers: Option<BTreeMap<String, String>>,
    body: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    ok: bool,
    status: u16,
    url: String,
    headers: BTreeMap<String, String>,
    body: String,
}

fn checked_url(url: &str, hosts: &[String]) -> AppResult<Url> {
    let parsed =
        Url::parse(url).map_err(|_| AppError::msg(format!("“{url}” is not a full URL.")))?;
    if parsed.scheme() != "https" {
        return Err(AppError::msg("Only https:// addresses can be fetched."));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AppError::msg("The URL holds a user name or password."));
    }
    let host = parsed.domain().unwrap_or_default();
    if parsed.port().is_some()
        || !hosts.iter().any(|known| known == host)
        || !is_public_host(&parsed)
    {
        return Err(AppError::msg(format!(
            "{} is not in the plugin’s “network” list.",
            parsed.host_str().unwrap_or(url)
        )));
    }
    Ok(parsed)
}

fn next_hop(from: &Url, location: &HeaderValue, hosts: &[String]) -> AppResult<Url> {
    let refused = || AppError::msg("The server redirects to another host, which is not followed.");
    let next = location
        .to_str()
        .ok()
        .and_then(|location| from.join(location).ok())
        .ok_or_else(refused)?;
    if next.host_str() != from.host_str() {
        return Err(refused());
    }
    checked_url(next.as_str(), hosts)
}

fn checked_headers(headers: Option<BTreeMap<String, String>>) -> AppResult<HeaderMap> {
    let headers = headers.unwrap_or_default();
    if headers.len() > MAX_HEADERS {
        return Err(AppError::msg("The request has too many headers."));
    }
    let mut checked = HeaderMap::new();
    for (name, value) in headers {
        let lower = name.to_ascii_lowercase();
        if REFUSED_HEADERS.contains(&lower.as_str())
            || lower.starts_with("proxy-")
            || lower.starts_with("sec-")
        {
            return Err(AppError::msg(format!(
                "A plugin cannot set the header {name}."
            )));
        }
        let unreadable = |_| AppError::msg(format!("The header {name} is not valid."));
        checked.insert(
            HeaderName::from_bytes(lower.as_bytes())
                .map_err(|error| unreadable(error.to_string()))?,
            HeaderValue::from_str(&value).map_err(|error| unreadable(error.to_string()))?,
        );
    }
    Ok(checked)
}

// The resolver drops private addresses from the answer the connection uses, so an answer that changes between a check
// and the use has no effect. A proxy would look the host up itself, so none is used.
fn client() -> AppResult<Client> {
    Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(TIMEOUT)
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .dns_resolver(PublicResolver)
        .user_agent("Mood Code plugin")
        .build()
        .map_err(|error| AppError::msg(format!("Could not start the request: {error}")))
}

async fn read_body(mut response: reqwest::Response) -> AppResult<Vec<u8>> {
    let too_large = || AppError::msg("The answer is larger than 5 MB.");
    if response
        .content_length()
        .is_some_and(|length| length > MAX_REPLY_BYTES as u64)
    {
        return Err(too_large());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| AppError::msg(cause(&error)))?
    {
        if body.len() + chunk.len() > MAX_REPLY_BYTES {
            return Err(too_large());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

pub async fn fetch(args: Args, hosts: &[String]) -> AppResult<Reply> {
    let mut url = checked_url(&args.url, hosts)?;
    let wanted = args.method.unwrap_or_else(|| "GET".into());
    let mut method = METHODS
        .iter()
        .find(|method| method.as_str().eq_ignore_ascii_case(&wanted))
        .cloned()
        .ok_or_else(|| AppError::msg(format!("The method {wanted} is not supported.")))?;
    let headers = checked_headers(args.headers)?;
    let mut body = args.body;
    let client = client()?;
    for _ in 0..=MAX_REDIRECTS {
        let mut request = client
            .request(method.clone(), url.clone())
            .headers(headers.clone());
        if let Some(body) = &body {
            request = request.body(body.clone());
        }
        let response = request.send().await.map_err(|error| {
            AppError::msg(format!(
                "Could not reach {}: {}",
                url.host_str().unwrap_or_default(),
                cause(&error)
            ))
        })?;
        let status = response.status();
        if status.is_redirection()
            && let Some(location) = response.headers().get(LOCATION)
        {
            url = next_hop(&url, location, hosts)?;
            // As browsers do: only 307 and 308 repeat the body.
            if !matches!(status.as_u16(), 307 | 308) && method != Method::HEAD {
                method = Method::GET;
                body = None;
            }
            continue;
        }
        let headers = response
            .headers()
            .iter()
            .filter(|(name, _)| !name.as_str().starts_with("set-cookie"))
            .filter_map(|(name, value)| {
                Some((name.as_str().to_owned(), value.to_str().ok()?.to_owned()))
            })
            .collect();
        let bytes = read_body(response).await?;
        return Ok(Reply {
            ok: status.is_success(),
            status: status.as_u16(),
            url: url.to_string(),
            headers,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        });
    }
    Err(AppError::msg("The server redirects too many times."))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hosts() -> Vec<String> {
        vec!["api.github.com".into(), "example.com".into()]
    }

    #[test]
    fn only_listed_hosts_over_https_are_fetched() {
        assert!(checked_url("https://api.github.com/repos?x=1", &hosts()).is_ok());
        assert!(checked_url("https://API.GitHub.com:443/", &hosts()).is_ok());
        for url in [
            "http://api.github.com/",
            "https://github.com/",
            "https://api.github.com.evil.com/",
            "https://evil.com/api.github.com",
            "https://api.github.com@evil.com/",
            "https://user:pass@api.github.com/",
            "https://api.github.com:8443/",
            "https://127.0.0.1/",
            "https://[::1]/",
            "https://localhost/",
            "file:///etc/passwd",
            "/relative",
            "",
        ] {
            assert!(checked_url(url, &hosts()).is_err(), "{url}");
        }
        let odd = vec!["localhost".to_owned(), "127.0.0.1".to_owned()];
        assert!(checked_url("https://localhost/", &odd).is_err());
        assert!(checked_url("https://127.0.0.1/", &odd).is_err());
    }

    #[test]
    fn redirects_stay_on_the_host() {
        let from = Url::parse("https://example.com/a/b").unwrap();
        let hop = |to: &str| next_hop(&from, &HeaderValue::from_str(to).unwrap(), &hosts());
        assert_eq!(hop("../c").unwrap().as_str(), "https://example.com/c");
        for to in [
            "https://api.github.com/",
            "//evil.com/",
            "http://example.com/",
            "https://example.com:444/",
            "https://127.0.0.1/",
        ] {
            assert!(hop(to).is_err(), "{to}");
        }
    }

    #[test]
    fn headers_that_act_for_the_browser_or_the_connection_are_refused() {
        let check = |name: &str, value: &str| {
            checked_headers(Some(BTreeMap::from([(name.into(), value.into())])))
        };
        assert!(check("Authorization", "Bearer x").is_ok());
        assert!(check("X-Thing", "1").is_ok());
        for name in [
            "Cookie",
            "Host",
            "Proxy-Authorization",
            "Sec-Fetch-Site",
            "a b",
        ] {
            assert!(check(name, "x").is_err(), "{name}");
        }
        assert!(check("X-Thing", "a\r\nHost: evil").is_err());
    }

    #[tokio::test]
    async fn a_name_that_answers_with_a_private_address_is_not_reached() {
        use reqwest::dns::Resolve;
        let answer = PublicResolver.resolve("localhost".parse().unwrap()).await;
        assert!(answer.is_err());
    }
}
