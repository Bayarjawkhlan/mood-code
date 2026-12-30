# Rust structure

`src-tauri/src/` is one crate, grouped into folders by domain. Why this layout and what other Tauri apps do:
[spec desktop/rust/0001](../../../../../docs/specs/desktop/rust/0001-backend-folders/index.md).

```
src/
  main.rs  lib.rs  error.rs
  app/          window, menu, tray, updates, notifications, store
  system/       process, shell_env, power, permissions, load, activity/
  appearance/   themes, fonts
  workspace/    fs, text, search, replace, edits, projects, preview
  git/          git (mod.rs), lines, history, conflicts, discard, source_control, issues, pull_requests, snapshots, worktrees
  terminal/     terminal (mod.rs), history
  providers/    providers (mod.rs), accounts, usage
  automation/   scheduler, triggers, checks, always-allow rules, limit_resume
  agents/  bots/  cli_history/  code_suggestions/  connections/  environments/  formatter/  hub/  lsp/  memory/  music/  orchestration/  plugins/  remote/
  simulators/  skills/  user_plugins/  voice/
```

## Rules

- Group by domain, never by layer: no `commands/`, `services/`, `models/` or `utils/` folders. A domain's types,
  state and commands live in its own file.
- Two kinds of folder. A group folder (`app/`, `system/`, `appearance/`, `workspace/`, `automation/`) has a `mod.rs`
  with only `pub mod` lines. A domain folder (`git/`, `terminal/`, `providers/`, `agents/`, `remote/`…) keeps the
  domain's main code in `mod.rs` and its parts beside it.
- Folder modules use `mod.rs`, never `foo.rs` next to `foo/`; clippy's `self_named_module_files` enforces it.
- At most three levels below `src/` (`agents/claude/parse.rs`).
- The root holds only `main.rs`, `lib.rs`, `error.rs` and single-file domains with no group.
  A new domain goes into a group when one fits; a root file that gains a second file becomes a folder.
- No crates under `src-tauri/crates/` for now. Revisit when build times or a module's own tests and features call
  for one.

## Where things are

- `main.rs`: runs Mood Code's MCP server (memory and simulator tools) instead of the app when started with
  `--memory-mcp`; otherwise fixes `PATH`
  (`system::shell_env`), then calls `lib::run`. Nothing else.
- `lib.rs`: the Tauri builder only: plugins, managed state, and the `generate_handler!` list, every command by its
  module path (`app::window::window_close`).
- `error.rs`: `AppError`, `AppResult`, and `blocking()` for running sync work off the async runtime.
- `app/`: the desktop shell around the web view.
  - `window.rs`: creates the main window (`create: false` in `tauri.conf.json`) in the saved theme; `window_close`, `window_show` (a notification click);
    the IDE windows (`ide_window_open`, their remembered size in `ide-window.json`). Watchers, terminals, language
    servers and searches are kept per window label, so closing an IDE window ends only its own.
  - `menu.rs`: the macOS menu bar. `menu_set` builds it from the web view's spec (`features/menu-bar`); an app item
    emits `menu-command`, which the web view replays as its keys. Also hold-to-quit and the built-in menu shown
    until the first `menu_set`.
  - `tray.rs`: the menu bar item and close-to-hide, so the hidden web view keeps schedules running.
  - `updates.rs`: `app_about` and the updater (spec `desktop/0022`): check, download with progress, install and
    restart; off in development builds and while the updater key in `tauri.conf.json` is the placeholder.
  - `notifications.rs`: notification sounds (synthesized by `scripts/sounds/generate.ts` into `sounds/`, built into
    the binary, played with `NSSound`), macOS notification permission, and opening its System Settings page.
  - `store.rs`: the app state file, `data_dir` and `user_dir` (~/.mood-code, ~/.mood-code-dev in dev builds), both honouring
    `MOOD_CODE_DATA_DIR`;
    `saved_prompts_export` writes the removed saved prompts to `saved-prompts.md` once, never replacing a file.
- `music/`: the sidebar's music player. `mod.rs` holds the commands and starts one thread that owns the audio output; `engine.rs` decides what plays
  and when (no audio in it, so it is tested with fakes); `speaker.rs` plays through `rodio`; `playlist.rs` is order and shuffle; `folder.rs` watches the
  music folder; `helper.rs` opens and decodes music files in a second process, because a damaged one can crash the decoders, and
  `stream.rs` brings its samples to the speaker; `keys.rs` (macOS, Windows) and `mpris.rs` (Linux) are the media keys; `tracks.rs`
  downloads the default tracks listed in `src-tauri/music/tracks.json` (written by `scripts/music/prepare.ts`); `test_tracks.rs` makes test
  tones for a development build started with `MOOD_CODE_TEST_MUSIC=1`. The list is empty for now. Its own state is `music.json`, not `state.json`.
- `system/`: OS helpers the other domains share.
  - `download.rs`: downloads with resume, retries, a disk check and a SHA-256 check, for speech models and music.
  - `process.rs`: `in_own_group` and `kill_group`, so a timed-out child is killed with everything it started.
  - `shell_env.rs`: copies the login shell's `PATH` at startup.
  - `power.rs`: `power_keep_awake`.
  - `permissions.rs`: Settings → Permissions; each OS's statuses, prompts and settings links in its own `os` module.
  - `keys.rs`: the one store for secrets Mood Code keeps itself: the macOS keychain, a private file elsewhere, in
    dev builds and under `MOOD_CODE_DATA_DIR`. The pairing keys and the connections' keys go through it.
  - `guarded.rs`: reading and copying a file for the web view, the phone or a project. It refuses the key files whatever
    path or link leads to them, so a path from outside is never opened with `std::fs` directly.
  - `load.rs`: free memory, CPUs and load average, answered to `desktopLoad`.
  - `activity/`: the Activity monitor and Open ports (spec `desktop/0060`). `tree.rs` (each process counted toward
    the nearest Mood Code root above it: a thread's agent, a shared agent server, a terminal, or the app; the Stop
    guard), `ports.rs` (listening TCP ports from `lsof` on macOS, `/proc/net/tcp*` on Linux, `netstat` on Windows),
    `mod.rs` (`Activity` state: a `sysinfo` table held only while the panel is open; the `activity_*` commands). The
    roots come from `SessionHost::process_roots` and `Terminals::process_roots`.
- `appearance/`
  - `themes.rs`: theme import (spec `desktop/0016`): Open VSX search, VSIX download with its SHA-256 check, the
    package's theme text files, and fetching a theme link. It never maps colours; `src/lib/theme-map.ts` does.
  - `fonts.rs`: `fonts_list`, the installed font families (`fontdb`), scanned once per run.
- `workspace/`: the open project's files.
  - `fs.rs`: list, read, atomic write, watch, resolve and check paths.
  - `text.rs`: the one reader and writer of text files (encoding, line endings, version).
  - `pattern.rs`: the one matching and replacement engine. Search, replace and the editor's find bar all use it.
  - `search.rs`: project-wide text search (`search_start`, `search_cancel`).
  - `replace.rs`: replace in files, its preview, and find and replace in an open text (`find_in_text`,
    `replace_in_text`).
  - `edits.rs`: edits in many files at once: checked and prepared before the first write, and a journal in
    `<data dir>/edits` that undoes them. A rename or a quick fix over several files goes through `edits_apply`.
  - `symbols.rs`: declarations found by reading lines, for files no grammar or language server reads, and a refreshed
    index of a project's symbols in memory. `places.rs`: the lines around places a language server names.
  - `projects.rs`: project icon detection (a bounded, scored walk of the folder, spec `desktop/0017`), stored project
    images, image data URLs, per-thread scratch folders.
  - `preview.rs`: preview cards (spec `desktop/0079`): the `mood-preview` URI scheme with its CSP, serving files only
    inside folders `preview_read` registered, and `preview_open` / `preview_export`. A page asked for with `thread=1`
    gets `preview_page.js`, which reports its height, colours and links to the thread; the file on disk never does.
- `git/`
  - `mod.rs`: the `git_*` and `gh_*` commands.
  - `source_control.rs`: the git check (`GitProbe`, cached; every git command calls `require` first so the macOS
    stub git never runs) and the source control providers' CLI status, install and sign-in (spec `desktop/0019`).
  - `lines.rs`: a file in the last commit and in the index, and staging some of its lines with an exact patch.
  - `history.rs`: blame, a file's commits and its text in a commit. A newer read in the same lane ends the one before.
  - `conflicts.rs`: the files a merge left open. `discard.rs`: what a discard throws away, kept as loose Git objects so
    it can come back.
  - `issues.rs`: GitHub issues through `gh`.
  - `pull_requests.rs`: GitHub pull requests through `gh` (spec `desktop/0031`): list, detail, files, linked states
    and every action.
  - `snapshots.rs`: turn snapshots (ADR 0020) under `refs/mood/<thread>/turn-<N>` through a temporary index, restore
    and prune; also restores and prunes the older `refs/mood-code/checkpoints` refs.
  - `turn_changes.rs`: the end snapshot of a turn (`turn-<N>-end`), and the changed files and patches between two
    snapshots, HEAD or the folder now, for the prompt cards and the phone.
  - `worktrees.rs`: a git worktree per thread (spec `desktop/0053`) under `<data dir>/worktrees/` or the Worktrees
    page's location: start from the fetched remote tip, fast-forward the local default branch (spec `desktop/0059`),
    create with the `.worktreeinclude` copy, state, merge (squash or merge commit, refused on conflicts), remove, list
    and the cleanups (never a worktree with uncommitted changes, never a branch).
- `terminal/`
  - `mod.rs`: PTY shells for the terminal panel (`Terminals`), output streamed in batches over a channel; an
    observer lets `remote/` mirror a shell's output to phones.
  - `history.rs`: terminal command history per folder and its suggestions (spec `desktop/0007`).
- `providers/`
  - `mod.rs`: provider instances (`Providers`, `providers.json`, migrated from `state.json` accounts), their
    detection (version, sign-in) and keychain-stored secret environment variables.
  - `accounts.rs`: detecting accounts per provider and inspecting a config folder (signed in, email, plan).
  - `updates.rs`: agent CLI updates (spec `desktop/0080`): each CLI's feed, the install method from the binary's
    real path, version comparison, `cli-updates.json` (latest versions, skipped versions), `cli_updates_check`.
  - `usage/`: `mod.rs` holds `usage_read` and the one `UsageWindow` type that `SessionEvent::Usage` also uses. The
    usage dashboard (spec `desktop/0030`): `scan.rs` (the record shape, finding log files, the per-file cache in
    `usage-cache.json` keyed by size and modified time), one parser per CLI (`claude.rs`, `codex.rs`, `gemini.rs`,
    `opencode.rs`), `prices.rs` (the bundled `prices.json`, made by `pnpm --filter @mood-code/desktop prices`) and
    `dashboard.rs` (`usage_dashboard`: totals per range, provider, model and day).
- `automation/`: timers that start or resume runs; the web view starts the run itself.
  - `scheduler.rs`: the one timer for automations and bots (`Scheduler`), on `repeat.rs` (due times, cron via `croner`,
    time zones). Each syncs its own list (`scheduler_sync`, `scheduler_sync_triggers`); it only emits `schedule-fired`
    and `bot-trigger-fired`.
  - `files.rs`: automation folders under `user_dir`, their instructions and proposals, the Claude desktop task import.
  - `github/`: the one GitHub poller, for automations and bots: `api.rs` (`gh api -i` calls, rate limit verdicts),
    `events.rs` (payloads into happenings), `filters.rs` (conditions), `cursor.rs` (what was seen), `describe.rs`,
    `own.rs` (what bots' pull requests cause, which starts nothing), `poll.rs` (the loop).
  - `web_call.rs`: the loopback listener for web calls (token, `Host` and `Origin` checks, body and rate limits), bound
    only while an automation uses it.
  - `events.rs` (`Automations`: the watch list, stored events, status), `store.rs` (its file), `check.rs` (the check
    command), `prompt.rs` and `outside.rs` (filling the prompt, wrapping outside text).
  - `rules.rs` and `allow.rs`: always-allow rules, matched on `ApprovalFacts`. `ALLOWED` names every command and option
    a prefix rule may cover; anything else gets an exact rule. `only_reads` uses the same list for a bot's look around.
  - `agent.rs`: parsing and holding the changes an agent proposes with the `automation_*` tools.
  - `limit_resume.rs`: resumes after a usage limit (spec `desktop/0018`): `thread id → resume time`, a loop that
    re-reads the wall clock at least every 30 s and emits `limit-resume-due`.
- `agents/`: long-lived CLI sessions (`SessionHost`, `session_*`, `provider_catalog`), one folder per provider; see
  [agents.md](agents.md).
- `formatter/`: formatting (spec 0013). `mod.rs` (formatter choice, running a formatter, the `format_*` and
  `formatter_project` commands), `builtin.rs` (each language plugin's formatter and its arguments), `custom.rs`
  (custom formatters), `prettier.rs` (a project's own Prettier or Biome, Prettier config for the bundled one). Tools
  are found through `plugins/probe.rs`.
- `lsp/`: language servers (specs `desktop/0034`, `desktop/0057`). `mod.rs` (one server per project and plugin tool,
  the `lsp_*` commands, a channel per server), `servers.rs` (how each plugin's server is started), `lint.rs` (linters
  run on save and their JSON reports), `check.rs` (the project's own `tsc` and `cargo check` over all of it, on
  request), `framing.rs` (Content-Length framing), `resolve.rs` (the pinned TypeScript
  packages, the project's TypeScript, Node).
- `plugins/`: language plugins and icon themes (spec `desktop/0057`). `catalog.rs` (the static catalog: plugins,
  tools, pinned releases), `download.rs` (pinned, checksummed downloads and archive unpacking, also used by `lsp/` and
  `simulators/`), `npm.rs` with `npm/*.json` (npm package trees by integrity, generated by `pnpm plugins:npm`),
  `probe.rs` (where each tool is found, the languages toolchain tools need), `migrate.rs` (moving pre-plugin
  downloads), `icons.rs` (icon theme maps; Seti's font glyphs written out as SVGs), `mod.rs` (the `plugins_*`, `plugin_*` and `icon_theme_load` commands).
- `memory/`: the memory vault (spec 0012). `vault.rs` (layout, index lines, notes, search, secret check, undo, the
  `by: user` mark the curator respects), `edit.rs` (the Memory page's hand edits: create, save with rename, move,
  each with its index line, and the links that follow a rename), `links.rs` (parsing, resolving and rewriting links in
  notes), `graph.rs` (notes, links, related scoring, backlinks; cached by file time and size), `changes.rs` (the change log in `<vault>/.changes.json` behind Recent changes),
  `block.rs` (the Memory block of a thread's first prompt), `mcp.rs` (the stdio MCP server the app binary runs with
  `--memory-mcp`; it also serves the simulator and thread tools), `curator.rs` (the one-shot curator run and its JSON answer),
  `soul.rs` (a project's `SOUL.md`: its parts, revisions, merging and limits), `draft.rs` (what a first draft and the
  curator may read of a project, and the draft run),
  `mod.rs` (`Memory` state, the `memory_*` commands, `SessionMemory`, `ToolServer`: how each CLI registers the
  server).
- `orchestration/`: sub-threads (spec `desktop/0071`). `policy.rs` (pure: account and provider pick, access, cap
  and depth, the result text), `tools.rs` (the thread tools' and a bot chat's trigger tools' schemas, and the MCP side of the loopback call), `mod.rs`
  (the token bridge to the web view and the `threads_*` commands). Sub-thread worktrees and merges are in
  `git/worktrees.rs` and `git/snapshots.rs`.
- `bots/`: bots (specs `_root/0076` and `_root/0088`, ADRs 0023 and 0024). `store.rs` (`bots.json` in the data folder, the bot folders under
  `<vault>/bots/<handle>/`, handles, file names a bot may have, saves that refuse a file changed on disk and keep
  `.backups/`, the triggers' saves), `triggers.rs` (the trigger model and the checks a saved trigger passes), `access.rs` (Who can ask and the
  GitHub channel's settings, their checks, and `admit`, the gate every outside request passes),
  `face.rs` (the drawn characters and colours, the picture check), `contents.rs` (what a new or shared bot holds: soul,
  skills, starter triggers, memory, with their limits), `starter.rs` (the triggers a bot came with, still off),
  `look.rs` (what a look around may run), `tool_args.rs` (parsing the `bot_*` tools' arguments),
  `package.rs` (the `.moodbot.json` format: strict, unknown keys refused; a plugin's bot templates pass it too), `fetch.rs` (a bot file from a public https
  link, checked again at every redirect), `text.rs` (hidden characters), `context.rs` (the `<bot>` block with the soul,
  memory, skills and starter triggers a bot's chat and workers get), `mod.rs` (`Bots` state, the `bots_*` commands,
  `bots-changed`, `session_bot` for `session_open`). `github/`: the GitHub channel on the
  shared poller in `automation/github/`: `routes.rs` (mentions, matching triggers, routing through the gate),
  `cursor.rs` (`bot-channels.json`: activity, the request queue), `prompt.rs` (the agent's prompt with outside text
  wrapped, the reply body), `mod.rs` (`GithubChannels` state, the `bots_github_*` (`bots_github_queued` tells an asker they wait), `bots_activity` and
  `bots_requests_take` commands). `services/`: triggers from Linear and Slack: `linear.rs` (the poller), `slack.rs` (the
  connection, catching up, who is meant), `inbox.rs` (`bot-services.json`: cursors, handled ids, open requests),
  `prompt.rs` (prompts and answers), `mod.rs` (`Desk`, the access a run gets, the one answer, the `bots_service_*`
  commands). `work/`: the draft pull request of a finished run ([ADR 0033](../../../../../docs/adr/0033-slack-and-linear-are-live-connections.md)): `folder.rs` (reading a
  folder the agent writes to, without following a link), `object.rs` (Git's names for files), `record.rs` (the note made
  before the run, `bot-runs/`), `ignored.rs` (`.gitignore` without Git), `changes.rs` (what is different now), `rules.rs`
  (what has to stay here), `owners.rs` (the owner's ignored files by hashes), `words.rs` (texts that call nobody and close
  nothing), `git.rs` (the private repository, `bot-pulls/`, the only place Git runs), `publish.rs` (the
  start from GitHub, the one commit, the push), `mod.rs` (the draft and `bots_work_end`). Fixtures are in
  `tests/fixtures/bots/`.
- `cli_history/`: Find sessions (spec `desktop/0078`), read-only. `reader.rs` (the `Reader` trait, `Session` and
  `Entry`, prompt cleaning, which sources resume), one reader per CLI (`claude.rs`, `codex.rs`, `opencode.rs`,
  `cursor.rs`, `gemini.rs`; SQLite sources are read from a temporary copy), `index.rs` (`cli-history.db` in the data
  folder: a row per session, FTS5 over title, prompts and replies, files by size and modified time), `mod.rs`
  (`CliHistory` state: the batched background refresh, the folder watcher while the dialog is open, the
  `cli_history_*` commands, `cli-history-changed`). Fixtures are in `tests/fixtures/cli_history/`.
- `code_suggestions/`: AI suggestions in the editor (spec `desktop/0095`). `mod.rs` (`CodeSuggestions` state, one key for
  each provider kept with the address it may go to, the checks for secret files and secrets near the cursor, the
  `code_suggestion*` commands; no command hands a key back), `address.rs` (which addresses may be used), `providers.rs`
  (each provider's request, answer, errors and model list), `clean.rs` (takes Markdown and repeated code off an answer).
- `connections/`: outside services with a key (spec `_root/0095`, part E). `mod.rs` (`Connections` state, each service's
  key slots, `ask`, the gate every request passes: a refused key or a running limit stops it there, and the
  `connection*` commands; no command hands a key back), `record.rs` (`connections.json`: the account and its state, never
  a key), `http.rs` (one request, the key taken out of every message), `linear/`: `api.rs` (GraphQL errors and limits),
  `events.rs` (labels and comments for bots) and `mod.rs` (teams, issue lists and texts, the check of links and keys,
  the `linear_*` commands), `slack/`: `api.rs` (one method, its errors and limits), `socket.rs` (Socket Mode) and
  `mod.rs` (the app, channels, people, messages).
- `remote/`: the phone server, pairing and the bridge to the web view's dispatcher (spec `desktop/0021`); see
  [remote.md](remote.md).
- `environments/`: this Mac as the client of other computers' servers (spec `_root/0033`). `config.rs`
  (`environments.json`, written only here), `pairing.rs` (host, code and link input, the key request, pair mode),
  `socket.rs` (sealed frames), `ssh.rs` (`~/.ssh/config` hosts, the bootstrap script, the tunnel), `sync.rs` (a
  project's mirror on an environment: manifest, sync-back rules, rsync), `connection.rs`
  (one task per environment: route, connect, `hello`, version check, backoff), `mod.rs` (`Environments` state and the
  `environment*` commands).
- `simulators/`: iOS Simulator and Android Emulator devices. `mod.rs` (spec `desktop/0020`: tool lookup, device
  lists, open, shut down, erase), `engine.rs` (the pinned `agent-device` download into
  `<data dir>/simulator-agent/`, Node lookup, screenshots), `agent.rs` (the agents' simulator tools, spec
  `desktop/0032`: schemas, argument building, the device a session drives).
- `skills/`: the Skills page (spec `desktop/0056`). `scan.rs` (the skill folders of home, projects and plugins, the
  SKILL.md front matter the scheduler's import also reads, one skill per real file), `link.rs` (parsing the link
  shapes Install from link accepts), `fetch.rs` (downloads through `gh` or anonymously, unpacking with path, link and
  size checks, finding candidates), `install.rs` (`.agents/skills` plus the relative `.claude/skills` link, Delete to
  the Trash and its Undo), `mod.rs` (`Skills` state: the folder watcher, pending inspections, undos; the `skills_*`
  commands).
- `hub/`: Agent Hub (spec `desktop/0074`). `registry.rs` (each agent's home, skills folder, instruction files, hooks
  files and config files with their formats; project files; `format_for`), `files.rs` (versions as content hashes,
  parse checks, backups in `<data dir>/agent-hub/backups/`, saves refused on a changed version, the write allowlist),
  `mcp.rs` (MCP servers read and written per agent dialect; TOML through `toml_edit` to keep comments), `sync.rs`
  (Agent Sync: the check, the plan with diffs, applying an approved plan), `hooks.rs` (Test runs and the hooks turned
  off, in `<data dir>/agent-hub/hooks-off.json`), `mod.rs` (`Hub` state: stored plans, the one-second stat poll that emits
  `hub-changed`; the `hub_*` commands).
- `user_plugins/`: plugins from a folder or a Git link (spec `desktop/0085`, ADR 0025). `manifest.rs` (the parser with
  every limit, the grants hash), `paths.rs` (reads that cannot leave a folder), `source.rs` (links, versions, the copy
  from Git and its hash), `library.rs` (`<data dir>/user-plugins.json`: approvals, reviews, updates; `active()` is the
  gate everything a plugin does passes), `run.rs` (its command lines, with output and time caps), `serve.rs` (the
  `mood-plugin` URI scheme and its CSP), `bridge.js` and `base.css` (put into every tool's page), `lockdown.rs` (what
  WebKit's CSP misses), `host/` (the calls a tool can make: the table with each permission, files, Git, fetch),
  `storage.rs`, `loading.rs` (tools that never answered), `text.rs` (hidden characters, names that look alike),
  `scaffold.rs` (Create a plugin, from `examples/plugins/`), `mod.rs` (the `user_plugin*` commands and
  `plugin_host_call`).
- `voice/`: `models.rs` (the speech model catalog: Whisper on whisper.cpp, Parakeet on ONNX Runtime), `download.rs`
  (one resumable download at a time, its state broadcast as `voice-download`, the hash check), `dictation.rs`
  (one recording at a time, from the first sound to the last word, without knowing about the web view), `microphone.rs`
  (cpal), `resample.rs` (16 kHz mono), `speech.rs` (Silero, or the sound level on Intel Macs, cuts at pauses), `engine.rs`
  (the only file that knows the library running the models; loads and unloads them), `text.rs` (filler words, the
  dictionary), `mod.rs` (the `voice_*` commands).
  - `anywhere/`: dictate anywhere, run by one thread and no web view. `key.rs` (hold, tap and double tap), `flow.rs` (one
    dictation from the key to the paste, and what the pill shows) and `paste.rs` (paste, copy or keep the text, when the
    clipboard comes back) decide and know no system. `<system>_keys.rs` hear the key, `<system>_desk.rs` know the app in front, its
    field and the clipboard, `portal.rs` is Wayland's global shortcut portal. `pill.rs` is the pill's window
    (`pill.html`); `guard` closes every app command but five to it.

## State and commands

- Managed state is a small struct per domain (`RunsState`, `WatcherState`) registered with `.manage()`; never a
  global `static`.
- A new command: write it in its domain module, add it to `generate_handler!` in `lib.rs` by its full module path,
  and add its typed wrapper to `src/lib/ipc.ts` in the same change.
