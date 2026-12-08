use std::time::Duration;

use futures_util::SinkExt;
use mood_protocol::handshake::{
    DeviceMode, PairSecret, PublicKey, StaticSecret, TokenId, code_token, decode, device_hs1,
    encode, key_request_frame, normalize_pair_code, parse_desktop_key, random_secret,
};
use mood_protocol::{Body, Command, CommandResult, Envelope, Outcome, PROTOCOL_VERSION};
use serde::{Deserialize, Serialize};
use tokio::time::Instant;
use tokio_tungstenite::tungstenite::Message;

use super::socket::{self, Client};
use crate::error::{AppError, AppResult};
use crate::remote::config::DEFAULT_PORT;
use crate::remote::pairing::fingerprint;

// A computer lists its LAN, Tailscale and custom addresses; a few dozen is already far more than any has.
const MAX_ADDRESSES: usize = 32;
const DESKTOP_LINK_PREFIX: &str = "moodcode://desktop#";
// The remote waits up to 60 s for Allow before it answers hs2.
const ALLOW_WAIT: Duration = Duration::from_secs(75);
const STEP_WAIT: Duration = Duration::from_secs(10);

#[derive(Debug, Deserialize)]
struct DesktopLink {
    n: String,
    a: Vec<String>,
    p: u16,
    k: String,
    c: String,
    x: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub addresses: Vec<String>,
    pub port: u16,
    pub code: String,
    pub key: Option<String>,
    pub machine_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    pub addresses: Vec<String>,
    pub port: u16,
    pub code: String,
    pub key: String,
    pub machine_name: String,
    pub fingerprint: String,
    pub device_fingerprint: String,
}

pub struct Paired {
    pub device_id: String,
    pub address: String,
}

fn bad_code() -> AppError {
    AppError::msg("A pairing code is 16 letters and digits, like ABCD-EFGH-JKLM-NPQR.")
}

fn parse_link(link: &str, now: u64) -> AppResult<Target> {
    let raw = link
        .trim()
        .strip_prefix(DESKTOP_LINK_PREFIX)
        .ok_or_else(|| AppError::msg("That is not a Mood Code desktop pairing link."))?;
    let bytes = mood_protocol::handshake::decode_vec(raw)
        .map_err(|_| AppError::msg("That pairing link is damaged; copy it again."))?;
    let data: DesktopLink = serde_json::from_slice(&bytes)
        .map_err(|_| AppError::msg("That pairing link is damaged; copy it again."))?;
    if data.x <= now {
        return Err(AppError::msg(
            "That pairing link expired. Show a new one on the other computer.",
        ));
    }
    decode::<32>(&data.k)
        .map_err(|_| AppError::msg("That pairing link is damaged; copy it again."))?;
    let code = normalize_pair_code(&data.c).ok_or_else(bad_code)?;
    if data.a.is_empty() {
        return Err(AppError::msg("That pairing link has no address."));
    }
    Ok(Target {
        addresses: clean_addresses(&data.a)?,
        port: data.p,
        code,
        key: Some(data.k),
        machine_name: Some(data.n),
    })
}

// `host`, `host:port`, `[v6]:port` or a bare IPv6 address.
fn parse_host(input: &str) -> AppResult<(String, u16)> {
    let input = input.trim();
    let invalid = || AppError::msg(format!("\"{input}\" is not a host name or IP address."));
    let (host, port) = if let Some(rest) = input.strip_prefix('[') {
        let (host, after) = rest.split_once(']').ok_or_else(invalid)?;
        match after.strip_prefix(':') {
            Some(port) => (host, Some(port)),
            None if after.is_empty() => (host, None),
            None => return Err(invalid()),
        }
    } else if input.matches(':').count() == 1 {
        let (host, port) = input.split_once(':').ok_or_else(invalid)?;
        (host, Some(port))
    } else {
        (input, None)
    };
    let port = match port {
        Some(port) => port
            .parse::<u16>()
            .ok()
            .filter(|port| *port > 0)
            .ok_or_else(|| AppError::msg("The port must be a number from 1 to 65535."))?,
        None => DEFAULT_PORT,
    };
    let host = host.trim().to_ascii_lowercase();
    let valid = !host.is_empty()
        && host.len() <= 253
        && host
            .chars()
            .all(|char| char.is_ascii_alphanumeric() || matches!(char, '.' | '-' | ':'));
    if !valid {
        return Err(invalid());
    }
    Ok((host, port))
}

// A link and a probe come from outside Rust, and each address ends up inside a ws:// URL.
pub fn clean_addresses(addresses: &[String]) -> AppResult<Vec<String>> {
    if addresses.len() > MAX_ADDRESSES {
        return Err(AppError::msg("That pairing link lists too many addresses."));
    }
    addresses
        .iter()
        .map(|address| match parse_host(address) {
            Ok((host, _)) if host == address.trim().to_ascii_lowercase() => Ok(host),
            _ => Err(AppError::msg(format!(
                "\"{address}\" is not a host name or IP address."
            ))),
        })
        .collect()
}

pub fn parse_input(host_or_link: &str, code: &str, now: u64) -> AppResult<Target> {
    if host_or_link.trim().starts_with(DESKTOP_LINK_PREFIX) {
        return parse_link(host_or_link, now);
    }
    let (host, port) = parse_host(host_or_link)?;
    let code = normalize_pair_code(code).ok_or_else(bad_code)?;
    Ok(Target {
        addresses: vec![host],
        port,
        code,
        key: None,
        machine_name: None,
    })
}

async fn fetch_key(ws: &mut Client) -> AppResult<(String, String)> {
    let request = String::from_utf8_lossy(&key_request_frame(PROTOCOL_VERSION)).into_owned();
    ws.send(Message::text(request))
        .await
        .map_err(|_| AppError::msg("The other computer closed the connection."))?;
    let frame = socket::next_text(ws, Instant::now() + STEP_WAIT).await?;
    let (key, name) = parse_desktop_key(frame.as_bytes()).map_err(socket::handshake_error)?;
    Ok((encode(key.as_bytes()), name))
}

pub async fn probe(target: Target, device: &StaticSecret) -> AppResult<Probe> {
    let (key, machine_name, addresses) = match target.key {
        Some(key) => (
            key,
            target.machine_name.unwrap_or_default(),
            target.addresses,
        ),
        None => {
            let (mut ws, address) = socket::open(&target.addresses, target.port).await?;
            let (key, name) = fetch_key(&mut ws).await?;
            (key, name, vec![address])
        }
    };
    let remote = decode::<32>(&key).map_err(socket::handshake_error)?;
    Ok(Probe {
        addresses,
        port: target.port,
        code: target.code,
        key,
        machine_name,
        fingerprint: fingerprint(&remote),
        device_fingerprint: fingerprint(PublicKey::from(device).as_bytes()),
    })
}

pub async fn pair(
    probe: &Probe,
    device: StaticSecret,
    device_name: String,
    app_version: String,
) -> AppResult<Paired> {
    let (token_id, pair_secret) = code_token(&probe.code).map_err(|_| bad_code())?;
    let grant = Grant {
        token_id,
        pair_secret,
    };
    pair_at(
        &probe.addresses,
        probe.port,
        &probe.key,
        grant,
        device,
        device_name,
        app_version,
    )
    .await
}

pub struct Grant {
    pub token_id: TokenId,
    pub pair_secret: PairSecret,
}

// Sends hello as well: the remote saves a pairing only after the first encrypted frame proves the key.
pub async fn pair_at(
    addresses: &[String],
    port: u16,
    key: &str,
    grant: Grant,
    device: StaticSecret,
    device_name: String,
    app_version: String,
) -> AppResult<Paired> {
    let remote = PublicKey::from(decode::<32>(key).map_err(socket::handshake_error)?);
    let Grant {
        token_id,
        pair_secret,
    } = grant;
    let (mut ws, address) = socket::open(addresses, port).await?;
    let mode = DeviceMode::Pair {
        token_id,
        pair_secret,
        device_name,
        platform: std::env::consts::OS.into(),
    };
    let ephemeral = random_secret().map_err(socket::handshake_error)?;
    let (hs1, handshake) = device_hs1(&remote, device, ephemeral, PROTOCOL_VERSION, mode)
        .map_err(socket::handshake_error)?;
    ws.send(Message::text(String::from_utf8_lossy(&hs1).into_owned()))
        .await
        .map_err(|_| AppError::msg("The other computer closed the connection."))?;
    let hs2 = socket::next_text(&mut ws, Instant::now() + ALLOW_WAIT).await?;
    let (accepted, keys) = handshake
        .finish(hs2.as_bytes())
        .map_err(socket::handshake_error)?;
    let (mut sealer, mut opener) = keys.into_device_ciphers();
    let hello = Envelope::request(
        "hello",
        Command::Hello {
            device_id: accepted.device_id.clone(),
            protocol_version: PROTOCOL_VERSION,
            app_version,
            platform: std::env::consts::OS.into(),
        },
    );
    socket::send_sealed(&mut ws, &mut sealer, &hello).await?;
    let reply = socket::next_sealed(&mut ws, &mut opener, Instant::now() + STEP_WAIT).await?;
    match reply.body {
        Body::Reply {
            outcome: Outcome::Ok { result },
            ..
        } if matches!(result.as_ref(), CommandResult::Hello { .. }) => {}
        _ => return Err(AppError::msg("The other computer did not finish pairing.")),
    }
    let _ = ws.close(None).await;
    Ok(Paired {
        device_id: accepted.device_id,
        address,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn link(data: &serde_json::Value) -> String {
        format!(
            "{DESKTOP_LINK_PREFIX}{}",
            encode(&serde_json::to_vec(data).unwrap())
        )
    }

    #[test]
    fn hosts_take_an_optional_port() {
        assert_eq!(
            parse_host(" Studio.local ").unwrap(),
            ("studio.local".into(), DEFAULT_PORT)
        );
        assert_eq!(
            parse_host("100.64.0.9:50000").unwrap(),
            ("100.64.0.9".into(), 50000)
        );
        assert_eq!(parse_host("[::1]:4000").unwrap(), ("::1".into(), 4000));
        assert_eq!(
            parse_host("fe80::1").unwrap(),
            ("fe80::1".into(), DEFAULT_PORT)
        );
        assert!(parse_host("studio:0").is_err());
        assert!(parse_host("studio:x").is_err());
        assert!(parse_host("http://studio/").is_err());
        assert!(parse_host("").is_err());
    }

    #[test]
    fn host_and_code_need_a_valid_code() {
        let target = parse_input("studio", "abcd-efgh-jklm-npqr", 0).unwrap();
        assert_eq!(target.code, "ABCDEFGHJKLMNPQR");
        assert_eq!(target.key, None);
        assert!(parse_input("studio", "ABC", 0).is_err());
    }

    #[test]
    fn a_pasted_link_fills_host_code_and_key() {
        let key = encode(&[9; 32]);
        let data = serde_json::json!({ "v": 1, "n": "Studio", "a": ["192.168.1.9", "100.64.0.9"], "p": 47400,
            "k": key, "c": "WXYZ2345ABCDEFGH", "x": 1000 });
        let target = parse_input(&link(&data), "", 10).unwrap();
        assert_eq!(target.addresses, vec!["192.168.1.9", "100.64.0.9"]);
        assert_eq!(target.port, 47400);
        assert_eq!(target.code, "WXYZ2345ABCDEFGH");
        assert_eq!(target.key.as_ref(), Some(&key));
        assert!(parse_input(&link(&data), "", 1000).is_err());
        assert!(parse_input(&format!("{DESKTOP_LINK_PREFIX}!!"), "", 10).is_err());
        assert!(parse_input("moodcode://pair#abc", "", 10).is_err());
        for bad in ["evil/path", "host:80", "a b", "[::1]", "x@y", ""] {
            let data = serde_json::json!({ "v": 1, "n": "Studio", "a": ["192.168.1.9", bad], "p": 47400,
                "k": key, "c": "WXYZ2345ABCDEFGH", "x": 1000 });
            assert!(parse_input(&link(&data), "", 10).is_err(), "{bad}");
        }
        assert_eq!(
            clean_addresses(&["Studio.local".into(), "fe80::1".into()]).unwrap(),
            vec!["studio.local", "fe80::1"]
        );
        assert!(clean_addresses(&vec!["10.0.0.1".to_owned(); MAX_ADDRESSES + 1]).is_err());
    }
}
