# 0025 rationale

Measurements, sources and configs: [research.md](research.md).

## Context

Until now the repo has grown one app at a time. The root docs describe the desktop app, the phone app has no docs
and keeps its routes outside `src/`, and no tool checks the TypeScript style that `docs/rules/code-style.md` writes
down. CI runs type checks, builds and cargo checks on one macOS job. Commits go straight to `main`. The owner plans to
open the repo to outside contributors, and every change that reaches `main` must have passed the full suite.

The owner's references were norway-salmon and blokk for docs and folder layout, and t3code and Terax for scripts and
tooling. Decisions came out of a question-and-answer session on 2026-12-07 and 2026-12-08.

## Options considered

**Docs layout.**
- Everything at the root, as today: one place, but an agent in `apps/native` can't tell which rules apply to it.
- Everything inside each app, specs included: clean per app, but cross-app specs (the phone remote) have no home.
- **Chosen**: shared docs, specs and ADRs at the root; rules and knowledge per app; an `AGENTS.md` per app (the
  norway-salmon shape).

**Lint and format.**
- ESLint + Prettier, norway-salmon's stack and Expo's documented route: the best Expo coverage, but two tools and
  many plugins, and the slowest.
- Biome: stable and one tool, but no Expo rules and no import groups like norway-salmon's.
- vite-plus (t3code): it wraps oxlint and oxfmt, but it also takes over Vite, tests and task caching. That is more
  lock-in, and ADR 0013 deferred task caching.
- **Chosen**: oxlint + oxfmt, standalone. They cover norway-salmon's rules and sorting with small, listed gaps
  (research section 8), and they are fast enough to run on every commit.

**Pre-commit hook.**
- husky + lint-staged: two packages, JavaScript only.
- None, as in Terax: CI catches everything, but later.
- **Chosen**: lefthook, one binary that covers both the JS and Rust staged checks.

**Running the apps together.**
- t3code's dev runner, about 1,100 lines: it solves port clashes across many worktrees, which this repo doesn't have.
- **Chosen**: `pnpm run --parallel` with a regex. Expo's key menu needs its own terminal (`pnpm dev:native`).

**CI shape.**
- One job, as today: simple, but slow, and it can't skip unaffected work.
- Many required jobs: every new job is a settings change, and skipped jobs block merges.
- **Chosen**: a `changes` job, a job per area, and one required `check` gate, as t3code does. A strict status check
  (the branch must contain the latest `main`) re-runs the gate on the combined result.

**Phone app runtime.**
- Expo Go: zero setup, but limited to Expo Go's modules and unlike a store build.
- **Chosen**: development builds and EAS (ADR 0018).

## Rationale

The repo now holds three apps with different stacks, so rules must live next to the app they govern. The parts that
are truly shared (product, decisions, plans, glossary, git and code style) stay in one place so they don't fork.
Tooling copies what the reference projects proved, and leaves out what solves problems this repo doesn't have
(worktree port clashes, test sharding, remote caches). CI optimizes for one property: a merged change has passed
every check on top of the current `main`. That's why there is one gate job, a strict
up-to-date check, and branch protection that binds the owner too.

## References

- t3code at `7b89e29`, Terax at `0ca06bd`, oxc docs, Expo docs, knip, lefthook and pnpm docs: links in
  [research.md](research.md).
- norway-salmon and blokk (local projects): their `AGENTS.md` files, `docs/` trees, and ESLint and Prettier configs.
