# Dependencies

- JavaScript: `pnpm add` / `pnpm add -D` in the app or package that uses it, or `pnpm --filter <name> add` from the
  root. `apps/native` takes Expo's versions: see its [AGENTS.md](../../apps/native/AGENTS.md).
- Rust: `cargo add <crate>` from `apps/desktop/src-tauri/`. Prefer crates already used by Tauri or the Rust
  ecosystem's common set (`tokio`, `serde`, `thiserror`, `ignore`, `notify`).
- Desktop: shadcn components are added with `pnpm dlx shadcn@latest add <name>`, run in `apps/desktop/` where
  `components.json` is, and live in `src/components/ui/`. They are vendored code: keep their style (function
  declarations) so later updates diff cleanly.
- A Tauri plugin needs three changes in one commit: the crate in `Cargo.toml`, `.plugin(...)` in `lib.rs`, and its
  permission in `src-tauri/capabilities/default.json`.
- Before adding a package, check whether one already in `package.json` or `Cargo.toml` does the job.
