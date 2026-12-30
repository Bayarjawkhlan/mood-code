# Phone remote

Paired phones drive the desktop over a WebSocket server in `src-tauri/src/remote/`. Every frame after the MCR1
handshake is encrypted; the protocol, its types and the handshake live in `packages/protocol`. Spec:
[0021](../../../../../docs/specs/desktop/0021-phone-remote.md). Decisions: [ADR 0015](../../../../../docs/adr/0015-protocol-package-ts-rs.md),
[ADR 0016](../../../../../docs/adr/0016-direct-encrypted-phone-connection.md). The server must follow the checklist in
[packages/protocol/README.md](../../../../../packages/protocol/README.md#what-the-desktop-server-must-do).

## Layout (`src-tauri/src/remote/`)

| File           | Owns                                                                                            |
| -------------- | ----------------------------------------------------------------------------------------------- |
| `mod.rs`       | `Remote` (managed state), the `remote_*` commands, starting and stopping the server             |
| `config.rs`    | `remote.json`: on/off, port, listen mode, custom addresses, paired devices                      |
| `keys.rs`      | Static keys (this server's, and the environments client's): keychain, or 0600 files in dev      |
| `net.rs`       | LAN and Tailscale addresses (a 100.64/10 address counts only on a Tailscale interface)          |
| `pairing.rs`   | Single-use tokens, the phone QR, the desktop code and link, the Allow question, fingerprints    |
| `server.rs`    | Accept loop, pre-auth limits, the handshake, `hello`, the reader and writer task per connection |
| `hub.rs`       | Live connections: one per device, their queues, watched threads and subscribed terminals        |
| `bridge.rs`    | Commands to the web view and replies back, publishing events to phones                          |
| `terminals.rs` | Mirroring pty output to subscribed phones, with a 64 KiB scrollback                             |
| `files.rs`     | File reads, writes, create, rename, trash, copy and move inside a project root; home folders    |
| `watch.rs`     | `fileWatch`: one watcher per connection and project, batched `filesChanged` events              |
| `relay.rs`     | Local ids (2^31 and up) for a phone's terminals on an environment, and where each one runs      |
| `simulators.rs`| One watched simulator per connection: the capture loop, its inputs, and when both stop           |
| `push.rs`      | `push-tokens`: which phones get notifications, the ids they carry, and sending them to Expo      |
| `grants.rs`    | `listening.json` for a client over SSH, and redeeming its single-use grants in `ssh-grants/`    |

The web view side is `src/features/remote/`: `utils.ts` (the dispatcher, projections, the publisher, `watchRemote()`
mounted in `__root.tsx`, the first-connect toast), `desktop.ts` and `desktop-sync.ts` (the `desktop*` commands and
the diff behind the desktop-only events) and `components/` (Settings → Devices with `pair-dialog.tsx` for both
kinds, and the top-bar indicator shown while the server listens).

A paired desktop is a device of kind `desktop` (spec `_root/0033`, [ADR 0019](../../../../../docs/adr/0019-environments-reuse-the-phone-protocol.md)).
Its client side is `src-tauri/src/environments/` (`environments.json`, pairing by code, link or SSH in `ssh.rs`, one
connection per environment) and `src/features/environments/`. Listen mode `localhost` binds 127.0.0.1 only, for
clients that arrive through an SSH tunnel.

## Flow

1. A connection is unauthenticated until its first encrypted frame is a `hello` from the device the handshake named.
   Until then it gets no events, saves nothing and counts against the 8 pre-auth sockets and the 10 s deadline.
2. `bridge.rs` answers `hello`, `ping`, `watchThread`, `unwatchThread`, `terminalInput`, `terminalResize`,
   `desktopFolderList`, `appUpdate`, `watchSimulator`, `unwatchSimulator`, `sendSimulatorInput`, the push commands and `setAppActive` itself, and forwards a relayed terminal's input, resize and close to its
   environment. Every other command goes to the web view over the bridge channel and comes back through
   `remote_reply`.
3. The page attaches with `remote_attach` (a channel Rust calls into). Without one, commands get `desktopNotReady`; a
   page reload detaches it in `on_page_load`.
4. While a phone is connected, the web view diffs its stores every 150 ms and sends events with `remote_publish`.
   Rust sends transcript events only to phones watching that thread.
5. Turning the server off or changing how it listens stops the accept loop, cancels a pending Allow, and closes every
   live session: `serve()` gets the stop signal and selects on it. Stopping and **Reset pairing key** both bump the
   generation; a connection that saw another generation at hs1 is refused at `hello`.
6. When the writer task ends (a close, a send that timed out), the reader is dropped with it, so the socket closes.

## Rules

- The protocol types are written once in `packages/protocol/src/` (repo root). After changing one, run
  `pnpm --filter @mood-code/protocol gen` and commit `ts/generated/`; `pnpm gen:check` fails on a stale copy.
- A command from a phone calls the same function the desktop UI calls (`submitPrompt`, `answerApproval`, the
  terminal feature's tabs). When that function shows a toast, split it: one that returns the problem for the phone,
  and the toast around it for the desktop (`applyChoice`, `rewindThread`, `makeFork`).
- A paired phone has the desktop's powers for agent work ([ADR 0031](../../../../../docs/adr/0031-a-paired-phone-has-the-desktops-powers.md)).
  The phone asks for Face ID or the passcode before a risky action; nothing here may rely on that.
- A phone's text that starts with `/` (after spaces and invisible characters) runs only when its first word is in the
  `/` menu that `listComposerCommands` answers with, else `badRequest`. The names in `REFUSED`
  (`src/features/remote/composer-views.ts`: `/model`, `/permissions` and the like) never pass, also when the CLI lists
  them: the model and access level change through `setThreadChoice`, so every screen shows what the thread runs with. The
  check is in the web view of the computer that runs the thread, because a relayed command arrives there from a
  desktop. `editQueued` has the same check. The `REFUSED` names are also checked before a relay, because an environment
  on an older version does not refuse them.
- Turn changes (`src/features/remote/changes.ts`, `src-tauri/src/git/turn_changes.rs`) compare snapshots, HEAD and the
  folder through a temporary index and never move the index, HEAD or a branch. A file is only read when it is in the
  answer of the same comparison, so a phone cannot name a path outside the folder. Results between two snapshots are kept;
  anything that ends at the folder as it is now is measured again for each list, and a file's patch comes from the trees
  its list was measured from.
- Review notes from a phone are checked in `review-notes-views.ts` and worded by the desktop's `buildReviewPrompt`. A
  quote has one entry per line and no line breaks, so it cannot leave its code block.
- What a thread or a prompt allows (rename, pin, fork, rewind) is decided in `src/features/threads/actions.ts` for the
  desktop's menus, the views and the commands alike. Add a refusal there, not in a component.
- Pull request commands (`src/features/remote/pull-requests.ts`) run this computer's `gh` and only on repositories
  of its projects or its environments' (`listPullRequestRepos`); label and author filters that could widen the search
  are refused. Patch text is capped per file and per reply (`pull-request-views.ts`).
- Git commands (`src/features/remote/git.ts`) call the Git tab's own functions on the thread's folder. Every change is
  refused while any agent works in that folder or the Git tab is busy there; push is never forced, discard sends an
  untracked file to the Trash, and switching branch is refused on a worktree thread. `gitGenerateMessage`,
  `gitCommit` and `gitPush` get a 7-minute dispatch timeout instead of 10 s (`bridge.rs`).
- Bot commands (`src/features/remote/bots.ts`, views in `bot-views.ts`) call what the bot's page calls. Handing over an
  item goes through `handToBot`, which keeps the access of whoever asked for it
  ([ADR 0026](../../../../../docs/adr/0026-a-prompt-says-who-it-is-for.md)); a phone command never builds a prompt for a bot
  itself. `answerBotTrigger` takes only a trigger with a proposal, because turning one down deletes it. A proposal's
  prompt is sent whole, and a yes must carry the `fingerprint` of the version that was read; Rust compares the trigger
  once more as it approves it.
- What goes back into a message box is sent as the owner's. A rewind and the composer's history therefore leave out every
  prompt that has a `request` (`mayReturnToComposer` in `src/features/threads/utils.ts`).
- A bot's chats and looks stay out of `listThreads`. What a phone may not do to one by thread id is decided in
  `botThreadRefusal`, before the command runs: for a look that is a list of what is allowed, so a new thread command is
  refused there until someone adds it.
- A look and an empty chat (`isUnlisted`) go out as `forWatchers` of `remote_publish`, which Rust sends only to phones
  watching the thread. That one is gone is told to every phone, because one can know it from a list.
- Every answer to an approval, and Claude Code taking one back, prints who answered to stderr (`Answerer` in
  `agents/approval.rs`): this window, a device id, a coordinator thread or the CLI. Never print what was asked.
- `botsChanged` is worked out only when a bot, one of its threads or a request changed, and a home only for a bot whose home
  a phone was given, at most once a second, until it changed once.
- Job commands (`src/features/remote/jobs.ts`, `job-acts.ts` and `job-board.ts`, views in `job-views.ts`) call what the board calls.
  What a job allows comes from `src/features/jobs/actions.ts` and what an action asks from `src/features/jobs/questions.ts`,
  for the dialogs and the phone alike. Put a new question or rule there, never in a dialog or in `remote/`.
- An act that asks first carries the id of the look that was shown (`job-looks.ts`). The desktop looks again and goes on
  only when nothing moved; otherwise the new look is the answer. A fact that would change somebody's mind belongs in the
  look's key.
- A merge carries the commit or the files that were shown (`shown` on the landing) and stops when the branch has others.
  Work is deleted only while its `jobFingerprint` is the shown one; one that Git cannot read is kept.
- A job command that is not safe to run twice takes a `requestId` and goes through `answerOnce` (`answers.ts`).
- A phone never says who asked for a job, who wrote it or what access it has: `job-input.ts` does not take those fields.
  Only `startAsMine` lets go of the asker, as on the desktop. A project's check command, recipe files and landing mode are
  not in a phone's reach either.
- `jobsChanged` compares the inputs of each card by identity before it builds one, so give a store a new object only when
  something changed. `jobChanged` is worked out at most once a second, and only for a job a phone was given.
- Issue commands (`src/features/remote/issues.ts`, views in `issue-views.ts`) read with the desktop's `gh` and Linear key, only
  from its projects' repositories and the teams it lists. A Linear issue read by id is refused when its team is none of them.
- Automation commands (`src/features/remote/automations.ts`, checked in `automation-input.ts`, views in `automation-views.ts`)
  save through what the editor calls. Check commands, always-allowed rules and web call tokens stay here: a phone learns that
  they exist, and an edit keeps the check. The only check a phone can add is the one of a built-in template it was shown. What
  a check printed stays in the run's `result` on this computer: `toScheduleRunView` never sends that field, and
  `lastResultOf` skips it. It gets into a chat only where the owner wrote `{check.output}`, or when an agent asks for an
  automation's history.
- A saved automation goes by its `version`, and a proposal or an improvement by its `fingerprint` (`fingerprint.ts`), so a yes
  counts only for what was shown. An approved proposal keeps the access it was proposed with. Writes of one automation go one
  after the other (`inTurn` in `src/features/schedules/utils.ts`): a phone's save compares what it read again inside its
  turn, and Rust compares both texts as it applies an improvement.
- Project commands (`src/features/remote/projects.ts`) add only a folder that `files.rs` lists: a real one in the home folder, with no
  dot folder in its path and no link on the way. Removing one never touches the disk. Pictures leave as thumbnails (`thumbnails.ts`).
- Worktree questions come from `src/features/worktrees/questions.ts` for the dialogs and the phone alike. `removeWorktree` and
  `mergeWorktree` carry the look that was shown (`looks.ts`) and do nothing when the worktree has changed since. One that Git
  cannot read is not removed. The look's key has the content by its `jobFingerprint` (`git/fingerprint.rs`), because counts can
  stay the same; ignored files count by number. `worktree_remove` compares that fingerprint once more right before it deletes,
  for the desktop's dialogs too, and `worktree_merge` the commits of both branches.
- Commits on a detached HEAD are on no branch, so they go with the worktree. `worktree_state` reports them as `loose`, the
  questions name them, and `worktree_remove` without a fingerprint refuses. A merge never takes a worktree along that is not on its branch.
- `searchThreads` runs in slices with a pause between them, so the window stays usable. `searchInFiles` runs once per
  device: a newer search, a cancel or a lost connection stops the one before. An environment sees all phones of this desktop as
  one device, so a search that is passed on names its phone in `client` (`searchers.ts`). Files behind a link that leaves the
  project come back from Rust as `locked: outside`, and `hitCollector` drops them.
- Session commands (`src/features/remote/sessions.ts`) take only a source and id that `searchSessions` returned, never a path.
- The faces are drawn from `packages/protocol/ts/faces.ts` on the desktop and the phone. The desktop mixes the colours in CSS
  and the phone with `faceColors`, both from `FACE_HUES` and `faceTone`.
- A simulator is captured only while a phone watches it (`simulators.rs`, `simulators/screen.rs`), one capture at a time on
  the whole computer and the next only after the phone has the last. A connection's pictures wait in a place of their own,
  behind everything else it has to send (`write_loop`), and the pong to a ping sent after one is its receipt. A capture is a
  file in a private temporary folder until it is read; never log a picture.
- A simulator is named by an id that is looked up in a fresh list, never passed on as the phone wrote it. Typed text, URLs and
  places go to the engine as separate arguments behind the checks in `simulators/control.rs`; the schemes `openUrl` refuses are
  there too. The phone gets the engine's own sentence when it has no path in it, and a fixed one for every other failure, since
  the tools' errors name folders.
- An agent's session on the same device is shared, and never moved: a tap goes through it only while its app (`appstate`) is the
  one in front, and no link. A session of our own is closed 60 s after the last input and when the watch ends, also when an
  input is cut short: `Control` notes its name before the engine hears of it. End a phone's session only with `close_session`: a
  bare `close` also quits the app the session acts on. An exit of Mood Code stops the engine when nobody else has a session.
  Otherwise it is left to its own exit, 5 minutes after its last session, because it does not list a launch that still runs.
- The engine boots a device that is off for every input and every `close`, and its test runner boots it for about 20 s when it
  is shut down. So an input first asks simctl whether the device runs, and a session whose device went off waits
  (`Control::wait_while_off`): it is closed when the device is back, or the engine is stopped when nobody else uses it.
- `watchSimulator` and `unwatchSimulator` count up as they are read (`SimulatorWatches::begin`), and a watch that is older by
  the time its device is open is refused. A watch that ends by itself removes itself before the phone hears of it.
- On iOS the engine sends a tap to its session's app and brings that app to the front, or its own when the session has none.
  So `Control::follow` first points the session at the app on the screen. `front_app` finds it by its process priority,
  because simctl does not tell, and takes the home screen when no app has it.
- Booting and shutting down go through `bootDevice` and `stopDevice` (`src/features/simulators/utils.ts`), as the desktop's
  picker does.
- `desktop*` commands from a phone get `badRequest`, and desktop-only events never reach a phone (`hub.rs`).
- A phone changes a desktop setting only through `setServerSetting`, which `settingsPatch` in
  `src/features/remote/settings.ts` checks against `PHONE_TOGGLES` and the known access levels and accounts, and
  `agent-settings.ts` against `PHONE_NUMBERS`, `PHONE_PICKS`, the fallback chain, the snooze options and the helpers. Add a key
  there, never a free one. Who can be picked for what comes from `src/features/settings/helper-accounts.ts`, for the Settings page
  and the phone alike. Emails leave the computer masked (`maskEmail`); tokens, paths and commands never do.
- Every pairing waits for **Allow** on the desktop; there is no setting to skip it. A desktop code is 80 bits because
  hs1's token id lets anyone who sees it test guesses offline; the fingerprints on both screens are the second check,
  and the key request is answered only while a code is live. The one exception is an SSH grant: a file in `ssh-grants/` owned by this user and not writable by
  others, at most 10 minutes old, redeemed once and only from a loopback peer. It pairs a desktop, never a phone.
- `fileWrite`, `fileCreate`, `fileRename`, `fileTrash`, `fileTransfer`, `fileWatch`, `desktopTerminalOpen`,
  `desktopFolderList`, `desktopProjectAdd`, `desktopMirror`, `desktopLoad`, `appUpdate` and `desktopUnpair` are
  desktop-only; `is_desktop_only` is an
  exhaustive match, so a new command does not compile until it is classed. A write replaces an existing regular file
  atomically, never creates folders, never follows a symlink, and is refused over 2 MiB. Create, rename, trash, copy
  and move never follow the item's own final symlink and refuse a folder outside the root; trash uses the remote's
  Trash. The folder browser lists real folders under the remote's home only, without dot folders.
- The device record is checked again before every command, so a revoked phone loses access on its next request.
  Revoking sends the encrypted `deviceRevoked` event, then closes with 4403.
- A notification says nothing about what happened ([ADR 0032](../../../../../docs/adr/0032-a-notification-names-nothing.md)): `text_of` and
  `message` in `push.rs` are all that leaves the computer. `notify` in `src/features/notifications/utils.ts` starts one, so an event
  the desktop tells about itself reaches phones too. The desktop's own switches and whether its window is in front do not
  count. A connection in the list can be dead for up to 65 s, so a phone counts as here only when it answers after the event
  (`Hub::mark`, `Hub::is_here`) and did not send `setAppActive` with `false`. Each send, retry and receipt asks `may_push` first:
  mobile connections are on and the phone is paired. Tokens are never logged or answered; they go when the phone is revoked, the pairing key is reset, or Expo answers
  `DeviceNotRegistered`. `MOOD_CODE_PUSH_URL` puts a fake on this computer in Expo's place, in debug builds only.
- Never log keys, pairing secrets, tokens, links or decrypted payloads, and never put them in an error.
- A file path from a phone is resolved lexically, then canonicalized, and must stay inside the project root; symlinks
  out of it are refused with `forbiddenPath`. The file is opened with `O_NOFOLLOW | O_NONBLOCK`, must be a regular
  file, and its real path is checked against the root again (`F_GETPATH`, `/proc/self/fd`). Listings skip FIFOs,
  sockets and devices.
- A piece of a file (`filePiece`) goes out with `Hub::send_later`, behind everything else the connection has to send. The
  desktop keeps what it fetched from an environment in `environments/copies.rs`, up to 4 GB until the next start.
- A reply too large for one frame goes out as `tooLarge` for the same request id; an event that large is dropped.
- Limits live as constants beside the code that enforces them; keep the spec's numbers when you change one:

  | Limit                                            | Value                  | Where                      |
  | ------------------------------------------------ | ---------------------- | -------------------------- |
  | Queued frames, queued bytes per connection       | 256, 16 MiB, then 4408 | `hub.rs`                   |
  | One send to a phone                              | 10 s, then torn down   | `server.rs`                |
  | Watched threads per connection, thread id length | 64, 128 bytes          | `hub.rs`, `bridge.rs`      |
  | Handshakes per address (counted once admitted)   | 20 a minute            | `server.rs`                |
  | User, assistant and notice text in a view        | 64 KB, `textTruncated` | `features/remote/`         |
  | File text, JSON-encoded                          | 2 MiB                  | `files.rs`                 |
  | One piece of a file, pieces that wait            | 256 KiB, 8             | `packages/protocol`, `hub.rs` |
  | Watched projects per connection                  | 8                      | `watch.rs`                 |
  | `filesChanged` batch                             | 300 ms, 500 paths      | `watch.rs`                 |
  | Relayed terminals on environments                | 256                    | `relay.rs`                 |
  | Terminals a phone opens                          | 8, then `rateLimited`  | `features/remote/utils.ts` |
  | Files `searchFiles` returns                      | 20, at most 100        | `packages/protocol/ts`     |
  | A thread's title                                 | 80 characters          | `packages/protocol/ts`     |
  | Review notes in one batch                        | 50, 256 KiB together   | `packages/protocol/ts`     |
  | One review note                                  | 200 lines, 4000 chars  | `packages/protocol/ts`     |
  | Changed files in one answer                      | 500, then `omitted`    | `features/remote/`         |
  | One file's patch                                 | 512 KiB, `truncated`   | `git/turn_changes.rs`      |
  | A rewound prompt's text, images                  | 512 KiB, 2.5 MiB       | `features/remote/`         |
  | Dispatch of a choice, changes, fork or rewind    | 60 s instead of 10 s   | `bridge.rs`                |
  | A bot item's note, an agreed trigger's prompt    | 4 KiB, `…Truncated`    | `features/remote/`         |
  | A bot item's comments                            | the last 10, 1 KiB each | `features/remote/`        |
  | Closed items in a bot's home                     | 20, then `doneOmitted` | `features/remote/`         |
  | A bot's picture                                  | 128 px a side          | `features/bots/setup.ts`   |
  | Job cards in one answer, in one event            | 1000, 200              | `features/remote/`         |
  | Finished jobs in one page                        | 50, at most 100        | `packages/protocol/ts`     |
  | Jobs added at once, a pasted list                | 100, 100,000 chars     | `packages/protocol/ts`     |
  | A job's title, text                              | 160, 20,000 characters | `packages/protocol/ts`     |
  | A job's points, one point, images                | 50, 1000 characters, 10 | `packages/protocol/ts`    |
  | Jobs one job waits for                           | 50                     | `packages/protocol/ts`     |
  | A job's start time                               | at most a year ahead   | `job-input.ts`             |
  | A job's text, plan or output in a view           | 64 KiB, `…Truncated`   | `features/remote/`         |
  | A job's report                                   | 1 MiB, `truncated`     | `features/remote/`         |
  | A look a phone may confirm                       | 15 minutes, newest 50  | `job-looks.ts`             |
  | Undos kept for phones                            | 15 minutes, newest 20  | `job-acts.ts`              |
  | Answers kept for a request sent again            | 15 minutes, newest 50 per device | `answers.ts`     |
  | A request id                                     | 64 characters          | `packages/protocol/ts`     |
  | Jobs a phone is told about when they change      | the last 50 read       | `job-board.ts`             |
  | Commits of a job, named in a loss                | 200, 50                | `features/remote/`         |
  | Issues made into jobs at once                    | 50                     | `packages/protocol/ts`     |
  | An issue's comments                              | the last 30, 16 KiB each | `features/remote/`       |
  | Dispatch of looks, merges, changes and issues    | 60 s instead of 10 s   | `bridge.rs`                |
  | Dispatch of automations, worktrees and searches  | 60 s instead of 10 s   | `bridge.rs`                |
  | Dispatch of `mergeWorktree`, which runs hooks    | 7 minutes              | `bridge.rs`                |
  | The `client` of a search that is passed on       | 128 characters         | `packages/protocol/ts`     |
  | An automation's instructions, triggers           | 200,000 characters, 10 | `packages/protocol/ts`     |
  | An automation's one-time start                   | at most 5 years ahead  | `automation-input.ts`      |
  | A project's name                                 | 100 characters         | `packages/protocol/ts`     |
  | One page of `searchThreads`                      | 20 threads, at most 50, or 1.5 s | `features/remote/`         |
  | Matches shown per thread                         | 3, then `more`         | `packages/protocol/ts`     |
  | `searchInFiles`                                  | 2000 matches, 500 files, 1 MiB, 30 s | `features/remote/`         |
  | Sessions in one page, known to phones            | 50, at most 100; newest 2000 | `features/remote/`         |
  | Worktree and project looks                       | 15 minutes, newest 50  | `looks.ts`                 |
  | A simulator picture's longer side                | 320 to 1600, 1100 usual | `packages/protocol/ts`    |
  | Time between captures                            | 250 ms, 1.5 s when still | `simulators.rs`          |
  | `simulatorUnchanged` while the screen is still   | every 2 s              | `simulators.rs`            |
  | Failed captures in a row that end a watch        | 3                      | `simulators.rs`            |
  | Inputs waiting for a simulator, one input        | 8, 10 minutes          | `simulators.rs`            |
  | Text, URL sent to a simulator                    | 1000, 2000 characters  | `packages/protocol/ts`     |
  | Dispatch of `openSimulator`                      | 6 minutes              | `bridge.rs`                |
  | Accounts in the fallback chain, snooze options   | 8, 8                   | `features/settings/`, `features/workspace/` |
  | Notifications to one phone                       | 20 an hour; `needsInput` has 20 of its own | `push.rs` |
  | A notification's id                              | 24 hours, newest 500   | `push.rs`                  |
  | Tries of one notification                        | 4, after 5, 30 and 120 s | `push.rs`                |
  | `snooze.until`                                   | at most a year ahead   | `features/remote/utils.ts` |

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
