# 0010. Four variants of the owner's Cursor theme

- Date: 2026-12-07
- Status: Superseded by [0011](0011-github-and-vscode-themes.md)
- Supersedes: [0008](0008-single-fixed-theme.md)

## Context

ADR 0008 fixed the app to one theme taken from the owner's Cursor theme ("Theme" by tal7aouy). That extension ships
four dark variants (Theme, Theme Flat, Theme Mix, Theme Darker), and the owner wants to switch between all of them in
Mood Code the way they do in Cursor.

## Decision

The app has exactly these four themes, all dark, generated from the extension's JSON files (MIT) into
`[data-theme]` blocks in `src/styles/themes.css`; Theme stays on `:root` as the default. A theme setting in
Settings → Appearance selects one. ADR 0008's contrast lifts apply to every variant where its own value fails AA.
There is still no light mode and no theme import.

## Why

The four variants are what the owner already uses; generating them from the source files keeps them exact and cheap
to update, while a closed list avoids a theme system nobody asked for.

## Cost

A theme setting and a generator script come back. Every new token must exist in all four blocks (the generator
enforces this).
