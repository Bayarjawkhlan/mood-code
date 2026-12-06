# 0008. One fixed dark theme

- Date: 2026-12-04
- Status: Superseded by [0010](0010-theme-variants.md)
- Supersedes: [0007](0007-theme-tokens-from-hue.md)

## Context

The MVP shipped 14 hue themes in light and dark (ADR 0007). Nobody asked for them, and the hue formula could not
reproduce the owner's Cursor theme ("Theme" by tal7aouy, One Dark style), which is what the app should look like.

## Decision

The app has exactly one theme. Every shadcn token, the `--code-*` syntax tokens, the git and ANSI colours are fixed
hex values on `:root` in `src/styles/globals.css`, taken from that Cursor theme. `<html>` carries the `dark` class
statically. CodeMirror and the shiki theme for chat code blocks read the same `--code-*` variables. There is no theme,
mode or "Appearance" setting.

Text colours that fall below WCAG AA (4.5:1) in One Dark are lifted: muted text `#959ba7` instead of `#7f848e`,
ignored files `#9298a3` instead of `#5c6370`, deleted files `#f47285` instead of `#ef596f`, and the focus ring
`#6b9cff`. Ignored files are still set apart by a faded icon.

## Why

One hand-tuned palette matches the owner's editor exactly, removes the settings and the runtime code that switched
themes, and keeps the editor, chat code and UI in one set of colours.

## Cost

No light mode. Adding a theme later means a second full token block and bringing a theme setting back.
