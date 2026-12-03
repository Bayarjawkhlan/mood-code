# Rust structure

`src-tauri/src/` is one crate today; a module becomes its own crate under `src-tauri/crates/` when it grows past a few
files or needs its own tests and features (planned: `pty`, `history`, `lsp`, `memory`).

- `main.rs`: fixes `PATH` (`shell_env`), then calls `lib::run`. Nothing else.
- `lib.rs`: the Tauri builder only: plugins, managed state, and the `generate_handler!` list.
- `error.rs`: `AppError`, `AppResult`, and `blocking()` for running sync work off the async runtime.
- One module per domain, each owning its commands: `fs.rs` (list, read, atomic write, watch), `git.rs`,
  `store.rs` (app state file), `agents/` (CLI runner, one file per provider).
- Managed state is a small struct per domain (`RunsState`, `WatcherState`) registered with `.manage()`; never a global
  `static`.

A new command: write it in its domain module, add it to `generate_handler!` in `lib.rs`, and add its typed wrapper to
`src/lib/ipc.ts` in the same change.
