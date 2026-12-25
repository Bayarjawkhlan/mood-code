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
k1, k2, both transport keys and sealed frames for a connect and a pair handshake, the 14 X25519 small-order points
every handshake slot must refuse, and base64url strings Rust accepts and rejects. The file is deterministic and
committed. `pnpm --filter @mood-code/protocol test` checks the TypeScript client against it byte for byte, in both
roles, then runs a full handshake and encrypted requests against an in-memory fake desktop.

## Key schedule

With `d`, `D` the desktop's ephemeral and static keys and `c`, `C` the device's:

- `k1 = KDF("mcr1/k1", DH(c,D) [‖ psk])` seals the hs1 payload.
- `k2 = KDF("mcr1/k2", DH(d,c) ‖ DH(D,c) ‖ DH(d,C) ‖ DH(D,C) [‖ psk] ‖ SHA-512(hs1))` seals hs2.
- The transport keys are `SHA-512("mcr1/session" ‖ k2 ‖ SHA-512(hs1 ‖ hs2))`: the first half device → desktop, the
  second desktop → device.

`KDF(label, x)` is the first 32 bytes of `SHA-512(label ‖ 0x00 ‖ x)`; `psk` is the pairing secret, in pair mode only.
Every DH output that is all zeros (a small-order point) aborts the handshake.

## Pairing link

`moodcode://pair#` followed by base64url (no padding) of the JSON `{ v, n, a, p, k, t, s, x }`: protocol version,
machine name, addresses, port, desktop public key, token id (16 bytes), pair secret (32 bytes), all base64url, and
the expiry in milliseconds. The data stays in the URL fragment so a browser never sends it anywhere.
`encodePairLink` and `decodePairLink` in `@mood-code/protocol/client` read and write it; the desktop writes the same
shape in `remote/pairing.rs`.

## Pairing a desktop by code

A desktop client pairs with a code instead of a QR: 16 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, shown as
`ABCD-EFGH-JKLM-NPQR`, single use, 5 minutes. `normalizePairCode` drops the dash and spaces and upper-cases it. The
token id is the first 16 bytes of `KDF("mcr1/code-token", code)` and the pair secret is `KDF("mcr1/code-secret", code)`;
pair mode then runs as usual. A client that has only the host sends the plaintext `{ "kind": "keyRequest" }` as its
first frame; the server answers `{ "kind": "desktopKey", k, n }` only while a desktop code is live, then closes. The
code has 80 bits because the token id in hs1 is an unsalted hash of it: anyone who sees hs1 can test guesses offline and
race the real client within the 5 minutes. Both screens still show the key fingerprints and the user compares them
before Allow. The desktop link `moodcode://desktop#` carries `{ v, n, a, p, k, c, x }` (`c` the code) and skips the key
request. Vectors are in `test-vectors/mcr1.json` under `pairCodes`.

Over SSH the client picks a random token id and pair secret and writes them to the other computer's data dir as a
grant; pair mode then runs unchanged through the forwarded port, and the server skips Allow for that token only.

A paired desktop (device kind `desktop`, capability `desktop.v1`) may send the `desktop*` commands, `fileWrite` (replace
an existing project file, at most `MAX_FILE_WRITE_BYTES`), `fileCreate`, `fileRename`, `fileTrash`, `fileTransfer` (copy
or move into a folder of the same project), `projectSearch` (find and replace in a project), `fileWatch` and `fileUnwatch`, `desktopTerminalOpen` (a shell in the home
folder), `desktopFolderList` and `desktopProjectAdd` (browse the home folder and add a project), `appUpdate` (run the
app's own updater) and `desktopUnpair` (the remote forgets this desktop's device record), and gets the `desktop*` events
and `filesChanged` (paths relative to the project, for a watched project). Their thread and project payloads are the
desktop app's own JSON (`unknown` in TypeScript): both ends must run the same app version, which the client checks at
`hello`. `ProjectView` and `ThreadSummary` carry `environmentName` when the desktop relays them from one of its
environments to a phone.

`ThreadSummary.turnSubThreads` is `{ running, started }` for what the thread's current turn started: the CLI's own
subagents today, and sub-threads the turn creates later, in the same two numbers. A desktop leaves it out when no turn
runs or the turn started nothing, and older desktops never send it, so a client treats a missing field as nothing to
show. `subThreadsRunning` stays for older phones.

A desktop that lists `newThread.v1` answers `newThreadOptions` (its provider accounts and their models, the choice a new
thread would start with, the project's branch) and takes `startThread` without a `projectId` (a thread with no
project), with a `choice` (account, model, effort; access stays the desktop's) and with `images`. A client checks the
capability before sending any of them: an older desktop refuses a `startThread` without a `projectId`.

A desktop that lists `promptImages.v1` takes `images` on `sendPrompt`, and a prompt with images and no text. An older
desktop ignores the field and sends the text alone, so a client checks the capability before offering to attach.

A desktop that lists `archive.v1` answers `listArchivedThreads` (its own archived threads, newest first; environments
keep theirs) and takes `archive` with `archived: false` or `true`. An unarchived thread comes back through the usual
`threadCreated` event.

A desktop that lists `unread.v1` takes `markUnread`: the phone marks a thread read when it opens it and unread by hand,
and the desktop's thread list follows. An older desktop answers `unknownCommand`, so a client checks the capability
first and keeps its read mark local.

A desktop that lists `serverSettings.v1` answers `getServerSettings` with the part of its settings a phone may see:
the default access level and model, its provider accounts (state, a masked email, the plan, whether it can sign in or
out) and the switches on its allow-list. `setServerSetting` changes one of them and answers with the whole view; the
desktop refuses a key or value that is not on its allow-list with `badRequest`. `accountAction` signs an account in
or out in a terminal tab on the desktop (signing in may need its browser there). Every change, from the desktop or any
phone, is broadcast as `serverSettingsChanged`.

A desktop that lists `usage.v1` answers `getUsage` (cost and processed tokens over a range, per hour for `24h` and per
day otherwise, and per provider) and `getUsageLimits` (each signed-in account's session and weekly windows).

A desktop that lists `pullRequests.v1` answers `listPullRequests` (GitHub pull requests of its projects' repositories,
its environments' included, 30 a page with a cursor, filtered by state, scope, labels, author and projects),
`getPullRequest` (body, checks, reviewers, activity and changed files with GitHub's patch per file) and
`actOnPullRequest` (merge with a method, approve, request changes, comment). It runs them with its own `gh`, so an
environment only answers `listPullRequestRepos` with its projects' repositories. Failures (`gh` missing or signed out,
GitHub turned off in its settings) come back as `invalidState` with a message the phone shows as it is. Times are
milliseconds since the epoch.

A desktop that lists `git.v1` runs git on a thread's folder (its worktree, else its project) with the same code as
its Git tab: `gitStatus` (branch, upstream, remote, ahead and behind, changed files with their line counts),
`gitDiff` (one file's unified diff against HEAD), `gitBranches`, `gitGenerateMessage` (its commit message
generator), `gitCommit` (every change or the chosen paths, then optionally push or push and open a pull request),
`gitPush` (sets the upstream when missing, never forced), `gitDiscard` (one file; an untracked file goes to the
Trash) and `gitSwitchBranch` (refused on a worktree thread). Everything but status, diff and branches is refused with
`invalidState` while an agent works in that folder.

A desktop that lists `inbox.v1` answers `getInbox` with its Inbox: the threads that need the user, are working, or
finished unread, as thread ids with a reason, grouped like the desktop's Inbox page, and the badge `count`. A client
joins the ids with its thread list. `inboxChanged` carries the whole view again whenever it changes. Marking a thread
read or unread is `markUnread`.

A desktop that lists `schedules.v1` answers `listSchedules` (name, next run, paused or not, an unseen run, the last
run), `getScheduleHistory` (a schedule's runs, newest first), `runSchedule`, `setScheduleEnabled` (pause and resume)
and `markScheduleRead`. `schedulesChanged` carries the whole list whenever a schedule or one of its runs changes. A run
is a thread like any other, read and answered with the `threads.v1` commands; its `ThreadSummary` carries
`scheduleId`, and a client keeps such threads out of its thread list. Creating and editing schedules is desktop-only.

A desktop that lists `composer.v1` gives a client what its message box has. `listComposerCommands` is the `/` menu of a
thread, or of a new thread with a project and an account. A `sendPrompt` or `startThread` whose text starts with `/`
runs when the first word is in that menu and gets `badRequest` otherwise; `/model`, `/permissions` and the like are
never in it. An entry with `inserts` puts text in the message instead: `readComposerCommand` returns it. `searchFiles`
finds files and folders for `@`, and `mention` is the text to insert. `getSuggestedPrompts` answers at once with what the
desktop shows; a guess that is still being made follows as `suggestedPromptsChanged` to watchers of the thread.
`listQueued`, `editQueued`, `removeQueued`, `moveQueued` and `sendQueuedNow` manage the queued prompts, and
`queueChanged` carries the whole queue. An older desktop refuses every text that starts with `/`.

A desktop that lists `threadChoice.v1` answers `getThreadChoice` with a thread's model, effort and access level, the
accounts it can use and `canChangeAccess` (false on a thread that only reads). `setThreadChoice` changes the model, the
access level or both. A change during a turn applies from the next one. `threadChoiceChanged` goes to watchers.

A desktop that lists `turnChanges.v1` puts `turnChanges` on a prompt whose turn is over: the turn's number and its
totals, with `files: 0` when it changed nothing. `getChanges` lists the changed files of one turn, of the whole thread, or not committed yet, and
`getChangePatch` returns one file's patch. `live` means the answer is of the folder as it is now, so it can change. No
git repository, or no snapshot of that turn, comes back as `invalidState` or `notFound`.

A desktop that lists `reviewNotes.v1` takes `sendReviewNotes`: notes on lines of a diff, sent to the thread as one prompt
in the words of the desktop's own review. The limits are in `ts/index.ts`.

A desktop that lists `threadActions.v1` takes `renameThread`, `pinThread`, `forkThread` (the whole chat, or up to the end of
a prompt's turn) and `rewindThread` (back to before a prompt, with the files or without). `ThreadSummary.actions` and a prompt's
`actions` say what is possible, so a client shows only that. A rewind returns the prompt it removed, to be edited and
sent again. `filesRestored: false` with a `filesProblem` means the chat went back and the files did not.

A desktop that lists `bots.v1` lets a client use its bots; making one and editing its soul, skills, access and triggers
stay on the desktop.

- **List.** `listBots` answers with one `BotView` per bot in the order of the desktop's rail, and `botsChanged` replaces the
  whole list. Texts such as `activity` are in the desktop's language.
- **Threads.** `ThreadSummary.bot` says which bot a thread belongs to and its role. A `chat` or a `look` is missing from
  `listThreads` and comes with `listBotThreads`; a `worker` is a thread of its project and stays in `listThreads`. All of
  them take the `threads.v1` commands by id, and `threadCreated`, `threadUpdated` and `threadRemoved` carry them too, so a
  client files a thread by its `bot`, not by the list it came from. A look and a chat nobody has written in send events only
  while the client watches them. A new chat's `title` is empty until its first prompt names it. The Inbox lists chats by
  id, so a client joins it with both lists.
- **Home.** `getBotHome` is what the bot's page shows beside its threads. The desktop then sends `botHomeChanged` once,
  within about a second of the answer going out of date; a client that still shows the page asks again. It asks again
  after `desktopStatus` says ready too, because a reloaded page forgets who asked. Asking also marks the suggestions as
  seen, as opening the page on the desktop does.
- **Faces.** A `drawn` face is drawn from `@mood-code/protocol/faces`: `FACE_DRAWINGS[character]` lists shapes in drawing
  order on a square of `FACE_SIZE`, each painted `skin`, `ink` or `paper`, and `faceColors(theme, color)` gives those three
  for a theme's terminal colours. A `picture` face has a `pictureId`; `getBotPicture` returns the image, to be kept until
  the id changes.
- **Whose work it is.** A `sendPrompt` in a bot's thread is the owner's. `handOverBotItem` works for whoever asked for the
  item, with their access, in a chat of its own; `answerBotTrigger` leaves the trigger at the access of the person who asked
  for it. A user item with a `request` came from a person or a trigger: show `request.text` instead of `text` when it is there.
- **Refusals.** `notFound` for a bot, item, suggestion or trigger that is gone. `invalidState` for `settle` on a home chat,
  `snooze` and `archive` on any chat, everything but reading and `interrupt` on a look, handing over an item that is closed
  or being worked on, turning a trigger on that waits for approval, answering one that does not, and looking around while
  another bot does or over 85% of the usage window is used.

## Plaintext signals are advisory

WebSocket close codes (4403 included) and `hsError` frames travel in plaintext, so anyone on the path can forge them.
A client shows them, retries later, and never forgets a desktop, drops its keys or falls back to an older protocol
because of one. A desktop that revokes a phone first sends the encrypted `deviceRevoked` event, then closes with
4403; only that event means the phone was revoked.

## What the desktop server must do

The crate gives pure functions; the server around them owns these rules:

- **Compare the stored key per device id.** Look up the device id from the connect payload and pass its stored key to
  `OpenedHs1::accept` as `Acceptance::Connect { stored_device }`, `None` when the id is unknown. Answer both failures
  the same way.
- **Unauthenticated until `hello`.** Before the first `hello` decrypts and checks out, the connection only accepts
  `hello`: no other command, no event subscription, no thread data.
- **A fresh ephemeral key per hs1.** Generate a new `StaticSecret` for every `accept`; never reuse or cache one.
- **Single-use pairing tokens with an expiry.** Remove a token the moment an hs1 names it, whatever happens next, and
  refuse tokens older than 5 minutes.
- **Re-check revocation on every dispatch.** A device revoked mid-connection loses access on its next command, not on
  its next connection.
- **Send revocation encrypted.** Send `deviceRevoked` on the open channel, then close with 4403.
- **Pre-auth caps and a rate limit.** Cap handshake frame size (`MAX_HANDSHAKE_FRAME_BYTES`), time out handshakes,
  limit concurrent unauthenticated connections and rate-limit handshakes per source address.
- **Never auto-downgrade.** Answer an unsupported version with `unsupportedVersion` and its range; never retry or
  accept an older protocol on the phone's behalf.
- **Never log secrets.** No keys, pairing secrets, tokens, QR links, DH outputs or decrypted payloads in logs or
  errors.

## Checks

```sh
cd packages/protocol
cargo fmt --check
cargo clippy --all-targets --all-features -- -D warnings
cargo test --all-features
pnpm --filter @mood-code/protocol test
pnpm --filter @mood-code/protocol check-types
```
