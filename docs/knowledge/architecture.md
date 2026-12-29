# Architecture

How the apps fit together. Each app's own architecture doc covers its inside.

| Part                 | What it is                                                | Details                                                                  |
| -------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------ |
| `apps/desktop`       | The product: threads, editor, terminal, git               | [desktop architecture](../../apps/desktop/docs/knowledge/architecture.md) |
| `apps/native`        | The phone app, a remote control for a paired desktop      | [native architecture](../../apps/native/docs/knowledge/architecture.md)   |
| `apps/web`           | The static website; it reads releases from GitHub         | [web architecture](../../apps/web/docs/knowledge/architecture.md)         |
| `packages/protocol`  | The phone ↔ desktop protocol, in Rust and TypeScript      | [README](../../packages/protocol/README.md)                              |
| `packages/viewers`   | File viewers and file kinds the desktop and the phone share | [design](../file-previews-design.md)                                     |

## The protocol package

The Rust crate in `packages/protocol/src/` defines every envelope, command, result, event and view once. ts-rs
generates the TypeScript types into `packages/protocol/ts/generated/`, which is committed. The rule for regenerating
them is in the desktop's [phone remote rules](../../apps/desktop/docs/rules/rust/remote.md).

| Who                | Uses                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------- |
| Desktop backend    | The `mood-protocol` crate, with its handshake and cipher (`crypto` feature)             |
| Desktop frontend   | `@mood-code/protocol`: the generated types and constants                                |
| Phone app          | `@mood-code/protocol`, and `@mood-code/protocol/client`: the handshake, cipher, client  |

## The phone remote, end to end

The phone connects straight to the desktop over `ws://`, on the local network or Tailscale. There is no server or
account in between; the frames are encrypted by the protocol, not by TLS
([ADR 0016](../adr/0016-direct-encrypted-phone-connection.md)).

1. The user turns the server on in the desktop's Settings → Devices (`apps/desktop/src-tauri/src/remote/`).
2. Pairing shows a QR code holding a `moodcode://pair#…` link: the desktop's addresses, port, public key and a
   single-use secret.
3. The phone scans it, makes its own key pair, tries the addresses and runs the MCR1 handshake. The desktop asks the
   user to Allow it, comparing key fingerprints.
4. The phone sends `hello`. From then on it sends commands and receives results and events.
5. A command reaches the desktop's `server.rs`; `bridge.rs` answers a few itself and passes the rest to the web view,
   where `src/features/remote/utils.ts` calls the same functions the desktop UI calls.
6. Changes flow back: the web view diffs its stores and publishes events; Rust mirrors terminal output. The phone's
   `src/connection/sync.ts` writes them into its own stores.

### A desktop as the client

A second Mac uses the same server as an environment ([ADR 0019](../adr/0019-environments-reuse-the-phone-protocol.md)).
Pair a desktop issues a 16-character code instead of a QR: the client fetches the server's key with a plaintext
`keyRequest` (answered only while a code is live), derives the pairing token from the code, and both screens show
the fingerprints to compare before Allow. The paired device has kind `desktop`, which unlocks the `desktop*` commands
and events: whole Thread and Project values, since both ends must run the same app version.

On the client, `src-tauri/src/environments/` keeps `environments.json`, the client key in the keychain and one
connection per environment with backoff. `src/features/environments/` mirrors remote projects and threads into the
workspace store under `<environment id>~<remote id>`, never persisted, and the actions in `features/threads/utils.ts`
and `features/workspace/utils.ts` route a remote thread to its environment. A remote project's `path` is
`moodenv://<environment id>/<remote project id>` (`moodenv://<environment id>` is the remote home for a terminal): the
file tree, editor and terminals read it with `parseRemotePath` and send `fileList`, `fileRead`, `fileWrite`,
`fileCreate`, `fileRename`, `fileTrash`, `fileTransfer`, `terminalOpen` or `desktopTerminalOpen` instead of calling a
local command; everything else refuses it. The shown Files root sends `fileWatch`, and the remote pushes batched
`filesChanged` events to that connection until `fileUnwatch` or disconnect. **Add project** browses the remote's home
with `desktopFolderList` and adds the folder with `desktopProjectAdd`. On a version mismatch over SSH, **Update**
makes the next session send `appUpdate` before the version check closes it; the remote runs its own updater and
restarts, and the client retries until the versions match.

Over SSH the client runs the system `ssh` (`environments/ssh.rs`; `MOOD_CODE_SSH` swaps the program in debug builds): a
shell script sent on stdin reads `listening.json` from the other app's data dir (port, key, name), starts the app if
needed, and for pairing writes a single-use grant to `ssh-grants/`. The server redeems a grant only from a loopback
peer and pairs it as a desktop without Allow, since the SSH login already proved the account. Each session then
forwards a local port to the server's with `ssh -N -L`.

A thread of this Mac's own project can also run its turns on an environment's mirror of the project (`desktopMirror`,
then rsync over the same SSH target); how the sync and its conflict rules work is in
[environments as compute](environments-compute.md).

When a phone is connected, the main desktop also publishes its environments' projects and threads with
`environmentName` set and relays the phone's commands on them to the owning environment (`features/remote/utils.ts`).
A phone terminal on a remote project gets a local id of 2^31 or above (`remote/relay.rs`) that maps to the
environment's terminal; its input, resize and close go straight from the bridge to that environment, and its output
comes back through the same mirror as a local terminal's.

The phone holds no data of its own beyond its key, the paired desktops and its settings: threads, transcripts and
files are read from the desktop. The server's rules and limits are in
[phone remote](../../apps/desktop/docs/rules/rust/remote.md); the phone's side is in
[connection](../../apps/native/docs/knowledge/connection.md).
