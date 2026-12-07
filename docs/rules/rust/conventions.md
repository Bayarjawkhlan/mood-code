# Rust conventions

## Errors

- Commands return `AppResult<T>`. `AppError` serializes to a plain string for the frontend.
- Use `?` with the `#[from]` conversions; `AppError::msg("…")` for errors with no source. A message is written for the
  user ("Could not start the agent CLI: …"), not for a log.
- No `unwrap()` or `expect()` outside tests and the final `.run()` in `lib.rs`. A poisoned mutex becomes an `AppError`.

## Async and blocking

- Commands are `async fn` so they never run on the main thread.
- File system walks and other sync I/O go through `blocking(move || …)`. Processes use `tokio::process`.
- A long-running command streams through a `tauri::ipc::Channel` instead of returning a big value or emitting global
  events. Global events (`app.emit`) are for broadcasts with no single caller, like `fs-changed`.

## Processes

- Child processes get `kill_on_drop(true)` and an explicit cancel path (a `oneshot` stored in managed state).
- User text goes to a child through stdin, never as a CLI argument, so text that starts with `-` cannot become a flag.
- Do not depend on the GUI's inherited `PATH`; `system::shell_env::inherit_login_path` fixes it once at startup.

## Style

- Structs crossing IPC derive `Serialize`/`Deserialize` with `#[serde(rename_all = "camelCase")]`. Tagged enums use
  `#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]`.
- Keep functions small and named for what they return; parse external JSON with `serde_json::Value` pointers when only
  a few fields matter, typed structs when most do.
