# Contributing

## Setup

You need Node 24 or later, pnpm (the version in `package.json` → `packageManager`; `corepack enable` picks it up) and
Rust stable. The phone app also needs Xcode or Android Studio for a development build.

```sh
pnpm install
```

`pnpm install` also installs the pre-commit hook (lefthook). On each commit it formats the staged files with oxfmt,
lints them with oxlint, and runs `cargo fmt --check` when a Rust file is staged.

## Run

| Command           | Starts                                                         |
| ----------------- | -------------------------------------------------------------- |
| `pnpm desktop`    | The desktop app (Tauri, with Vite on port 1420)                |
| `pnpm dev:web`    | The website                                                    |
| `pnpm dev:native` | The Metro server for the phone app's development build         |

`pnpm dev` runs all three at once. For Expo's key menu, run `pnpm dev:native` in its own terminal. The first phone
build is `pnpm native:ios` or `pnpm native:android`.

## Rust builds

Debug builds keep line tables only, enough for backtraces with file and line. To step through locals in a debugger,
build with `CARGO_PROFILE_DEV_DEBUG=true`.

Each git worktree builds every crate into its own `apps/desktop/src-tauri/target/`. To share compiled dependencies
between worktrees, point Cargo's build directory at one place, for example in `~/.cargo/config.toml`:

```toml
[build]
build-dir = "{cargo-cache-home}/build/mood-code"
```

A new worktree then builds only `mood-code` and `mood-protocol`, and its `target/` keeps just the final binary. Two
builds can't use the build directory at once: a second build waits for the first one (`Blocking waiting for file lock on
build directory`). Keep it out of CI, where the cache and the Windows ort-sys step expect `target/`.

`pnpm clean:rust` frees space: it runs `cargo sweep --time 7` (files unused for 7 days) when
[cargo-sweep](https://github.com/holmgr/cargo-sweep) is installed, and `cargo clean -p mood-code` otherwise. Nothing
runs it for you. `cargo clean` in `apps/desktop/src-tauri/` removes everything, the shared build directory included.

## Check

```sh
pnpm check
```

It runs, in order: `fmt:check`, `lint`, `check-types`, `build`, `lint:rust`, `test`, `knip` and `gen:check`. CI runs
the same steps. `pnpm fmt` and `pnpm lint:fix` fix what they can.

## Pull requests

1. Branch from `main`.
2. Open a pull request. Its title is a conventional commit, because it becomes the squashed commit on `main`:
   `type(scope): summary`, for example `fix(editor): keep the cursor on save`. The scopes are listed in
   [docs/rules/git.md](docs/rules/git.md).
3. The `check` job must pass. A pull request that only touches docs skips the code jobs.
4. A pull request merges as a squash merge once `check` passes on top of the latest `main` (update the branch if GitHub asks).

## Docs

- [AGENTS.md](AGENTS.md): the rules for every change, and which doc to read for which task.
- [docs/](docs): the product (PRD), specs, decisions (ADRs), and repo-wide rules.
- `apps/desktop/docs/` and `apps/native/docs/`: each app's own rules and knowledge.
