# 0007. Terminal command history and suggestions

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Mood Code's terminals remember the commands you run, per project, in a small SQLite database. As you type, the most
recent matching command from the same project appears as grey text after the cursor, like Warp; → accepts it. A
command run in norway-salmon is never suggested in mood-code.

## Context

Owner's grill of 2026-12-07, item 17 and decision Q16. Term: **Command history**. Spec 0002 left history suggestions
out of scope, so nothing exists yet; PRD "Planned 1" describes this. Terminal today: `src-tauri/src/terminal.rs`
(portable-pty), `src/features/terminal/` (xterm.js). No SQLite in the app yet.

## Requirements

**Acceptance criteria**:
- **AC-1 Capture**: Terminals started by Mood Code load a shell integration for zsh and bash that reports prompt
  start, command start (with the command text and cwd) and command end (with the exit code) as OSC sequences, then
  runs the user's own rc files unchanged (prompt, aliases and plugins behave as before). Other shells run without
  history. Nothing from `~/.zsh_history` is imported, and commands from other terminal apps are never seen.
- **AC-2 Scope**: Each command is stored under a scope: the project whose root contains the command's cwd (deepest
  root wins), else the exact cwd. Suggestions only come from the current scope (from the shell's current cwd, not
  where the tab started).
- **AC-3 Storage**: SQLite at `<app data>/history.db`. One row per (scope, command text) with run count, last run
  time, last exit code. Commands starting with a space, empty commands and commands longer than 2,000 chars are not
  stored. At most 5,000 commands per scope; past that the least recently run are deleted.
- **AC-4 Suggestion**: While typing at a prompt, the most recently run command in the scope that starts with the
  typed text (case-sensitive) and whose last run did not fail appears as dimmed text after the cursor. → or ⌃F
  (with the cursor at the end of the line) accepts it; ⌥→ accepts one word; typing that diverges hides it; Enter
  runs only what was typed. No suggestion for an empty line or inside full-screen programs (alternate screen).
- **AC-5 Fast**: A suggestion appears within 30 ms of a keystroke on a 5,000-command scope.
- **AC-6 Clear**: "Clear terminal history" in Settings → Projects → the project (spec 0008) and in Settings → Terminal
  ("for all projects") delete the matching rows after a confirm.
- **AC-7 Setting**: Settings → Terminal → "Command suggestions" (default on).

## Decision

`rusqlite` with the `bundled` feature (no FTS needed: prefix match on an indexed `(scope, command)` plus
`last_run_at` ordering). Shell integration files ship as app resources: zsh through a temporary `ZDOTDIR` whose
`.zshrc` sources the user's real `ZDOTDIR` files then adds `precmd` / `preexec` hooks; bash through `--rcfile`.
Sequences: OSC 133 `A`/`B`/`C`/`D;exit` plus OSC 633 `E;<command>` and `P;Cwd=<path>` (VS Code's format). The Rust
PTY reader parses them, writes history and emits prompt-state events; the frontend reads the typed text from the
xterm buffer between the prompt-end mark and the cursor, asks `history_suggest(scope, prefix)`, and draws the ghost
text as an xterm decoration.

## Build plan

One builder; can run in parallel with spec 0003 (different files). Owns: `src-tauri/src/terminal.rs`, new
`src-tauri/src/history.rs`, `src-tauri/resources/shell/**`, `tauri.conf.json` resources, Cargo additions,
`src/features/terminal/components/terminal-view.tsx`, `terminal/utils.ts`. Shares: `lib/ipc.ts`, settings Terminal
section (append). Not: `terminal-panel.tsx`, `terminal/store.ts` (spec 0003).

## Critical test scenarios

1. In norway-salmon run `pnpm dev`, then in mood-code type `pn` → no suggestion; back in norway-salmon `pn` →
   `pnpm dev` ghost; → accepts (AC-2, AC-4).
2. `cd src && pn` inside norway-salmon → still suggested (AC-2).
3. Run `false-cmd` (exit 127) → never suggested (AC-4).
4. The owner's zsh prompt and aliases look the same with and without the integration (AC-1).
