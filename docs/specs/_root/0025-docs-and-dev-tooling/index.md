# 0025. Per-app docs, the native folder, developer tooling and the pull request gate

**Date**: 2026-12-08
**Status**: Accepted

## Summary

This spec reshapes the repo for three apps and for outside contributors. The phone app moves to `apps/native` with
its routes in `src/app/`. Desktop, native and web each get their own `AGENTS.md` and rule and knowledge docs, while
the root keeps only what the whole repo shares. A linter, a formatter, an unused-code check and a pre-commit hook
enforce the code style, and every change reaches `main` through a pull request that must pass a full CI run on top of the
latest `main`. The phone app moves from Expo Go to development builds, with EAS set up for store builds.

Decisions: [ADR 0017](../../../adr/0017-native-folder-and-per-app-docs.md) (folder and docs),
[ADR 0018](../../../adr/0018-native-development-builds.md) (development builds). Evidence:
[research.md](research.md). Reasoning: [rationale.md](rationale.md).

## Structure

| Child | What it covers |
| --- | --- |
| [0001-native-folder.md](0001-native-folder.md) | `apps/mobile` to `apps/native`, routes into `src/app/` |
| [0002-docs-per-app.md](0002-docs-per-app.md) | Root, desktop, native and web docs, `AGENTS.md` per app, spec scopes, git and testing rules |
| [0003-lint-format-hooks.md](0003-lint-format-hooks.md) | oxlint, oxfmt, knip, lefthook, Vitest and the root scripts |
| [0004-ci-gate.md](0004-ci-gate.md) | The CI workflow, branch protection, supply chain, contributor files |
| [0005-native-dev-builds.md](0005-native-dev-builds.md) | `expo-dev-client`, `app.config.ts`, local builds, EAS profiles |

Cross-child contract: every path in children 0002 to 0005 uses the new names from 0001 (`apps/native`,
`@mood-code/native`, `pnpm dev:native`). The root `check` script (0003) and the CI `js`, `rust` and `native` jobs
(0004) run the same commands, so a green `pnpm check` locally predicts a green pull request.

## Requirements

**User stories**:
- As an agent working in one app, I want that app's `AGENTS.md` and docs, so I follow its rules and not another app's.
- As a contributor, I want one command that runs every check CI runs, so my pull request passes the first time.
- As the owner, I want every change on `main` to have passed the full check suite, merged on top of the current
  `main`, so `main` always builds.

**Acceptance criteria** (each child spec details its own):
- **AC-1**: `apps/mobile` no longer exists. `pnpm dev:native`, `pnpm native:ios` and `pnpm native:android` work, and
  the phone app runs as a development build (0001, 0005).
- **AC-2**: The root, `apps/desktop`, `apps/native` and `apps/web` each have an `AGENTS.md` and a `CLAUDE.md` that
  contains `@AGENTS.md`, and no link in any doc, skill or code comment points to a moved file (0002).
- **AC-3**: `pnpm check` passes on a clean checkout and fails on a formatting error, a lint error, a type error, an
  unused dependency, a failing test or a stale generated protocol type (0003).
- **AC-4**: A pull request cannot merge into `main` until the required `Check` job passes, and the pull request
  is up to date with `main` when it does (0004).
- **AC-5**: The one-time format commit is listed in `.git-blame-ignore-revs` (0003).

## Decision

**Chosen option**: per-app docs with shared root docs, oxlint and oxfmt, lefthook, and a single CI workflow with a
required gate job, and pull requests that must be up to date with `main`.

**Implementation skills**: `tauri-v2` (`.agents/skills/tauri-v2/`) · `expo:expo-dev-client` ·
`expo:eas-app-stores` · `expo:expo-project-structure` · `writing-for-agents` (for every `AGENTS.md`).

## Build plan

The work happens on the branch `chore/docs-and-tooling`, one commit per step, in this order. Each step leaves
`pnpm check-types` and `pnpm build` passing.

1. Reinstall `node_modules` from the lockfile and confirm `pnpm check-types` passes locally. GitHub CI already
   passes on `549a7a6`, so the two type errors in research section 1 are likely local install state; fix them in this
   commit if they remain. Satisfies **AC-3**.
2. Child 0001: rename to `apps/native` and move routes into `src/app/`. Satisfies **AC-1**.
3. Child 0002: the docs split, both ADRs (already written), the glossary entry (already written), the spec moves and
   the rewritten git and testing rules. Satisfies **AC-2**.
4. Child 0003: tooling, configs and root scripts, with lint errors fixed or set to warn as listed there. Satisfies
   **AC-3**.
5. Child 0003: the one-time format commit, then its hash added to `.git-blame-ignore-revs` in a follow-up commit.
   Satisfies **AC-5**.
6. Child 0005: development builds and EAS. Satisfies **AC-1**.
7. Child 0004: the CI workflow, Renovate, CodeQL and contributor files. Satisfies **AC-4**.
8. Child 0004: the GitHub repository settings, applied only after the owner approves the exact list shown to them.
   Satisfies **AC-4**.

## Consequences

- Agents and the owner stop committing to `main`; every change is a pull request (see 0002 for the git rule).
- The format commit touches most TypeScript files once. Open branches should merge `main` right after it.
- Pull requests take longer to merge: the gate runs Rust on three systems, and the desktop bundle
  builds on three systems.

## Follow-up

- No Apple developer account as of 2026-12-08. Until there is one, the phone app runs in the iOS simulator (`pnpm native:ios`, the `development-simulator` profile) and on Android; iPhone builds would expire after 7 days, and TestFlight and the App Store are closed.
- Mood Code's own formatter feature ([spec 0013](../../desktop/0013-formatters.md)) detects Prettier and Biome but not oxfmt;
  teach it oxfmt in a separate spec.
- TypeScript 7 for `check-types` (7 to 8 times faster in the research's measurements) is a separate change.
- CodeRabbit, size budgets for `apps/web` and `@shadcn/lint`: revisit when outside pull requests arrive.
- `/sync` owns `AGENTS.md` upkeep; after step 3, its notes should point at the new per-app files.

## Rationale

See [rationale.md](rationale.md).
