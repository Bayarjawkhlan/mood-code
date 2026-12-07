# 0011. Ten themes: Theme, GitHub and VS Code, dark and light

- Date: 2026-12-07
- Status: Superseded by [0012](0012-open-theme-list-and-user-themes.md)
- Supersedes: [0010](0010-theme-variants.md)

## Context

ADR 0010 gave the app the four dark variants of the owner's Cursor theme. On 2026-12-07 the owner asked for the
GitHub and VS Code themes as well, which brings the first light themes. Theme Flat and Theme Mix were hardly
different from Theme (one token apart for Mix) and are dropped.

## Decision

The app has exactly these ten themes, in this order: Theme, Theme Darker, GitHub Dark Default, GitHub Dark Dimmed,
GitHub Dark High Contrast, GitHub Light Default, GitHub Light High Contrast, Dark Modern, Light Modern and Monokai.
Theme stays the default on `:root` and is never removed.

- All ten are generated from vendored MIT theme files: the Cursor theme by tal7aouy, the built JSON of
  `primer/github-vscode-theme` and VS Code's built-in `theme-defaults` and `theme-monokai`. VS Code's `include`
  chain is followed, and keys a theme leaves out take VS Code's own registry defaults.
- Each theme is dark or light. The theme's scheme sets `color-scheme` and the `dark` class on `<html>`, so the
  vendored shadcn `dark:` variants and CodeMirror's base theme follow it. The window applies both before first paint.
- Contrast lifts are generic: a text colour that fails WCAG AA on its own theme's surfaces moves toward white on a
  dark theme or black on a light one, just far enough. Theme and Theme Darker keep the fixed lifts and mapping
  ADR 0008 chose, so the default theme does not shift.
- A saved id that is not in the list, including `theme-flat` and `theme-mix`, falls back to Theme.

There is still no theme import and no user-made theme.

## Why

These are the themes the owner uses in GitHub and VS Code. Generating them from the published files keeps them exact
and cheap to update. A closed list keeps every theme checked for contrast and still avoids a theme system nobody asked
for.

## Cost

Light mode is now real. Any colour hard-coded for a dark background is a bug, and new UI has to be checked in a light
theme too. The generator carries VS Code's defaults for the keys it reads, and a few per-theme mapping overrides:
Theme's grey secondary button and syntax-coloured git status, and Monokai's darker selected row.
