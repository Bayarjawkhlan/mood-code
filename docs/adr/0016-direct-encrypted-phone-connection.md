# 0016. Phones connect straight to the desktop over an encrypted WebSocket, paired by QR

- Date: 2026-12-07
- Status: Accepted (the handshake needs an outside review before a public release)

## Context

The owner wants to drive Mood Code's threads from a phone: no account, pairing by QR, working off the home Wi-Fi too,
no database, real time. A paired phone can prompt agents that may run with Full access, so connecting amounts to code
execution on the Mac.

## Decision

- **Direct connection.** The desktop runs a WebSocket server (`tokio-tungstenite`), off by default, on port 47321
  (changeable), on all networks or the Tailscale address only. There is no relay and no account. Off the home Wi-Fi
  the phone reaches the desktop through Tailscale (recommended, detected by its `100.64.0.0/10` address) or a custom
  address the user enters (a port forward or another VPN, shown with a warning).
- **Encryption: MCR1**, a handshake of standard primitives: X25519 Diffie-Hellman between static and per-connection
  keys, SHA-512 key derivation, and XSalsa20-Poly1305 secretbox frames with per-direction counter nonces that are
  never sent. Decrypting `hs2` proves the desktop holds the key from the QR; decrypting the phone's first frame proves
  the phone holds its registered key. There is no plaintext mode. Rust: `x25519-dalek`, `crypto_secretbox`, `sha2`;
  phone: `tweetnacl`.
- **Pairing.** The QR holds a `moodcode://pair#…` link with the desktop's public key, addresses, port and a
  single-use token that expires in 5 minutes, all in the URL fragment. The desktop asks Allow or Deny before a pairing
  completes. The phone's credential is its own key pair; there is no bearer token to steal. Revoking a device closes
  its connections (code 4403); resetting the pairing key unpairs every device.
- **Storage.** Paired devices and the server settings live in `<data dir>/remote.json`, written only by Rust; the
  desktop's private key is in the macOS keychain. Not `state.json`: the web view rewrites that file whole and would
  erase a key Rust added.
- **Thread logic stays in the web view.** Rust forwards each command over a Tauri channel to a dispatcher in
  `features/remote`, which calls the same functions as the UI (`submitPrompt`, `stopTurn`, `answerApproval`, …) and
  publishes trimmed views of changed threads every 150 ms while a phone is connected. Without an attached dispatcher
  Rust answers `desktopNotReady`.
- v1 cannot change a thread's access level or model and cannot attach images, so a phone can never raise a thread's
  permissions (it can now, [ADR 0031](0031-a-paired-phone-has-the-desktops-powers.md)).

## Why

- A relay or an account would need a server the owner runs and pays for, and would see metadata. Tailscale already
  solves reachability for developers and needs nothing from the app.
- Standard primitives in libraries both sides already trust, with forward secrecy from the per-connection keys.
  Noise IK (the `snow` crate) is the fallback if the outside review finds a problem.
- Keeping the thread logic in one place (the web view) means a phone prompt behaves exactly like a typed one,
  including queueing, approvals and usage-limit stops.

## Cost

- A custom handshake: it must be reviewed by someone else before release.
- A stolen, unlocked phone controls the agents until it is revoked on the desktop.
- Port forwarding exposes the port to internet scans; encryption protects the content, not the availability.
- The desktop window must stay alive (it does, hidden in the tray) for commands to run.

## Review (2026-12-07)

A security review of the handshake led to these changes in `packages/protocol`, before anything shipped:

- `k2` also mixes in the static-static term `DH(D,C)`, so hs2 depends on both long-term keys directly. Wire change.
- `OpenedHs1::accept` takes an `Acceptance`: in connect mode the stored key for the payload's device id, compared
  inside; an unknown id and a wrong key give the same error.
- A `deviceRevoked` event tells a phone, encrypted, that it was revoked before the desktop closes with 4403. Close
  codes and `hsError` are plaintext and advisory: a phone never forgets a desktop or downgrades because of them.
- The TypeScript client rejects non-canonical base64url, checks key, token, secret and random-source lengths,
  validates the shape of every decrypted envelope and closes the connection when a frame fails or a listener throws.
- Both sides wipe intermediate key material; `sha2` zeroizes its state.
- Tests in both languages and the shared vectors cover the 14 X25519 small-order points in every handshake slot.
- The package README lists what the desktop server must do around the handshake.
