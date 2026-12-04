# Mood Code

An agent harness, a Zed-like code editor and (soon) a terminal in one lightweight Tauri window.

- Run Claude Code and Codex sessions per project; snooze or settle them.
- Browse files, edit with CodeMirror (⌘S save, ⌘P go to file), see git changes.
- One dark theme (One Dark), a custom title bar and a settings dialog (⌘,).

## Run

Requires Node 24+, pnpm, Rust (stable) and at least one signed-in agent CLI (`claude` or `codex`).

```sh
pnpm install
pnpm app          # tauri dev
```

Checks: `pnpm check-types`, `pnpm build`, and `cargo test` / `cargo clippy` in `src-tauri/`.

## Development

Set `MOOD_CODE_DATA_DIR=/absolute/path` to keep `state.json` and scratch sessions in a throwaway folder instead of
the app data folder, for example `MOOD_CODE_DATA_DIR=/tmp/mood-dev pnpm app`.

## Docs

Start at [AGENTS.md](AGENTS.md). Product: [docs/PRD.md](docs/PRD.md). Rules: `docs/rules/`. Decisions: `docs/adr/`.
Plans: `docs/specs/`.
