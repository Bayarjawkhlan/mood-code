# 0017. The phone app lives in `apps/native`, and each app keeps its own docs

- Date: 2026-12-08
- Status: Accepted (updates [ADR 0013](0013-monorepo-layout.md))

## Context

[ADR 0013](0013-monorepo-layout.md) moved the desktop app into `apps/desktop/` and kept every doc at the root, with
rule and spec paths written relative to `apps/desktop/`. Since then the phone app (`apps/mobile`) and the website
(`apps/web`) have landed. The root `docs/rules/` and the `ui/` and `rust/` spec folders describe only the desktop app,
the phone app has no docs at all, and its routes sit in `apps/mobile/app/`, apart from the rest of its code in `src/`.
An agent working on one app has no way to tell which rules apply to it.

## Decision

- The phone app's folder is `apps/native` and its package is `@mood-code/native`. Its bundle id
  (`app.moodcode.mobile`), URL scheme (`moodcode`) and display name stay as they are, and so do the website's
  `/mobile` page and the desktop's `remote/` module. Its routes move to `apps/native/src/app/`.
- The root keeps what applies to the whole repo: `AGENTS.md` (a map of the repo), `CLAUDE.md`, `GLOSSARY.md`,
  `docs/PRD.md`, `docs/adr/`, `docs/specs/`, `docs/rules/` (workflow, git, code style, dependencies, specs, testing)
  and `docs/knowledge/` (how the apps fit together).
- Each app has its own `AGENTS.md`, a `CLAUDE.md` that imports it, and `docs/rules/` and `docs/knowledge/` for what
  applies only to that app. The desktop's `ui/` and `rust/` rules move to `apps/desktop/docs/rules/`.
- Specs and ADRs stay at the root with one ADR number sequence. Spec scopes are `_root/` (spans apps), `desktop/`
  (with `ui/` and `rust/` inside it), `native/` and `web/`. The desktop's earlier specs move from `_root/`, `ui/` and
  `rust/` into `desktop/` and keep their numbers.

## Why

- The layout matches the reference projects (norway-salmon, blokk): routes in `src/app/` next to `features/`, and
  an `AGENTS.md` per app, which Claude Code and other agents load when they read files in that folder.
- "Native" is what the folder holds (an Expo app with native builds), and it separates the folder name from the
  product term, the **phone app** ([GLOSSARY.md](../../GLOSSARY.md)).
- Specs stay in one place because many of them span apps (the phone remote touches the desktop, the protocol package
  and the phone app), and the `/architect` and `/develop` skills already write there.

## Cost

- Paths in rule docs are now relative to the app that owns the doc; the note about `apps/desktop/` in the root
  `AGENTS.md` goes away. Every link to a moved doc or spec changes once.
- A rule that two apps share has to live at the root, or one app's docs must link to the other's.
