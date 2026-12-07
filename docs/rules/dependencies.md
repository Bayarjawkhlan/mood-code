# Dependencies

- Frontend: `pnpm add` / `pnpm add -D` in `apps/desktop/`, or `pnpm --filter @mood-code/desktop add` from the root.
  Never npm, yarn or bun.
- Rust: `cargo add <crate>` from `apps/desktop/src-tauri/`. Prefer crates already used by Tauri or the Rust
  ecosystem's common set (`tokio`, `serde`, `thiserror`, `ignore`, `notify`).
- shadcn components are added with `pnpm dlx shadcn@latest add <name>`, run in `apps/desktop/` where
  `components.json` is, and live in `src/components/ui/`. They are vendored code: keep their style (function
  declarations) so later updates diff cleanly.
- A Tauri plugin needs three changes in one commit: the crate in `Cargo.toml`, `.plugin(...)` in `lib.rs`, and its
  permission in `src-tauri/capabilities/default.json`.
- Before adding a package, check whether one already in `package.json` or `Cargo.toml` does the job.
