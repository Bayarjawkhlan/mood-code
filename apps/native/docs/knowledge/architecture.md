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
| `(main)/_layout.tsx`          | Native tab bar: Threads, Inbox, Schedules, Pulls, New thread |
| `(main)/index.tsx`            | Threads list; goes to the welcome screen when nothing paired |
| `(main)/inbox.tsx`            | The desktop's Inbox: Needs you, Working, Unread              |
| `(main)/schedules.tsx`        | The desktop's schedules; Run now, Pause, Resume in a menu    |
| `(main)/pulls.tsx`            | GitHub pull requests of the desktop's projects, with filters |
| `(main)/new.tsx`              | Never shown: the New thread tab button opens `new-thread`    |
| `schedule/[scheduleId].tsx`   | A schedule's History; a run opens in `thread/[threadId]`     |
| `pull/index.tsx`              | One pull request: checks, files, activity, actions menu      |
| `pull/file.tsx`               | One changed file's diff, from GitHub's patch                 |
| `pull/reply.tsx`              | Sheet: comment, or request changes, on a pull request        |
| `(onboarding)/welcome.tsx`    | First run and "pair another desktop": scan or paste a link   |
| `(onboarding)/scan.tsx`       | QR scanner                                                   |
| `pair.tsx`                    | Pairing progress and this phone's key fingerprint            |
| `thread/[threadId]/index.tsx` | Chat, approvals, composer; also a sub-thread, with `?sub=`   |
| `thread/[threadId]/files.tsx` | The project's file tree                                      |
| `thread/[threadId]/file.tsx`  | Read-only, highlighted file                                  |
| `thread/[threadId]/changes.tsx` | The thread folder's git changes, staged and unstaged       |
| `thread/[threadId]/diff.tsx`  | One changed file's diff against HEAD, with Discard file      |
| `thread/[threadId]/commit.tsx` | Sheet: choose files, write or generate the message, commit  |
| `thread/[threadId]/branches.tsx` | Sheet: search and switch the thread folder's branch       |
| `terminal/[terminalId].tsx`   | xterm in a WebView with a key bar                            |
| `new-thread.tsx`              | Sheet: choose a project, then the first prompt in that sheet |
| `settings/_layout.tsx`        | Sheet with its own stack: Settings pushes its screens inside |
| `settings/index.tsx`          | The grouped settings list                                    |
| `settings/*.tsx`              | One screen per row; `licenses.tsx` is a hand-kept list       |
| `+native-intent.tsx`          | Turns a `moodcode://pair` deep link into the pair screen     |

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

What fills them is in [connection](connection.md). The terminal and file screens are shown only when the desktop's
`hello` lists the `terminal.v1` or `files.v1` capability. The Inbox and Schedules tabs need `inbox.v1` and
`schedules.v1`, read from the last hello the paired desktop sent (kept on its record), because showing or hiding a tab
remounts the tab bar.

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
