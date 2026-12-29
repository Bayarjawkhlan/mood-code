# Desktop architecture

A Tauri 2 window around a React single-page app. Rust owns every file, process and network call; the web view owns the
app's state and decides what happens next.

## Entry files

| File                      | Does                                                                                          |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| `src-tauri/src/main.rs`   | Runs Mood Code's MCP server when started with `--memory-mcp`; otherwise fixes `PATH` and runs |
| `src-tauri/src/lib.rs`    | `run()`: plugins, managed state, startup work, and the `generate_handler!` list               |
| `src/main.tsx`            | Loads the saved state with `hydrate()`, then renders, so saved threads never flash            |
| `src/routes/__root.tsx`   | The app shell, and where the app-wide watchers start (remote, scheduler, updates, memory, …)  |

The folders behind them are in [UI structure](../rules/ui/structure.md) and
[Rust structure](../rules/rust/structure.md).

## Routes

- `/`: redirects to `/inbox`. At launch it first remembers what the focused split last showed, so Threads returns
  there. A new thread starts in the New thread dialog (`features/new-thread`), which opens over any page.
- `/threads`: a layout route that renders the thread splits, or an empty state with New thread when none is open. Its children (a thread, a sub-thread) have no component:
  the URL only says what the focused split shows. Thread tabs and page tabs are `features/tabs/store.ts`, saved in
  `state.json`; a tab is a thread or page that is open, and splits are a view of the focused tab's thread beside
  others.
- `/inbox`, `/jobs`, `/schedules`, `/skills`, `/memory`, `/plugins`: full pages that replace everything right of the rail
  (`fullPageOfPath` in `features/shell/pages.ts`). Leaving one returns to the last workspace URL. The open schedule,
  tab and run card are `view` in the schedules store, not the URL; a link to a schedule run's thread redirects there.
  Likewise the Memory page's open note, folder and draft live in the memory store; its route's `onEnter` records the
  visit for the changed-note dots.
  `/skills` is Agent Hub: its section, agent filter, open file with its draft, Agent Sync result and pending plan live
  in `features/agent-hub/store.ts`, the last skill scan in the skills store. While the page is mounted Rust watches
  the skill folders (`skills_scan` starts it, `skills_unwatch` stops it) and the agent files (`hub_watch` /
  `hub_unwatch`, event `hub-changed`).
- `/ide`: an IDE window (spec `desktop/0039`), one per project, label `ide-<hash>`. Rust passes the project's
  location key in `window.__MOOD_IDE_KEY__` (`lib/window.ts`), and the root route renders `features/ide-window`
  instead of the shell. It reads `state.json` but never saves it (`save_state` refuses any window but `main`);
  settings and keybindings travel between windows on the `state-sync` event, and Settings open in the main window.
- Settings is a page tab (`/settings`, in `PAGES` but not `GO_PAGES`, so it has ⌘, instead of a ⌥⌘ digit).
- `/setup`: the first-run setup (`features/setup`), without rail, title row or tab: the root route renders only its
  outlet there. At launch `/` goes to it while `isSetupNext()` (`features/setup/utils.ts`) says so. `isDone` in
  its store is false only after `hydrate()` found no `state.json` and none set aside (`state_was_kept`). A state without a `setup` entry counts as done.
- `/bots/$botId`: a bot's page (`features/bots`). `PAGES` has one `bot` entry so `/bots/…` is a full page; each open
  bot is its own tab (`botIds` in the tabs store), and its section is `sections` in the bots store, not the URL. A
  bot's chat is a thread with `bot.role: 'chat'`, hidden like a schedule run; `/threads/<its id>` redirects to the
  bot page.

## State

- Zustand stores in the web view hold the state. `src/lib/persist.ts` saves the persisted part to `state.json`, shortly
  after a store changes, with a version number and migrations ([ADR 0005](../../../../docs/adr/0005-json-state-file.md)).
- `state.json` is in the app data folder (`src-tauri/src/app/store.rs`). A file that can't be read is moved aside to
  `state.json.bak-<time>` and the app starts fresh. Before a newer version first saves, the old file is copied once to
  `state.v<N>.json`; renaming it back is the way to return to the older app.
- Rust keeps its own files beside it, such as `providers.json`, `remote.json`, `environments.json`, `automations.json` and `bots.json`. Folders the
  user opens (schedules, the memory vault) are in `~/.mood-code`.
- Remote environments' projects and threads sit in the workspace store with an `environmentId` and
  `<environment id>~<remote id>` ids; `persist.ts` leaves them out, and they are read again on every connect. Their
  `path` is a `moodenv://` root (`features/environments/mirror.ts`) that no local command accepts; code that touches
  the disk checks `isRemotePath` and goes through the environment or refuses with "Not available on remote
  environments yet".
- A location key (`activeProjectKey`, terminal tabs, editor scope) is a project id, a scratch folder, or a worktree
  thread's worktree folder (`thread.worktree.path`); `worktreeOfKey` finds the thread and its project behind one.
- While its server listens, Rust writes `listening.json` (pid, port, key, name, version) to the data dir for SSH
  clients, and removes it when the server stops.
- A `state.json` from a newer version, or one that fails to read, is never moved or written: the app starts empty, says
  so, and saves nothing in that run. Rust's own files follow the same rule through `read_own_file` (`app/store.rs`);
  only a file that is not valid is set aside as `<name>.bad-<time>`.
- A dev build (`tauri dev`, or any debug build) adds `.dev` to the app identifier and uses `~/.mood-code-dev`
  (`app/store.rs`, `tauri.dev.conf.json`). It keeps its keys in files instead of the keychain and never updates itself.
- One copy runs per identifier (`tauri-plugin-single-instance`): opening the app again shows the running window. A copy
  with its own `MOOD_CODE_DATA_DIR` may run beside it.
- `MOOD_CODE_DATA_DIR` moves both folders, so a test run never touches real data.
- `MOOD_CODE_MACHINE_NAME` replaces the macOS computer name the app shows to paired devices and other computers.

## Commands and events

Every call goes through `ipc` in `src/lib/ipc.ts`. A command that streams gets its own channel: agent sessions,
terminals, search, downloads and the phone bridge. Broadcasts are global events: `fs-changed` and `menu-command` (sent only to their window, so heard
with the window's own `listen`), `open-settings`, `state-sync`, `quit-requested`, `quit-hold-released`, `schedule-fired`, `automation-events`, `automation-status`, `bot-trigger-fired`, `schedule-files-changed`, `skills-changed`, `bots-changed`, `bots-github-changed`, `bot-requests`, `cli-history-changed`, `limit-resume-due`,
`pomodoro-state`, `pomodoro-message` and `remote-changed`. When to use which: [IPC](../rules/rust/ipc.md).

## Processes and background work

- **Agents**: `SessionHost` (`src-tauri/src/agents/host.rs`) keeps a long-lived CLI process, or a session on a shared
  server, per thread, and streams its events to the web view. See [Agent CLIs](../rules/rust/agents.md).
- **Terminals**: pty shells owned by `src-tauri/src/terminal/`.
- **Timers and triggers**: schedules, GitHub events, web calls and usage-limit resumes are watched in
  `src-tauri/src/automation/`, which only emits an event; the web view starts the run
  (`src/features/schedules/engine.ts` decides, `runs.ts` starts). Closing the window hides it to the tray, so the web view stays alive.
- **Pomodoro**: `src/features/pomodoro/engine.ts` decides, as pure functions over one phase. Only the main window runs the
  timer; an IDE window mirrors it from `pomodoro-state` and answers with `pomodoro-message`, and drops the break layer
  when it hears nothing for a minute. The layer and the tour are native modal dialogs (`components/cover-dialog.tsx`), so
  anything that must be answered while one is up calls `leaveCovers` (`features/shell/covers.ts`) first.
- **Jobs**: the board and what starts next are in `src/features/jobs/engine.ts`, pure functions over the saved jobs and
  the thread tree. A job stores what was last intended; its column and reason are always derived, so never store them.
  `begin` in `runner.ts` is the only place that gives a job an agent. Only the main window runs it. Between a hand-in and
  To review, `gate.ts` decides (check, review, send back, needs the user) and `gatekeeper.ts` acts. A result counts only
  for the commit it was made from. `jobs/changes.rs` reads a job's change through a repository of its own, so the config,
  attributes and index an agent left can't hide anything, and `jobs/clean.rs` makes the copy the check and the reviewer
  get. Never run a check that counts in the agent's folder. Reviewers and planners are hidden threads with `helper` set: they open read only in
  Rust (`SessionOptions::locked`), work in a scratch folder and get one tool. Check commands run in `src-tauri/src/jobs/`.
  A job's `kind` only shows on its card and picks how it starts; what it is spared is decided by `change.kind`, which
  `gatekeeper.ts` takes from the files. A Research job (`isReadOnly`) has a locked thread in the project folder, so its
  changes are never read there. Its report is `reports/<job id>.md` in the data folder (`jobs/reports.rs`).
  Finished jobs are merged one at a time per project by `landing.ts`, which writes each step down before taking it;
  `jobs/land.rs` does the Git side and moves branches only by compare-and-swap (`docs/adr/0027`).
- **Phone server**: off until turned on in Settings → Devices ([phone remote](../rules/rust/remote.md)).
