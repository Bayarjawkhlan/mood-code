# 0003. Panel layout: right sidebar, bottom panel under the editor, active project

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

The window becomes four regions like Grok Build: the session list on the left, the open sessions, the editor with the
terminal under it, and a full-height right sidebar with a project picker and Files, Search, Git and Scripts tabs. A
single "active project" (the project of whatever was focused last) decides which folder the right sidebar, the
terminal and the new-session palette start in. The left sidebar keeps only sessions; settings and usage move to
buttons at the top right.

## Context

Owner's grill of 2026-12-07 (items 1–6, 10, 13, 16, 20, 21 and the follow-ups), decisions Q1–Q3, Q7, Q8, Q15, all
accepted as recommended. Screenshots: Grok Build with the explorer on the right, editor splits in the middle and the
terminal only under the editor columns. Terms: **Active project**, **Split** in `GLOSSARY.md`.

Today (spec 0002): the left sidebar has Sessions, Files and Source control views; the editor panel sits right of the
chat; the terminal opens full width under chat and editor or on the right (`src/routes/__root.tsx`); the git popover
lives in the top bar; missing formatters raise a modal (`formatter-install-prompt.tsx`).

## Requirements

**User stories**:
- As a developer, I want files, search, git and scripts beside the editor on the right, so the session list on the
  left stays about sessions.
- As a developer, I want the terminal to open in the project I am looking at, without typing `cd`.

**Acceptance criteria**:
- **AC-1 Regions**: Left to right: **sidebar** (sessions), **session area** (one or more splits, spec ui/0001),
  **editor area** (editor tabs and groups on top, **bottom panel** below), **right sidebar** (full height). Every
  boundary is a drag handle; widths and the bottom panel height persist.
- **AC-2 Flex**: With no session open the session area is gone and the editor area plus right sidebar fill the width.
  With the editor area and right sidebar closed, the session area fills the width. The editor area shows when at
  least one file tab is open or the bottom panel is open.
- **AC-3 Bottom panel**: The bottom panel (terminal) only ever spans the editor area; never under the session area
  or the right sidebar. Opening it also opens the right sidebar. With no file tab open the terminal fills the whole
  editor area height; opening a file puts the editor on top and the terminal back at its remembered height. The
  "move to right side" option of spec 0002 AC-C6 is removed.
- **AC-4 Top bar toggles**: At the top right, in this order: bottom panel toggle, right sidebar toggle, **usage**
  (popover with every account's 5-hour and weekly meters, reusing `usage-meter.tsx`), **settings** (opens the
  settings dialog). The left sidebar loses its settings button and its Sessions / Files / Source control tab row.
- **AC-5 Right sidebar**: Top: a project picker (avatar + name, lists projects pinned then recent, plus "No project"
  for a no-project session's scratch folder). Below it a tab row: **Files**, **Search**, **Git**, **Scripts**
  (Search, Git and Scripts content come from specs 0005 and 0006; until then they show an empty state). The tab
  choice persists.
- **AC-6 Files tab header**: The Files tab starts with a header row showing the project name in capitals (not
  collapsible; the tree is always shown) and four buttons on hover/focus: **New File**, **New Folder**, **Refresh**,
  **Collapse folders**. New File / New Folder create inline at the selected folder (or root) with an editable name
  row; Enter creates through a Rust command, Escape cancels, a name clash shows an inline error.
- **AC-7 Active project**: The active project is the project of the last focused session split or the project the
  user picked in the right sidebar's picker. Focusing a split or picking in the picker updates it; it persists. The
  right sidebar always shows the active project; the new-session palette preselects it.
- **AC-8 ⌘B**: ⌘B toggles the right sidebar; when it opens it shows the Files tab on the active project. ⌘⌥B toggles
  the left sidebar.
- **AC-9 Terminal per project**: Terminal tabs belong to the folder they started in. The bottom panel shows the tabs
  of the active project only; changing the active project swaps the visible set (other shells keep running), and if
  the new project has no terminal yet, opening the panel starts one in its root. No `cd` is typed into a running
  shell.
- **AC-10 Docked lists**: Snoozed and Settled sections sit at the bottom of the sidebar (Snoozed above Settled), each
  collapsible with a count; expanded, each shows 10 rows then "Show N more". The active list fills the space above
  and scrolls on its own, so with few sessions Settled stays at the bottom.
- **AC-11 Toolbar order**: The sidebar toolbar row is: search field (first, flexible), project filter button, new
  session button.
- **AC-12 No "Open in"**: The Finder / Cursor / VS Code / Terminal "Open in" entries are removed everywhere, with
  their Rust commands if nothing else uses them. "Reveal in Finder" stays only in the file tree's context menu.
- **AC-13 Formatter alert**: When the active project needs a formatter that is not installed, the right sidebar shows
  an inline alert above the tabs ("This project has Python files. Install Ruff to format them?" with Install and
  Not now) instead of the modal. Install shows progress in the alert; Not now is remembered per project as today.
  The modal is removed.
- **AC-14 Zoom**: ⌘= / ⌘+ zooms the whole app in, ⌘- zooms out, ⌘0 resets; steps 50%–200% by 10%; the level
  persists across launches.

## Decision

Rebuild the root layout around the four regions with `react-resizable-panels` (already used). The right sidebar is a
new feature folder `src/features/right-sidebar/` that owns the picker, the tab row, the formatter alert and a tab
registry (`{ id, label, icon, render }`) that specs 0005 and 0006 add to. The active project lives in the workspace
store as `activeProjectKey` (a project id, or the scratch folder path of a no-project session). Zoom uses the Tauri
webview zoom API (add the capability permission).

## Feature design

- **State**: `shell/store.ts` (layout): `rightSidebarOpen`, `bottomPanelOpen`, `rightSidebarTab`, sizes, `zoom`.
  `workspace/store.ts`: `activeProjectKey`. Terminal store: each terminal carries `cwdKey` (project id or folder).
  All persisted through `lib/persist.ts` with a version bump and a migration that drops old layout keys.
- **Rust**: `fs_create_file(path)`, `fs_create_dir(path)` in `fs.rs` (refuse paths outside a known project root,
  refuse existing names). Remove "open in" commands if unused.
- **Invariants**: the bottom panel never renders outside the editor area; the right sidebar never shows a project
  other than the active one.

## Build plan

One builder. Owns: `src/routes/__root.tsx`, `src/features/shell/**`, `src/features/right-sidebar/**` (new),
`src/features/sidebar/**`, `src/features/files/**`, `src/features/terminal/components/terminal-panel.tsx` and
`terminal/store.ts`, `src/features/formatter/components/**`, the "Open in" parts of `src/features/git/**`,
`src-tauri/src/fs.rs`, `src-tauri/capabilities/*`, `workspace/store.ts`. Shares (append only): `lib/ipc.ts`,
`lib/persist.ts`, `shortcuts/commands.ts`. Not: `terminal-view.tsx` and `terminal/utils.ts` (spec 0007), git tab
content (0005), composer (0004).

## Critical test scenarios

1. No session open, open a file → editor + right sidebar fill the window (AC-2).
2. Session from norway-salmon focused, ⌘J → right sidebar opens on norway-salmon, terminal fills the editor area,
   `pwd` prints its root (AC-3, AC-7, AC-9). Focus a mood-code session → the terminal set swaps to mood-code's.
3. Two sessions only → Settled header sits at the very bottom of the sidebar (AC-10).
4. New File in a folder, type `a.ts`, Enter → file exists on disk and opens; same name again → inline error (AC-6).
5. ⌘+ three times, quit, relaunch → still 130% (AC-14).
