# 0002. Workbench overhaul

**Date**: 2026-12-04
**Status**: Accepted
**UI**: yes
**Platform**: macOS first (custom title bar is macOS only; Windows/Linux keep the native frame)

## Summary

The MVP works but looks and feels like a prototype. This spec makes Mood Code feel like a mature tool: one dark theme
taken from the owner's Cursor theme, a custom title bar, a flat session list like T3 Code, settings in a dialog, a
VS Code-like file tree, long-lived CLI connections with a queue, rewind and fork, a real composer with a model picker
across accounts, usage limits, rich git actions, shortcuts, a terminal and a formatter. It ships in three phases,
one pull request each: A (look and shell), B (session engine), C (tools).

## Context

The owner compared the MVP with T3 Code and Cursor and listed 23 changes (grill of 2026-12-04, 38 decisions, all
settled; terms in [GLOSSARY.md](../../../../GLOSSARY.md)). The main complaints: settings replace the session view and
look cheap; sessions are grouped by project; the native title bar wastes space; git support is a file list; each
prompt is a one-shot CLI run, so there is no stop-and-steer, queue, rewind or fork; the composer is a plain textarea;
14 colour themes nobody asked for.

Facts gathered during the grill (sources in the factory ledger log):

- Owner's theme is "Theme" by tal7aouy 3.1.0 (One Dark style): editor `#282c34`, sidebar/tabs inactive `#21252b`,
  foreground `#abb2bf`, borders `#3e4452`, line highlight `#2c313c`, list hover/active `#2c313a`, selection
  `#67769660`, input `#1d1f23`, button `#404754`, line numbers `#495162` / active `#abb2bf`. Syntax: comment
  `#7f848e`, keyword/storage `#d55fde`, string `#89ca78`, number `#d19a66`, function `#61afef`, support function
  `#2bbac5`, type/class `#e5c07b`, variable/tag/property `#ef596f`, attribute `#d19a66`, operator `#abb2bf`
  (arithmetic/comparison `#2bbac5`), punctuation `#abb2bf`. Terminal ANSI: black `#3f4451`, red `#e05561`, green
  `#8cc265`, yellow `#d18f52`, blue `#4aa5f0`, magenta `#c162de`, cyan `#42b3c2`, white `#d7dae0`; bright: `#4f5666`,
  `#ff616e`, `#a5e075`, `#f0a45d`, `#4dc4ff`, `#de73ff`, `#4cd1e0`, `#e6e6e6`. Git colours (not in the theme; One
  Dark defaults): modified `#e5c07b`, untracked/added `#89ca78`, deleted `#ef596f`, ignored `#5c6370`.
- File icons: Material Icon Theme (MIT), as in the owner's Cursor.
- Claude CLI: `rate_limit_event` in stream-json carries 5-hour and weekly utilisation (0–1) and reset times after
  each model call. `GET https://api.anthropic.com/api/oauth/usage` (Bearer OAuth token, header
  `anthropic-beta: oauth-2025-04-20`) returns `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet` and
  `model_scoped[]` (per-model weekly, e.g. Fable). Undocumented. Token lives in the macOS keychain, service
  `Claude Code-credentials` (default config dir) or `Claude Code-credentials-<first 8 hex of sha256(abs config dir)>`
  for a custom `CLAUDE_CONFIG_DIR`. A second account = a second `CLAUDE_CONFIG_DIR`.
- Claude subagent messages carry `parent_tool_use_id` (the Task/Agent `tool_use.id`). `/btw` is a
  `side_question` control request in `--input-format stream-json` mode.
- Codex: `codex app-server` JSON-RPC has `account/rateLimits/read` (primary/secondary `usedPercent`,
  `windowDurationMins`, `resetsAt`) and `account/rateLimits/updated`. A second account = a second `CODEX_HOME`.
  Spawned agents appear as `collab_tool_call` items.
- Commit messages: `claude -p --model haiku --output-format text --max-turns 1 --tools ""` with a system prompt and
  the truncated diff on stdin, run from a neutral cwd; or `codex exec --ephemeral`.

## Requirements

### User stories

- As a developer running several agents, I want every session in one list with its project, agent, live run time
  and age, so I can see at a glance what is running and what finished.
- As a developer, I want to stop, queue, edit, rewind and fork conversations, so I steer agents instead of starting
  over.
- As a developer with two Claude subscriptions, I want to pick the account and model per prompt and see each
  account's usage left, so I never stall on a limit.
- As a developer, I want commit-and-push with a generated message, a terminal and VS Code shortcuts in the same
  window, so I do not switch apps.

### Acceptance criteria

#### Phase A: look and shell

- **AC-A1 Theme**: The app has exactly one theme with the colours above: app background and editor `#282c34`, sidebar
  `#21252b`, text `#abb2bf`, borders `#3e4452`. Syntax colours in the editor and in chat code blocks match the token
  colours above for TS/TSX, Rust, JSON, CSS, Markdown, Python. No theme, light/dark or "Appearance" control exists
  anywhere. ADR 0007 is Superseded by ADR 0008.
- **AC-A2 Title bar**: No native title bar text strip. The macOS traffic lights sit inside the sidebar's top row,
  followed by a sidebar toggle, the app mark with "Mood Code", and back/forward buttons (router history). The main
  area's top bar shows `<project avatar> project / session title` (or "New session") on the left and toggle buttons
  for sidebar, terminal (disabled until phase C) and editor panel on the right. Dragging any empty part of either
  top row moves the window; double-click zooms.
- **AC-A3 App icon**: The bundle icon is the "MD" mark: an M and a D whose bowl holds two overlapping o's, on a dark
  rounded square. The source SVG is committed; all sizes are regenerated from it. Two alternative variants are kept
  next to the source for the owner to swap.
- **AC-A4 Settings dialog**: ⌘, and the gear (sidebar footer) open settings as a large modal over the current page;
  the session stays mounted behind it. Left nav grouped (phase A shows Editor and Agents; General arrives with notifications in phase B, since no section
  ships a row without a working effect); header breadcrumb
  "Settings / <section>", "Restore defaults" for the section, close (✕, Esc). Rows: title + description left, control
  right, inside bordered cards with hairline dividers. A search box filters rows across sections. The `/settings`
  route is gone.
- **AC-A5 Tone**: 13px UI text, muted labels, no colour swatches, plain switches/selects; popovers, sidebar and chat
  use the same density.
- **AC-A6 Flat session list**: Sessions appear in one list, newest activity first, without project headers. Row line
  1: project avatar (image or 2-letter initials on a colour derived from the name; dashed placeholder for no-project),
  project name, compact time on the right ("now" while running, otherwise `4m`, `1h`, `3d` since the last turn ended,
  full date-time on hover). Line 2: title. Line 3: status ("Running · 3m 12s" ticking every second, "Worked 4m 10s",
  "Failed", "Stopped", or nothing before the first turn) and the agent's logo (Claude or Codex) on the right.
- **AC-A7 Project image**: When a project is added, the app looks for an icon (`favicon.*`, `public/favicon.*`,
  `public/icon.*`, `public/logo.*`, `app/icon.*`, `src/app/icon.*`, `assets/icon.*`, `src-tauri/icons/icon.png`,
  `icon.png`; svg/png/ico/jpg/webp, max 512 KB) and uses it as the avatar. "Change image…" and "Reset image" in the
  project's menu override it.
- **AC-A8 New-session palette**: ⌘N and the "New session" button open a centred palette: search, "Projects" (pinned
  first, then most recently used; avatar, name, path, `⌘1`–`⌘9`), "No project" (`⌥⌘N`), footer hints. Enter opens the
  start page "What should we build in **<project>**?" with the composer focused; the session is created on first
  send.
- **AC-A9 No-project session**: Runs in `<app data>/scratch/<session-id>/` (created on first send). Files and Source
  control show "No project".
- **AC-A10 Project filter**: The avatar button next to search opens a popover: search, Add project, All projects, No
  project, project list with pin and gear (rename, change/reset image, reveal in Finder, remove) on hover. Choosing
  filters the list and is remembered. Empty filtered list: "No active sessions in <name>" and "Show all projects".
- **AC-A11 Snoozed and Settled**: They are the last rows of the list, Snoozed above Settled, each with a count and
  only when non-empty. Collapsed, they stick to the bottom of the viewport when the list overflows. Clicking expands
  compact rows below (avatar, title, time; Restore and Delete on hover for settled, Wake for snoozed); the header then
  scrolls with the list. Settle and Snooze stay on row hover.
- **AC-A12 Sidebar views**: Sessions / Files / Source control switch stays. Files and Source control always show the
  project of the last selected session (no separate active-project picker).
- **AC-A13 File tree**: Material Icon Theme icons for files and folders (named folder icons, open/closed variants);
  indent guides; git colours on names (modified, untracked, deleted, ignored dimmed) and a dot on folders containing
  changes; while scrolling, ancestor folders of the top visible row stack at the top (sticky), each clickable to
  scroll to it.
- **AC-A14 Editor panel auto-hide**: With no tab open the editor panel is not rendered and chat takes the width.
  Opening a file shows it; closing the last tab hides it. Its width is remembered. The top-bar toggle and ⌘⌥B show or
  hide it manually (showing with no tabs shows an empty state with "⌘P to open a file").
- **AC-A15 Migration**: Existing `state.json` (version 1) loads: projects and sessions keep their ids, titles and
  items; missing fields get defaults; the old `theme`/`mode` settings are dropped. Nothing is lost.

#### Phase B: session engine

- **AC-B1 Persistent connection**: Each session with a run in progress (or used in the last 10 minutes) has one
  long-lived CLI process: Claude in `--input-format stream-json --output-format stream-json` mode with the control
  protocol; Codex as `codex app-server` (JSON-RPC). Idle processes close after 10 minutes; the next prompt restarts
  and resumes transparently. Old sessions resume from their saved CLI session id.
- **AC-B2 Streaming**: Assistant text streams in as it is generated; tool calls show live with their output when
  done.
- **AC-B3 Stop**: ⌘. or Stop interrupts the current turn without killing the conversation; the turn ends "Stopped".
- **AC-B4 Queue**: Enter while a turn runs adds the prompt to a waiting list above the composer. Items can be edited,
  deleted, reordered by drag, or "Send now" (interrupts the current turn, sends that item). When a turn ends the next
  item is sent. Stop leaves the queue intact.
- **AC-B5 Edit and rewind**: Hovering a past user prompt shows Edit. The "Edit from here?" dialog offers Cancel,
  "Revert files too" and "Revert and keep changes" (default). The conversation is cut to before that prompt (both in
  the UI and in the CLI conversation), and the prompt's text and images return to the composer. "Revert files too"
  restores files changed since then (app-owned git checkpoints, both providers); in a folder that is not a git
  repository the button is disabled with a tooltip saying why.
- **AC-B6 Fork**: Session menu "Fork session" creates a new session with the full history ("<title> (fork)"); "Fork
  from here" on a message copies history up to it. The fork continues independently in the CLI.
- **AC-B7 Composer**: CodeMirror-based: live Markdown styling; Enter in a list item continues the list ("2.", "-"),
  Enter on an empty item exits it; otherwise Enter sends, Shift+Enter newline, ⌘Enter always sends. `@` opens fuzzy
  file mention; `/` opens the CLI's own command list (including `/btw`). Images by paste, drop or the clip button show
  as thumbnails with ✕ and are sent to the CLI as images. ↑ in an empty composer recalls earlier prompts.
- **AC-B8 Microphone**: The mic button dictates on-device with a local Whisper model (no API key; the ~150 MB model
  downloads on first use with progress); text lands in the composer; click again to stop. Settings → Voice picks the language (default: system).
- **AC-B9 Model picker**: The composer's model button opens a popover: left rail ★ Favorites then one icon per
  connected account (badge + account name on hover); middle the account's models as reported by the CLI, searchable,
  ★ to favourite, `⌘1`–`⌘9`; right the reasoning levels the model supports with "Default" marked; footer Standard/Fast
  (only where supported), Ultracode (Claude only), access level. The choice is stored per session; new sessions use
  the last choice.
- **AC-B10 Account switch**: Picking a model on another account of the same provider moves the conversation to that
  account and continues it. Models of the other provider are greyed out with "Start a new session with this model".
- **AC-B11 Accounts and usage**: Settings → Accounts & usage lists accounts per provider (default ones detected; "Add
  account" points at a config folder and shows the sign-in command if it is not signed in). Each account shows bars:
  Session (5h) % left with reset countdown, Weekly % left with countdown, and per-model weekly bars when reported.
  Values update after every run and on open (Claude via the usage endpoint after a one-time keychain "Always Allow";
  Codex via `account/rateLimits/read`); a denied keychain read shows the last value with its age.
- **AC-B12 Sub-sessions**: A subagent started by the agent shows as a card in the parent chat (name, task, running/
  done); clicking opens `/sessions/:sessionId/:subSessionId` with its transcript. `/btw <question>` asks a side
  question without interrupting the main turn; its answer is a side-chat sub-session. The session header has a
  dropdown listing all sub-sessions.
- **AC-B13 Notifications**: Settings → General: "System notification" (session finishes, fails or needs input while
  the app is unfocused) and "In-app toast" (another session finishes), both on by default. Rows with unseen results
  show a dot until opened.
- **AC-B14 CLI-driven options**: Models, reasoning levels, fast mode and slash commands come from the CLI at runtime;
  hard-coded lists are only fallbacks when the CLI cannot be reached.

#### Phase C: tools

- **AC-C1 Git popover**: A Git button in the top bar opens a popover: branch (switcher with search, checkout, create);
  "Commit & push" (stages all, generates a conventional-commit message with the default agent's cheapest model,
  commits, pushes; dropdown: Commit only, Push only, Edit message first, Commit, push & open PR via `gh` when
  installed); "Changes vs origin" with `+N −M`; "Open in" Finder, Cursor, VS Code, Terminal. Each action reports
  progress and errors in a toast.
- **AC-C2 Source control view**: Changed files with `+/−` per file and stage, unstage, discard (with confirm) on hover;
  clicking opens a diff tab (side-by-side or inline toggle, `@codemirror/merge`).
- **AC-C3 Commit message setting**: Settings → Source control: "Always let me edit the message first" and the
  message style hint.
- **AC-C4 Shortcuts**: VS Code defaults: ⌘P quick open, ⌘⇧P command palette, ⌘B sidebar, ⌘J terminal, ⌘⌥B editor
  panel, ⌘, settings, ⌘N new session, ⌘W close tab, ⌘⇧[ / ⌘⇧] previous/next tab, ⌘⇧E Files, ⌘⇧G Source control, ⌘S
  save, ⇧⌥F format, ⌘Enter send, ⌘. stop. All are commands in one registry; the command palette lists every command
  with its keys.
- **AC-C5 Keybindings settings**: Settings → Keybindings lists every command; click to record a new combination;
  conflicts are warned; reset one or all. Changes apply immediately and persist.
- **AC-C6 Terminal**: ⌘J toggles a terminal panel under chat and editor (full width right of the sidebar). Tabs, new,
  split, kill. Starts the login shell in the current session's project folder through a real PTY; xterm.js with the
  theme's ANSI colours. A button moves the panel to the right side and back. Settings → Terminal: font size, shell.
- **AC-C7 Formatter**: Format on save (Settings → Editor, default on) and ⇧⌥F. JS/TS/JSX/CSS/SCSS/HTML/JSON/Markdown/
  YAML use the project's own Prettier or Biome when installed, else bundled Prettier honouring `.prettierrc`; Rust
  `rustfmt`, Go `gofmt`, Python `ruff format`. Opening a project whose languages need a missing formatter shows a
  dialog ("This project has Python files. Install Ruff to format them?") with Install (runs the official installer,
  shows progress) and Not now (remembered per project).

### Out of scope

In-app tool approvals ("Ask" access level), Warp-style terminal blocks and history suggestions, Windows/Linux custom
title bar, formatters beyond the listed languages, project scripts, AI session titles.

## Decision

**Chosen option**: build on the existing Tauri/React/CodeMirror stack; replace one-shot runs with long-lived CLI
processes (ADR 0009); one fixed theme (ADR 0008).

### Contracts between slices

- `useSettingsDialog` (in `features/settings/store.ts`): `{ isOpen, section, open(section?), close() }`. The sidebar
  gear and ⌘, call `open()`. `<SettingsDialog />` (`features/settings/components/settings-dialog.tsx`) is mounted once
  in `__root.tsx`.
- `useLayout` (in `features/shell/store.ts`, owned by A-S1): `{ sidebarOpen, editorOpen: 'auto' | 'shown' | 'hidden',
  terminalOpen, terminalPosition: 'bottom' | 'right' }` plus toggles. The editor panel is visible when
  `editorOpen === 'shown'` or (`'auto'` and at least one tab is open). A-S2 adds its fields to `persist.ts`.
- The title row (traffic-light inset, sidebar toggle, mark, back/forward) is a shell component rendered by
  `__root.tsx` above `<AppSidebar />`; the sidebar itself starts at its view switch. When the sidebar is hidden, the
  title row content moves into the main top bar.
- Theme removal: A-S1 removes the `applyAppearance` call from `__root.tsx` and sets the dark class statically in
  `index.html`; A-S4 deletes `theme`/`mode` from settings types, defaults, constants and utils.
- Session timing fields on `Session`: `turnStartedAt: number | null`, `lastTurnEndedAt: number | null`,
  `lastTurnDurationMs: number | null`, `lastTurnStatus: 'done' | 'failed' | 'stopped' | null`. Set by
  `features/sessions/utils.ts` around each run.
- `Project` gains `image: string | null` (a data URL, set by `ipc.projectIcon(path)` or the user) and
  `pinned: boolean`, `lastUsedAt: number | null`. `Session.projectId` becomes `string | null` (null = no project);
  `Session.scratchPath: string | null`.
- The active project is derived: the project of the session in the URL, else the last selected session's project
  (`lastSessionId` persisted in the workspace store).
- New commands (phase A): `project_icon(root) -> Option<String>` (data URL), `scratch_dir(session_id) -> String`
  (creates it), in `src-tauri/src/projects.rs`.

## Build plan

Each phase is one PR. Within a phase, slices in one wave own disjoint files; builders run in parallel in the same
worktree, so type errors in files owned by a parallel slice are expected until the wave lands.

### Phase A (wave A1, then integration A2)

| Slice | Does | Owns | ACs |
| --- | --- | --- | --- |
| A-S1 Shell | Single theme tokens; CodeMirror and shiki colours; title bar (overlay, traffic-light inset, drag regions, back/forward); top bar with breadcrumb and panel toggles; editor auto-hide; ⌘, and ⌘⌥B wiring; `useLayout`; ADR 0008; theming rule | `src/styles/globals.css`, `src/routes/__root.tsx`, `src/lib/highlighter.tsx`, `src/features/editor/**`, `src/features/shell/**` (new), `index.html`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/**`, `docs/adr/0007-*`, `docs/adr/0008-*`, `apps/desktop/docs/rules/ui/theming.md`, `apps/desktop/docs/rules/ui/editor.md` | A1, A2, A5, A14 |
| A-S2 Sessions | Flat list, rows with timing and agent logo, filter popover, Snoozed/Settled sticky groups, new-session palette, start page, no-project sessions, project image, timing fields, state migration v2, `useLayout` store body, projects Rust module | `src/features/sidebar/**`, `src/features/workspace/**`, `src/features/sessions/**`, `src/routes/index.tsx`, `src/routes/sessions/**`, `src/lib/persist.ts`, `src/lib/ipc.ts`, `src-tauri/src/projects.rs`, `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml` | A6–A12, A15 |
| A-S3 File tree | Material icons, indent guides, git decorations, sticky ancestors | `src/features/files/**`, `src/features/git/**` (read additions only), `public/icons/**` or package assets | A13 |
| A-S4 Settings | Settings dialog shell, sections General/Editor/Agents, search, restore defaults; remove theme/mode settings; delete `/settings` route; `useSettingsDialog` | `src/features/settings/**`, `src/routes/settings.tsx` | A4, A5 |
| A-S5 Icon | MD/oo mark SVG, 3 variants, regenerate `src-tauri/icons/*` | `src-tauri/icons/**`, `docs/specs/desktop/0002-workbench-overhaul/icon/**` | A3 |

### Phase B

Protocol facts (lookup of 2026-12-04 against claude 2.1.335 and codex-cli 0.172.0; T3 Code source as reference):

- **Claude** long-lived process: `claude -p --input-format stream-json --output-format stream-json --verbose
  --include-partial-messages --replay-user-messages [--model M] [--effort E] [--permission-mode P] [--resume ID]`, env
  `CLAUDE_CONFIG_DIR` per account (unset for the default account). Control envelope:
  `{"type":"control_request","request_id","request":{"subtype",…}}` → `{"type":"control_response","response":{
  "subtype":"success","request_id","response":{…}}}`. `initialize` returns `commands[]` (`name, description,
  argumentHint`), `account` (`email, organization, subscriptionType`), `models[]` (`value, displayName, description,
  supportsEffort, supportedEffortLevels, supportsFastMode`), `fast_mode_state`. Other requests: `interrupt`,
  `set_model {model}`, `set_permission_mode {mode}`, `apply_flag_settings {settings:{effortLevel, fastMode,
  ultracode}}`, `list_models`, `side_question {question}` → `{response}`, `cancel_async_message {message_uuid}`.
  User messages on stdin: `{"type":"user","uuid","parent_tool_use_id":null,"message":{"role":"user","content":[
  {"type":"image","source":{"type":"base64","media_type","data"}},{"type":"text","text"}]}}`; the app stamps its own
  uuid. A user message sent during a turn is queued by the CLI; the app keeps its own queue instead and only sends
  when idle (Send now = `interrupt` then send). Rewind the conversation: restart with `--resume ID
  --resume-session-at <uuid of the message before the edited prompt>`. Fork: `--resume ID --fork-session` (plus
  `--resume-session-at` for "fork from here"). Partial messages give streaming text deltas. Subagent messages carry
  `parent_tool_use_id`. `rate_limit_event` carries usage.
- **Codex**: one `codex app-server` (stdio JSON-RPC, `experimentalApi: false`) per account (`CODEX_HOME`), many
  threads per server. `initialize {clientInfo, capabilities}` + `initialized`; `thread/start {model, cwd,
  approvalPolicy:"never", sandbox}`, `thread/resume {threadId}`, `thread/fork {threadId, lastTurnId?}`,
  `thread/revert {threadId, beforeTurnId}`, `thread/turns/list`, `turn/start {threadId, input[], model, effort,
  serviceTier, sandboxPolicy}` (input `text`, `localImage {path}`), `turn/interrupt {threadId, turnId}`, `turn/steer`
  (not used; app queue instead), `model/list` (`id, displayName, supportedReasoningEfforts, defaultReasoningEffort,
  serviceTiers [{id:"priority", name:"Fast"}]`), `account/read`, `account/rateLimits/read` and the
  `account/rateLimits/updated` notification. Streaming: `item/started|completed`, `item/agentMessage/delta`,
  `item/commandExecution/outputDelta`, `turn/started|completed`; spawned agents are `collabAgentToolCall` items.
- **File revert** for both providers uses the app's own git checkpoints: before each turn the app records the work
  tree as a commit object (temporary index, `git write-tree` + `commit-tree`, ref `refs/mood-code/checkpoints/
  <session>/<turn>`), never touching the user's index, stash or branches; "Revert files too" restores tracked and
  untracked files to that tree. Not a git repo: the button is disabled ("This folder is not a git repository").
- **Voice**: `getUserMedia` in the web view → 16 kHz mono PCM → Rust; transcription with `transcribe-rs`
  (`whisper-cpp` + `whisper-metal`) and a Whisper `base` model (~150 MB) downloaded on first use with progress;
  Info.plist gets `NSMicrophoneUsageDescription`. macOS Speech framework rejected: raw unsafe bindings and unreliable
  inside WKWebView. This is the Q31 fallback the owner accepted.
- **Ultracode** is Claude-only (`apply_flag_settings {ultracode:true}`); Codex has no equivalent toggle.
- Approvals stay off: Claude `--permission-mode` from the access level as today; Codex `approvalPolicy:"never"` with
  the sandbox from the access level.

Wave B1 (Rust + composer editor), then wave B2 (frontend wiring):

| Slice | Does | Owns | ACs |
| --- | --- | --- | --- |
| B-S1 Agent host | Long-lived processes per provider/account, unified event stream, commands: `session_open`, `session_send`, `session_interrupt`, `session_rewind`, `session_fork`, `session_side_question`, `session_set_options`, `session_close`, `provider_catalog` (models, efforts, fast, commands per account); idle close after 10 min; ADR 0009; agents rule doc | `src-tauri/src/agents/**`, `src-tauri/src/lib.rs`, `src/lib/ipc.ts`, `docs/adr/0009-*`, `apps/desktop/docs/rules/rust/agents.md`, `apps/desktop/docs/rules/rust/ipc.md` | B1, B2, B3, B6, B12 (backend), B14 |
| B-S2 Accounts, usage, checkpoints | Account detection and add (config dirs, signed-in check), usage readers (Claude events + OAuth endpoint via keychain; Codex `account/rateLimits/read`), git checkpoints create/restore | `src-tauri/src/accounts.rs`, `src-tauri/src/usage.rs`, `src-tauri/src/checkpoints.rs` (reports its `lib.rs` lines and `ipc.ts` wrappers to the foreman) | B5 (files), B10, B11 (backend) |
| B-S3 Voice backend | Model download with progress, PCM transcription command | `src-tauri/src/voice.rs`, `src-tauri/Info.plist` (reports `lib.rs`/`ipc.ts` lines) | B8 (backend) |
| B-S4 Composer editor | CodeMirror composer component: Markdown styling, list continuation, Enter/Shift+Enter/⌘Enter, `@` mentions (file list via existing `ipc.listFiles`), `/` commands (list passed in as a prop), image paste/drop/attach thumbnails, prompt history, mic button UI (calls a passed-in `onDictate`) | `src/features/composer/**` (new) | B7, B8 (UI) |
| B-S5 Session engine UI | Frontend session engine on the new commands: streaming render, queue UI, stop, Edit from here dialog, fork, sub-session route `/sessions/$sessionId/$subSessionId` and cards, notifications, unread dots; mounts the composer | `src/features/sessions/**`, `src/features/workspace/**`, `src/routes/sessions/**`, `src/routes/index.tsx`, `src/lib/persist.ts`, `src/routeTree.gen.ts` | B1–B7, B12, B13 |
| B-S6 Model picker and accounts UI | Model picker popover; Settings → Accounts & usage, Voice, General (notifications) sections | `src/features/models/**` (new), `src/features/settings/**` | B9, B10, B11, B13 (settings) |

B-S1..B-S4 run in wave B1; B-S5 and B-S6 in wave B2, in parallel with C-S1 (git) and C-S3 (terminal).

Contracts for wave B2 / C1:

- `features/models/types.ts` (B-S6): `ModelChoice = { accountId: string; model: string | null; effort: string | null;
  fast: boolean; ultracode: boolean; access: Access }` (null model/effort = CLI default). `Account` and `AccountRef`
  come from `src/lib/ipc.ts`.
- `features/models/store.ts` (B-S6): `useAccounts` with `accounts: Account[]`, `catalogs: Record<accountId,
  Catalog>`, `usage: Record<accountId, { windows, fetchedAt, status: 'fresh' | 'stale' | 'tokenExpired' |
  'keychainDenied' | 'notSignedIn' }>`, `favorites: string[]` (`<accountId>:<model>`), `lastChoice: ModelChoice |
  null`, and actions `detect()`, `addFromFolder(provider, dir)`, `remove(id)`, `loadCatalog(id)`, `refreshUsage(id)`,
  `recordUsage(ref: AccountRef, windows)`, `accountFor(ref)`, `defaultAccount(provider)`. It exports
  `accountsSnapshot()` and `hydrateAccounts(data)`; B-S5 calls them from `persist.ts`.
- `<ModelPicker value onChange sessionProvider? onStartNewSession? />` (B-S6,
  `features/models/components/model-picker.tsx`): `sessionProvider` set = models of the other provider are greyed
  with "Start a new session with this model" (calls `onStartNewSession(choice)`). B-S5 renders it in the composer's
  `modelSlot` and handles account moves with `ipc.sessionMoveAccount`.
- Settings fields added by B-S6 (types, defaults, sections): General `notifySystem` (true), `notifyToast` (true);
  Voice `voiceLanguage` ('system'); Source control `commitEditFirst` (false), `commitStyleHint` (''); Terminal
  `terminalFontSize` (13), `terminalShell` ('' = login shell). Sections: General, Editor, Agents, Accounts & usage,
  Voice, Source control, Terminal. Keybindings arrives with C-S2.
- `Session` (B-S5) gains `choice: ModelChoice | null`, `queue: Array<{ id, text, images }>`, `unread: boolean`,
  `subSessions` (subagent runs and side chats, each `{ id, kind: 'subagent' | 'side', title, status, items }`),
  and per user item a `messageId` (sent to the CLI) plus `checkpointTurnId`. `persist.ts` bumps to version 3 with a
  migration from 2.
- Git (C-S1) owns `features/shell/components/top-bar.tsx` (adds the Git button and enables the terminal toggle wired
  to `useLayout`); Terminal (C-S3) owns `__root.tsx` layout for the bottom/right terminal panel.
- `lib.rs` and `Cargo.toml` are shared in this wave: add crates with `cargo add` only; edit `lib.rs` with small
  single-line edits for your own `mod`, `.plugin`, `.manage` and handler entries.

### Phase C

C-S1 Git (Rust commands + popover + source control view + diff tabs + commit message generation). C-S2 Shortcut
registry, command palette, Keybindings settings. C-S3 Terminal (portable-pty crate, xterm.js). C-S4 Formatter
(bundled Prettier, external formatters, install dialog).

## Critical test scenarios

- Rust unit tests: project icon lookup order and size cap; state migration v1 → v2 fixtures (frontend helper tested
  with a temporary test, then removed per the testing rule); Claude control-protocol and app-server parsers from real
  lines; usage response parsing; git numstat parsing.
- Real app: every AC driven in `pnpm tauri dev` (or the Vite build in a browser with IPC mocked where Tauri is
  required), screenshots in `$TMPDIR/factory/workbench-overhaul/shots/`.
