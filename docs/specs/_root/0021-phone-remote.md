# 0021. Phone remote: server, pairing, Settings → Devices and the command dispatcher

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

The desktop app can let paired phones drive its threads. Settings → Devices turns a WebSocket server on (off by
default), shows the addresses a phone can reach, pairs a phone by QR, and lists and revokes paired devices. Commands
from a phone run through the same functions as the desktop UI; changes to threads stream back to every connected
phone. Decisions: [ADR 0015](../../adr/0015-protocol-package-ts-rs.md) (protocol package),
[ADR 0016](../../adr/0016-direct-encrypted-phone-connection.md) (connection, encryption, pairing, storage). The
phone app is a later spec.

## Context

The owner's request of 2026-12-07: a mobile app that controls Mood Code with no account, QR pairing, working off the
same Wi-Fi, no database and in real time, plus a remote terminal and a code viewer. This spec covers the desktop
side and the shared protocol. Terms: **Paired device**, **Pairing** (to add to `GLOSSARY.md`).

## Acceptance criteria

- **AC-1 Protocol package**: `packages/protocol` defines protocol v1 (envelope, commands, results, events, views,
  error codes, capability strings `threads.v1`, `terminal.v1`, `files.v1`) in Rust with generated, committed
  TypeScript. Fixtures round-trip in Rust and type-check in TypeScript. The MCR1 handshake and cipher pass shared
  test vectors in both languages.
- **AC-2 Off by default**: nothing listens until the user turns on **Allow mobile connections**. The switch, port
  (default 47321, applied on blur) and **Listen on** (All networks / Tailscale only) are saved in `remote.json`. A port
  in use shows "Port in use" and keeps the switch on so another port can be picked. The server starts at launch when
  it was on.
- **AC-3 Addresses**: the section lists the private LAN addresses and the Tailscale address (labelled), refreshed
  every 30 s while listening, or "Tailscale not running" with a link to tailscale.com. **Custom addresses** (host
  names or IPs) are added to the QR, with a warning that a port forward opens the port to the internet.
- **AC-4 Pairing**: **Pair a phone** opens a dialog with a QR of a `moodcode://pair#…` link (desktop key, addresses,
  port, single-use token, expiry 5 minutes), a countdown, **Copy link**, and a new QR when it expires. When a phone
  answers, the dialog asks "<device name> wants to control Mood Code" with **Allow** and **Deny**; the phone waits up
  to 60 s. Allow saves the device and shows success; closing the dialog cancels the token.
- **AC-5 Paired devices**: each row shows name, platform, paired date, last seen, a "Connected" dot with LAN or
  Tailscale when live, and **Revoke** (with a confirm), which closes its connections with 4403. **Reset pairing
  key** (with a confirm) unpairs every device.
- **AC-6 Encryption**: every frame after the handshake is encrypted; a tampered, replayed or reordered frame closes
  the connection with 4400. A phone outside the supported versions gets `unsupportedVersion` with the range during
  the handshake. Unauthenticated connections are capped at 8, each with a 10 s deadline, and handshakes are
  rate-limited per IP.
- **AC-7 Commands**: `listProjects`, `listThreads`, `getThread`, `getTranscript` (paged by item id, at most 200 items
  or 1 MB), `watchThread`/`unwatchThread`, `sendPrompt` (sent or queued), `startThread` (with the project's new
  thread defaults, the same as the new-thread palette), `interrupt`, `answerApproval`, `getSnoozeOptions`, `snooze`,
  `settle`. Each calls the same function as the desktop UI. No command changes access level or model.
- **AC-8 Events**: while a phone is connected, the dispatcher publishes thread list changes to every phone and
  transcript changes (append, update, streaming text at most every 150 ms, reset after a rewind) to phones watching
  that thread, plus approvals requested and resolved, turn ended and desktop status. No work is done while no phone is
  connected.
- **AC-9 Terminal and files** (capabilities `terminal.v1`, `files.v1`): a phone lists, opens, types into, resizes and
  closes a project's terminals, which also appear as tabs on the desktop; it lists folders and reads text files (at
  most 1 MiB) inside a project root, never outside it, symlinks included. By design a phone can attach to any desktop
  terminal, not only the ones it opened, by typing into or resizing it.
- **AC-10 Window hidden**: everything works while the window is hidden in the tray. Without an attached dispatcher
  (the web view reloading) commands get `desktopNotReady`.
- **AC-11 Test client**: `packages/protocol/bin/mood-remote.ts` pairs from a link and runs every command, for checks
  without a phone.

## Design

The plan of record is ADR 0016 plus these files:

- `packages/protocol/` (Rust + TypeScript, ADR 0015).
- `src-tauri/src/remote/`: `mod.rs` (managed `Remote` state, `remote_*` commands), `config.rs` (`remote.json`),
  `keys.rs` (keychain), `net.rs` (addresses), `pairing.rs`, `server.rs` (accept loop, reader and writer task per
  connection, 20 s pings, close after 45 s without a pong, 32 requests in flight and 20 per second), `hub.rs` (live
  connections, outgoing queue of 256 then close 4408), `bridge.rs` (dispatch ids, 10 s timeout, publishing to
  watchers), `terminals.rs` (pty output to phones), `files.rs` (file commands inside a project root).
- `src/features/remote/`: `utils.ts` (`watchRemote()` mounted in `__root.tsx`, command handlers, pure projections and
  the transcript diff), `store.ts`, `constants.ts`, `types.ts`; Settings → Devices in
  `features/remote/components/devices-section.tsx`, `pair-phone-dialog.tsx`, `device-row.tsx`.
- The new-thread choice moves out of `routes/index.tsx` into the threads utils so the palette and `startThread` share
  it.

`remote.json`:

```
{ version: 1, enabled: false, port: 47321, listen: 'all' | 'tailscale', customAddresses: [],
  devices: [{ id, name, platform, publicKey, pairedAt, lastSeenAt }] }
```

`lastSeenAt` is written at most once a minute and on disconnect.

## Out of scope

- A relay, accounts, push notifications, UPnP.
- Changing access level or model, attaching images, from a phone.
- Event replay after a reconnect: the phone fetches state again.
