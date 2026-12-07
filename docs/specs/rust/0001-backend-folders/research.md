# Research: folder layout for a large single-crate Tauri 2 backend

2026-12-07. Read from primary sources: official docs and the apps' own `src-tauri/src` trees on GitHub.

## Sources

- Tauri, project structure: https://v2.tauri.app/start/project-structure/
- Tauri, commands in modules: https://v2.tauri.app/develop/calling-rust/
- Rust Reference, module source filenames: https://doc.rust-lang.org/reference/items/modules.html
- Rust Book 7.5: https://doc.rust-lang.org/book/ch07-05-separating-modules-into-different-files.html
- Clippy `module_style`: https://github.com/rust-lang/rust-clippy/blob/master/clippy_lints/src/module_style.rs
- Cargo workspaces: https://doc.rust-lang.org/cargo/reference/workspaces.html
- Cargo package layout: https://doc.rust-lang.org/cargo/guide/project-layout.html
- App trees: [Terax](https://github.com/crynta/terax-ai/tree/main/src-tauri/src),
  [Jan](https://github.com/janhq/jan/tree/main/src-tauri/src),
  [Clash Verge Rev](https://github.com/clash-verge-rev/clash-verge-rev/tree/main/src-tauri/src),
  [GitButler](https://github.com/gitbutlerapp/gitbutler/tree/master/crates/gitbutler-tauri/src),
  [Yaak](https://github.com/mountain-loop/yaak/tree/main/crates-tauri/yaak-app-client/src),
  [Hoppscotch desktop](https://github.com/hoppscotch/hoppscotch/tree/main/packages/hoppscotch-desktop/src-tauri/src),
  [Spacedrive](https://github.com/spacedriveapp/spacedrive/tree/main/apps/tauri/src-tauri/src),
  [Pot](https://github.com/pot-app/pot-desktop/tree/master/src-tauri/src)

## 1. Official guidance

- **Tauri** names only the two entry files: `lib.rs` holds the app and the mobile entry point, `main.rs` is the
  desktop entry and should stay untouched. It says nothing about folders inside `src/`
  ([project structure](https://v2.tauri.app/start/project-structure/)).
- Commands may live in "a separate module instead of bloating the `lib.rs` file". They must be `pub`, their names are
  global (unique across modules), and `generate_handler!` lists them by path, e.g. `commands::my_custom_command`
  ([calling Rust](https://v2.tauri.app/develop/calling-rust/)). Tauri gives no domain-vs-layer advice; nesting only
  lengthens the handler paths.
- **Rust**: `foo.rs` + `foo/` is "encouraged … as it is more consistent, and avoids having many files named `mod.rs`"
  ([Reference](https://doc.rust-lang.org/reference/items/modules.html)). The Book calls `mod.rs` the "older style,
  still supported" and says mixing both "might be confusing"
  ([Book 7.5](https://doc.rust-lang.org/book/ch07-05-separating-modules-into-different-files.html)).
- **Clippy** has two opposite restriction lints, `mod_module_files` (bans `mod.rs`) and `self_named_module_files`
  (bans `foo.rs` + `foo/`), both justified as "multiple module layout styles in a project can be confusing"
  ([module_style.rs](https://github.com/rust-lang/rust-clippy/blob/master/clippy_lints/src/module_style.rs)).
- **Cargo** documents workspaces (shared `Cargo.lock` and `target/`, members usually in `crates/`) but gives no rule
  for when to split a crate ([workspaces](https://doc.rust-lang.org/cargo/reference/workspaces.html)).

## 2. Real apps

| App | Grouping | Commands | Window, menu, tray | Depth | Module files |
| --- | --- | --- | --- | --- | --- |
| Terax | Domain-first under one `modules/`: ~14 flat files plus `fs/`, `git/`, `pty/`, `proc/`, `shell/`, `lsp/`, `net/`, `history/` | In each domain, listed as `modules::agent_events::…` | Flat `modules/app_menu.rs`, `window_presentation.rs` | 3 | Mostly `mod.rs`; mixed once (`fs/watch.rs` + `fs/watch/`) |
| Jan | Domain-first under `core/`: `agent/`, `cli/`, `mcp/`, `server/`, `threads/`, `downloads/`, `filesystem/`, `system/`, `updater/`, `app/` | `core/<domain>/commands.rs` | `core/setup.rs`, `core/state.rs` | 3 | `mod.rs` |
| Clash Verge Rev | Layer-first: `cmd/`, `core/`, `feat/`, `config/`, `utils/`, `enhance/`, `process/` | One `cmd/` layer | `core/tray/`, `utils/window_manager.rs` | 3 | `mod.rs`; mixed once |
| GitButler | ~70 crates; the Tauri crate is a thin shell of ~12 flat files | Shell crate | `menu.rs`, `window.rs` | 1 | n/a |
| Yaak | Workspace (`yaak-window`, `yaak-updater`, `yaak-fonts` …); app crate ~20 flat files | Flat | `window_menu.rs`, `updates.rs` | 1 | n/a |
| Hoppscotch desktop | Flat files plus `webview/` | Flat | Flat | 2 | n/a |
| Spacedrive (Tauri) | Flat plus `drag/`; logic in separate crates | Flat | `windows.rs`, `keybinds.rs` | 2 | n/a |
| Pot | 14 flat files | `cmd.rs` | `tray.rs`, `window.rs` | 1 | n/a |

Note: Terax's `src-tauri/src` holds only `lib.rs`, `main.rs` and `modules/`; its flat files and folders sit under
`modules/`.

## 3. Patterns

- Small apps stay flat (10 to 20 files). Large ones go domain-first (Terax, Jan) or split into crates (GitButler,
  Yaak, Spacedrive).
- Domain-first keeps a feature's types, state and commands together. Layer-first spreads one feature over several
  folders: Clash's proxy feature is in `feat/proxy.rs`, `core/proxy_control.rs` and `cmd/proxy.rs`.
- A single parent folder (`modules/`, `core/`) is a rename, not grouping; Terax still has ~14 flat files inside it.
- Every domain-first app stops at 2 or 3 levels.
- Real apps mostly use `mod.rs`, and both of the big ones mix styles somewhere.

## 4. What the research recommended

Domain groups one level deep (`app/`, `system/`, `workspace/`, `terminal/`, `editor/`, existing `agents/`, `memory/`,
`remote/`), commands kept in their domain and listed by full path in `lib.rs`, nesting capped at 2 to 3 levels, and
one enforced module-file style. The final layout and where it departs from this are in [index.md](index.md).

Not checked: Cap's current tree (now GPUI), and Jan's and Hoppscotch's full handler lists.
