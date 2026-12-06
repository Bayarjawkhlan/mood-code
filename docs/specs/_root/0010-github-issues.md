# 0010. GitHub issues dialog

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

An Issues button in the Git tab opens a large dialog listing the GitHub issues of the repository picked in the right
sidebar, with search, sort and filters. An issue opens in a side pane, and one click starts a session to work on it.

## Context

Owner's request of 2026-12-07 (T3 Code's Issues view screenshots), grill Q7–Q9; Q8 answered: only the repository of
the project selected in the right sidebar, no "All". Depends on spec 0005 (Git tab). Data through the `gh` CLI.

## Requirements

**Acceptance criteria**:
- **AC-1 Entry**: An icon button "Issues" in the Git tab header (tooltip with its shortcut if any) opens a dialog
  about 90% of the window. Title "Issues · ‹owner/repo›". Disabled with a tooltip when the active project has no
  GitHub remote.
- **AC-2 Toolbar**: Search field (GitHub search syntax, debounced 300 ms), **Sort** (Newest, Oldest, Recently
  updated, Most commented), **Filters** (state Open / Closed / All, Assigned to me, Created by me, Labels
  multi-select from the repo's labels), Refresh.
- **AC-3 List**: Rows: state icon, title, `#number`, labels as coloured chips, author, comment count, updated time.
  Loading shows skeleton rows; empty shows "No issues under these filters."; errors show the `gh` message. Loads 50,
  "Load more" for the next 50.
- **AC-4 gh missing**: When `gh` is not installed or not signed in, the dialog explains it with the exact command
  (`brew install gh`, `gh auth login`) and a Retry button.
- **AC-5 Detail pane**: Clicking a row opens a right pane: title, state, labels, assignees, body as Markdown, and
  comments (author, time, Markdown). Buttons **Start session from issue** and **Open on GitHub**.
- **AC-6 Start session**: Creates a new session in the project (default agent and model), with the composer
  prefilled — not sent — with "Fix #‹n›: ‹title›", the issue URL and its body; the dialog closes and the session shows
  in the focused split.

## Decision

Rust commands run `gh issue list --json …` / `gh issue view --json …` / `gh label list --json` with the project as
cwd (repo resolved by `gh`), parsed with serde into typed structs. No GitHub token handling in the app.

## Build plan

Same builder as spec 0005 after the Git tab, or right after it. Owns: new `src/features/issues/**`, new
`src-tauri/src/issues.rs`. Shares: `lib/ipc.ts`, Git tab header (one button), session creation API.

## Critical test scenarios

1. mood-code active → Issues → list from its repo; filter Closed → closed ones (AC-2, AC-3).
2. Start session from an issue → new session, composer prefilled, nothing sent (AC-6).
3. `PATH` without gh → explanation and Retry (AC-4).
