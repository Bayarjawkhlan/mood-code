# 0001. Backend folders

2026-12-07 · Implemented

## Problem

`src-tauri/src/` had 30 domain files flat in the root next to four folders. The owner wants one crate (no workspace
yet) but grouped into folders. Research on Tauri, Rust and eight Tauri apps: [research.md](research.md).

## Decision

Group by domain, one group level, `mod.rs` for folder modules. The layout and its rules are in
[apps/desktop/docs/rules/rust/structure.md](../../../../../apps/desktop/docs/rules/rust/structure.md).

| Moved | To |
| --- | --- |
| `window`, `menu`, `tray`, `updates`, `store` | `app/` |
| `process`, `shell_env`, `power` | `system/` |
| `themes`, `fonts` | `appearance/` |
| `fs`, `search`, `projects` | `workspace/` |
| `git` → `git/mod.rs`; `source_control`, `issues`, `checkpoints` | `git/` |
| `terminal` → `terminal/mod.rs`; `history` | `terminal/` |
| `providers` → `providers/mod.rs`; `accounts`, `usage` | `providers/` |
| `scheduler`, `limit_resume` | `automation/` |

`simulators.rs` and `voice.rs` stay at the root: each is one file with no natural group.

## Where it departs from the research

- **`mod.rs`, not `foo.rs` + `foo/`.** The Rust Reference prefers the newer style, but this repo already had nine
  `mod.rs` files, and with `mod.rs` a domain is a single entry in the file tree. Either way the point is one style:
  clippy `self_named_module_files` is on in `Cargo.toml`.
- **No `core/`.** A root module named `core` makes `use core::…` ambiguous with the `core` crate. `error.rs` stays at
  the root and `store.rs` went to `app/`.
- **Providers, accounts and usage are not folded into `agents/`.** `agents/` is already 25 files about live
  sessions; instance and account management is its own domain.
- **History goes with the terminal**, not agents: it is terminal command history (spec `desktop/0007`).
- **`scheduler` and `limit_resume` form `automation/`**: both are timers that emit an event for the web view to
  start or resume a run.

## Cost

Every `crate::` path to a moved module changed (about 60 lines), and so did the `generate_handler!` paths in
`lib.rs`. Old specs still name the old flat paths; they are history and stay as written.
