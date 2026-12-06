# 0008. Settings additions from T3 Code

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Adds the T3 Code settings that fit what Mood Code already does: how chat sends and shows tool calls, notifications
and confirmations, keeping the Mac awake while agents work, auto-settling old sessions, interface and code fonts, and
diff defaults. The settings navigation is grouped like T3's.

## Context

Owner's grill of 2026-12-07, item 12 ("open T3 Code Nightly and Grok Build, see how their settings look, add what I
need"), decision Q17. A screen survey of T3 Code Nightly 0.1.15 covered every section (General, Appearance, Chat,
Diffs & pull requests, Keybindings, Voice, Providers, Threads, Source control, Maintenance, …); Grok Build could not
be surveyed (stuck on a forced-update screen). Settings that need features Mood Code does not have (worktrees,
browser, devices, remote environments, issue trackers, themes editor, PR merging) are left out. Settings today:
General, Editor, Agents, Accounts, Voice, Source control, Terminal, Keybindings (+ Appearance from spec ui/0002), with
search and Restore defaults (`src/features/settings/`).

## Requirements

**Acceptance criteria**:
- **AC-1 Navigation groups**: The settings nav is grouped: **Preferences** (General, Appearance, Chat, Editor,
  Terminal, Keybindings, Voice) and **Agents** (Agents, Providers (spec 0011), Projects, Memory (spec 0012), Source control). Search still covers everything.
- **AC-2 General**: **Notifications** (select: Off / When Mood Code is in the background (default) / Always) for a
  session that finishes, fails or needs approval; **Confirm before** (toggles): deleting a session (on), closing a
  terminal with a running process (on); **Quit with ⌘Q** (select: Immediately / Hold ⌘Q (default) / Ask); **Keep the
  Mac awake while agents work** (toggle, default on; the display may still sleep); **Time format** (select: Relative
  (default) / System clock).
- **AC-3 Appearance**: besides the theme (spec ui/0002): **Interface font size** (12–18, default 14), **Chat
  width** (Narrow 640 / Comfortable 760 (default) / Wide 960 / Full).
- **AC-4 Chat** (new section): **Send with** (Enter, Shift+Enter for a new line (default) / ⌘Enter); **Tool calls**
  (Show all (default) / Hide successful / Final answers only, where the last hides tool calls and thinking and keeps
  only the user prompts and the agent's final text per turn).
- **AC-5 Editor**: **Code font family** (text, default the current mono stack) and the existing font size, word
  wrap and format on save; **Diff layout** default (Side by side (default) / Inline) and **Hide whitespace changes**
  (default off) used when a diff tab opens.
- **AC-6 Agents**: **Auto-settle inactive sessions** (toggle, default off, with a days stepper 1–30, default 7):
  sessions with no activity for that long and no running turn are settled at launch and hourly.
- **AC-8 Projects**: Settings → Projects (in the Agents group): a project list and a detail page like T3's: name;
  icon (Automatic / Choose icon / Choose file, with preview); Pin; Archive (hidden from pickers and the session
  list filter, sessions kept; an "Archived" group to restore); New sessions defaults (instance + model + effort,
  access level); Scripts (`ProjectScriptsSection` from spec 0006); folder path with Reveal in Finder; "Clear terminal
  history" (`ClearHistoryButton` from spec 0007); Memory (per-project switch and link, once spec 0012 lands); Danger:
  **Remove project** (confirm; removes the project and its sessions from Mood Code, files on disk untouched). The
  session menu's "Project settings…" (spec ui/0001) opens this page on that project. The old project filter
  popover's rename / image / remove actions link here.
- **AC-7 Applied live**: Every setting takes effect without reload and persists; Restore defaults covers them.

## Decision

Keep-awake runs `caffeinate -i -w <app pid>` from Rust while at least one turn is running and stops it when none is
(no extra crate). Hold-to-quit is handled in `menu.rs` (⌘Q starts a 1 s hold; release earlier shows "Hold ⌘Q to
quit"). Everything else is frontend settings.

## Build plan

One builder, wave 3 (after specs 0003–0007 and ui/0001–0002). Owns: `src/features/settings/**` (nav grouping, new
sections), the consumers of each new setting (chat transcript filter, composer send key, notifications, diff tab
defaults, auto-settle in the sessions store), `src-tauri/src/menu.rs` (quit hold; coordinate with spec ui/0003, which
runs after), a small `src-tauri/src/power.rs`. Shares: `lib/ipc.ts`, `lib/persist.ts`.

## Critical test scenarios

1. Send with ⌘Enter → Enter inserts a new line; ⌘Enter sends (AC-4).
2. Tool calls "Final answers only" on a finished session → only prompts and final replies show (AC-4).
3. Start a turn → `pmset -g assertions` lists caffeinate; turn ends → gone (AC-2).
4. Auto-settle at 1 day with an old idle session → settled on launch (AC-6).
