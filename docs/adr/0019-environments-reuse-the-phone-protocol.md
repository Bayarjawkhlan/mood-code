# 0019. Remote environments are Mood Code apps reached over the phone protocol

- Date: 2026-12-08
- Status: Accepted

## Context

The owner wants threads to run on other machines ("environments", like T3 Code's), and a paired phone to reach every
environment through the main Mac (spec `_root/0033`). The grilling session (Q24) chose a windowless `mood-code
server` on the remote machine. But thread logic lives in the desktop's web view, not in Rust (ADR 0016): queueing,
approvals, usage-limit stops and the provider adapters' front half all run in TypeScript. A windowless server would
first need that logic moved to Rust or run in an embedded JavaScript runtime.

## Decision

- A remote environment is a machine running the normal Mood Code app with its remote server on (ADR 0016). The main
  desktop connects to it as a client over the same MCR1 WebSocket and pairing a phone uses, extended with what a
  desktop needs (full thread views, file writes, the project list).
- **Remote link**: the remote app's Settings → Devices shows a pairing link and code; the main desktop pastes it.
  **SSH**: the main desktop opens an SSH tunnel to the remote app's port (the server then listens on localhost only)
  and can start the app there (`open -a` on macOS, `xvfb-run` on Linux).
- The phone talks only to the main desktop, which relays its commands to the environment that owns the thread.
- A truly windowless server is a later decision, once thread logic moves to Rust.

## Why

- One protocol, one pairing model and one security review instead of two.
- A phone prompt, a desktop prompt and a remote prompt all run through the same thread code, so they behave the same.
- Shipping environments does not wait for a rewrite of the thread engine.

## Cost

- A Linux box needs a display stack (`webkit2gtk`, `xvfb`) to run the app; a bare server cannot host an environment yet.
- The remote machine runs a full app with its memory cost.
- The protocol grows desktop-only messages that phones ignore.

## Security review 2026-12-08

- The desktop pairing code is 16 characters (80 bits), shown as `ABCD-EFGH-JKLM-NPQR`. The hs1 token id is an unsalted
  hash of the code, so anyone who sees hs1 can test guesses offline; 40 bits was too few for that. The Allow dialog
  for a desktop now says that pairing gives it terminals and files on this computer.
- `is_desktop_only` is an exhaustive match for commands and events, and a test checks every fixture against the list.
- Removing an environment sends `desktopUnpair` so the remote forgets this computer's device record; when the remote
  is offline, the toast asks the user to revoke this computer there.
- Remote file writes go through the folder's descriptor (`openat`, `renameat`), so swapping a folder above it for a
  symlink cannot move the write out of the project. The folder browser refuses dot folders, and home itself cannot
  be added as a project.
- Link addresses and the SSH target from the web view are validated again in Rust. Adding over SSH turns the remote
  server on (This computer only) only when it is off and tells the user; a reconnect never changes it. `pgrep` only
  looks at the user's own processes, the tunnel's stderr is drained, `MOOD_CODE_SSH` works in debug builds only, and
  the client key is cloned instead of copied out as bytes.
- Open decision for the owner: replacing code pairing with a PAKE (SPAKE2 or CPace), which would remove the offline
  guessing attack instead of making it expensive.
