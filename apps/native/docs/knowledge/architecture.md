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
| `(main)/jobs.tsx`             | The job board: a page per column, the factory, the away card, merges |
| `(main)/schedules.tsx`        | The desktop's automations; Pause all, New, and a menu each   |
| `(main)/pulls.tsx`            | GitHub pull requests of the desktop's projects, with filters |
| `(main)/issues.tsx`           | GitHub and Linear issues, with filters; picked ones become jobs |
| `(main)/simulators.tsx`       | The computer's simulators and emulators; boot and shut down  |
| `simulator/[deviceId].tsx`    | One device's screen, to watch, tap, swipe and type in        |
| `(main)/thread/[threadId].tsx` | A thread: chat, approvals, queue, composer                  |
| `(main)/bot/[botId].tsx`      | A bot: what waits for an answer, suggestions, chats, board, triggers, channels |
| `bot/[botId]/item.tsx`        | Sheet: a board item with its note and comments, Mark done, Hand to the bot |
| `bot/[botId]/trigger.tsx`     | Sheet: a trigger with its whole prompt; Approve and Turn down for a proposal |
| `schedule/[scheduleId].tsx`   | An automation: what it is and its runs; only the runs without `automations.v1` |
| `automation-editor.tsx`       | Sheet: make or change an automation                          |
| `automation-templates.tsx`    | Sheet: the templates, and one with its whole command         |
| `automation-improvement.tsx`  | Sheet: suggested instructions beside the old ones            |
| `thread/[threadId]/proposal.tsx` | Sheet: an automation an agent proposes, to approve or turn down |
| `add-project.tsx`             | Sheet: browse the computer's folders and add one             |
| `project/[projectId]/index.tsx` | A project: files, worktrees, name, look, what new threads start with |
| `project/[projectId]/{name,remove}.tsx` | Sheets: its name or short name; taking it off the list |
| `project/[projectId]/{files,file,search,worktrees}.tsx` | Its file tree, one file, search in files, worktrees |
| `worktree.tsx`                | Sheet: one worktree, by thread or by id; merge, keep, delete |
| `search.tsx`                  | Words in all messages                                        |
| `found/[threadId].tsx`        | A thread around a match, paged both ways; archived ones too  |
| `sessions.tsx`, `session/index.tsx` | Sessions from the terminal; one to read                |
| `session/import.tsx`          | Sheet: where an imported session goes                        |
| `pull/index.tsx`              | One pull request: checks, files, activity, actions menu      |
| `pull/file.tsx`               | One changed file's diff, from GitHub's patch                 |
| `pull/reply.tsx`              | Sheet: comment, or request changes, on a pull request        |
| `issue/index.tsx`             | One issue with its comments; make a job, start a thread      |
| `job/[jobId]/index.tsx`       | A job: what it needs, proof, files, text, settings, timeline |
| `job/[jobId]/look.tsx`        | Sheet: what an action does before it is done, from the desktop |
| `job/[jobId]/{when,edit,ask}.tsx` | Sheets: when it starts, its form, a text for its agent   |
| `job/[jobId]/{report,output,diff}.tsx` | Its report, the check's output, one file's diff with notes |
| `new-job.tsx`, `new-jobs.tsx` | Sheets: one job, or several from a pasted list               |
| `job-factory.tsx`             | Sheet: start queued jobs or not, and how many at once        |
| `jobs-merge.tsx`              | Sheet: merge all that is ready, or a landing branch          |
| `(onboarding)/welcome.tsx`    | First run and "pair another desktop": scan or paste a link   |
| `(onboarding)/scan.tsx`       | QR scanner                                                   |
| `pair.tsx`                    | Pairing progress and this phone's key fingerprint            |
| `thread/[threadId]/sub/[subThreadId].tsx` | A sub-thread's chat, read only                   |
| `thread/[threadId]/files.tsx` | The project's file tree                                      |
| `thread/[threadId]/file.tsx`  | A file as what it is, or its highlighted code; read only     |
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
through `confirmFullAccess()` beside it, which also asks the question, for new threads, for one thread, for a project or
an automation, and for a bot's trigger that is approved or turned on.

A **look** is the desktop's own description of what an act will do (`WorktreeLook`, `WorktreeMergeLook`,
`ProjectRemovalLook`). `useLook()` in `src/features/looks/` loads it, sends its `id` back once and, on `done: false`,
shows the new look and waits for a new yes. Never send the id of a look that is no longer on screen.

### Automations

- The editor works on a form (`src/features/automations/draft.ts`), which keeps the settings of a trigger kind while
  another is chosen. `draftOf()` makes the protocol's draft from it.
- Unsaved edits are kept in memory per automation (`kept.ts`), so a closed sheet opens as it was. A save refused as stale
  is merged by `rebase()`: what was changed here wins, the rest is the desktop's new version.
- `reviewAutomation` answers with the sentence, the next times and the problem; the phone writes none of them itself.

### Projects, worktrees, search and sessions

- A project's file list has no Git status of its own. `gitStatus` takes a thread, so the marks come from a thread of the
  project that works in its folder, and there are none without one.
- "Hidden" on the phone is the desktop's `hidden` or `archived`; showing a project again clears both.
- `found/[threadId].tsx` keeps its own items and never writes to the `transcripts` store, so live updates and a passage
  from the middle don't mix. It is a plain `ScrollView`: a virtualized list goes blank when a page joins above it.

### Simulators

- Pictures stay in the state of the device's page, only the newest one, and never in a store: nothing else renders for
  them.
- `src/features/simulators/geometry.ts` maps a touch to the device: `tapOn()` and `swipeOn()` take the frame the picture
  is drawn in, zoomed and moved, and answer null for a touch beside it.
- An input can take seconds. `inputs.ts` sends one at a time, keeps at most 8 in order and drops the rest after a failure.
  A pending tap keeps its mark on the picture until the desktop answers.
- `use-watch.ts` watches only while the page shows and the app is in front. `watchStep()` in `watch.ts` holds what is known
  about the watch: the picture, how old it is, why it ended.
- The page has no back swipe (`gestureEnabled: false`), because a swipe from the edge belongs to the device.

### Settings of the computer

- The rows are data in `src/features/settings/server-rows.ts`: what a page shows, what search finds and which rows a
  desktop's answer has. A new setting is a row there. What asks before it changes is in `changes.ts` (`riskOf()`).
- `fallbackChain` and `snoozePresets` are sent with the list that was on screen (`seen`). The desktop refuses a stale one
  with `invalidState`; the phone then reads the settings again and says so.

### Push

- `CAN_PUSH` (`src/features/push/notifications.ts`) is true only in a build with an EAS project id, and nothing of push is
  shown, asked or loaded without one.
- `syncPush()` runs on every connection and compares the phone's choice, permission and token with the desktop's
  `getPush`. Each desktop is told once it is connected.
- A notification carries an id and nothing else. `openPushed()` waits for the connection and asks `openPush` what it is.
  It does not say which paired desktop sent it, so an id from another one answers `notFound`, which opens the Inbox.

### Bots

- Which threads belong to a bot is in `ThreadSummary.bot`. A bot's chats and looks are in the `threads` store like any
  other, but show only on its page and in the Inbox: `isOnBotPage()` keeps them out of the Threads page and the drawer.
  Workers are threads of their project and show in both places. An empty title is a chat nobody wrote in: `chatTitle()`.
- A chat opens in the thread screen, whose Back button goes to the bot. The desktop refuses to settle a home chat, to
  snooze any chat and to do more than read a look, so `rowAllows()` hides those actions.
- `asked-line.tsx` names who asked and with which access, on every waiting request; `request-prompt.tsx` shows a prompt
  that came from a channel or a trigger, so it never looks typed by the owner.
- Approving a trigger sends the fingerprint of the text that was on screen. The sheet keeps that text while it is open
  and never swaps it for a newer one by itself.

### Jobs and issues

- The desktop decides what a job may do: `card.actions`, `card.main` and the texts on a card are its words, in its
  language. The phone never derives an action from a job's state. `screenActions()` only picks which of them are buttons.
- An action that ends, merges or deletes something first opens `look.tsx` with the desktop's `lookAtJob` answer. The
  sheet sends back what was on screen (`at`, `tree`, commit), so a job that changed meanwhile is refused and shown again.
- Whatever adds or moves a job goes through `requestOnce()` ([connection](connection.md#sync)).
- A job that needs you stands in the Inbox for its thread, unless the thread itself asks (`isAskedInThread`). The Inbox
  count is the desktop's and has the jobs in it; `inbox.jobs` lists the ones that count without a thread.
- Text from an issue or from somebody else is marked with its author on the job, the thread bar and the new thread sheet.

### Changes and notes

- `changes.tsx` and `diff.tsx` take their scope as route params (`DiffScopeParams`): build them with `scopeParams()` and
  read them with `parseScope()` in `src/features/git/scopes.ts`.
- A note keeps its scope and the text of its lines. `placeNotes()` (`src/features/notes/utils.ts`) finds the lines again
  by that text, so a note follows code that moved; one whose lines are gone is listed above the diff.
- Notes on a job's diff have the key `job:<id>` and go with **Ask for changes**.
- `TextSheet` (`src/components/text-sheet.tsx`) is the sheet for editing one text.

## Stores

In `src/stores/`, in memory only:

| Store         | Holds                                                                                   |
| ------------- | --------------------------------------------------------------------------------------- |
| `connection`  | Paired desktops, settings, connection status, the desktop's `hello`, pairing progress   |
| `threads`     | Thread summaries by id, bots' chats and looks included, projects, snooze options        |
| `bots`        | The bots in the desktop's order, the last page of each opened one, pictures by id       |
| `transcripts` | Chat items per thread or sub-thread with paging; approvals, queue count and sub-threads |
| `alerts`      | The in-app alert banner's current alert, raised from `threadUpdated`, `turnEnded` and `jobsChanged` events |
| `simulators`  | The computer's simulators and emulators, and why some are missing                       |
| `push`        | The phone's permission, the desktop that is registered, the last error                   |
| `server-settings` | The paired desktop's settings view; `serverSettingsChanged` events replace it       |
| `pull-requests` | The last pull request list and each opened pull request, kept for offline reading     |
| `git`         | The last git status per thread, read by the header menu and the git screens             |
| `inbox`       | The desktop's Inbox groups and count, replaced by each `inboxChanged` event             |
| `jobs`        | The board, job cards by id, opened jobs, how far the finished ones were read        |
| `issues`      | The places issues come from and the last list, kept for offline reading                 |
| `schedules`   | The desktop's schedules, replaced by `schedulesChanged`, each opened one's runs and details |
| `worktrees`   | The worktree lists by project, and their sizes, which come later                        |
| `project-pictures` | Project pictures by id                                                             |
| `composer`    | Per thread: the queue, the model, effort and access with their options, suggested prompts |
| `drafts`      | The unsent message of each thread, so a rewound prompt or a bot's suggestion has a place while its screen is closed |
| `changes`     | The last answer per thread and scope, shown while a new one loads                       |
| `notes`       | Notes to the agent per thread; saved by `src/connection/notes.ts`                       |

What fills them is in [connection](connection.md). The terminal and file screens are shown only when the desktop's
`hello` lists the `terminal.v1` or `files.v1` capability. Inbox, Jobs, Automations, Pull requests and Issues are in the drawer when
the desktop has `inbox.v1`, `jobs.v1`, `schedules.v1`, `pullRequests.v1` and `issues.v1`, and Bots when it has `bots.v1` and at least one bot, read from the last hello it sent (kept on its record), so
they stay while it is offline. The parts of a thread follow the data too: the queue, the controls, the changes card and
each thread action are shown only when the desktop sent them, so threads from another environment have fewer.
`automations.v1`, `projects.v1`, `worktrees.v1`, `search.v1` and `sessions.v1` show what their name says, each on its own.
`simulators.v1` shows Simulators in the drawer and **Open simulator** in a thread's menu.

## File previews

`src/features/files/file-view.tsx` shows the code, or `src/features/previews/` when the desktop has `filePieces.v1` and the
type has a preview ([design](../../../../docs/file-previews-design.md)).

- `file-copy.ts` fetches the file in pieces into the cache folder. Only a database stays on the computer.
- Pictures, video, audio and Markdown are native views. HTML and PDF are in a plain WebView.
- Everything else is in `viewer-dom.tsx`, an [Expo DOM component](https://docs.expo.dev/guides/dom-components/) around
  `packages/viewers`, which the desktop uses too. It gets the bytes, the colours and its few translated messages as
  props, because it runs in a web view of its own.
- DOM components need `react-native-web` and a `babel-preset-expo` as new as the Expo CLI's; an older preset gives the
  bundler a path it cannot open.

## Mock desktop

Start Metro with `EXPO_PUBLIC_MOCK_DESKTOP=1` to work without a computer. `src/dev/mock-desktop.ts` replaces the socket
with an in-memory one and speaks the real protocol, with sample threads, files and a shell. Jobs and issues are in
`mock-jobs.ts`, `mock-job-data.ts` and `mock-issues.ts`, automations in `mock-automations.ts`, projects and worktrees in
`mock-projects.ts`, searches and sessions in `mock-search.ts`, simulators in `mock-simulators.ts`, the agent settings in
`mock-agent-settings.ts`, push in `mock-push.ts`. The project's `samples` folder has a file for each shared viewer. A prompt with "fail" or "limit" in it ends that way. Some looks there change once on purpose. The welcome screen then shows **Use the demo desktop**. Mock pairings are stored under their own keys, apart from real ones.

Release bundles leave the mock out only because every load of it is a dynamic `import()` behind an inline
`process.env.EXPO_PUBLIC_MOCK_DESKTOP` check. Keep that shape.

## Generated files

`scripts/xterm-assets.mts` writes `src/features/terminal/xterm-assets.generated.ts` (xterm inlined as strings for the
WebView). It runs on install and before the package's start, build and check scripts; the file is not committed.

## Development builds

The app runs as a development build with `expo-dev-client`, not in Expo Go
([ADR 0018](../../../../docs/adr/0018-native-development-builds.md)). How to make one: [release](release.md).
