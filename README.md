# Mood Code

An agent harness, a Zed-like code editor and (soon) a terminal in one lightweight Tauri window.

- Run Claude Code and Codex threads per project; snooze or settle them.
- Browse files, edit with CodeMirror (⌘S save, ⌘P go to file), see git changes.
- Ten dark and light themes (the Cursor theme, GitHub, VS Code), a custom title bar and a settings dialog (⌘,).

## Run

Requires Node 24+, pnpm, Rust (stable) and at least one signed-in agent CLI (`claude` or `codex`).

```sh
pnpm install
pnpm app          # tauri dev
```

Checks: `pnpm check-types`, `pnpm build`, and `cargo test` / `cargo clippy` in `apps/desktop/src-tauri/`.

The repo is a pnpm workspace. The desktop app lives in `apps/desktop/`; run the scripts above from the repo root.
The website (home, download, privacy, licenses) is in `apps/web/`: `pnpm dev:web`, see its [README](apps/web/README.md).

## Development

`MOOD_CODE_DATA_DIR=/absolute/path` is a supported option in dev and release builds: the app keeps `state.json` and
scratch folders in that folder instead of the app data folder. Use it whenever you test, so your real threads are
never touched, for example `MOOD_CODE_DATA_DIR=/tmp/mood-dev pnpm app`.

## Docs

Start at [AGENTS.md](AGENTS.md). Product: [docs/PRD.md](docs/PRD.md). Rules: `docs/rules/`. Decisions: `docs/adr/`.
Plans: `docs/specs/`. Cutting a release and the updater: [docs/release.md](docs/release.md).
