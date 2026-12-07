# 0015. Session list: spacing, hover card, running subagents, pinning and archive

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

The session list gets more room and larger text, a hover card like T3 Code's, a running subagents count, pinned
sessions that stay on top, and an archive. Archiving hides a session from the list but keeps it; Settings → Archive
lists archived sessions to search, restore or delete. Nothing changes in Rust: the two new session fields are saved
with the rest of the session in `state.json`.

## Context

The owner's requests of 2026-12-07 (R2, R3, R4, R5, R8, R11, R22), with T3 Code screenshots as the reference. Rows
touch each other, Settled rows are 28 px tall with 13 px text and hard to read, the Settled group has a top border
the owner does not want, and the list sits flush against the search bar and the window's bottom edge. The row tooltip
is the browser's plain `title`. There is no way to keep a session at the top, and the only way to clear the list for
good is Delete.

Forces: the list must stay cheap with hundreds of sessions (no per-row IPC until a hover card opens); the interface
font size setting scales `rem` units only, so new sizes must be in `rem`; Settled and Snoozed already exist, so
archive must not blur into them; the saved state must load in older builds' shape without a version bump.

## Requirements

**User stories**:
- As a developer with many sessions, I want rows I can read at a glance, with space between them.
- As a developer, I want to pin the sessions I keep coming back to, so they stay first.
- As a developer, I want to archive sessions I no longer need in the list without deleting them, and find them again.
- As a developer, I want to see on the row and on hover how many subagents a session is running right now.

**Acceptance criteria**:
- **AC-1 Row spacing (R2)**: active rows have a 4 px gap between them (`gap-1`), and so do Settled and Snoozed rows.
- **AC-2 Parked rows (R2)**: Settled and Snoozed rows are 36 px tall (`h-9`) with 14 px titles (`0.875rem`) and 12
  px times, rounded like active rows.
- **AC-3 Settled group edges (R3)**: the Snoozed and Settled group has no top border. The active list has 6 px of top
  padding under the search bar, and the bottom of the sidebar has 10 px of padding below the last group or row.
- **AC-4 Larger text (R8)**: the active row's title is 14 px (`0.875rem`, was 13 px), its project and status lines 12
  px (`0.75rem`, was 11 px); the session card's rows and location 14 px, its section label 12 px; the session header's
  title line 14 px and its sub-sessions button 13 px. All are in `rem`, so Settings → Appearance → Interface font size
  scales them (at 16 they are 16, 14 and 13.7 px).
- **AC-5 Hover card (R4)**: hovering a session row (active or parked) for 500 ms shows a card to its right, aligned to
  its top, with: the title (one line, cut with an ellipsis), the project avatar and name ("No project" for a
  no-project session), the current branch (only when the session's folder is a git repository), the agent logo with
  the model label, and the running subagents line from AC-6. It never shows the machine name. The row no longer has a
  native `title` tooltip.
- **AC-6 Running subagents (R5)**: a session with running subagent runs shows a bot icon and the count on its row's
  bottom line (always visible, also on hover), with the tooltip "N subagents running" ("1 subagent running"); the
  hover card has a line "N subagents running"; the session card's Sub-sessions label and the header's sub-sessions
  button add "· N running". The count is the session's sub-sessions of kind `subagent` with status `running`, so it
  changes live as runs start and finish. Side chats do not count.
- **AC-7 Pin (R11)**: "Pin session" / "Unpin session" is in the row's context menu, the session actions menu (header)
  and the session card. Pinning clears Settled and Snoozed, so a pinned session is always active.
- **AC-8 Pinned order (R11)**: pinned sessions are listed first among active sessions, most recently pinned first,
  and do not reorder by activity; the other active sessions follow in today's order. ⌘1–⌘9 follow the shown order.
  Search and the project filter apply to pinned sessions like any other.
- **AC-9 Pin indicator (R11)**: a pinned row shows a pin icon after the project avatar. Hovering the icon turns it into
  an unpin icon with the tooltip "Unpin session"; clicking it unpins.
- **AC-10 Pin leaves with parking**: settling, snoozing or archiving a session unpins it. Auto-settle skips pinned
  sessions.
- **AC-11 Archive (R22)**: "Archive session" is in the context menu, the actions menu and the session card; it is
  disabled while a turn runs. An archived session leaves the session list, its Settled and Snoozed groups, ⌘1–⌘9, the
  split picker and auto-settle. It keeps its history, sub-sessions, checkpoints and scratch folder.
- **AC-12 Archived session in view**: archiving the session on screen keeps it on screen with a notice "This session
  is archived. Sending a prompt brings it back." and a Restore button. Sending a prompt to it restores it.
- **AC-13 Settings → Archive (R22)**: a section "Archive" in the Agents group, after Projects, lists archived sessions,
  most recently archived first: project avatar, title, project name and when it was archived. A search field filters
  by title and project name. Each row has Restore (back to the bucket it was archived from) and Delete, which always
  asks for confirmation with the session delete dialog. Clicking a title opens the session and closes Settings. With
  nothing archived it shows an empty state; with no match, "No archived sessions match …".
- **AC-14 Persisted**: `pinnedAt` and `archivedAt` are saved with each session; a state saved before them loads with
  both `null`. No `STATE_VERSION` bump.
- **AC-15 Glossary and PRD**: `GLOSSARY.md` defines Pinned session and Archived session; `docs/PRD.md` lists the
  features.

## Options considered

### Option 1: Archive as a separate flag beside Settled (chosen)

`archivedAt` on the session, checked before every other bucket. Restore clears it and the session goes back to
Settled, Snoozed or active as it was.

**Pros**: matches T3 Code, where Settle and Archive are separate menu items; Settled keeps meaning "done but listed".
**Cons**: one more state to explain.

### Option 2: Archive as a deeper Settled

Archiving would set `settledAt` and hide Settled sessions older than some age.

**Pros**: no new field. **Cons**: hides sessions the user did not choose to hide; Restore cannot tell where it came
from.

## Decision

**Chosen option**: Option 1. Pinning and archiving are two nullable timestamps on `Session`; the list order and the
buckets are derived from them in `workspace/utils.ts`.

## Rationale

The owner asked for archive "like T3 Code", where Settle, Snooze and Archive are three items. Keeping archive apart
from Settled means auto-settle never hides anything, and a restored session returns to exactly where it was.
Timestamps rather than booleans give the pinned order (most recent first) and the Archive list's order and dates
without more fields.

## Feature design

**Data model**: `Session.pinnedAt: number | null`, `Session.archivedAt: number | null` (Unix ms). `SessionBucket`
gains `'archived'`. Bucket order: archived, then settled, then snoozed (until it ends), then active. A session is
shown as pinned when `pinnedAt !== null` and its bucket is active.

**State transitions**:

| Action | pinnedAt | settledAt | snoozedUntil | archivedAt |
|---|---|---|---|---|
| Pin | now | null | null | unchanged (only offered when not archived) |
| Unpin | null | | | |
| Settle / Snooze | null | now / until | | |
| Archive | null | unchanged | unchanged | now |
| Restore from archive | | | | null |
| Send a prompt (unpark) | | null | null | null |

**API surface** (frontend only):

| Piece | Where | Notes |
|---|---|---|
| `setSessionPinned(id, pinned)` | `workspace/utils.ts` | AC-7, AC-10 |
| `settleSession(id)`, `snoozeSession(id, option)` | `workspace/utils.ts` | unpin as they park |
| `setSessionArchived(id, archived)` | `workspace/utils.ts` | AC-11 |
| `runningSubagents(session)` | `workspace/utils.ts` | AC-6 |
| `sessionsByBucket` | `sidebar/utils.ts` | pinned first (AC-8); archived kept out of the shown buckets |
| `SessionHoverCard` | `sidebar/components/session-hover-card.tsx` | AC-5; branch through `ipc.gitBranches` when it opens |
| `ArchiveSection` | `settings/components/archive-section.tsx` | AC-13 |

**Value sourcing**:

| Value | Source |
|---|---|
| branch in the hover card | `ipc.gitBranches(root).current`, root from `sessionRootIn` |
| model label | `choiceLabel(session.choice, catalogs[instanceId].models)` |
| running subagents | `session.subSessions` with `kind === 'subagent' && status === 'running'` |
| archived date | `archivedAt`, shown with `formatDateTime` |

**Key invariants**: a pinned session is never shown in Settled or Snoozed; an archived session is never in the list
or in ⌘1–⌘9; archiving never deletes data.

**Critical test scenarios**:
- Pin two sessions: both move to the top, the last pinned first; ⌘1 opens it. **AC-7**, **AC-8**
- Settle a pinned session: it moves to Settled without the pin. **AC-10**
- Archive a session: it leaves the list; Settings → Archive shows it; Restore brings it back. **AC-11**, **AC-13**
- Restart: pins and archive survive. **AC-14**
- A session running three subagents shows the bot count on its row, in its hover card and on the session card. **AC-6**

## Build plan

1. Session fields, persistence, buckets and the transition helpers. **AC-7**, **AC-8**, **AC-10**, **AC-11**, **AC-14**
2. Row spacing, sizes, edges, pin indicator and subagent count. **AC-1** to **AC-4**, **AC-6**, **AC-9**
3. Hover card. **AC-5**, **AC-6**
4. Pin and Archive in the context menu, actions menu and session card; archived notice. **AC-7**, **AC-11**, **AC-12**
5. Settings → Archive. **AC-13**
6. Glossary and PRD. **AC-15**

## Decisions

Made while the owner was away, matching the screenshots and T3 Code:

- **Archive is separate from Settled** (Option 1). Restore returns the session to the bucket it had.
- **Archive is disabled while a turn runs**, as in T3 Code, so a working agent is never hidden.
- **Archiving the session on screen keeps it open** with a notice, instead of jumping to another session.
- **Sending a prompt to an archived session restores it**, like Settled and Snoozed sessions today.
- **Pinning wakes and unsettles; settling, snoozing and archiving unpin**, as in T3 Code. Auto-settle skips pinned
  sessions, since a pin says "keep this in front".
- **Pinned order is most recently pinned first** and does not follow activity, so pinned rows stay put while agents
  work. No drag to reorder pins (T3 Code has it; left for later).
- **No pinned header or divider**: T3 Code shows its section labels only while dragging.
- **Hover card lines**: no machine name (owner) and no terminal process count, because Mood Code's terminals belong to
  a project, not a session. Branch is read when the card opens, not for every row.
- **"Session card" is read as both** the list row (T3 Code's card) and the floating session card; the count shows on
  both.
- **Sizes in `rem`** so the interface font size setting scales them; the rest of the app keeps its `px` sizes.
- **Delete in Settings → Archive always confirms**, whatever the "Confirm before deleting a session" setting says,
  because the owner asked for a confirmation there.
- **No state version bump**: missing fields load as `null`.

## Consequences

**Positive**:
- The list is easier to read and scan; pins and archive cut clutter without losing sessions.

**Negative / tradeoffs**:
- Rows are taller, so fewer fit on screen.
- The hover card calls `git_branches` each time it opens.
- An archived session still costs memory and disk like any saved session.

**Neutral**:
- `SessionBucket` has a fourth value; code that switches on it must handle `'archived'`.
