# 0002. Theme variants from the owner's Cursor theme

**Date**: 2026-12-07
**Status**: Superseded by [ADR 0011](../../../adr/0011-github-and-vscode-themes.md)
**UI**: yes

## Summary

Settings gets an Appearance section with the four variants of the owner's Cursor theme: Theme, Theme Flat, Theme Mix
and Theme Darker. Picking one recolours the whole app at once: panels, editor syntax, chat code blocks, terminal and
git colours.

## Context

Owner's grill of 2026-12-07, item 14 and decision Q5. Replaces ADR 0008 (one fixed theme) with ADR 0010. Source:
`~/.cursor/extensions/tal7aouy.theme-3.1.0/themes/{Theme,ThemeFlat,ThemeMix,ThemeDarker}.json` (MIT,
© 2021 Mhammed Talhaouy; 135–159 workbench colours and `tokenColors` each). Today all tokens are fixed hex values on
`:root` in `src/styles/globals.css`; CodeMirror and shiki read the `--code-*` variables; xterm takes ANSI colours from
the theme. Rules: `apps/desktop/docs/rules/ui/theming.md`.

## Requirements

**Acceptance criteria**:
- **AC-1 Variants**: Four token sets generated from the four JSON files: every shadcn token, `--code-*` syntax
  tokens, git colours and the 16 ANSI colours. Theme (current values) stays the default; existing users see no change.
- **AC-2 Contrast**: The ADR 0008 lifts (muted text, ignored files, deleted files, focus ring) are applied to every
  variant wherever its own value falls below WCAG AA 4.5:1 on its background; values that already pass stay as the
  theme has them.
- **AC-3 Setting**: Settings → Appearance (new section, first after General) → Theme: four cards, each a small preview
  (sidebar, editor background, three syntax colours) and the name; the selected one is ringed. Keyboard reachable.
- **AC-4 Live**: Selecting a variant applies instantly to the UI, open editors, chat code blocks and open terminals,
  without reload, and persists.
- **AC-5 Generator**: A script (`scripts/themes/generate.ts`, run with `pnpm themes`) reads the four JSON files from a
  vendored copy in `scripts/themes/source/` (with the MIT licence text) and writes
  `src/styles/themes.css` (`[data-theme="theme-flat"] { … }` blocks). The generated file is committed.

## Decision

Variants are `[data-theme]` blocks on `<html>`; `:root` keeps Theme. Nothing reads hex values from JS except xterm,
which reads computed CSS variables on theme change.

## Build plan

One builder; can run in parallel with spec 0003 (different files) except the settings section list (append).
Owns: `src/styles/**`, new `scripts/themes/**`, `package.json` script, `features/settings` Appearance section and
theme setting, editor/shiki theme hookup, xterm theme hookup (coordinate with spec 0007's `terminal-view.tsx` by
touching only the theme lines). Also: write ADR 0010, mark ADR 0008 `Superseded`, update `apps/desktop/docs/rules/ui/theming.md`.

## Critical test scenarios

1. Switch to Theme Darker → sidebar `#1e2227`, editor `#23272e` immediately; open terminal recolours (AC-1, AC-4).
2. Theme Flat → sidebar equals editor `#282c34`; muted text still ≥ 4.5:1 (AC-2).
3. Relaunch → variant kept (AC-4).
