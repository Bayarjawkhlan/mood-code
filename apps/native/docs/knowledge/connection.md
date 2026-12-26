# Connection

How the phone pairs with a desktop and stays in step with it. The protocol itself is in
[packages/protocol](../../../../packages/protocol/README.md).

| File                                | Owns                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `src/connection/session.ts`         | The one live client: connect, reconnect, pairing, switch and forget    |
| `src/connection/socket.ts`          | Opening a WebSocket among several addresses; catching bad frames       |
| `src/connection/sync.ts`            | Events and fetches into the stores; watched threads; terminal output   |
| `src/connection/once.ts`            | Commands that must not run twice: one `requestId` per tap              |
| `src/connection/storage.ts`         | Secure storage                                                         |
| `src/lib/pair-link.ts`              | Parsing and checking a pairing link                                    |
| `src/features/pairing/pending-link.ts` | Handing a parsed link to the pair screen                            |

## Pairing

1. A link arrives from the scanner, the paste field or a deep link. It carries a single-use secret, so it is passed to
   the pair screen in memory, never as a route param.
2. `startPairing()` creates the device key if there is none, shows its fingerprint and refuses an expired link.
3. It opens the link's addresses and runs the handshake in `pair` mode, waiting up to 75 s for **Allow** on the desktop.
4. It saves the desktop record (identified by the desktop's public key), makes it the active one and keeps the
   connection.

## Socket and session

- `openFirst()` tries the addresses 300 ms apart; the first to open wins and the rest are closed.
- One client at a time, for the active desktop. `request()` fails with `OfflineError` when there is none.
- The status in the `connection` store is `idle`, `connecting`, `connected` (over LAN or Tailscale) or `offline` with a
  problem and a message.
- A `generation` counter is bumped on every switch, forget, pairing and manual retry. Async work from an older
  generation must drop its result.

## Reconnect

- Backoff from 1 s, doubling to 30 s, with ±20% jitter. A desktop that seems to have unpaired the phone, or speaks
  another protocol version, is retried every 30 s.
- The last address that worked is tried first.
- It also retries at once when the app comes to the front while offline, and on **Retry now** or pull to refresh.

## What may forget a desktop

Close codes and `hsError` frames travel in plaintext and can be forged: they are shown to the user and nothing more.
Only the encrypted `deviceRevoked` event removes a desktop automatically.

Forgetting a desktop on the phone first asks it to stop push (`unregisterPush`, 3 s at most). A desktop that cannot be
reached keeps the phone's push address until it revokes the phone, so the app says to remove the phone there too. When
no desktop is left, the phone itself stops receiving.

## An act belongs to one desktop

What a person confirms goes to the desktop it was shown for, or nowhere.

- `resetDesktopData()` runs whenever another desktop takes over (switch, forget, revoke, pairing) and calls
  `dropHeldActs()`. Whatever waited across that is void: `holdAct()` (`src/lib/held-act.ts`) is taken before a wait and
  asked after it. `askFirst()`, `showActions()`, `confirmIdentity()` and `requestOnce()` do it themselves; a bare
  `Alert.alert` whose button sends something wraps it in `heldAct()`.
- `perDesktop()` (`src/components/per-desktop.tsx`) starts every screen over after a switch, so no button still holds
  what was read from the desktop before.

## Sync

- On every connection: projects, threads and snooze options are fetched, and each watched thread is watched again with
  its details and the newest 50 transcript items.
- The Inbox and the schedule list are fetched too when the desktop lists `inbox.v1` or `schedules.v1`; their events
  replace them whole. Schedule runs arrive as threads with `scheduleId` and are kept out of the Threads page and the drawer.
- With `bots.v1`, the bots and the threads on their pages (`listBotThreads`) are fetched too, and each picture once per id.
  `botsChanged` replaces the list. A bot's page is fetched when it opens; `botHomeChanged` says once that it went out of
  date, so it is fetched again while it shows, and also when `desktopStatus` says ready. The answer asked for last wins.
- With `jobs.v1`, the board is fetched too, without the finished jobs past the first ones: those come in pages of 50 as
  the Done column is scrolled. `jobsChanged` updates cards; `jobChanged` says that an opened job went out of date.
- Requests that may wait on git, GitHub or the disk get `SLOW_TIMEOUT_MS` (65 s) instead of the usual timeout.
- `requestOnce()` (`src/connection/once.ts`) sends a command that carries a `requestId`: one id per tap, kept for the
  retry after a lost answer, so nothing is done twice. For a command without one, `tellFailure()` reads the data again
  and says that it may be done already.
- `projectsChanged` replaces the projects. Worktrees have no event: they are read when a list opens, after an act and on
  pull to refresh, first without sizes and then with them.
- A newer `searchThreads` ends the older one with `invalidState`, which is ignored. A page can be empty and still have a
  `nextCursor`, so pages are read until something shows. `searchInFiles` is cancelled by its `searchId`.
- `setAppActive` tells the desktop when the app leaves the front and comes back, so it knows when to send a push. An older
  desktop answers `unknownCommand`, which is ignored.
- Simulator events go to `listenSimulator()` listeners. A watch does not survive a lost connection: the page watches again.
- `serverSettingsChanged` replaces the desktop's settings whole.
- A thread screen calls `watchThread` and `unwatchThread`; the calls are counted, so two screens can share a thread.
- A watched thread also loads its queue and its model, effort and access when the desktop lists `composer.v1` and
  `threadChoice.v1`; `queueChanged`, `threadChoiceChanged` and `suggestedPromptsChanged` replace them. Suggested prompts
  are fetched when the thread is idle.
- Older pages are fetched with `before`; a `staleCursor` error or a `transcriptReset` event reloads the newest page.
- Unknown events from a newer desktop are ignored. A malformed one drops the connection and reconnects.

## Secure storage

`expo-secure-store`, readable after the first unlock and never moved to another device. It holds the device key (one
for all desktops), one record per paired desktop, the list of their ids and the app settings. Forgetting the last
desktop deletes the key too, so the next pairing starts fresh.

Unsent notes are there as well, one entry per desktop, because the phone has no other storage. They hold code, and an
entry that large slows every write, so 128 KB per desktop is the limit; forgetting a desktop deletes its notes.
