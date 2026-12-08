# 0012. An open theme list, T3 Code's themes, and user themes

- Date: 2026-12-07
- Status: Accepted
- Supersedes: [0011](0011-github-and-vscode-themes.md)

## Context

ADR 0011 fixed the app at ten themes with no import and no user-made theme. On 2026-12-07 the owner asked for T3
Code's Ocean, Grove, Iris and Ember, for a Create theme editor, and for Add theme, which brings in another extension's
theme the way T3 Code does (spec `desktop/0016`).

## Decision

- The built-in list is open. It now has eighteen themes: the ten of ADR 0011 plus Ocean, Grove, Iris and Ember, each
  as a Dark and a Light theme, generated from T3 Code's palettes (MIT, vendored at a fixed commit). Their code colours
  come from VS Code's Dark Modern and Light Modern. Theme stays the default on `:root` and is never removed.
- Users can add their own themes: made in the theme editor, or imported from a VS Code colour theme (Open VSX, a file,
  pasted JSON or a link) or a T3 Code theme. A user theme is stored as finished token values in the settings slice of
  `state.json`, not as its source.
- One TypeScript module (`src/lib/theme-map.ts`) holds the mapping from a VS Code theme to the tokens, VS Code's
  defaults and the contrast lifts. The generator and the import path both run it; Rust only downloads and unpacks.
- The selection colour is opaque and lifted to 1.8:1 against the editor background in every generated or imported
  theme, with the text on it kept at 3:1 or more.

## Why

The owner switches between T3 Code and Mood Code and wants the same themes, plus the ones they use in VS Code. Storing
values instead of sources keeps a user theme stable when the mapping changes, and lets the editor show and change
every value. One mapping keeps built-in and imported themes under the same contrast rules.

## Cost

A user theme is checked for contrast only when it is imported; a hand-made one can be hard to read. A token added later
is missing from stored user themes and falls back to Theme's value until the theme is edited. Theme import means
network code (Open VSX search, VSIX download and checksum) and a parser for untrusted theme files.
