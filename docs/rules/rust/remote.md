# Phone remote

Paired phones drive the desktop over a WebSocket server in `src-tauri/src/remote/`. Every frame after the MCR1
handshake is encrypted; the protocol, its types and the handshake live in `packages/protocol`. Spec:
[0021](../../specs/_root/0021-phone-remote.md). Decisions: [ADR 0015](../../adr/0015-protocol-package-ts-rs.md),
[ADR 0016](../../adr/0016-direct-encrypted-phone-connection.md). The server must follow the checklist in
[packages/protocol/README.md](../../../packages/protocol/README.md#what-the-desktop-server-must-do).

## Layout (`src-tauri/src/remote/`)

| File           | Owns                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------- |
| `mod.rs`       | `Remote` (managed state), the `remote_*` commands, starting and stopping the server             |
| `config.rs`    | `remote.json`: on/off, port, listen mode, custom addresses, paired devices                      |
| `keys.rs`      | The desktop's static key: the keychain, or a 0600 file when `MOOD_CODE_DATA_DIR` is set         |
| `net.rs`       | LAN and Tailscale addresses, and which kind a peer address is                                   |
| `pairing.rs`   | Single-use tokens, the pairing link and QR, the Allow question, fingerprints                    |
| `server.rs`    | Accept loop, pre-auth limits, the handshake, `hello`, the reader and writer task per connection |
| `hub.rs`       | Live connections: one per device, their queues, watched threads and subscribed terminals        |
| `bridge.rs`    | Commands to the web view and replies back, publishing events to phones                          |
| `terminals.rs` | Mirroring pty output to subscribed phones, with a 64 KiB scrollback                             |
| `files.rs`     | `fileList` and `fileRead` inside a project root                                                 |

The web view side is `src/features/remote/`: `utils.ts` (the dispatcher, projections, the publisher, `watchRemote()`
mounted in `__root.tsx`) and `components/` (Settings → Devices).

## Flow

1. A connection is unauthenticated until its first encrypted frame is a `hello` from the device the handshake named.
   Until then it gets no events, saves nothing and counts against the 8 pre-auth sockets and the 10 s deadline.
2. `bridge.rs` answers `hello`, `ping`, `watchThread`, `unwatchThread`, `terminalInput` and `terminalResize` itself.
   Every other command goes to the web view over the bridge channel and comes back through `remote_reply`.
3. The page attaches with `remote_attach` (a channel Rust calls into). Without one, commands get `desktopNotReady`; a
   page reload detaches it in `on_page_load`.
4. While a phone is connected, the web view diffs its stores every 150 ms and sends events with `remote_publish`.
   Rust sends transcript events only to phones watching that thread.

## Rules

- A command from a phone calls the same function the desktop UI calls (`submitPrompt`, `answerApproval`, the
  terminal feature's tabs). No command changes a thread's access level or model.
- The device record is checked again before every command, so a revoked phone loses access on its next request.
  Revoking sends the encrypted `deviceRevoked` event, then closes with 4403.
- Never log keys, pairing secrets, tokens, links or decrypted payloads, and never put them in an error.
- A file path from a phone is resolved lexically, then canonicalized, and must stay inside the project root; symlinks
  out of it are refused with `forbiddenPath`.
- Limits live as constants beside the code that enforces them (`server.rs`, `hub.rs`, `files.rs`); keep the spec's
  numbers when you change one.

## Checking without a phone

`packages/protocol/bin/mood-remote.ts` pairs from a link and runs every command. Run the app on its own data dir and
dev port, turn the server on in Settings → Devices, then:

```sh
MOOD_CODE_DATA_DIR=/tmp/mood-remote CARGO_TARGET_DIR=/tmp/mood-target pnpm tauri dev \
  --config '{"build":{"devUrl":"http://localhost:1453","beforeDevCommand":"pnpm dev --port 1453"}}'
node packages/protocol/bin/mood-remote.ts pair '<link from Copy link>' --address 127.0.0.1
node packages/protocol/bin/mood-remote.ts threads
```

Each run is a new connection for the same device and replaces the previous one (4409), so watch from a second paired
key (`--key`). A source address gets 20 handshakes a minute.
