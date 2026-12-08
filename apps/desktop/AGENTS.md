# Desktop

Rules for `apps/desktop` (`@mood-code/desktop`), the Tauri 2 desktop app: a React 19 + TanStack Router single-page app
in `src/` and a Rust backend in `src-tauri/`. Repo-wide rules are in the root [AGENTS.md](../../AGENTS.md). Paths in
this app's docs are relative to `apps/desktop/`.

## Always apply

- The frontend never touches the file system, processes or the network directly. Everything goes through a Rust command
  wrapped in `src/lib/ipc.ts`.
- Every user-visible string goes through Lingui ([translations](docs/rules/ui/i18n.md)).
- Rust crates are added with `cargo add` in `src-tauri/`.
- Run the app with `pnpm desktop` from the repo root.
- When Rust changed, `pnpm lint:rust` and `pnpm test:rust` must pass before the work is done.

## Read when the task touches

| Doc                                                    | When                                                          |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| [Architecture](docs/knowledge/architecture.md)         | Entry files, routes, the state file, events, agent processes  |
| [UI structure](docs/rules/ui/structure.md)             | Where a frontend file goes: routes, features, stores          |
| [UI conventions](docs/rules/ui/conventions.md)         | Component order, naming, state, styling                       |
| [Theming](docs/rules/ui/theming.md)                    | Colours, the theme variants, design tokens, syntax colours    |
| [Translations](docs/rules/ui/i18n.md)                  | Any user-visible string, plurals, dates, the German catalog   |
| [Editor](docs/rules/ui/editor.md)                      | CodeMirror, tabs, buffers, languages, keymaps                 |
| [Rust structure](docs/rules/rust/structure.md)         | Where a backend file goes, modules, state                     |
| [Rust conventions](docs/rules/rust/conventions.md)     | Errors, async, blocking work, clippy                          |
| [IPC](docs/rules/rust/ipc.md)                          | Adding or changing a Tauri command, event or channel          |
| [Agent CLIs](docs/rules/rust/agents.md)                | Running Claude Code or Codex, adding a provider, event format |
| [Phone remote](docs/rules/rust/remote.md)              | The phone server, pairing, Settings → Devices, protocol types |
| [Release](docs/knowledge/release.md)                   | Cutting a release, the updater, signing keys                  |

## Skills

Stack skills: `tauri-v2`, `rust-best-practices`, `rust-async-patterns`; for UI use `shadcn`.
