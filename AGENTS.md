# Mood Code

A Tauri 2 desktop app: an agent harness (Claude Code and Codex CLIs), a Zed-like code editor and, later, a terminal,
in one window. The repo is a pnpm workspace ([ADR 0013](docs/adr/0013-monorepo-layout.md)); the desktop app is the
`@mood-code/desktop` package in `apps/desktop/`. Its frontend is a React 19 + TanStack Router single-page app in
`apps/desktop/src/`; the Rust backend is in `apps/desktop/src-tauri/`. What the product is and where it is going:
[docs/PRD.md](docs/PRD.md).

Paths in `docs/rules/` and `docs/specs/` are relative to `apps/desktop/` unless they start at the repo root (`docs/`,
`.agents/`, `apps/`).

## Always apply

- `pnpm` only, never npm, yarn or bun. Run `pnpm app`, `pnpm check-types`, `pnpm build` and `pnpm themes` from the
  repo root. Rust crates through `cargo add` in `apps/desktop/src-tauri/`.
- Before calling work done: `pnpm check-types`, `pnpm build`, and `cargo test` + `cargo clippy` in
  `apps/desktop/src-tauri/` when Rust changed.
- The frontend never touches the file system, processes or the network directly. Everything goes through a Rust
  command wrapped in `apps/desktop/src/lib/ipc.ts`.

## Read for every task

| Doc                                                  | Why                                                     |
| ---------------------------------------------------- | ------------------------------------------------------- |
| [docs/rules/workflow.md](docs/rules/workflow.md)     | A question gets an answer, not an edit                  |
| [docs/rules/git.md](docs/rules/git.md)               | Branch, push and commit format                          |
| [docs/rules/code-style.md](docs/rules/code-style.md) | Formatting, comments, naming in both languages          |

## Read when the task touches

| Doc                                                              | When                                                          |
| ---------------------------------------------------------------- | ------------------------------------------------------------- |
| [UI structure](docs/rules/ui/structure.md)                       | Where a frontend file goes: routes, features, stores          |
| [UI conventions](docs/rules/ui/conventions.md)                   | Component order, naming, state, styling                       |
| [Theming](docs/rules/ui/theming.md)                              | Colours, the theme variants, design tokens, syntax colours    |
| [Translations](docs/rules/ui/i18n.md)                            | Any user-visible string, plurals, dates, the German catalog   |
| [Editor](docs/rules/ui/editor.md)                                | CodeMirror, tabs, buffers, languages, keymaps                 |
| [Rust structure](docs/rules/rust/structure.md)                   | Where a backend file goes, modules, state                     |
| [Rust conventions](docs/rules/rust/conventions.md)               | Errors, async, blocking work, clippy                          |
| [IPC](docs/rules/rust/ipc.md)                                    | Adding or changing a Tauri command, event or channel          |
| [Agent CLIs](docs/rules/rust/agents.md)                          | Running Claude Code or Codex, adding a provider, event format |
| [Phone remote](docs/rules/rust/remote.md)                        | The phone server, pairing, Settings → Devices, phone commands |
| [Dependencies](docs/rules/dependencies.md)                       | Adding or upgrading a package or crate                        |
| [Specs](docs/rules/specs.md)                                     | Writing a spec in `docs/specs/` or a decision in `docs/adr/`  |
| [Testing](docs/rules/testing.md)                                 | Writing or keeping tests                                      |

## Skills

Project skills live in `.agents/skills/` (`.claude/skills` links to it). The pipeline is `/scope`, `/architect`,
`/develop`, `/check`, `/test`, `/debug`, `/sync`, `/document`, `/audit`. Stack skills: `tauri-v2`,
`rust-best-practices`, `rust-async-patterns`; for UI use `shadcn`.

## Editing AGENTS.md

- Keep only rules that apply to every task, and tables that say which doc to read when. Features and plans go in a
  spec, decisions in an ADR.
- One meaning lives in one place. When a doc moves, update every pointer to it in the same change.
- Add a rule only when the owner asks for it.
