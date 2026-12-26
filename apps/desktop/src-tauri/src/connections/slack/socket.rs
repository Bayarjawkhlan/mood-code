use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use mood_protocol::handshake::Zeroizing;
use rustls_platform_verifier::BuilderVerifierExt;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::sync::mpsc::UnboundedSender;
use tokio_tungstenite::Connector;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;

use crate::connections::now_ms;
use crate::error::{AppError, AppResult};

const OPEN_WITHIN: Duration = Duration::from_secs(20);
const MESSAGE_MAX_BYTES: usize = 4 * 1024 * 1024;
// Monotonic timers stand still while the computer sleeps, so silence is measured on the wall clock, this often.
const LOOK_EVERY: Duration = Duration::from_secs(5);
const PING_AFTER_MS: i64 = 30_000;
const SILENT_AFTER_MS: i64 = 75_000;

// The address carries a ticket that opens the connection, so it is kept like a key.
pub struct Address {
    url: Zeroizing<String>,
    is_local: bool,
}

fn is_slacks(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|url| {
        url.scheme() == "wss"
            && url.username().is_empty()
            && url.password().is_none()
            && url.port_or_known_default() == Some(443)
            && url
                .host_str()
                .is_some_and(|host| host == "slack.com" || host.ends_with(".slack.com"))
    })
}

impl Address {
    pub fn checked(url: Zeroizing<String>, is_local: bool) -> AppResult<Self> {
        if is_slacks(&url) || (is_local && url.starts_with("ws://127.0.0.1:")) {
            return Ok(Self { url, is_local });
        }
        Err(AppError::msg(
            "Slack named an address that is not one of its own, so Mood Code did not connect.",
        ))
    }
}

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Ended {
    // Slack asked for a new connection, which it does every few hours.
    Refresh,
    // Socket Mode was turned off in the app's settings.
    Disabled,
    Lost,
}

#[derive(Debug, PartialEq)]
pub enum Heard {
    Ready,
    // The `payload` of an Events API envelope, acknowledged already.
    Event(Value),
    // The connection worked at this moment, and everything Slack said before it was handed over.
    Alive(i64),
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Envelope {
    #[serde(rename = "type")]
    kind: String,
    envelope_id: Option<String>,
    reason: String,
    payload: Value,
}

fn tls() -> AppResult<Connector> {
    let failed = |error: rustls::Error| AppError::msg(format!("Could not set up TLS: {error}"));
    // Named here, because Rustls refuses to choose when more than one is compiled in.
    let provider = Arc::new(rustls::crypto::aws_lc_rs::default_provider());
    let config = rustls::ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(failed)?
        .with_platform_verifier()
        .map_err(failed)?
        .with_no_client_auth();
    Ok(Connector::Rustls(Arc::new(config)))
}

// Returns when the connection is over. Each envelope is acknowledged before anybody looks at what is in it.
pub async fn listen(address: Address, heard: &UnboundedSender<Heard>) -> AppResult<Ended> {
    let config = WebSocketConfig::default()
        .max_message_size(Some(MESSAGE_MAX_BYTES))
        .max_frame_size(Some(MESSAGE_MAX_BYTES));
    let connector = if address.is_local {
        Connector::Plain
    } else {
        tls()?
    };
    let opening = tokio_tungstenite::connect_async_tls_with_config(
        address.url.as_str(),
        Some(config),
        false,
        Some(connector),
    );
    // The error could repeat the address and its ticket.
    let (mut socket, _) = tokio::time::timeout(OPEN_WITHIN, opening)
        .await
        .ok()
        .and_then(Result::ok)
        .ok_or_else(|| AppError::msg("Could not open the connection to Slack."))?;
    let mut last_heard = now_ms();
    let mut last_ping = 0;
    let mut look = tokio::time::interval(LOOK_EVERY);
    loop {
        let message = tokio::select! {
            message = socket.next() => message,
            _ = look.tick() => {
                let now = now_ms();
                if now - last_heard > SILENT_AFTER_MS {
                    return Ok(Ended::Lost);
                }
                if now - last_ping > PING_AFTER_MS {
                    last_ping = now;
                    if socket.send(Message::Ping(now.to_string().into_bytes().into())).await.is_err() {
                        return Ok(Ended::Lost);
                    }
                }
                continue;
            }
        };
        last_heard = now_ms();
        let text = match message {
            Some(Ok(Message::Text(text))) => text,
            Some(Ok(Message::Pong(sent))) => {
                // The time of the ping and not of now: after a sleep an old answer can still lie here to be read.
                let sent = std::str::from_utf8(&sent)
                    .ok()
                    .and_then(|at| at.parse().ok());
                if let Some(at) = sent.filter(|at| *at <= last_heard)
                    && heard.send(Heard::Alive(at)).is_err()
                {
                    return Ok(Ended::Lost);
                }
                continue;
            }
            Some(Ok(Message::Close(_)) | Err(_)) | None => return Ok(Ended::Lost),
            Some(Ok(_)) => continue,
        };
        let Ok(envelope) = serde_json::from_str::<Envelope>(&text) else {
            continue;
        };
        if let Some(id) = &envelope.envelope_id {
            let answer = json!({ "envelope_id": id }).to_string();
            if socket.send(Message::text(answer)).await.is_err() {
                return Ok(Ended::Lost);
            }
        }
        let said = match envelope.kind.as_str() {
            "hello" => Heard::Ready,
            "events_api" => Heard::Event(envelope.payload),
            "disconnect" => {
                let _ = socket.close(None).await;
                return Ok(match envelope.reason.as_str() {
                    "link_disabled" => Ended::Disabled,
                    _ => Ended::Refresh,
                });
            }
            _ => continue,
        };
        if heard.send(said).is_err() {
            return Ok(Ended::Lost);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_address_of_slack_is_opened() {
        for good in [
            "wss://wss-primary.slack.com/link/?ticket=1",
            "wss://wss.slack.com/link/",
        ] {
            assert!(is_slacks(good), "{good}");
        }
        for bad in [
            "ws://wss-primary.slack.com/link/",
            "https://wss-primary.slack.com/link/",
            "wss://slack.com.evil.dev/link/",
            "wss://evilslack.com/link/",
            "wss://wss.slack.com@evil.dev/link/",
            "wss://user@wss.slack.com/link/",
            "wss://wss.slack.com:8443/link/",
            "ws://127.0.0.1:4000/",
        ] {
            assert!(
                Address::checked(Zeroizing::new(bad.into()), false).is_err(),
                "{bad}"
            );
        }
    }

    #[test]
    fn tls_can_be_set_up() {
        assert!(matches!(tls(), Ok(Connector::Rustls(_))));
    }
}
