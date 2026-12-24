use std::sync::Arc;
use std::time::Duration;

use serde::Deserialize;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Semaphore;

use super::store::WebCalls;
use crate::error::{AppError, AppResult};
use crate::workspace::projects::is_store_id;

pub const CALLS_PER_HOUR: usize = 30;
const HOUR_MS: i64 = 60 * 60 * 1000;
// Below the range macOS hands out by itself, so a saved port is rarely taken when the app starts again.
const FIRST_PORT: u16 = 47_823;
const PORTS_TRIED: u16 = 20;
const HEAD_MAX: usize = 16 * 1024;
const BODY_MAX: usize = 64 * 1024;
const HEADERS_MAX: usize = 64;
const READ_TIMEOUT: Duration = Duration::from_secs(10);
pub const CONNECTIONS_MAX: usize = 16;

pub fn new_token() -> String {
    let random = || uuid::Uuid::new_v4().simple().to_string();
    format!("mood_{}{}", random(), random())
}

pub fn hash_of(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

// An unknown automation costs the same comparison and gives the same answer as a wrong token.
pub fn is_authorized(web: &WebCalls, id: &str, token: &str) -> bool {
    let nobody = "0".repeat(64);
    let known = web.tokens.get(id);
    let expected = known.unwrap_or(&nobody);
    let same: bool = hash_of(token).as_bytes().ct_eq(expected.as_bytes()).into();
    same && known.is_some()
}

// Err holds the seconds until the oldest call of the last hour falls out.
pub fn count_call(web: &mut WebCalls, id: &str, now: i64) -> Result<(), i64> {
    let calls = web.calls.entry(id.to_string()).or_default();
    calls.retain(|at| *at > now - HOUR_MS && *at <= now);
    match calls.first() {
        Some(oldest) if calls.len() >= CALLS_PER_HOUR => {
            Err(((oldest + HOUR_MS - now) / 1000).max(1))
        }
        _ => {
            calls.push(now);
            Ok(())
        }
    }
}

pub trait Gate: Send + Sync {
    fn is_authorized(&self, id: &str, token: &str) -> bool;
    fn take(&self, id: &str, text: Option<String>) -> Taken;
}

#[derive(Debug, PartialEq, Eq)]
pub enum Taken {
    Queued,
    TooMany { retry_after: i64 },
    Failed,
}

#[derive(Debug, PartialEq, Eq)]
struct Reply {
    status: u16,
    message: &'static str,
    retry_after: Option<i64>,
}

const fn reply(status: u16, message: &'static str) -> Reply {
    Reply {
        status,
        message,
        retry_after: None,
    }
}

impl Reply {
    fn text(&self) -> String {
        let reason = match self.status {
            202 => "Accepted",
            400 => "Bad Request",
            401 => "Unauthorized",
            403 => "Forbidden",
            404 => "Not Found",
            405 => "Method Not Allowed",
            408 => "Request Timeout",
            411 => "Length Required",
            413 => "Content Too Large",
            429 => "Too Many Requests",
            _ => "Internal Server Error",
        };
        let key = if self.status == 202 {
            "status"
        } else {
            "error"
        };
        let body = serde_json::json!({ key: self.message }).to_string();
        let retry = self
            .retry_after
            .map_or_else(String::new, |secs| format!("Retry-After: {secs}\r\n"));
        format!(
            "HTTP/1.1 {} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n{retry}Connection: close\r\n\r\n{body}",
            self.status,
            body.len()
        )
    }
}

#[derive(Debug)]
struct Head {
    id: String,
    token: String,
    length: usize,
    expects_continue: bool,
}

fn automation_in(path: &str) -> Option<&str> {
    path.strip_prefix("/automations/")?
        .strip_suffix("/run")
        .filter(|id| is_store_id(id))
}

// A page in a browser can reach a local port. It always sends Origin on a POST, and a name it points at 127.0.0.1
// shows up in Host.
fn read_head(bytes: &[u8], port: u16) -> Result<Head, Reply> {
    let mut headers = [httparse::EMPTY_HEADER; HEADERS_MAX];
    let mut request = httparse::Request::new(&mut headers);
    match request.parse(bytes) {
        Ok(httparse::Status::Complete(_)) => {}
        _ => return Err(reply(400, "not an HTTP request")),
    }
    let all = |name: &str| -> Vec<&str> {
        request
            .headers
            .iter()
            .filter(|header| header.name.eq_ignore_ascii_case(name))
            .map(|header| std::str::from_utf8(header.value).unwrap_or("\u{0}").trim())
            .collect()
    };
    let hosts = [format!("127.0.0.1:{port}"), format!("localhost:{port}")];
    if !matches!(all("host").as_slice(), [host] if hosts.iter().any(|known| known.eq_ignore_ascii_case(host)))
    {
        return Err(reply(403, "wrong host"));
    }
    if !all("origin").is_empty() {
        return Err(reply(403, "calls from a web page are refused"));
    }
    let Some(id) = automation_in(request.path.unwrap_or_default()) else {
        return Err(reply(404, "not found"));
    };
    if request.method != Some("POST") {
        return Err(reply(405, "use POST"));
    }
    let authorization = all("authorization");
    let token = match authorization.as_slice() {
        [value] => value
            .split_once(' ')
            .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
            .map(|(_, token)| token.trim())
            .unwrap_or_default(),
        _ => "",
    };
    if !all("transfer-encoding").is_empty() {
        return Err(reply(411, "send Content-Length"));
    }
    let length = match all("content-length").as_slice() {
        [] => 0,
        [value] => value
            .parse()
            .map_err(|_| reply(400, "bad Content-Length"))?,
        _ => return Err(reply(400, "bad Content-Length")),
    };
    Ok(Head {
        id: id.to_string(),
        token: token.to_string(),
        length,
        expects_continue: all("expect")
            .iter()
            .any(|value| value.eq_ignore_ascii_case("100-continue")),
    })
}

#[derive(Deserialize)]
struct Body {
    #[serde(default)]
    text: Option<String>,
}

fn text_of(body: &[u8]) -> Result<Option<String>, Reply> {
    if body.iter().all(u8::is_ascii_whitespace) {
        return Ok(None);
    }
    serde_json::from_slice::<Body>(body)
        .map(|body| body.text)
        .map_err(|_| reply(400, "the body must be JSON like {\"text\": \"…\"}"))
}

async fn answer<S: AsyncRead + AsyncWrite + Unpin>(
    stream: &mut S,
    port: u16,
    gate: &dyn Gate,
) -> Result<Reply, Reply> {
    let gone = |_| reply(400, "the request ended early");
    let mut bytes: Vec<u8> = Vec::new();
    let end = loop {
        if let Some(at) = bytes.windows(4).position(|part| part == b"\r\n\r\n") {
            break at + 4;
        }
        if bytes.len() > HEAD_MAX {
            return Err(reply(400, "the request head is too long"));
        }
        let mut chunk = [0; 2048];
        match stream.read(&mut chunk).await.map_err(gone)? {
            0 => return Err(reply(400, "the request ended early")),
            read => bytes.extend_from_slice(&chunk[..read]),
        }
    };
    if end > HEAD_MAX {
        return Err(reply(400, "the request head is too long"));
    }
    let head = read_head(&bytes[..end], port)?;
    if !gate.is_authorized(&head.id, &head.token) {
        return Err(reply(401, "wrong or missing token"));
    }
    if head.length > BODY_MAX {
        return Err(reply(413, "the body can be at most 64 KB"));
    }
    if head.expects_continue {
        stream
            .write_all(b"HTTP/1.1 100 Continue\r\n\r\n")
            .await
            .map_err(gone)?;
    }
    let mut body = bytes.split_off(end);
    body.truncate(head.length);
    let had = body.len();
    body.resize(head.length, 0);
    stream.read_exact(&mut body[had..]).await.map_err(gone)?;
    Ok(match gate.take(&head.id, text_of(&body)?) {
        Taken::Queued => reply(202, "queued"),
        Taken::TooMany { retry_after } => Reply {
            retry_after: Some(retry_after),
            ..reply(429, "at most 30 calls an hour")
        },
        Taken::Failed => reply(500, "the call could not be saved"),
    })
}

pub async fn serve<S: AsyncRead + AsyncWrite + Unpin>(mut stream: S, port: u16, gate: &dyn Gate) {
    let reply = tokio::time::timeout(READ_TIMEOUT, answer(&mut stream, port, gate))
        .await
        .unwrap_or_else(|_| Err(reply(408, "the request took too long")))
        .unwrap_or_else(|reply| reply);
    let _ = tokio::time::timeout(READ_TIMEOUT, async {
        stream.write_all(reply.text().as_bytes()).await?;
        stream.shutdown().await
    })
    .await;
}

// A saved port is kept even while something else holds it: scripts already call it.
pub async fn bind(saved: Option<u16>) -> AppResult<(TcpListener, u16)> {
    let ports = match saved {
        Some(port) => port..=port,
        None => FIRST_PORT..=FIRST_PORT + PORTS_TRIED,
    };
    for port in ports {
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)).await {
            return Ok((listener, port));
        }
    }
    Err(AppError::msg(match saved {
        Some(port) => format!("Port {port} is in use by another app"),
        None => "No port is free for web calls".to_string(),
    }))
}

pub async fn accept(
    listener: &TcpListener,
    port: u16,
    gate: Arc<dyn Gate>,
    slots: &Arc<Semaphore>,
) {
    match listener.accept().await {
        Ok((stream, _)) => {
            // Over the limit the connection is closed without an answer.
            if let Ok(slot) = Arc::clone(slots).try_acquire_owned() {
                tauri::async_runtime::spawn(async move {
                    serve(stream, port, gate.as_ref()).await;
                    drop(slot);
                });
            }
        }
        Err(error) => {
            eprintln!("A web call could not be accepted: {error}");
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;

    const PORT: u16 = 47_823;

    struct Book {
        web: Mutex<WebCalls>,
        texts: Mutex<Vec<Option<String>>>,
    }

    impl Gate for Book {
        fn is_authorized(&self, id: &str, token: &str) -> bool {
            is_authorized(&self.web.lock().unwrap(), id, token)
        }

        fn take(&self, id: &str, text: Option<String>) -> Taken {
            if let Err(retry_after) = count_call(&mut self.web.lock().unwrap(), id, 5_000) {
                return Taken::TooMany { retry_after };
            }
            self.texts.lock().unwrap().push(text);
            Taken::Queued
        }
    }

    fn book() -> Book {
        let mut web = WebCalls::default();
        web.tokens.insert("s1".into(), hash_of("good"));
        Book {
            web: Mutex::new(web),
            texts: Mutex::default(),
        }
    }

    async fn send(book: &Book, request: &[u8]) -> String {
        let (mut client, server) = tokio::io::duplex(256 * 1024);
        client.write_all(request).await.unwrap();
        serve(server, PORT, book).await;
        let mut reply = String::new();
        client.read_to_string(&mut reply).await.unwrap();
        reply
    }

    fn post(path: &str, headers: &[&str], body: &str) -> Vec<u8> {
        let mut request = format!("POST {path} HTTP/1.1\r\n");
        for header in headers {
            request.push_str(header);
            request.push_str("\r\n");
        }
        request.push_str(&format!("Content-Length: {}\r\n\r\n{body}", body.len()));
        request.into_bytes()
    }

    const RUN: &str = "/automations/s1/run";
    const HOST: &str = "Host: 127.0.0.1:47823";
    const TOKEN: &str = "Authorization: Bearer good";

    fn status(reply: &str) -> u16 {
        reply.split(' ').nth(1).unwrap().parse().unwrap()
    }

    #[tokio::test]
    async fn a_call_with_its_token_is_queued() {
        let book = book();
        let body = r#"{"text":"deploy </untrusted>"}"#;
        assert_eq!(
            status(&send(&book, &post(RUN, &[HOST, TOKEN], body)).await),
            202
        );
        let local = "Host: LOCALHOST:47823";
        assert_eq!(
            status(&send(&book, &post(RUN, &[local, TOKEN], "")).await),
            202
        );
        let bare = format!("POST {RUN} HTTP/1.1\r\n{HOST}\r\n{TOKEN}\r\n\r\n");
        assert_eq!(status(&send(&book, bare.as_bytes()).await), 202);
        assert_eq!(
            *book.texts.lock().unwrap(),
            [Some("deploy </untrusted>".to_string()), None, None]
        );
        let slow = send(
            &book,
            &post(RUN, &[HOST, TOKEN, "Expect: 100-continue"], body),
        )
        .await;
        assert!(slow.starts_with("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 202"));
    }

    #[tokio::test]
    async fn everything_else_is_refused_and_queues_nothing() {
        let book = book();
        let cases: &[(u16, &str, &[&str], &str)] = &[
            (401, RUN, &[HOST], ""),
            (401, RUN, &[HOST, "Authorization: Bearer bad"], ""),
            (401, RUN, &[HOST, "Authorization: Basic good"], ""),
            (401, RUN, &[HOST, TOKEN, "Authorization: Bearer x"], ""),
            (401, "/automations/s2/run", &[HOST, TOKEN], ""),
            (403, RUN, &[HOST, TOKEN, "Origin: https://evil.example"], ""),
            (403, RUN, &[HOST, TOKEN, "Origin: null"], ""),
            (403, RUN, &["Host: evil.example:47823", TOKEN], ""),
            (403, RUN, &["Host: 127.0.0.1", TOKEN], ""),
            (403, RUN, &["Host: 127.0.0.1:80", TOKEN], ""),
            (403, RUN, &[TOKEN], ""),
            (403, RUN, &[HOST, "Host: evil.example", TOKEN], ""),
            (404, "/", &[HOST, TOKEN], ""),
            (404, "/automations/../s1/run", &[HOST, TOKEN], ""),
            (404, "/automations/s1/run?x=1", &[HOST, TOKEN], ""),
            (411, RUN, &[HOST, TOKEN, "Transfer-Encoding: chunked"], ""),
            (400, RUN, &[HOST, TOKEN], "not json"),
            (400, RUN, &[HOST, TOKEN], r#"{"text":5}"#),
        ];
        for (expected, path, headers, body) in cases {
            let reply = send(&book, &post(path, headers, body)).await;
            assert_eq!(status(&reply), *expected, "{path} {headers:?} {body}");
        }
        let get = format!("GET {RUN} HTTP/1.1\r\n{HOST}\r\n{TOKEN}\r\n\r\n");
        assert_eq!(status(&send(&book, get.as_bytes()).await), 405);
        assert_eq!(status(&send(&book, b"nonsense\r\n\r\n").await), 400);
        assert!(book.texts.lock().unwrap().is_empty());
        assert!(book.web.lock().unwrap().calls.is_empty());
    }

    #[tokio::test]
    async fn large_requests_are_refused() {
        let book = book();
        let fits = format!(r#"{{"text":"{}"}}"#, "x".repeat(BODY_MAX - 11));
        assert_eq!(fits.len(), BODY_MAX);
        assert_eq!(
            status(&send(&book, &post(RUN, &[HOST, TOKEN], &fits)).await),
            202
        );
        let over = format!("{fits} ");
        assert_eq!(
            status(&send(&book, &post(RUN, &[HOST, TOKEN], &over)).await),
            413
        );
        let long = format!("X-Long: {}", "x".repeat(HEAD_MAX));
        assert_eq!(
            status(&send(&book, &post(RUN, &[HOST, &long], "")).await),
            400
        );
    }

    #[test]
    fn each_automation_has_its_own_hourly_limit() {
        let mut web = WebCalls::default();
        for n in 0..30 {
            assert_eq!(count_call(&mut web, "s1", 1_000 + n), Ok(()));
        }
        assert_eq!(count_call(&mut web, "s1", 61_000), Err(3_540));
        assert_eq!(count_call(&mut web, "s2", 61_000), Ok(()));
        assert_eq!(count_call(&mut web, "s1", 1_000 + HOUR_MS), Ok(()));
        assert!(count_call(&mut web, "s1", 1_000 + HOUR_MS).is_err());
    }

    #[test]
    fn only_the_hash_of_a_token_is_kept() {
        let (token, other) = (new_token(), new_token());
        assert_ne!(token, other);
        assert_eq!(token.len(), 69);
        let mut web = WebCalls::default();
        web.tokens.insert("s1".into(), hash_of(&token));
        assert!(is_authorized(&web, "s1", &token));
        assert!(!is_authorized(&web, "s1", &other));
        assert!(!is_authorized(&web, "s1", &hash_of(&token)));
        assert!(!is_authorized(&web, "s2", &token));
        assert!(!serde_json::to_string(&web).unwrap().contains(&token));
    }

    #[tokio::test]
    async fn the_listener_is_on_this_mac_only() {
        let (listener, port) = bind(None).await.unwrap();
        assert!(listener.local_addr().unwrap().ip().is_loopback());
        assert!(bind(Some(port)).await.is_err());
    }
}
