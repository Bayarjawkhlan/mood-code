# @mood-code/protocol

The phone ↔ desktop protocol, defined once in Rust and shared with TypeScript.

- **Rust crate `mood-protocol`** (`src/`): the v1 envelope, commands, results, events and views. Feature `ts` adds
  ts-rs bindings; feature `crypto` adds the MCR1 handshake (`handshake.rs`) and the counter-nonce cipher
  (`cipher.rs`), pure functions over bytes with no sockets.
- **TypeScript package `@mood-code/protocol`** (`ts/`): `.` exports the generated types plus the version constants,
  capability strings and `ResultFor<T>`. `./client` exports the same handshake and cipher on tweetnacl, the WebSocket
  handshake driver, and a client with typed `request()` and event subscriptions. Source TypeScript, no build step.

## Regenerating the TypeScript types

```sh
pnpm --filter @mood-code/protocol gen
git diff --exit-code packages/protocol/ts/generated
```

`gen` runs `cargo test --features ts export_bindings`, which writes one file per type to `ts/generated/`, then writes
`ts/generated/index.ts` and `ts/generated/fixtures.ts`. Commit everything in `ts/generated/`.

## Fixtures

`fixtures/*.json` hold an example of every command, result, event, envelope and handshake frame. The Rust tests
round-trip each one (parse, serialize, compare). `gen` copies them into `ts/generated/fixtures.ts` with `satisfies`,
so `tsc` fails when they drift from the generated types, and a node test checks that file still matches the JSON.

## Test vectors

`cargo test --features crypto` runs `write_vectors`, which writes `test-vectors/mcr1.json` from fixed keys: hs1, hs2,
k1, k2, both transport keys and sealed frames for a connect and a pair handshake. The file is deterministic and
committed. `pnpm --filter @mood-code/protocol test` checks the TypeScript client against it byte for byte, in both
roles, then runs a full handshake and encrypted requests against an in-memory fake desktop.

## Checks

```sh
cd packages/protocol
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --all-features
pnpm --filter @mood-code/protocol test
pnpm --filter @mood-code/protocol check-types
```
