use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use sha2::{Digest, Sha512};
pub use x25519_dalek::{PublicKey, StaticSecret};
pub use zeroize::Zeroizing;

use crate::cipher::{Opener, Sealer, open_with, seal_with};
use crate::envelope::{
    AcceptPayload, ConnectPayload, DesktopKey, HandshakeFrame, HandshakeMode, Hs1, Hs2, HsError,
    KeyRequest, MAX_HANDSHAKE_FRAME_BYTES, PairPayload,
};
use crate::errors::ErrorCode;
use crate::{MIN_PROTOCOL_VERSION, PROTOCOL_VERSION};

pub const LABEL_K1: &[u8] = b"mcr1/k1";
pub const LABEL_K2: &[u8] = b"mcr1/k2";
// The wire label stays `mcr1/session`: changing it breaks every paired phone.
pub const LABEL_TRANSPORT: &[u8] = b"mcr1/session";
pub const TOKEN_ID_BYTES: usize = 16;
pub const PAIR_SECRET_BYTES: usize = 32;
pub const LABEL_CODE_TOKEN: &[u8] = b"mcr1/code-token";
pub const LABEL_CODE_SECRET: &[u8] = b"mcr1/code-secret";
pub const PAIR_CODE_CHARS: usize = 16;
// No I, O, 0 or 1, so a code read off another screen is never mistyped; 32 symbols give 80 bits, since the token id
// in hs1 lets anyone who sees it test guesses offline.
pub const PAIR_CODE_ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

pub type TokenId = [u8; TOKEN_ID_BYTES];
pub type PairSecret = Zeroizing<[u8; PAIR_SECRET_BYTES]>;

#[derive(Debug, thiserror::Error)]
pub enum HandshakeError {
    #[error("handshake frame is larger than {MAX_HANDSHAKE_FRAME_BYTES} bytes")]
    TooLarge,
    #[error("malformed handshake frame: {0}")]
    Malformed(String),
    #[error("expected a {0} frame")]
    UnexpectedFrame(&'static str),
    #[error("handshake box did not decrypt")]
    Rejected,
    #[error("handshake mode disagrees with the token, secret or acceptance given")]
    ModeMismatch,
    #[error("device is not paired with this desktop")]
    UnknownDevice,
    #[error("key exchange produced a non-contributory shared secret")]
    WeakKey,
    #[error("desktop refused the handshake ({:?}): {}", .0.code, .0.message)]
    Refused(HsError),
    #[error("no random source: {0}")]
    Random(String),
}

type Result<T> = std::result::Result<T, HandshakeError>;

pub fn random_bytes<const N: usize>() -> Result<Zeroizing<[u8; N]>> {
    let mut bytes = Zeroizing::new([0u8; N]);
    getrandom::fill(bytes.as_mut()).map_err(|error| HandshakeError::Random(error.to_string()))?;
    Ok(bytes)
}

pub fn random_secret() -> Result<StaticSecret> {
    Ok(StaticSecret::from(*random_bytes::<32>()?))
}

pub fn encode(bytes: &[u8]) -> String {
    URL_SAFE_NO_PAD.encode(bytes)
}

pub fn decode<const N: usize>(text: &str) -> Result<[u8; N]> {
    let bytes = URL_SAFE_NO_PAD
        .decode(text)
        .map_err(|error| HandshakeError::Malformed(error.to_string()))?;
    bytes.try_into().map_err(|bytes: Vec<u8>| {
        HandshakeError::Malformed(format!("expected {N} bytes, got {}", bytes.len()))
    })
}

pub fn decode_vec(text: &str) -> Result<Vec<u8>> {
    URL_SAFE_NO_PAD
        .decode(text)
        .map_err(|error| HandshakeError::Malformed(error.to_string()))
}

pub(crate) fn sha512(parts: &[&[u8]]) -> [u8; 64] {
    let mut hasher = Sha512::new();
    for part in parts {
        hasher.update(part);
    }
    hasher.finalize().into()
}

fn sha512_secret(parts: &[&[u8]]) -> Zeroizing<[u8; 64]> {
    let mut hasher = Sha512::new();
    for part in parts {
        hasher.update(part);
    }
    let mut digest = Zeroizing::new([0u8; 64]);
    hasher.finalize_into((&mut *digest).into());
    digest
}

pub(crate) fn kdf(label: &[u8], inputs: &[&[u8]]) -> Zeroizing<[u8; 32]> {
    let mut parts = Vec::with_capacity(inputs.len() + 2);
    parts.extend_from_slice(&[label, &[0u8][..]]);
    parts.extend_from_slice(inputs);
    let digest = sha512_secret(&parts);
    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(&digest[..32]);
    key
}

pub(crate) fn dh(secret: &StaticSecret, public: &PublicKey) -> Result<SharedKey> {
    let shared = secret.diffie_hellman(public);
    if !shared.was_contributory() {
        return Err(HandshakeError::WeakKey);
    }
    let mut bytes = Zeroizing::new([0u8; 32]);
    bytes.copy_from_slice(shared.as_bytes());
    Ok(bytes)
}

pub(crate) type SharedKey = Zeroizing<[u8; 32]>;

pub(crate) fn derive_k1(dh_c_d: &SharedKey, psk: Option<&[u8; 32]>) -> Zeroizing<[u8; 32]> {
    match psk {
        Some(psk) => kdf(LABEL_K1, &[&dh_c_d[..], psk]),
        None => kdf(LABEL_K1, &[&dh_c_d[..]]),
    }
}

// d and D are the desktop's ephemeral and static keys, c and C the device's.
pub(crate) struct K2Inputs<'a> {
    pub dh_d_c: &'a SharedKey,
    pub dh_big_d_c: &'a SharedKey,
    pub dh_d_big_c: &'a SharedKey,
    pub dh_big_d_big_c: &'a SharedKey,
}

pub(crate) fn derive_k2(
    inputs: K2Inputs<'_>,
    psk: Option<&[u8; 32]>,
    hs1: &[u8],
) -> Zeroizing<[u8; 32]> {
    let hs1_hash = sha512(&[hs1]);
    let mut parts: Vec<&[u8]> = vec![
        &inputs.dh_d_c[..],
        &inputs.dh_big_d_c[..],
        &inputs.dh_d_big_c[..],
        &inputs.dh_big_d_big_c[..],
    ];
    if let Some(psk) = psk {
        parts.push(psk);
    }
    parts.push(&hs1_hash);
    kdf(LABEL_K2, &parts)
}

pub struct TransportKeys {
    device_to_desktop: Zeroizing<[u8; 32]>,
    desktop_to_device: Zeroizing<[u8; 32]>,
}

impl TransportKeys {
    fn derive(k2: &[u8; 32], hs1: &[u8], hs2: &[u8]) -> Self {
        let transcript = sha512(&[hs1, hs2]);
        let digest = sha512_secret(&[LABEL_TRANSPORT, k2, &transcript]);
        let mut device_to_desktop = Zeroizing::new([0u8; 32]);
        let mut desktop_to_device = Zeroizing::new([0u8; 32]);
        device_to_desktop.copy_from_slice(&digest[..32]);
        desktop_to_device.copy_from_slice(&digest[32..]);
        Self {
            device_to_desktop,
            desktop_to_device,
        }
    }

    pub fn device_to_desktop(&self) -> &[u8; 32] {
        &self.device_to_desktop
    }

    pub fn desktop_to_device(&self) -> &[u8; 32] {
        &self.desktop_to_device
    }

    pub fn into_device_ciphers(self) -> (Sealer, Opener) {
        (
            Sealer::new(self.device_to_desktop),
            Opener::new(self.desktop_to_device),
        )
    }

    pub fn into_desktop_ciphers(self) -> (Sealer, Opener) {
        (
            Sealer::new(self.desktop_to_device),
            Opener::new(self.device_to_desktop),
        )
    }
}

fn check_size(raw: &[u8]) -> Result<()> {
    if raw.len() > MAX_HANDSHAKE_FRAME_BYTES {
        return Err(HandshakeError::TooLarge);
    }
    Ok(())
}

fn parse_frame(raw: &[u8]) -> Result<HandshakeFrame> {
    check_size(raw)?;
    serde_json::from_slice(raw).map_err(|error| HandshakeError::Malformed(error.to_string()))
}

fn to_json<T: serde::Serialize>(value: &T) -> Vec<u8> {
    serde_json::to_vec(value).expect("handshake types always serialize")
}

// Uppercases and drops spaces and dashes; None unless exactly PAIR_CODE_CHARS symbols of the alphabet remain.
pub fn normalize_pair_code(code: &str) -> Option<String> {
    let cleaned: String = code
        .chars()
        .filter(|char| !char.is_whitespace() && *char != '-')
        .map(|char| char.to_ascii_uppercase())
        .collect();
    let valid = cleaned.len() == PAIR_CODE_CHARS
        && cleaned
            .bytes()
            .all(|byte| PAIR_CODE_ALPHABET.contains(&byte));
    valid.then_some(cleaned)
}

pub fn random_pair_code() -> Result<String> {
    let bytes = random_bytes::<PAIR_CODE_CHARS>()?;
    Ok(bytes
        .iter()
        .map(|byte| PAIR_CODE_ALPHABET[usize::from(*byte) % PAIR_CODE_ALPHABET.len()] as char)
        .collect())
}

// The pair token and secret of a desktop pairing code, so a code typed by hand is enough to run pair mode.
pub fn code_token(code: &str) -> Result<(TokenId, PairSecret)> {
    let code = normalize_pair_code(code)
        .ok_or_else(|| HandshakeError::Malformed("not a pairing code".into()))?;
    let token = kdf(LABEL_CODE_TOKEN, &[code.as_bytes()]);
    let mut token_id = [0u8; TOKEN_ID_BYTES];
    token_id.copy_from_slice(&token[..TOKEN_ID_BYTES]);
    let secret = kdf(LABEL_CODE_SECRET, &[code.as_bytes()]);
    Ok((token_id, secret))
}

pub fn key_request_frame(protocol_version: u16) -> Vec<u8> {
    to_json(&HandshakeFrame::KeyRequest(KeyRequest { protocol_version }))
}

pub fn is_key_request(raw: &[u8]) -> bool {
    matches!(parse_frame(raw), Ok(HandshakeFrame::KeyRequest(_)))
}

pub fn desktop_key_frame(desktop: &PublicKey, machine_name: &str) -> Vec<u8> {
    to_json(&HandshakeFrame::DesktopKey(DesktopKey {
        k: encode(desktop.as_bytes()),
        n: machine_name.to_owned(),
    }))
}

pub fn parse_desktop_key(raw: &[u8]) -> Result<(PublicKey, String)> {
    match parse_frame(raw)? {
        HandshakeFrame::DesktopKey(key) => Ok((PublicKey::from(decode::<32>(&key.k)?), key.n)),
        HandshakeFrame::HsError(error) => Err(HandshakeError::Refused(error)),
        _ => Err(HandshakeError::UnexpectedFrame("desktopKey")),
    }
}

pub fn hs_error_frame(code: ErrorCode, message: impl Into<String>) -> Vec<u8> {
    to_json(&HandshakeFrame::HsError(HsError {
        code,
        message: message.into(),
        min: None,
        max: None,
    }))
}

pub fn unsupported_version_frame(requested: u16) -> Vec<u8> {
    to_json(&HandshakeFrame::HsError(HsError {
        code: ErrorCode::UnsupportedVersion,
        message: format!("protocol version {requested} is not supported"),
        min: Some(MIN_PROTOCOL_VERSION),
        max: Some(PROTOCOL_VERSION),
    }))
}

pub fn is_supported_version(version: u16) -> bool {
    (MIN_PROTOCOL_VERSION..=PROTOCOL_VERSION).contains(&version)
}

pub enum DeviceMode {
    Connect {
        device_id: String,
    },
    Pair {
        token_id: TokenId,
        pair_secret: PairSecret,
        device_name: String,
        platform: String,
    },
}

pub struct DeviceHandshake {
    device: StaticSecret,
    ephemeral: StaticSecret,
    desktop: PublicKey,
    psk: Option<PairSecret>,
    hs1: Vec<u8>,
}

pub fn device_hs1(
    desktop: &PublicKey,
    device: StaticSecret,
    ephemeral: StaticSecret,
    protocol_version: u16,
    mode: DeviceMode,
) -> Result<(Vec<u8>, DeviceHandshake)> {
    let device_pk = PublicKey::from(&device);
    build_hs1(
        desktop,
        device,
        &device_pk,
        ephemeral,
        protocol_version,
        mode,
    )
}

fn build_hs1(
    desktop: &PublicKey,
    device: StaticSecret,
    claimed_device_pk: &PublicKey,
    ephemeral: StaticSecret,
    protocol_version: u16,
    mode: DeviceMode,
) -> Result<(Vec<u8>, DeviceHandshake)> {
    let device_pk = encode(claimed_device_pk.as_bytes());
    let (handshake_mode, token_id, psk, payload) = match mode {
        DeviceMode::Connect { device_id } => (
            HandshakeMode::Connect,
            None,
            None,
            to_json(&ConnectPayload {
                device_id,
                device_pk,
            }),
        ),
        DeviceMode::Pair {
            token_id,
            pair_secret,
            device_name,
            platform,
        } => (
            HandshakeMode::Pair,
            Some(encode(&token_id)),
            Some(pair_secret),
            to_json(&PairPayload {
                device_pk,
                device_name,
                platform,
            }),
        ),
    };
    let k1 = derive_k1(&dh(&ephemeral, desktop)?, psk.as_deref());
    let sealed = seal_with(&k1, 0, &payload);
    let hs1 = to_json(&HandshakeFrame::Hs1(Hs1 {
        protocol_version,
        mode: handshake_mode,
        token_id,
        e: encode(PublicKey::from(&ephemeral).as_bytes()),
        sealed: encode(&sealed),
    }));
    check_size(&hs1)?;
    Ok((
        hs1.clone(),
        DeviceHandshake {
            device,
            ephemeral,
            desktop: *desktop,
            psk,
            hs1,
        },
    ))
}

impl DeviceHandshake {
    pub fn finish(self, hs2_raw: &[u8]) -> Result<(AcceptPayload, TransportKeys)> {
        let hs2 = match parse_frame(hs2_raw)? {
            HandshakeFrame::Hs2(hs2) => hs2,
            HandshakeFrame::HsError(error) => return Err(HandshakeError::Refused(error)),
            HandshakeFrame::Hs1(_)
            | HandshakeFrame::KeyRequest(_)
            | HandshakeFrame::DesktopKey(_) => {
                return Err(HandshakeError::UnexpectedFrame("hs2"));
            }
        };
        let desktop_ephemeral = PublicKey::from(decode::<32>(&hs2.e)?);
        let k2 = derive_k2(
            K2Inputs {
                dh_d_c: &dh(&self.ephemeral, &desktop_ephemeral)?,
                dh_big_d_c: &dh(&self.ephemeral, &self.desktop)?,
                dh_d_big_c: &dh(&self.device, &desktop_ephemeral)?,
                dh_big_d_big_c: &dh(&self.device, &self.desktop)?,
            },
            self.psk.as_deref(),
            &self.hs1,
        );
        let plaintext =
            open_with(&k2, 0, &decode_vec(&hs2.sealed)?).ok_or(HandshakeError::Rejected)?;
        let accepted: AcceptPayload = serde_json::from_slice(&plaintext)
            .map_err(|error| HandshakeError::Malformed(error.to_string()))?;
        Ok((accepted, TransportKeys::derive(&k2, &self.hs1, hs2_raw)))
    }
}

pub struct ReceivedHs1 {
    raw: Vec<u8>,
    frame: Hs1,
    device_ephemeral: PublicKey,
    token_id: Option<TokenId>,
}

impl ReceivedHs1 {
    pub fn parse(raw: &[u8]) -> Result<Self> {
        let frame = match parse_frame(raw)? {
            HandshakeFrame::Hs1(frame) => frame,
            _ => return Err(HandshakeError::UnexpectedFrame("hs1")),
        };
        let token_id = frame
            .token_id
            .as_deref()
            .map(decode::<TOKEN_ID_BYTES>)
            .transpose()?;
        if (frame.mode == HandshakeMode::Pair) != token_id.is_some() {
            return Err(HandshakeError::ModeMismatch);
        }
        let device_ephemeral = PublicKey::from(decode::<32>(&frame.e)?);
        Ok(Self {
            raw: raw.to_vec(),
            frame,
            device_ephemeral,
            token_id,
        })
    }

    pub fn protocol_version(&self) -> u16 {
        self.frame.protocol_version
    }

    pub fn mode(&self) -> HandshakeMode {
        self.frame.mode
    }

    pub fn token_id(&self) -> Option<&TokenId> {
        self.token_id.as_ref()
    }

    pub fn open(
        self,
        desktop: &StaticSecret,
        pair_secret: Option<&PairSecret>,
    ) -> Result<OpenedHs1> {
        if (self.frame.mode == HandshakeMode::Pair) != pair_secret.is_some() {
            return Err(HandshakeError::ModeMismatch);
        }
        let psk = pair_secret.cloned();
        let k1 = derive_k1(&dh(desktop, &self.device_ephemeral)?, psk.as_deref());
        let plaintext =
            open_with(&k1, 0, &decode_vec(&self.frame.sealed)?).ok_or(HandshakeError::Rejected)?;
        let malformed = |error: serde_json::Error| HandshakeError::Malformed(error.to_string());
        let payload = match self.frame.mode {
            HandshakeMode::Connect => {
                Hs1Payload::Connect(serde_json::from_slice(&plaintext).map_err(malformed)?)
            }
            HandshakeMode::Pair => {
                Hs1Payload::Pair(serde_json::from_slice(&plaintext).map_err(malformed)?)
            }
        };
        let device = PublicKey::from(decode::<32>(payload.device_pk())?);
        Ok(OpenedHs1 {
            raw: self.raw,
            device_ephemeral: self.device_ephemeral,
            device,
            payload,
            psk,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Hs1Payload {
    Connect(ConnectPayload),
    Pair(PairPayload),
}

impl Hs1Payload {
    fn device_pk(&self) -> &str {
        match self {
            Self::Connect(payload) => &payload.device_pk,
            Self::Pair(payload) => &payload.device_pk,
        }
    }
}

pub enum Acceptance<'a> {
    Pair {
        device_id: &'a str,
    },
    // `None` when no device has the payload's id: both failures give the same error.
    Connect {
        stored_device: Option<&'a PublicKey>,
    },
}

pub struct OpenedHs1 {
    raw: Vec<u8>,
    device_ephemeral: PublicKey,
    device: PublicKey,
    payload: Hs1Payload,
    psk: Option<PairSecret>,
}

impl OpenedHs1 {
    pub fn payload(&self) -> &Hs1Payload {
        &self.payload
    }

    pub fn device_public_key(&self) -> &PublicKey {
        &self.device
    }

    pub fn accept(
        self,
        desktop: &StaticSecret,
        ephemeral: StaticSecret,
        acceptance: Acceptance<'_>,
    ) -> Result<(Vec<u8>, TransportKeys)> {
        let device_id = match (&self.payload, acceptance) {
            (Hs1Payload::Pair(_), Acceptance::Pair { device_id }) => device_id.to_owned(),
            (Hs1Payload::Connect(payload), Acceptance::Connect { stored_device }) => {
                match stored_device {
                    Some(stored) if stored.as_bytes() == self.device.as_bytes() => {
                        payload.device_id.clone()
                    }
                    _ => return Err(HandshakeError::UnknownDevice),
                }
            }
            _ => return Err(HandshakeError::ModeMismatch),
        };
        let k2 = derive_k2(
            K2Inputs {
                dh_d_c: &dh(&ephemeral, &self.device_ephemeral)?,
                dh_big_d_c: &dh(desktop, &self.device_ephemeral)?,
                dh_d_big_c: &dh(&ephemeral, &self.device)?,
                dh_big_d_big_c: &dh(desktop, &self.device)?,
            },
            self.psk.as_deref(),
            &self.raw,
        );
        let sealed = seal_with(&k2, 0, &to_json(&AcceptPayload { device_id }));
        let hs2 = to_json(&HandshakeFrame::Hs2(Hs2 {
            e: encode(PublicKey::from(&ephemeral).as_bytes()),
            sealed: encode(&sealed),
        }));
        let keys = TransportKeys::derive(&k2, &self.raw, &hs2);
        Ok((hs2, keys))
    }
}

// The X25519 points of order 1, 2, 4 and 8, canonical and with the ignored top bit set.
#[cfg(test)]
pub(crate) const SMALL_ORDER_POINTS: [&str; 14] = [
    "0000000000000000000000000000000000000000000000000000000000000000",
    "0100000000000000000000000000000000000000000000000000000000000000",
    "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800",
    "5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157",
    "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
    "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
    "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
    "0000000000000000000000000000000000000000000000000000000000000080",
    "0100000000000000000000000000000000000000000000000000000000000080",
    "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b880",
    "5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f11d7",
    "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
    "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
    "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
];

#[cfg(test)]
pub(crate) fn from_hex(hex: &str) -> [u8; 32] {
    let mut out = [0u8; 32];
    for (index, byte) in out.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[index * 2..index * 2 + 2], 16).unwrap();
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::cipher::CipherError;

    fn secret(byte: u8) -> StaticSecret {
        StaticSecret::from([byte; 32])
    }

    fn pair_mode() -> DeviceMode {
        DeviceMode::Pair {
            token_id: [3; TOKEN_ID_BYTES],
            pair_secret: Zeroizing::new([4; PAIR_SECRET_BYTES]),
            device_name: "Pixel 9".into(),
            platform: "android".into(),
        }
    }

    fn stored(key: &PublicKey) -> Acceptance<'_> {
        Acceptance::Connect {
            stored_device: Some(key),
        }
    }

    fn connect_mode() -> DeviceMode {
        DeviceMode::Connect {
            device_id: "dev-1".into(),
        }
    }

    fn assert_channels_work(device: TransportKeys, desktop: TransportKeys) {
        assert_eq!(device.device_to_desktop(), desktop.device_to_desktop());
        assert_eq!(device.desktop_to_device(), desktop.desktop_to_device());
        assert_ne!(device.device_to_desktop(), device.desktop_to_device());
        let (mut device_out, mut device_in) = device.into_device_ciphers();
        let (mut desktop_out, mut desktop_in) = desktop.into_desktop_ciphers();
        for text in ["hello", "listThreads"] {
            let frame = device_out.seal(text.as_bytes()).unwrap();
            assert_eq!(desktop_in.open(&frame).unwrap(), text.as_bytes());
        }
        let frame = desktop_out.seal(b"reply").unwrap();
        assert_eq!(device_in.open(&frame).unwrap(), b"reply");
    }

    #[test]
    fn pair_round_trip() {
        let desktop = secret(1);
        let (hs1, device) = device_hs1(
            &PublicKey::from(&desktop),
            secret(2),
            secret(5),
            PROTOCOL_VERSION,
            pair_mode(),
        )
        .unwrap();

        let received = ReceivedHs1::parse(&hs1).unwrap();
        assert_eq!(received.mode(), HandshakeMode::Pair);
        assert_eq!(received.token_id(), Some(&[3; TOKEN_ID_BYTES]));
        let opened = received
            .open(&desktop, Some(&Zeroizing::new([4; PAIR_SECRET_BYTES])))
            .unwrap();
        let Hs1Payload::Pair(payload) = opened.payload() else {
            panic!("expected a pair payload")
        };
        assert_eq!(payload.device_name, "Pixel 9");
        assert_eq!(opened.device_public_key(), &PublicKey::from(&secret(2)));
        let (hs2, desktop_keys) = opened
            .accept(
                &desktop,
                secret(6),
                Acceptance::Pair {
                    device_id: "dev-new",
                },
            )
            .unwrap();

        let (accepted, device_keys) = device.finish(&hs2).unwrap();
        assert_eq!(accepted.device_id, "dev-new");
        assert_channels_work(device_keys, desktop_keys);
    }

    #[test]
    fn pairing_codes_normalize_and_derive_a_stable_token() {
        assert_eq!(
            normalize_pair_code(" abcd-efgh-jklm-npqr ").as_deref(),
            Some("ABCDEFGHJKLMNPQR")
        );
        assert_eq!(normalize_pair_code("ABCDEFGH"), None);
        assert_eq!(normalize_pair_code("ABCDEFGHJKLMNPQ"), None);
        assert_eq!(normalize_pair_code("ABCDEFGHJKLMNPQRS"), None);
        assert_eq!(normalize_pair_code("ABCDEFGHJKLMNPQ0"), None);
        assert_eq!(normalize_pair_code("ABCDEFGHJKLMNPQI"), None);
        let (token, secret) = code_token("abcd-efgh-jklm-npqr").unwrap();
        let (again, same) = code_token("ABCDEFGHJKLMNPQR").unwrap();
        assert_eq!(token, again);
        assert_eq!(*secret, *same);
        let (other, _) = code_token("ABCDEFGHJKLMNPQS").unwrap();
        assert_ne!(token, other);
        assert!(code_token("short").is_err());
        let code = random_pair_code().unwrap();
        assert_eq!(normalize_pair_code(&code), Some(code));
    }

    #[test]
    fn a_code_pairing_runs_pair_mode_with_the_derived_token() {
        let desktop = secret(1);
        let (token_id, pair_secret) = code_token("WXYZ2345ABCDEFGH").unwrap();
        let mode = DeviceMode::Pair {
            token_id,
            pair_secret,
            device_name: "Studio".into(),
            platform: "macos".into(),
        };
        let (hs1, device) = device_hs1(
            &PublicKey::from(&desktop),
            secret(2),
            secret(5),
            PROTOCOL_VERSION,
            mode,
        )
        .unwrap();
        let received = ReceivedHs1::parse(&hs1).unwrap();
        let (stored_token, stored_secret) = code_token("wxyz-2345-abcd-efgh").unwrap();
        assert_eq!(received.token_id(), Some(&stored_token));
        let (wrong_token, wrong_secret) = code_token("WXYZ2345ABCDEFGJ").unwrap();
        assert_ne!(received.token_id(), Some(&wrong_token));
        assert!(matches!(
            ReceivedHs1::parse(&hs1)
                .unwrap()
                .open(&desktop, Some(&wrong_secret)),
            Err(HandshakeError::Rejected)
        ));
        let opened = received.open(&desktop, Some(&stored_secret)).unwrap();
        let (hs2, desktop_keys) = opened
            .accept(&desktop, secret(6), Acceptance::Pair { device_id: "mac-2" })
            .unwrap();
        let (accepted, device_keys) = device.finish(&hs2).unwrap();
        assert_eq!(accepted.device_id, "mac-2");
        assert_channels_work(device_keys, desktop_keys);
    }

    #[test]
    fn the_key_request_returns_the_desktop_key_and_nothing_else() {
        let request = key_request_frame(PROTOCOL_VERSION);
        assert!(is_key_request(&request));
        assert!(!is_key_request(
            b"{\"kind\":\"hs2\",\"e\":\"\",\"box\":\"\"}"
        ));
        assert!(!is_key_request(&vec![b' '; MAX_HANDSHAKE_FRAME_BYTES + 1]));
        assert!(matches!(
            ReceivedHs1::parse(&request),
            Err(HandshakeError::UnexpectedFrame("hs1"))
        ));
        let desktop = PublicKey::from(&secret(1));
        let (key, name) = parse_desktop_key(&desktop_key_frame(&desktop, "Studio")).unwrap();
        assert_eq!(key, desktop);
        assert_eq!(name, "Studio");
        let refused = hs_error_frame(ErrorCode::NotFound, "no code");
        assert!(matches!(
            parse_desktop_key(&refused),
            Err(HandshakeError::Refused(_))
        ));
        assert!(matches!(
            parse_desktop_key(&request),
            Err(HandshakeError::UnexpectedFrame("desktopKey"))
        ));
    }

    #[test]
    fn connect_round_trip() {
        let desktop = secret(1);
        let stored_device_pk = PublicKey::from(&secret(2));
        let (hs1, device) = device_hs1(
            &PublicKey::from(&desktop),
            secret(2),
            secret(5),
            PROTOCOL_VERSION,
            connect_mode(),
        )
        .unwrap();

        let received = ReceivedHs1::parse(&hs1).unwrap();
        assert_eq!(received.mode(), HandshakeMode::Connect);
        assert_eq!(received.token_id(), None);
        let opened = received.open(&desktop, None).unwrap();
        let Hs1Payload::Connect(payload) = opened.payload() else {
            panic!("expected a connect payload")
        };
        assert_eq!(payload.device_id, "dev-1");
        assert_eq!(opened.device_public_key(), &stored_device_pk);
        let (hs2, desktop_keys) = opened
            .accept(&desktop, secret(6), stored(&stored_device_pk))
            .unwrap();

        let (accepted, device_keys) = device.finish(&hs2).unwrap();
        assert_eq!(accepted.device_id, "dev-1");
        assert_channels_work(device_keys, desktop_keys);
    }

    fn opened_connect(desktop: &StaticSecret, device: StaticSecret) -> OpenedHs1 {
        let (hs1, _) = device_hs1(
            &PublicKey::from(desktop),
            device,
            secret(5),
            PROTOCOL_VERSION,
            connect_mode(),
        )
        .unwrap();
        ReceivedHs1::parse(&hs1)
            .unwrap()
            .open(desktop, None)
            .unwrap()
    }

    #[test]
    fn unknown_device_and_wrong_key_give_the_same_error() {
        let desktop = secret(1);
        let stored_device_pk = PublicKey::from(&secret(2));
        let wrong_key = opened_connect(&desktop, secret(9))
            .accept(&desktop, secret(6), stored(&stored_device_pk))
            .err()
            .unwrap();
        let unknown = opened_connect(&desktop, secret(2))
            .accept(
                &desktop,
                secret(6),
                Acceptance::Connect {
                    stored_device: None,
                },
            )
            .err()
            .unwrap();
        assert!(matches!(wrong_key, HandshakeError::UnknownDevice));
        assert!(matches!(unknown, HandshakeError::UnknownDevice));
        assert_eq!(wrong_key.to_string(), unknown.to_string());
    }

    #[test]
    fn acceptance_must_match_the_mode() {
        let desktop = secret(1);
        let pairing_a_connect = opened_connect(&desktop, secret(2)).accept(
            &desktop,
            secret(6),
            Acceptance::Pair { device_id: "dev-9" },
        );
        assert!(matches!(
            pairing_a_connect,
            Err(HandshakeError::ModeMismatch)
        ));

        let (hs1, _) = device_hs1(
            &PublicKey::from(&desktop),
            secret(2),
            secret(5),
            PROTOCOL_VERSION,
            pair_mode(),
        )
        .unwrap();
        let opened = ReceivedHs1::parse(&hs1)
            .unwrap()
            .open(&desktop, Some(&Zeroizing::new([4; PAIR_SECRET_BYTES])))
            .unwrap();
        let device_pk = PublicKey::from(&secret(2));
        assert!(matches!(
            opened.accept(&desktop, secret(6), stored(&device_pk)),
            Err(HandshakeError::ModeMismatch)
        ));
    }

    #[test]
    fn claiming_a_stored_device_key_without_its_secret_breaks_the_keys() {
        let desktop = secret(1);
        let stored_device_pk = PublicKey::from(&secret(2));
        let (hs1, impostor) = build_hs1(
            &PublicKey::from(&desktop),
            secret(9),
            &stored_device_pk,
            secret(5),
            PROTOCOL_VERSION,
            connect_mode(),
        )
        .unwrap();
        let opened = ReceivedHs1::parse(&hs1)
            .unwrap()
            .open(&desktop, None)
            .unwrap();
        assert_eq!(opened.device_public_key(), &stored_device_pk);
        let (hs2, _) = opened
            .accept(&desktop, secret(6), stored(&stored_device_pk))
            .unwrap();
        assert!(matches!(
            impostor.finish(&hs2),
            Err(HandshakeError::Rejected)
        ));
    }

    #[test]
    fn wrong_desktop_key_cannot_open_hs1() {
        let (hs1, _) = device_hs1(
            &PublicKey::from(&secret(1)),
            secret(2),
            secret(5),
            PROTOCOL_VERSION,
            connect_mode(),
        )
        .unwrap();
        let received = ReceivedHs1::parse(&hs1).unwrap();
        assert!(matches!(
            received.open(&secret(8), None),
            Err(HandshakeError::Rejected)
        ));
    }

    #[test]
    fn wrong_pair_secret_cannot_open_hs1() {
        let desktop = secret(1);
        let (hs1, _) = device_hs1(
            &PublicKey::from(&desktop),
            secret(2),
            secret(5),
            PROTOCOL_VERSION,
            pair_mode(),
        )
        .unwrap();
        let received = ReceivedHs1::parse(&hs1).unwrap();
        let wrong = Zeroizing::new([7; PAIR_SECRET_BYTES]);
        assert!(matches!(
            received.open(&desktop, Some(&wrong)),
            Err(HandshakeError::Rejected)
        ));
    }

    #[test]
    fn changed_protocol_version_in_hs1_breaks_the_keys() {
        let desktop = secret(1);
        let (hs1, device) = device_hs1(
            &PublicKey::from(&desktop),
            secret(2),
            secret(5),
            PROTOCOL_VERSION,
            connect_mode(),
        )
        .unwrap();
        let altered = String::from_utf8(hs1).unwrap().replace(
            &format!("\"protocolVersion\":{PROTOCOL_VERSION}"),
            "\"protocolVersion\":2",
        );
        let received = ReceivedHs1::parse(altered.as_bytes()).unwrap();
        assert_eq!(received.protocol_version(), 2);
        let (hs2, _) = received
            .open(&desktop, None)
            .unwrap()
            .accept(&desktop, secret(6), stored(&PublicKey::from(&secret(2))))
            .unwrap();
        assert!(matches!(device.finish(&hs2), Err(HandshakeError::Rejected)));
    }

    #[test]
    fn tampered_transport_frames_from_a_real_handshake_are_rejected() {
        let desktop = secret(1);
        let (hs1, device) = device_hs1(
            &PublicKey::from(&desktop),
            secret(2),
            secret(5),
            PROTOCOL_VERSION,
            connect_mode(),
        )
        .unwrap();
        let opened = ReceivedHs1::parse(&hs1)
            .unwrap()
            .open(&desktop, None)
            .unwrap();
        let (hs2, desktop_keys) = opened
            .accept(&desktop, secret(6), stored(&PublicKey::from(&secret(2))))
            .unwrap();
        let (_, device_keys) = device.finish(&hs2).unwrap();
        let (mut sealer, _) = device_keys.into_device_ciphers();
        let (_, mut opener) = desktop_keys.into_desktop_ciphers();
        let mut frame = sealer.seal(b"{}").unwrap();
        frame[0] ^= 0x80;
        assert_eq!(opener.open(&frame), Err(CipherError::Rejected));
    }

    #[test]
    fn mode_and_token_must_agree() {
        let raw = br#"{"kind":"hs1","protocolVersion":1,"mode":"pair","e":"AA","box":"AA"}"#;
        assert!(matches!(
            ReceivedHs1::parse(raw),
            Err(HandshakeError::ModeMismatch)
        ));
        let desktop = secret(1);
        let (hs1, _) = device_hs1(
            &PublicKey::from(&desktop),
            secret(2),
            secret(5),
            PROTOCOL_VERSION,
            connect_mode(),
        )
        .unwrap();
        let received = ReceivedHs1::parse(&hs1).unwrap();
        let secret_for_nothing = Zeroizing::new([4; PAIR_SECRET_BYTES]);
        assert!(matches!(
            received.open(&desktop, Some(&secret_for_nothing)),
            Err(HandshakeError::ModeMismatch)
        ));
    }

    #[test]
    fn oversized_hs1_is_refused() {
        let raw = vec![b' '; MAX_HANDSHAKE_FRAME_BYTES + 1];
        assert!(matches!(
            ReceivedHs1::parse(&raw),
            Err(HandshakeError::TooLarge)
        ));
    }

    #[test]
    fn hs_error_reaches_the_device() {
        let (_, device) = device_hs1(
            &PublicKey::from(&secret(1)),
            secret(2),
            secret(5),
            PROTOCOL_VERSION,
            connect_mode(),
        )
        .unwrap();
        let Err(HandshakeError::Refused(error)) = device.finish(&unsupported_version_frame(9))
        else {
            panic!("expected a refusal");
        };
        assert_eq!(error.code, ErrorCode::UnsupportedVersion);
        assert_eq!(
            (error.min, error.max),
            (Some(MIN_PROTOCOL_VERSION), Some(PROTOCOL_VERSION))
        );
        assert!(!is_supported_version(9));
        assert!(is_supported_version(PROTOCOL_VERSION));
    }

    fn small_order_points() -> Vec<PublicKey> {
        SMALL_ORDER_POINTS
            .iter()
            .map(|hex| PublicKey::from(from_hex(hex)))
            .collect()
    }

    fn weak(result: Result<impl Sized>) -> bool {
        matches!(result, Err(HandshakeError::WeakKey))
    }

    #[test]
    fn small_order_points_are_refused_by_dh() {
        assert_eq!(SMALL_ORDER_POINTS.len(), 14);
        for point in small_order_points() {
            assert!(weak(dh(&secret(1), &point)), "{:?}", point.as_bytes());
        }
    }

    #[test]
    fn small_order_points_are_refused_in_every_handshake_slot() {
        let desktop = secret(1);
        let desktop_pk = PublicKey::from(&desktop);
        let start = |desktop_pk: &PublicKey, device_pk: &PublicKey| {
            build_hs1(
                desktop_pk,
                secret(2),
                device_pk,
                secret(5),
                PROTOCOL_VERSION,
                pair_mode(),
            )
        };
        let psk = Zeroizing::new([4; PAIR_SECRET_BYTES]);
        for point in small_order_points() {
            let encoded = encode(point.as_bytes());

            assert!(weak(start(&point, &PublicKey::from(&secret(2)))));

            let (hs1, device) = start(&desktop_pk, &PublicKey::from(&secret(2))).unwrap();
            let mut frame: Hs1 = match serde_json::from_slice(&hs1).unwrap() {
                HandshakeFrame::Hs1(frame) => frame,
                _ => unreachable!(),
            };
            frame.e = encoded.clone();
            let altered = to_json(&HandshakeFrame::Hs1(frame));
            assert!(weak(
                ReceivedHs1::parse(&altered)
                    .unwrap()
                    .open(&desktop, Some(&psk))
            ));

            let hs2 = to_json(&HandshakeFrame::Hs2(Hs2 {
                e: encoded,
                sealed: encode(&[0; 40]),
            }));
            assert!(weak(device.finish(&hs2)));

            let (hs1, _) = start(&desktop_pk, &point).unwrap();
            let opened = ReceivedHs1::parse(&hs1)
                .unwrap()
                .open(&desktop, Some(&psk))
                .unwrap();
            assert!(weak(opened.accept(
                &desktop,
                secret(6),
                Acceptance::Pair { device_id: "dev-1" }
            )));
        }
    }
}
