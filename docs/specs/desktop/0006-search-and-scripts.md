# 0006. Search and Scripts tabs

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Two more right-sidebar tabs. Search finds text across the active project's files like VS Code. Scripts keeps a
project's named commands (like `pnpm dev`) and runs each in its own terminal tab with one click or a shortcut.

## Context

Owner's grill of 2026-12-07, items 6, 8 and decisions Q13, Q14 (screens: T3's "Add project script" row and
"Add Action" dialog). Depends on spec `desktop/0003` (tab registry, terminal per project). Term: **Project script**.
Today there is ⌘P fuzzy file open and ⌘F in-file search only.

## Requirements

**Acceptance criteria**:
- **AC-1 Search tab**: Query field with toggles **Match case**, **Whole word**, **Regex**; a "files to include" and
  "files to exclude" field (globs, comma separated) behind a "…" toggle. Searches the active project, skipping
  `.gitignore`d files, `.git` and binary files, files over 1 MB.
- **AC-2 Results**: Grouped by file (icon, name, folder, match count, collapsible); each match line shows the line
  with the match highlighted. Clicking opens the file at that line and column with the match selected. Header shows
  "N results in M files". Capped at 2,000 matches with a "results limited" note.
- **AC-3 Live and cancellable**: Searching starts 250 ms after typing stops; a new query cancels the running one;
  results stream in. Invalid regex shows an inline error. ⌘⇧F opens the tab with the field focused and the editor
  selection (if any) prefilled.
- **AC-4 Scripts tab**: Lists the active project's scripts: icon, name, command (dimmed), shortcut, a ▶ / ■ button
  (running state from its terminal). Bottom row "+ Add project script". Empty state explains what scripts are.
- **AC-5 Script dialog**: Fields: name with an icon picker (play, test, build, debug, server, wrench, package),
  shortcut (record a combo; Backspace clears; conflict warning against the keybinding registry), command
  (multi-line). Save / Cancel; edit and delete from the row's context menu.
- **AC-6 Running**: ▶ runs the command in a new terminal tab named after the script, in the project root, and opens
  the bottom panel. Running it again while running restarts it in the same tab; ■ sends Ctrl-C then kills after
  3 s. The shortcut runs it when that project is active.
- **AC-8 Project page**: Export `ProjectScriptsSection` (list, add, edit, delete) for Settings → Projects (spec 0008).
- **AC-7 Storage**: Scripts are saved per project in Mood Code's state (not in the repo) and survive restarts.

## Decision

Search runs in Rust with the `ignore` and `grep-searcher` / `grep-regex` crates (ripgrep's libraries), streamed to
the frontend over a Tauri channel, on a blocking thread, cancelled by a token. Scripts are plain state in the
workspace store; running uses the terminal feature's existing open/write commands.

## Build plan

One builder, after spec 0003 lands. Owns: new `src/features/search/**`, new `src/features/scripts/**`, new
`src-tauri/src/search.rs`, Cargo additions (`cargo add` in `src-tauri/`). Shares: `lib/ipc.ts`, `lib/persist.ts`,
`terminal/store.ts` (append a "named tab" option only), `workspace/types.ts` (scripts on the project), shortcut
registry (dynamic script commands).

## Critical test scenarios

1. Search `useLayout` in mood-code → results grouped by file; click → editor at the line with the match selected
   (AC-1, AC-2).
2. Regex `use[A-Z]\w+(` → inline error; fix it → results (AC-3).
3. Add script "dev" `pnpm dev` with ⌘⇧D → run → terminal tab "dev" in the root; run again → restarts; ■ stops
   (AC-5, AC-6).
