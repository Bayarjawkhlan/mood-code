use std::sync::Mutex;

use mood_protocol::handshake::{
    PAIR_SECRET_BYTES, PairSecret, TOKEN_ID_BYTES, TokenId, encode, random_bytes,
};
use qrcode::render::svg;
use qrcode::{EcLevel, QrCode};
use serde::Serialize;
use sha2::{Digest, Sha256};
use tokio::sync::oneshot;

use crate::error::{AppError, AppResult};

pub const TOKEN_LIFETIME_MS: u64 = 5 * 60 * 1000;
pub const APPROVAL_TIMEOUT_SECS: u64 = 60;
const LINK_PREFIX: &str = "moodcode://pair#";
const FINGERPRINT_CHARS: usize = 8;
const BASE32: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

struct Token {
    id: TokenId,
    secret: PairSecret,
    expires_at: u64,
}

struct Ask {
    request_id: String,
    device_name: String,
    platform: String,
    fingerprint: String,
    answer: oneshot::Sender<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairRequest {
    pub request_id: String,
    pub device_name: String,
    pub platform: String,
    pub fingerprint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Paired {
    pub device_id: String,
    pub name: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairingStatus {
    pub expires_at: Option<u64>,
    pub request: Option<PairRequest>,
    pub paired: Option<Paired>,
}

#[derive(Default)]
struct State {
    token: Option<Token>,
    expires_at: Option<u64>,
    ask: Option<Ask>,
    paired: Option<Paired>,
}

#[derive(Default)]
pub struct Pairing(Mutex<State>);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairLinkData {
    pub v: u16,
    pub n: String,
    pub a: Vec<String>,
    pub p: u16,
    pub k: String,
    pub t: String,
    pub s: String,
    pub x: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairStart {
    pub link: String,
    pub svg: String,
    pub expires_at: u64,
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn fingerprint(public_key: &[u8]) -> String {
    let digest = Sha256::digest(public_key);
    let mut out = String::with_capacity(FINGERPRINT_CHARS);
    let mut buffer: u32 = 0;
    let mut bits = 0;
    for byte in digest.iter() {
        buffer = (buffer << 8) | u32::from(*byte);
        bits += 8;
        while bits >= 5 && out.len() < FINGERPRINT_CHARS {
            bits -= 5;
            out.push(BASE32[((buffer >> bits) & 31) as usize] as char);
        }
        if out.len() == FINGERPRINT_CHARS {
            break;
        }
    }
    out
}

pub fn link(data: &PairLinkData) -> AppResult<String> {
    Ok(format!(
        "{LINK_PREFIX}{}",
        encode(&serde_json::to_vec(data)?)
    ))
}

pub fn qr_svg(link: &str) -> AppResult<String> {
    let code = QrCode::with_error_correction_level(link.as_bytes(), EcLevel::M)
        .map_err(|error| AppError::msg(format!("Could not draw the QR code: {error}")))?;
    Ok(code
        .render::<svg::Color>()
        .min_dimensions(240, 240)
        .dark_color(svg::Color("#000000"))
        .light_color(svg::Color("#ffffff"))
        .build())
}

impl Pairing {
    fn state(&self) -> AppResult<std::sync::MutexGuard<'_, State>> {
        self.0
            .lock()
            .map_err(|_| AppError::msg("Pairing is unavailable."))
    }

    // One token at a time: a new one replaces the last and refuses any phone still waiting on it.
    pub fn issue(&self, now: u64) -> AppResult<(TokenId, PairSecret, u64)> {
        let id =
            random_bytes::<TOKEN_ID_BYTES>().map_err(|error| AppError::msg(error.to_string()))?;
        let secret = random_bytes::<PAIR_SECRET_BYTES>()
            .map_err(|error| AppError::msg(error.to_string()))?;
        let expires_at = now + TOKEN_LIFETIME_MS;
        let mut state = self.state()?;
        if let Some(ask) = state.ask.take() {
            let _ = ask.answer.send(false);
        }
        state.token = Some(Token {
            id: *id,
            secret: secret.clone(),
            expires_at,
        });
        state.expires_at = Some(expires_at);
        state.paired = None;
        Ok((*id, secret, expires_at))
    }

    pub fn cancel(&self) {
        if let Ok(mut state) = self.0.lock() {
            if let Some(ask) = state.ask.take() {
                let _ = ask.answer.send(false);
            }
            *state = State::default();
        }
    }

    // Burns the token on first use, whether or not it was still valid.
    pub fn redeem(&self, token_id: &TokenId, now: u64) -> Option<PairSecret> {
        let mut state = self.0.lock().ok()?;
        let matches = state
            .token
            .as_ref()
            .is_some_and(|token| constant_time_eq(&token.id, token_id));
        if !matches {
            return None;
        }
        let token = state.token.take()?;
        state.expires_at = None;
        (now < token.expires_at).then_some(token.secret)
    }

    pub fn ask(
        &self,
        request_id: String,
        device_name: String,
        platform: String,
        fingerprint: String,
    ) -> Option<oneshot::Receiver<bool>> {
        let (answer, receiver) = oneshot::channel();
        let mut state = self.0.lock().ok()?;
        if let Some(previous) = state.ask.take() {
            let _ = previous.answer.send(false);
        }
        state.ask = Some(Ask {
            request_id,
            device_name,
            platform,
            fingerprint,
            answer,
        });
        Some(receiver)
    }

    pub fn answer(&self, request_id: &str, allow: bool) -> bool {
        let Ok(mut state) = self.0.lock() else {
            return false;
        };
        if state
            .ask
            .as_ref()
            .is_none_or(|ask| ask.request_id != request_id)
        {
            return false;
        }
        state
            .ask
            .take()
            .is_some_and(|ask| ask.answer.send(allow).is_ok())
    }

    pub fn forget_ask(&self, request_id: &str) {
        if let Ok(mut state) = self.0.lock()
            && state
                .ask
                .as_ref()
                .is_some_and(|ask| ask.request_id == request_id)
        {
            state.ask = None;
        }
    }

    pub fn paired(&self, device_id: String, name: String) {
        if let Ok(mut state) = self.0.lock() {
            state.paired = Some(Paired { device_id, name });
        }
    }

    pub fn status(&self, now: u64) -> PairingStatus {
        let Ok(state) = self.0.lock() else {
            return PairingStatus::default();
        };
        PairingStatus {
            expires_at: state.expires_at.filter(|expires_at| *expires_at > now),
            request: state.ask.as_ref().map(|ask| PairRequest {
                request_id: ask.request_id.clone(),
                device_name: ask.device_name.clone(),
                platform: ask.platform.clone(),
                fingerprint: ask.fingerprint.clone(),
            }),
            paired: state.paired.clone(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_token_is_single_use() {
        let pairing = Pairing::default();
        let (id, secret, expires_at) = pairing.issue(1_000).unwrap();
        assert_eq!(expires_at, 1_000 + TOKEN_LIFETIME_MS);
        assert_eq!(pairing.status(1_000).expires_at, Some(expires_at));
        let redeemed = pairing.redeem(&id, 2_000).unwrap();
        assert_eq!(*redeemed, *secret);
        assert!(pairing.redeem(&id, 2_000).is_none());
        assert_eq!(pairing.status(2_000).expires_at, None);
    }

    #[test]
    fn an_expired_token_is_refused_and_burned() {
        let pairing = Pairing::default();
        let (id, _, expires_at) = pairing.issue(0).unwrap();
        assert!(pairing.redeem(&id, expires_at).is_none());
        assert!(pairing.redeem(&id, 1).is_none());
    }

    #[test]
    fn an_unknown_token_leaves_the_real_one_alone() {
        let pairing = Pairing::default();
        let (id, _, _) = pairing.issue(0).unwrap();
        assert!(pairing.redeem(&[0; TOKEN_ID_BYTES], 1).is_none());
        assert!(pairing.redeem(&id, 1).is_some());
    }

    #[test]
    fn cancel_and_reissue_drop_the_old_token() {
        let pairing = Pairing::default();
        let (first, _, _) = pairing.issue(0).unwrap();
        let (second, _, _) = pairing.issue(0).unwrap();
        assert!(pairing.redeem(&first, 1).is_none());
        pairing.cancel();
        assert!(pairing.redeem(&second, 1).is_none());
    }

    #[test]
    fn an_answer_reaches_the_waiting_phone_once() {
        let pairing = Pairing::default();
        let mut waiting = pairing
            .ask(
                "r1".into(),
                "Pixel".into(),
                "android".into(),
                "ABCDEFGH".into(),
            )
            .unwrap();
        let request = pairing.status(0).request.unwrap();
        assert_eq!(request.device_name, "Pixel");
        assert!(!pairing.answer("other", true));
        assert!(pairing.answer("r1", true));
        assert!(!pairing.answer("r1", false));
        assert_eq!(waiting.try_recv(), Ok(true));
        assert!(pairing.status(0).request.is_none());
    }

    #[test]
    fn cancel_denies_a_waiting_phone() {
        let pairing = Pairing::default();
        let mut waiting = pairing
            .ask("r1".into(), "Pixel".into(), "android".into(), "X".into())
            .unwrap();
        pairing.cancel();
        assert_eq!(waiting.try_recv(), Ok(false));
    }

    #[test]
    fn the_fingerprint_is_eight_base32_characters_of_sha256() {
        // RFC 4648 base32, as Python's base64.b32encode and keyFingerprint in apps/native compute it.
        assert_eq!(fingerprint(&[0; 32]), "MZUHVLPY");
        let counting: Vec<u8> = (0..32).collect();
        assert_eq!(fingerprint(&counting), "MMG42KLG");
    }

    #[test]
    fn the_link_carries_the_data_in_the_fragment() {
        let data = PairLinkData {
            v: 1,
            n: "Mac".into(),
            a: vec!["192.168.1.2".into()],
            p: 47321,
            k: "key".into(),
            t: "tok".into(),
            s: "sec".into(),
            x: 9,
        };
        let link = link(&data).unwrap();
        assert!(link.starts_with(LINK_PREFIX));
        let decoded = mood_protocol::handshake::encode(&serde_json::to_vec(&data).unwrap());
        assert_eq!(&link[LINK_PREFIX.len()..], decoded);
        assert!(qr_svg(&link).unwrap().starts_with("<?xml"));
    }
}
