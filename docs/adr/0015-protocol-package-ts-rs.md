# 0015. One protocol package, Rust types first, TypeScript generated with ts-rs

- Date: 2026-12-07
- Status: Accepted

## Context

A phone app (`apps/native`, then `apps/mobile`) will drive the desktop app's threads over a WebSocket (ADR 0016). The desktop server is
Rust; the phone, the desktop web view (which carries out the commands) and a Node test client are TypeScript. Every
message must mean the same thing on every side, and the desktop must refuse a phone too old or too new for it.

## Decision

- `packages/protocol/` is both the Rust crate `mood-protocol` and the TypeScript package `@mood-code/protocol`. The
  Rust types are the source of truth: envelope, commands and their results, events, the trimmed views the phone sees,
  error codes, version constants and capability strings.
- TypeScript is generated with ts-rs behind the crate's `ts` feature (the app binary never builds it). The generated
  files in `ts/generated/` are committed; `pnpm --filter @mood-code/protocol gen` rewrites them and a check fails when
  they differ.
- The package exports TypeScript source with no build step; Vite and Metro compile workspace TypeScript themselves.
  `@mood-code/protocol/client` holds the handshake, cipher, framing and request correlation, written once for the
  phone, the web app and the test client.
- The MCR1 handshake and frame cipher live in the crate's `crypto` feature with test vectors in
  `test-vectors/mcr1.json`; the TypeScript client is tested against the same vectors.
- Versions: every frame carries `protocolVersion`. The desktop accepts `MIN_PROTOCOL_VERSION..=PROTOCOL_VERSION`.
  Inside a version, changes are only new optional fields and new capability strings; clients ignore unknown events.
  Anything else is a new version.

## Why

- ts-rs is stable and follows the serde attributes the repo already uses (`tag`, `rename_all_fields`, `flatten`,
  `default`). specta 2 is still a release candidate and its value is typed Tauri command bindings, which this
  protocol is not (the desktop's `ipc.ts` stays hand-written).
- Committed output means the phone and web apps build without a Rust toolchain, and a review shows every wire change.
- One crypto implementation per language, pinned by shared vectors, proves the two sides agree before any socket
  exists.

## Cost

- A Rust change to a wire type needs `gen` and a commit of the output; forgetting it fails the check.
- A second `Cargo.lock` (the crate builds on its own for its tests and the generator).
