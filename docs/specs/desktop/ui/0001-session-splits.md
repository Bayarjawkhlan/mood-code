# 0001. Session splits and the session context menu

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

The session area can show up to three sessions side by side, like editor splits. A plain click on a session shows it
in the split you used last; "Open in split" from the session's right-click menu adds another, and dragging a session
onto the session area opens it in a new split or in the split it is dropped on (spec `ui/0006`). The same menu gains
copy path, copy branch, project settings and delete.

## Context

Owner's grill of 2026-12-07, item 11 and decision Q4. Depends on spec `desktop/0003` (session area region, active
project). Term: **Split** in `GLOSSARY.md`. The session row already has a context menu (fork, snooze, settle) in
`src/features/sidebar/components/session-row.tsx`; the route is `/sessions/$sessionId`.

## Requirements

**Acceptance criteria**:
- **AC-1 Splits**: The session area holds 1–3 splits side by side with drag handles; ⌘W closes the focused split.
  Closing the last split empties the session area (spec 0003 AC-2 applies). With two or more splits each one has a
  header row naming its project and session (splits can show different projects), its sub-sessions menu and a ⋯ menu,
  and the top bar drops the session name (owner, 2026-12-07, revising the earlier "no split header").
- **AC-2 Focus**: Clicking inside a split focuses it and makes its project the active project. No ring marks the
  focused split; its header shows the session name in the foreground colour, the others muted. Clicking a session in
  the sidebar shows it in the focused split, never a new one. If the session is already shown in another split, that
  split is focused instead.
- **AC-3 Context menu**: Right-click (two-finger tap) on a session row: **Open in split** (adds a split to the right
  of the focused one; disabled at 3 splits or when already shown), **Copy path** (project folder or scratch folder),
  **Copy branch** (current branch name; disabled without git), **Project settings…** (disabled for no-project
  sessions), then the existing Fork / Snooze / Settle, then **Delete session…**.
- **AC-4 Delete**: Asks for confirmation, stops a running turn, closes the CLI process, removes the session and its
  sub-sessions from Mood Code and closes any split showing it. The CLI's own transcript files stay on disk.
- **AC-5 Project settings**: "Project settings…" opens Settings → Projects on that project (spec 0008 AC-8 builds
  that page). Until it exists the item opens Settings.
- **AC-6 URL and persistence**: The route shows the focused split's session (back/forward work as today). The split
  list, their sizes and the focused index persist; a split whose session no longer exists is dropped on load.
- **AC-7 Sub-sessions**: Opening a sub-session page from a split replaces that split's content; back returns to the
  parent in the same split.
- **AC-8 Session card**: A lone session in a pane at least 1000px wide shows a floating card at its top right instead
  of the header row: project (copy path, reveal in Finder, project settings), git (branch, Commit & push, changes),
  sub-sessions, Open session in split… and Fork session. In a narrower pane, or with splits, the same project and git
  actions sit in the header's ⋯ menu.
- **AC-9 Open session in split…**: From the card or the ⋯ menu, a palette lists the unsettled sessions of every
  project (not only the sidebar's filter) and opens the chosen one in a new split to the right.

## Decision

A `splits` slice in `src/features/sessions/` store (or a new `src/features/splits/` folder): `{ sessionId, subId? }[]`
plus `focused`. The route component renders the splits; `$sessionId` sets the focused split's session.

## Build plan

One builder, after spec 0003 lands. Owns: `src/routes/sessions/**`, `src/features/sessions/**` (except composer row
files owned by spec 0004), `sidebar/components/session-row.tsx`. Shares: `lib/persist.ts`, `lib/ipc.ts`.

## Critical test scenarios

1. Session A open, right-click B → Open in split → A | B. Click C in the list while B is focused → A | C (AC-2, AC-3).
2. Delete a running session shown in a split → confirm → run stops, split closes, row gone (AC-4).
3. Quit with two splits, relaunch → same two splits and sizes (AC-6).
