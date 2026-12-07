# Rust structure

`src-tauri/src/` is one crate today; a module becomes its own crate under `src-tauri/crates/` when it grows past a few
files or needs its own tests and features (planned: `pty`, `history`, `lsp`, `memory`).

- `main.rs`: runs the memory MCP server instead of the app when started with `--memory-mcp`; otherwise fixes `PATH`
  (`shell_env`), then calls `lib::run`. Nothing else.
- `lib.rs`: the Tauri builder only: plugins, managed state, and the `generate_handler!` list.
- `error.rs`: `AppError`, `AppResult`, and `blocking()` for running sync work off the async runtime.
- `process.rs`: `in_own_group` and `kill_group`, so a timed-out child is killed with everything it started.
- `window.rs`: creates the main window (`create: false` in `tauri.conf.json`) in the saved theme; `window_close`.
- `menu.rs`: the macOS menu bar. `menu_set` builds it from the web view's spec (`features/menu-bar`); an app item
  emits `menu-command`, which the web view replays as its keys. Also hold-to-quit and the built-in menu shown until
  the first `menu_set`.
- One module per domain, each owning its commands: `fs.rs` (list, read, atomic write, watch, resolve and check paths), `git.rs`,
  `store.rs` (app state file, `data_dir` and `user_dir` (~/.mood-code), both honouring `MOOD_CODE_DATA_DIR`), and:
  - `agents/`: long-lived CLI sessions (`SessionHost`, `session_*`, `provider_catalog`), one folder per provider;
    see [agents.md](agents.md).
  - `accounts.rs`: detecting accounts per provider and inspecting a config folder (signed in, email, plan).
  - `providers.rs`: provider instances (`Providers`, `providers.json`, migrated from `state.json` accounts), their
    detection (version, sign-in) and keychain-stored secret environment variables.
  - `usage.rs`: `usage_read` and the one `UsageWindow` type that `SessionEvent::Usage` also uses.
  - `limit_resume.rs`: resumes after a usage limit (spec `_root/0018`): `thread id → resume time`, a loop that
    re-reads the wall clock at least every 30 s and emits `limit-resume-due`; the web view sends the prompt.
  - `checkpoints.rs`: git checkpoints of the work tree before each turn, restored by "Revert files too".
  - `voice.rs`: Whisper model download and on-device transcription.
  - `formatter/`: formatting (spec 0013). `mod.rs` (formatter choice, running a formatter, the `format_*` and
    `formatter_*` commands), `builtin.rs` (the built-in tool per language, finding it on the system), `download.rs`
    (pinned downloads into `<data dir>/formatters/`, checksums, uninstall), `custom.rs` (custom formatters),
    `prettier.rs` (a project's own Prettier or Biome, Prettier config for the bundled one).
  - `projects.rs`: project icon detection (a bounded, scored walk of the folder, spec `_root/0017`), stored project
    images, image data URLs, per-thread scratch folders.
  - `terminal.rs`: PTY shells for the terminal panel (`Terminals`), output streamed in batches over a channel; an
    observer lets `remote/` mirror a shell's output to phones.
  - `remote/`: the phone server, pairing and the bridge to the web view's dispatcher (spec `_root/0021`); see
    [remote.md](remote.md).
  - `scheduler.rs`: schedule timing (`Scheduler`, cron via `croner`), schedule folders under `user_dir`, and the
    Claude desktop task import. It only emits `schedule-fired`; the web view starts the run as a normal thread.
  - `tray.rs`: the menu bar item and close-to-hide, so the hidden web view keeps schedules running.
  - `source_control.rs`: the git check (`GitProbe`, cached; every git command calls `require` first so the macOS
    stub git never runs) and the source control providers' CLI status, install and sign-in commands (spec
    `_root/0019`).
  - `fonts.rs`: `fonts_list`, the installed font families (`fontdb`), scanned once per run.
  - `updates.rs`: `app_about` and the updater (spec `_root/0022`): check, download with progress, install and
    restart; off in development builds and while the updater key in `tauri.conf.json` is the placeholder.
  - `themes.rs`: theme import (spec `_root/0016`): Open VSX search, VSIX download with its SHA-256 check, the
    package's theme text files, and fetching a theme link. It never maps colours; `src/lib/theme-map.ts` does.
  - `memory/`: the memory vault (spec 0012). `vault.rs` (layout, index lines, notes, search, secret check, undo),
    `block.rs` (the Memory block of a thread's first prompt), `mcp.rs` (the stdio MCP server the app binary runs with
    `--memory-mcp`), `curator.rs` (the one-shot curator run and its JSON answer), `mod.rs` (`Memory` state, the
    `memory_*` commands, `SessionMemory`: how each CLI registers the server).
- Managed state is a small struct per domain (`RunsState`, `WatcherState`) registered with `.manage()`; never a global
  `static`.

A new command: write it in its domain module, add it to `generate_handler!` in `lib.rs`, and add its typed wrapper to
`src/lib/ipc.ts` in the same change.
