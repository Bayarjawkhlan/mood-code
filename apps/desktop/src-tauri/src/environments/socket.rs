use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use mood_protocol::cipher::{Opener, Sealer};
use mood_protocol::handshake::HandshakeError;
use mood_protocol::{Envelope, envelope::MAX_FRAME_BYTES};
use tokio::net::TcpStream;
use tokio::time::{Instant, timeout, timeout_at};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

use crate::error::{AppError, AppResult};

pub type Client = WebSocketStream<MaybeTlsStream<TcpStream>>;

const CONNECT_WAIT: Duration = Duration::from_secs(5);

fn url(address: &str, port: u16) -> String {
    if address.contains(':') {
        format!("ws://[{address}]:{port}/")
    } else {
        format!("ws://{address}:{port}/")
    }
}

// Addresses in order, as a phone tries a QR's addresses; the first that answers wins.
pub async fn open(addresses: &[String], port: u16) -> AppResult<(Client, String)> {
    let config = WebSocketConfig::default()
        .max_message_size(Some(MAX_FRAME_BYTES))
        .max_frame_size(Some(MAX_FRAME_BYTES));
    for address in addresses {
        let connecting =
            tokio_tungstenite::connect_async_with_config(url(address, port), Some(config), true);
        if let Ok(Ok((ws, _))) = timeout(CONNECT_WAIT, connecting).await {
            return Ok((ws, address.clone()));
        }
    }
    Err(AppError::msg(
        "Could not reach the other computer. Check the address and that Allow mobile connections is on there.",
    ))
}

pub fn handshake_error(error: HandshakeError) -> AppError {
    match error {
        HandshakeError::Refused(refused) => AppError::msg(refused.message),
        HandshakeError::Rejected => AppError::msg(
            "The pairing code did not match. Check it, or show a new one on the other computer.",
        ),
        _ => AppError::msg("The other computer answered with something Mood Code did not expect."),
    }
}

pub async fn next_text(ws: &mut Client, deadline: Instant) -> AppResult<String> {
    loop {
        match timeout_at(deadline, ws.next()).await {
            Ok(Some(Ok(Message::Text(text)))) => return Ok(text.to_string()),
            Ok(Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Frame(_)))) => continue,
            Ok(Some(Ok(Message::Close(_)))) | Ok(None) | Ok(Some(Err(_))) => {
                return Err(AppError::msg("The other computer closed the connection."));
            }
            Ok(Some(Ok(Message::Binary(_)))) => {
                return Err(AppError::msg("The other computer answered out of turn."));
            }
            Err(_) => return Err(AppError::msg("The other computer did not answer in time.")),
        }
    }
}

pub async fn send_sealed(
    ws: &mut Client,
    sealer: &mut Sealer,
    envelope: &Envelope,
) -> AppResult<()> {
    let sealed = sealer
        .seal(&serde_json::to_vec(envelope)?)
        .map_err(|_| AppError::msg("That request is too large to send."))?;
    ws.send(Message::binary(sealed))
        .await
        .map_err(|_| AppError::msg("The other computer closed the connection."))
}

pub fn open_sealed(opener: &mut Opener, frame: &[u8]) -> AppResult<Envelope> {
    let plain = opener
        .open(frame)
        .map_err(|_| AppError::msg("A frame from the other computer did not decrypt."))?;
    Ok(serde_json::from_slice(&plain)?)
}

pub async fn next_sealed(
    ws: &mut Client,
    opener: &mut Opener,
    deadline: Instant,
) -> AppResult<Envelope> {
    loop {
        match timeout_at(deadline, ws.next()).await {
            Ok(Some(Ok(Message::Binary(frame)))) => return open_sealed(opener, &frame),
            Ok(Some(Ok(Message::Ping(_) | Message::Pong(_) | Message::Frame(_)))) => continue,
            Err(_) => return Err(AppError::msg("The other computer did not answer in time.")),
            _ => return Err(AppError::msg("The other computer closed the connection.")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ipv6_addresses_get_brackets() {
        assert_eq!(url("192.168.1.2", 47321), "ws://192.168.1.2:47321/");
        assert_eq!(url("fe80::1", 47321), "ws://[fe80::1]:47321/");
        assert_eq!(url("studio.local", 1), "ws://studio.local:1/");
    }
}
