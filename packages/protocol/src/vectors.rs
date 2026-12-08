use serde_json::{Value, json};
use zeroize::Zeroizing;

use crate::cipher::{MAX_PLAINTEXT_BYTES, TAG_BYTES};
use crate::envelope::{MAX_FRAME_BYTES, MAX_HANDSHAKE_FRAME_BYTES, close_code};
use crate::handshake::{
    Acceptance, DeviceMode, K2Inputs, LABEL_K1, LABEL_K2, LABEL_TRANSPORT, PAIR_SECRET_BYTES,
    PublicKey, ReceivedHs1, SMALL_ORDER_POINTS, StaticSecret, TOKEN_ID_BYTES, decode, derive_k1,
    derive_k2, device_hs1, dh, encode, from_hex, sha512,
};
use crate::handshake::{
    LABEL_CODE_SECRET, LABEL_CODE_TOKEN, PAIR_CODE_ALPHABET, PAIR_CODE_CHARS, code_token,
    desktop_key_frame, key_request_frame,
};
use crate::{
    Command, CommandResult, Envelope, Event, MIN_PROTOCOL_VERSION, Outcome, PROTOCOL_VERSION,
    capability,
};

fn fixed<const N: usize>(label: &str) -> [u8; N] {
    sha512(&[b"mcr1 test vector ", label.as_bytes()])[..N]
        .try_into()
        .unwrap()
}

fn text(bytes: &[u8]) -> String {
    String::from_utf8(bytes.to_vec()).unwrap()
}

fn case(name: &str, pair: bool) -> Value {
    let desktop_secret: [u8; 32] = fixed("desktop static");
    let device_secret: [u8; 32] = fixed("device static");
    let device_ephemeral_secret: [u8; 32] = fixed(&format!("{name} device ephemeral"));
    let desktop_ephemeral_secret: [u8; 32] = fixed(&format!("{name} desktop ephemeral"));
    let token_id: [u8; TOKEN_ID_BYTES] = fixed("token id");
    let pair_secret: [u8; PAIR_SECRET_BYTES] = fixed("pair secret");
    let device_id = "dev-5c1e0d";
    let desktop = StaticSecret::from(desktop_secret);
    let desktop_pk = PublicKey::from(&desktop);

    let mode = if pair {
        DeviceMode::Pair {
            token_id,
            pair_secret: Zeroizing::new(pair_secret),
            device_name: "Pixel 9 — Café".into(),
            platform: "android".into(),
        }
    } else {
        DeviceMode::Connect {
            device_id: device_id.into(),
        }
    };
    let (hs1, device) = device_hs1(
        &desktop_pk,
        StaticSecret::from(device_secret),
        StaticSecret::from(device_ephemeral_secret),
        PROTOCOL_VERSION,
        mode,
    )
    .unwrap();
    let psk = pair.then(|| Zeroizing::new(pair_secret));
    let opened = ReceivedHs1::parse(&hs1)
        .unwrap()
        .open(&desktop, psk.as_ref())
        .unwrap();
    let device_pk = PublicKey::from(&StaticSecret::from(device_secret));
    let acceptance = if pair {
        Acceptance::Pair { device_id }
    } else {
        Acceptance::Connect {
            stored_device: Some(&device_pk),
        }
    };
    let (hs2, desktop_keys) = opened
        .accept(
            &desktop,
            StaticSecret::from(desktop_ephemeral_secret),
            acceptance,
        )
        .unwrap();
    let (accepted, device_keys) = device.finish(&hs2).unwrap();
    assert_eq!(accepted.device_id, device_id);

    let device_ephemeral = StaticSecret::from(device_ephemeral_secret);
    let desktop_ephemeral = StaticSecret::from(desktop_ephemeral_secret);
    let device_ephemeral_pk = PublicKey::from(&device_ephemeral);
    let k1 = derive_k1(&dh(&device_ephemeral, &desktop_pk).unwrap(), psk.as_deref());
    let k2 = derive_k2(
        K2Inputs {
            dh_d_c: &dh(&desktop_ephemeral, &device_ephemeral_pk).unwrap(),
            dh_big_d_c: &dh(&desktop, &device_ephemeral_pk).unwrap(),
            dh_d_big_c: &dh(&desktop_ephemeral, &device_pk).unwrap(),
            dh_big_d_big_c: &dh(&desktop, &device_pk).unwrap(),
        },
        psk.as_deref(),
        &hs1,
    );

    let to_desktop = [
        Envelope::request(
            "3b0f6c1e-8a51-4c9e-9d2a-7f1e5b6c0a91",
            Command::Hello {
                device_id: device_id.into(),
                protocol_version: PROTOCOL_VERSION,
                app_version: "0.1.0".into(),
                platform: "android".into(),
            },
        ),
        Envelope::request(
            "9e4d2c1b-0a8f-4e7d-b6c5-a4b3c2d1e0f9",
            Command::ListProjects,
        ),
    ];
    let to_device = [
        Envelope::reply(
            "3b0f6c1e-8a51-4c9e-9d2a-7f1e5b6c0a91",
            Outcome::Ok {
                result: Box::new(CommandResult::Ping {
                    server_time: 1_765_065_600_000,
                }),
            },
        ),
        Envelope::event(Event::DesktopStatus { ready: true }),
    ];
    assert_eq!(
        device_keys.device_to_desktop(),
        desktop_keys.device_to_desktop()
    );
    let device_to_desktop = encode(device_keys.device_to_desktop());
    let desktop_to_device = encode(device_keys.desktop_to_device());
    let (mut device_out, _) = device_keys.into_device_ciphers();
    let (mut desktop_out, _) = desktop_keys.into_desktop_ciphers();
    let mut frames = Vec::new();
    for (counter, envelope) in to_desktop.iter().enumerate() {
        let plaintext = serde_json::to_string(envelope).unwrap();
        let frame = device_out.seal(plaintext.as_bytes()).unwrap();
        frames.push(json!({ "direction": "deviceToDesktop", "counter": counter, "plaintext": plaintext, "frame": encode(&frame) }));
    }
    for (counter, envelope) in to_device.iter().enumerate() {
        let plaintext = serde_json::to_string(envelope).unwrap();
        let frame = desktop_out.seal(plaintext.as_bytes()).unwrap();
        frames.push(json!({ "direction": "desktopToDevice", "counter": counter, "plaintext": plaintext, "frame": encode(&frame) }));
    }

    let mut value = json!({
        "name": name,
        "mode": if pair { "pair" } else { "connect" },
        "protocolVersion": PROTOCOL_VERSION,
        "desktopSecret": encode(&desktop_secret),
        "desktopPublic": encode(desktop_pk.as_bytes()),
        "deviceSecret": encode(&device_secret),
        "devicePublic": encode(device_pk.as_bytes()),
        "deviceEphemeralSecret": encode(&device_ephemeral_secret),
        "desktopEphemeralSecret": encode(&desktop_ephemeral_secret),
        "deviceId": device_id,
        "hs1": text(&hs1),
        "hs2": text(&hs2),
        "k1": encode(&k1[..]),
        "k2": encode(&k2[..]),
        "deviceToDesktop": device_to_desktop,
        "desktopToDevice": desktop_to_device,
        "frames": frames,
    });
    if pair {
        let fields = value.as_object_mut().unwrap();
        fields.insert("tokenId".into(), json!(encode(&token_id)));
        fields.insert("pairSecret".into(), json!(encode(&pair_secret)));
        fields.insert("deviceName".into(), json!("Pixel 9 — Café"));
        fields.insert("platform".into(), json!("android"));
    }
    value
}

fn small_order_points() -> Value {
    SMALL_ORDER_POINTS
        .iter()
        .map(|hex| {
            let point = PublicKey::from(from_hex(hex));
            assert!(dh(&StaticSecret::from(fixed::<32>("desktop static")), &point).is_err());
            json!(encode(point.as_bytes()))
        })
        .collect()
}

fn pair_codes() -> Value {
    let codes = [
        "ABCDEFGHJKLMNPQR",
        "WXYZ2345ABCDEFGH",
        "abcd-efgh-jklm-npqr",
    ];
    let derived: Vec<Value> = codes
        .iter()
        .map(|code| {
            let (token, secret) = code_token(code).unwrap();
            json!({ "code": code, "tokenId": encode(&token), "pairSecret": encode(&secret[..]) })
        })
        .collect();
    let invalid = [
        "ABCDEFGH",
        "ABCDEFGHJKLMNPQ",
        "ABCDEFGHJKLMNPQRS",
        "ABCDEFGHJKLMNPQ0",
        "ABCDEFGHJKLMNPQI",
        "ABCDEFGHJKLMNPQ1",
        "ABCDEFGHJKLMNPQO",
        "",
    ];
    for code in invalid {
        assert!(code_token(code).is_err(), "{code:?}");
    }
    json!({
        "alphabet": text(PAIR_CODE_ALPHABET),
        "length": PAIR_CODE_CHARS,
        "labels": { "token": text(LABEL_CODE_TOKEN), "secret": text(LABEL_CODE_SECRET) },
        "derived": derived,
        "invalid": invalid,
        "keyRequest": text(&key_request_frame(PROTOCOL_VERSION)),
        "desktopKey": text(&desktop_key_frame(
            &PublicKey::from(&StaticSecret::from(fixed::<32>("desktop static"))),
            "Studio",
        )),
    })
}

fn base64url() -> Value {
    let valid = [
        ("", ""),
        ("AA", "00"),
        ("AAA", "0000"),
        ("AAAA", "000000"),
        ("_w", "ff"),
        ("-_8", "fbff"),
    ];
    let invalid = [
        "A", "AB", "AAB", "AAAAA", "AA==", "AAA=", "AA+/", "AA/A", "AA A", "AA\n", "AAé",
    ];
    for (text, hex) in valid {
        let bytes = crate::handshake::decode_vec(text).unwrap();
        let expected: Vec<u8> = (0..hex.len() / 2)
            .map(|index| u8::from_str_radix(&hex[index * 2..index * 2 + 2], 16).unwrap())
            .collect();
        assert_eq!(bytes, expected, "{text}");
        assert_eq!(encode(&bytes), text);
    }
    for text in invalid {
        assert!(
            crate::handshake::decode_vec(text).is_err(),
            "{text:?} decoded"
        );
    }
    assert!(decode::<1>("AB").is_err());
    json!({
        "valid": valid.iter().map(|(text, hex)| json!({ "text": text, "hex": hex })).collect::<Vec<_>>(),
        "invalid": invalid,
    })
}

#[test]
fn write_vectors() {
    let vectors = json!({
        "constants": {
            "protocolVersion": PROTOCOL_VERSION,
            "minProtocolVersion": MIN_PROTOCOL_VERSION,
            "maxHandshakeFrameBytes": MAX_HANDSHAKE_FRAME_BYTES,
            "maxFrameBytes": MAX_FRAME_BYTES,
            "maxPlaintextBytes": MAX_PLAINTEXT_BYTES,
            "tagBytes": TAG_BYTES,
            "tokenIdBytes": TOKEN_ID_BYTES,
            "pairSecretBytes": PAIR_SECRET_BYTES,
            "labels": {
                "k1": text(LABEL_K1),
                "k2": text(LABEL_K2),
                "transport": text(LABEL_TRANSPORT),
            },
            "capabilities": [capability::THREADS, capability::TERMINAL, capability::FILES],
            "closeCodes": {
                "goingAway": close_code::GOING_AWAY,
                "badFrame": close_code::BAD_FRAME,
                "revoked": close_code::REVOKED,
                "tooSlow": close_code::TOO_SLOW,
                "replaced": close_code::REPLACED,
                "unsupportedVersion": close_code::UNSUPPORTED_VERSION,
            },
        },
        "cases": [case("connect", false), case("pair", true)],
        "smallOrderPoints": small_order_points(),
        "base64url": base64url(),
        "pairCodes": pair_codes(),
    });
    let path = format!("{}/test-vectors/mcr1.json", env!("CARGO_MANIFEST_DIR"));
    std::fs::create_dir_all(format!("{}/test-vectors", env!("CARGO_MANIFEST_DIR"))).unwrap();
    std::fs::write(
        &path,
        serde_json::to_string_pretty(&vectors).unwrap() + "\n",
    )
    .unwrap();
}
