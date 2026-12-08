# 0006. Drag sessions from the sidebar into splits

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

A session in the left sidebar can be dragged onto the session area. Dropping it on the left or right edge of a split
opens it in a new split on that side; dropping it in the middle shows it in that split instead of what was there. A
highlighted box shows where it will land, and a plain click still opens the session as before.

## Context

Owner's decisions of 2026-12-07. Terms: **Split** (one of up to three session views side by side) and **Editor group**
(not a split) in `GLOSSARY.md`. Today a split is added only through "Open in split" in the session row's right-click
menu (spec `ui/0001` AC-3), which always adds it to the right of the focused split. Editor tabs already drag with
pointer events (spec `ui/0004` AC-12 to AC-15) through `src/lib/drop-zones.ts` (`trackPointerDrag`, `dropZoneAt`,
`halfOf`, `boxOf`) and `src/components/drop-overlay.tsx`.

Session rows are TanStack `<Link>`s covering the row (`src/features/sidebar/components/session-row.tsx`, both the
active and the snoozed/settled rows). The sidebar has no sub-session rows. Files dropped into the composer use the
window's native drag-and-drop events (Tauri `onDragDropEvent`), which pointer events never trigger.

## Requirements

**User stories**:
- As a user, I want to drag a session from the sidebar to the side of a split so that I can open it next to what I am
  reading without the right-click menu.
- As a user, I want to drag a session onto a split so that it replaces what that split showed.

**Acceptance criteria**:
- **AC-1 Start**: Pressing the primary button on a session row (active, snoozed or settled) and moving the pointer
  4 px or more starts a drag; a smaller move followed by release is a click and opens the session as today. A small
  preview with the session's title follows the pointer. The row's link never starts the browser's own link drag.
- **AC-2 Edge drop**: Over the left or right 20% of a split, a half-split overlay shows on that side; dropping opens
  the session in a new split on that side of that split, taking half of that split's width, and focuses it.
- **AC-3 Middle drop**: Over the middle of a split, the whole split is highlighted; dropping shows the session in that
  split, replacing what it showed (a session, sub-session or schedule page), and focuses it.
- **AC-4 Three splits**: With three splits open, the edges never highlight; the whole split is a middle target.
- **AC-5 Already shown**: When the session is already shown in a split, the session **moves**: hovering its own split
  highlights the whole split and dropping there acts as a click (focuses it; from a sub-session, back to the
  session); dropping on another split's middle or edge places it
  there as in AC-2 and AC-3, and the split that showed it closes. A session is never in two splits.
- **AC-6 No split on screen**: When the session area shows no split (the new-session home page or a draft), the whole
  session area highlights and dropping anywhere in it opens the session, exactly as a click does. When the session
  area is hidden (only the editor area is open), there is no target.
- **AC-7 Cancel**: Escape during the drag, the window losing focus, or releasing anywhere that shows no overlay (the
  sidebar, the editor, a split resize handle) cancels with no change. A release after a drag never also clicks a
  session row.
- **AC-8 No interference**: Dropping files into the composer and dragging editor tabs work as before. Splits are not
  reordered by dragging.

## Decision

**Chosen option**: Option 2: move a session that is already shown.

Pointer-event drag from the row's link, hit-tested against `[data-split-index]` panes inside the
`[data-session-area]` element, reusing the editor tab drag helpers and `DropOverlay`.

## Options considered

### Option 1: Focus the split that already shows it

Any drop of an already-shown session focuses its split, as a click does (spec `ui/0001` AC-2).

**Pros**: matches click; never closes a split.
**Cons**: the overlay would have to point at a split the pointer is not over, or lie about where the session lands.

### Option 2: Move it

The drop target wins and the old split closes.

**Pros**: the overlay always tells the truth; the drag means "put it here".
**Cons**: dropping on another split's middle closes the old one, one split fewer than before.

## Rationale

A drag names a place; a click does not. Showing an overlay over split B and then focusing split A would surprise, and
keeping one session per split is a store invariant (`show`, `openInSplit`, `hydrateSplits`), so moving is the only way
to honour the target. Dropping on its own split does what a click does.

## Feature design

**Data model sketch**: no persisted change. A transient drag store `useSessionDrag` holds `{ title, x, y, overlay }`
or null. Split panes carry `data-split-index`; the session area `<main>` carries `data-session-area`.

**Drop targets** (`SessionDropTarget`):
| Target | When | Overlay | Drop |
|---|---|---|---|
| `show` | pointer in the session area and no split pane in it | the session area | navigate to `/sessions/$id` |
| `split` | middle of a split, any split at 3, or its own split | the split | own split: as a click; else replace content |
| `new` | left/right 20% of another split, fewer than 3 splits | `halfOf(split, side)` | insert at that side, half the width |

**Value sourcing**:
| Action | Value | Source |
|---|---|---|
| Edge drop | new split's size | half of the target split's stored `size`; the target keeps the other half |
| Edge drop | new split's index | target index, +1 for the right side, after closing the old split (AC-5) |
| Any drop | focused split | the split the session lands in |
| Any drop | URL and active project | the sessions route's existing store-to-URL and `openSession` effects |

**Key invariants**: at most `MAX_SPLITS` splits; a session shows in at most one split; a cancelled drag changes nothing.

**Critical test scenarios**:
- Click a row without moving: it opens in the focused split, verifies **AC-1**.
- One split showing A, drag B to its right edge: A | B, B focused; then drag C to A's left edge: C | A | B, verifies
  **AC-2**.
- With C | A | B, hover any edge: whole split highlights; drop D in A's middle: C | D | B, verifies **AC-3**, **AC-4**.
- A | B, drag A onto B's middle: one split showing A, verifies **AC-5**.
- On the home page, drop a session on the session area: it opens, verifies **AC-6**.
- Press Escape mid-drag, release over a row: nothing changes, verifies **AC-7**.

## Build plan

1. Mark split panes (`data-split-index`) and the session area (`data-session-area`), satisfies **AC-2**, **AC-6**.
2. `src/features/splits/session-drag.ts`: drag store, hit test, drop, click suppression, the row's pointerdown hook,
   satisfies **AC-1** to **AC-7**.
3. `SessionDragLayer` (preview and `DropOverlay`), mounted once in the root layout, satisfies **AC-1** to **AC-4**.
4. Wire both sidebar rows (`draggable={false}` and the pointerdown hook), satisfies **AC-1**, **AC-8**.

## Consequences

**Positive**:
- Splits open where the user points, without the context menu.

**Negative / tradeoffs**:
- Session drag logic lives in its own file beside `store.ts` and `utils.ts`, and writes the splits store with
  `setState`, so it does not collide with parallel work on those files.
- A split narrower than twice `MIN_SPLIT_WIDTH` still accepts an edge drop; the panel library clamps the new sizes.

**Neutral**:
- "Open in split" in the context menu stays as the keyboard-free path.
