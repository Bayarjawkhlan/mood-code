# Native architecture

An Expo (React Native) app with Expo Router (typed routes), Zustand, Lingui ([translations](../rules/i18n.md)) and
TypeScript. It reads and drives a paired
desktop over `@mood-code/protocol`; it has no account, no server and no other network access. What it should do and
look like: [spec 0023](../../../../docs/specs/_root/0023-mobile-app/index.md).

## Start-up

`src/app/_layout.tsx` installs the mock desktop when asked, then calls `initSession()`, which loads the paired desktops
and settings from secure storage and starts connecting. The splash screen stays until that and the fonts are done.

## Routes

All in `src/app/`.

| Route file                    | Screen                                                       |
| ----------------------------- | ------------------------------------------------------------ |
| `(main)/_layout.tsx`          | The drawer; goes to the welcome screen when nothing is paired |
| `(main)/index.tsx`            | Never seen: sends to Inbox, or to Threads without `inbox.v1` |
| `(main)/inbox.tsx`            | The desktop's Inbox: Needs you, Working, Unread              |
| `(main)/threads.tsx`          | The thread list, with filters and search                     |
| `(main)/schedules.tsx`        | The desktop's schedules; Run now, Pause, Resume in a menu    |
| `(main)/pulls.tsx`            | GitHub pull requests of the desktop's projects, with filters |
| `(main)/thread/[threadId].tsx` | A thread: chat, approvals, queue, composer                  |
| `schedule/[scheduleId].tsx`   | A schedule's History; a run opens as a thread             |
| `pull/index.tsx`              | One pull request: checks, files, activity, actions menu      |
| `pull/file.tsx`               | One changed file's diff, from GitHub's patch                 |
| `pull/reply.tsx`              | Sheet: comment, or request changes, on a pull request        |
| `(onboarding)/welcome.tsx`    | First run and "pair another desktop": scan or paste a link   |
| `(onboarding)/scan.tsx`       | QR scanner                                                   |
| `pair.tsx`                    | Pairing progress and this phone's key fingerprint            |
| `thread/[threadId]/sub/[subThreadId].tsx` | A sub-thread's chat, read only                   |
| `thread/[threadId]/files.tsx` | The project's file tree                                      |
| `thread/[threadId]/file.tsx`  | Read-only, highlighted file                                  |
| `thread/[threadId]/changes.tsx` | Changes of one turn, of the thread, or uncommitted (staged and unstaged) |
| `thread/[threadId]/diff.tsx`  | One file's diff in that scope, with notes to the agent; Discard file when uncommitted |
| `thread/[threadId]/note.tsx`  | Sheet: write or edit a note on the selected lines            |
| `thread/[threadId]/queued.tsx` | Sheet: edit a queued message                                |
| `thread/[threadId]/rename.tsx` | Sheet: rename the thread                                    |
| `thread/[threadId]/commit.tsx` | Sheet: choose files, write or generate the message, commit  |
| `thread/[threadId]/branches.tsx` | Sheet: search and switch the thread folder's branch       |
| `terminal/[terminalId].tsx`   | xterm in a WebView with a key bar                            |
| `new-thread.tsx`              | Sheet: choose a project, then the first prompt in that sheet |
| `settings/_layout.tsx`        | Sheet with its own stack: Settings pushes its screens inside |
| `settings/index.tsx`          | The grouped settings list                                    |
| `settings/*.tsx`              | One screen per row; `licenses.tsx` is a hand-kept list       |
| `+native-intent.tsx`          | Turns a `moodcode://pair` deep link into the pair screen     |

### The drawer and what is pushed over it

- Every route in `(main)/` is a **drawer screen**: one of a fixed set that the drawer keeps mounted and switches
  between. Its header starts with `DrawerButton`, and a right swipe anywhere on it opens the drawer. Pages use
  `PageHeader`; a thread passes the button to `ScreenHeader` as `left`.
- Every other route is **pushed** on the root stack, over the drawer: it has a Back button and the iOS back swipe, and
  the drawer can't be opened from it. Sheets are pushed too.
- Go to a drawer screen with `openThread()` (`src/lib/open-thread.ts`) or `router.dismissTo`, never `router.push`: a push
  from a pushed screen would stack a second drawer. Links into the app already do this.
- A drawer screen stays mounted when another one shows. Work that must stop then, like watching a thread, follows the
  drawer's current route, as `(main)/thread/[threadId].tsx` does.
- The drawer's list is one `FlatList` over the flat rows `drawerRows()` builds in `src/features/drawer/rows.ts`: a new
  section is a new row type there and a case in `drawer-content.tsx`.
- Three gestures share a right or left swipe, told apart by distance: a thread row takes a left swipe, or a right swipe
  while it is open (8 pt); a horizontal scroll starts next (10 pt); then the drawer (14 pt).

### Risky actions

`confirmIdentity(reason)` in `src/features/security/confirm-identity.ts` asks for Face ID, a fingerprint or the passcode
and resolves to whether the action may go on. Call it after the confirmation and before the request. A pass counts for
five minutes unless Settings → Security says otherwise, and a phone without a lock is let through. Full access goes
through `confirmFullAccess()` beside it, which also asks the question, for new threads and for one thread.

### Changes and notes

- `changes.tsx` and `diff.tsx` take their scope as route params (`DiffScopeParams`): build them with `scopeParams()` and
  read them with `parseScope()` in `src/features/git/scopes.ts`.
- A note keeps its scope and the text of its lines. `placeNotes()` (`src/features/notes/utils.ts`) finds the lines again
  by that text, so a note follows code that moved; one whose lines are gone is listed above the diff.
- `TextSheet` (`src/components/text-sheet.tsx`) is the sheet for editing one text.

## Stores

In `src/stores/`, in memory only:

| Store         | Holds                                                                                   |
| ------------- | --------------------------------------------------------------------------------------- |
| `connection`  | Paired desktops, settings, connection status, the desktop's `hello`, pairing progress   |
| `threads`     | Thread summaries by id, projects, snooze options                                        |
| `transcripts` | Chat items per thread or sub-thread with paging; approvals, queue count and sub-threads |
| `alerts`      | The in-app alert banner's current alert, raised from `threadUpdated` events             |
| `server-settings` | The paired desktop's settings view; `serverSettingsChanged` events replace it       |
| `pull-requests` | The last pull request list and each opened pull request, kept for offline reading     |
| `git`         | The last git status per thread, read by the header menu and the git screens             |
| `inbox`       | The desktop's Inbox groups and count, replaced by each `inboxChanged` event             |
| `schedules`   | The desktop's schedules, replaced by `schedulesChanged`, and each opened History's runs |
| `composer`    | Per thread: the queue, the model, effort and access with their options, suggested prompts |
| `drafts`      | The unsent message of each thread, so a rewound prompt has a place while its screen is closed |
| `changes`     | The last answer per thread and scope, shown while a new one loads                       |
| `notes`       | Notes to the agent per thread; saved by `src/connection/notes.ts`                       |

What fills them is in [connection](connection.md). The terminal and file screens are shown only when the desktop's
`hello` lists the `terminal.v1` or `files.v1` capability. Inbox, Automations and Pull requests are in the drawer when the
desktop has `inbox.v1`, `schedules.v1` and `pullRequests.v1`, read from the last hello it sent (kept on its record), so
they stay while it is offline. The parts of a thread follow the data too: the queue, the controls, the changes card and
each thread action are shown only when the desktop sent them, so threads from another environment have fewer.

## Mock desktop

Start Metro with `EXPO_PUBLIC_MOCK_DESKTOP=1` to work without a computer. `src/dev/mock-desktop.ts` replaces the socket
with an in-memory one and speaks the real protocol, with sample threads, files and a shell. The welcome screen then
shows **Use the demo desktop**. Mock pairings are stored under their own keys, apart from real ones.

Release bundles leave the mock out only because every load of it is a dynamic `import()` behind an inline
`process.env.EXPO_PUBLIC_MOCK_DESKTOP` check. Keep that shape.

## Generated files

`scripts/xterm-assets.mts` writes `src/features/terminal/xterm-assets.generated.ts` (xterm inlined as strings for the
WebView). It runs on install and before the package's start, build and check scripts; the file is not committed.

## Development builds

The app runs as a development build with `expo-dev-client`, not in Expo Go
([ADR 0018](../../../../docs/adr/0018-native-development-builds.md)). How to make one: [release](release.md).
