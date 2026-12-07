# 0004. Editor tabs and editor groups

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Editor tabs get Grok Build's look and a right-click menu with close, copy path, reveal and split actions. The editor
panel can show two editor groups side by side, each with its own tabs; a file open in both is one document, so typing
in one shows in the other. Tabs can be dragged to reorder them, to move them to the other group, or to the left or
right edge to make a new group.

## Context

Owner's decisions of 2026-12-07, taken from Grok Build's editor. Term: **Editor group** in `GLOSSARY.md` (never
"split", which is a session view). Today the editor panel (`src/features/editor/`) has one tab row and one CodeMirror
`EditorView` that swaps one `EditorState` per tab; the store holds a flat tab list. Spec `ui/0003` lists the editor
keys and already reserves ⌘\\ for "Split editor". Another builder adds two-step keys in parallel; ⌘R U (Close Saved)
and ⌘R W (Close All) are bound after both land.

## Requirements

**Acceptance criteria**:

- **AC-1 Tab look**: The active tab has no bottom border and the editor background, so it blends into the code below.
  Inactive tabs and the empty rest of the row keep the line under the tab row.
- **AC-2 Close button**: × shows only on the active tab and the hovered tab. A dirty tab always shows its dot, which
  turns into × on hover. Middle-click closes a tab; left-click activates it.
- **AC-3 Tab menu**: Right-click or Control-click on a tab opens a shadcn context menu, in this order: Close ⌘W, Close
  Others ⌥⌘T, Close Saved, Close All, separator, Copy Path ⌥⌘C, Copy Relative Path ⌥⇧⌘C, separator, Reveal in Finder
  ⌥⌘R, separator, Split Left, Split Right ⌘\\. Each item shows the command's current keys. The close items act on the
  clicked tab's editor group.
- **AC-4 Commands**: Every menu item is a registry command (`when: 'editor'`, category Editor, rebindable) with the
  default keys of AC-3; Close Saved, Close All and Split Left have none. From the keyboard they act on the active tab
  of the editor group used last. The macOS menu gains Close Others, Close Saved, Close All, Copy Path, Copy Relative
  Path and Reveal in Finder under File, and Split Editor Left / Right under View.
- **AC-5 Close Saved**: closes every tab of the group with no unsaved changes and never asks.
- **AC-6 Unsaved prompt**: Closing a tab whose file has unsaved changes asks Save, Don't Save or Cancel, as today. When
  one action (Close Others, Close All) hits several unsaved files, one dialog lists them all with Save All, Don't Save
  and Cancel. Cancel closes nothing of that action. A save that fails leaves its tab open.
- **AC-7 Groups**: The editor panel holds one or two editor groups side by side, each with its own tab row; never
  more than two. They start 50/50 and are resizable. Sizes and groups are not kept across restarts.
- **AC-8 Split**: Split Left / Right copies the tab into a new group on that side; with two groups the copy goes into
  the other group. If that group already has the file, its tab is activated.
- **AC-9 One document**: Both copies of a file edit one document: typing in one shows in the other at once, and the
  dirty dot is shared. Closing a copy never asks to save while another copy stays open; only the last copy asks. Diff
  tabs split, copy and move like file tabs.
- **AC-10 Group used last**: Clicking or focusing inside a group makes it the target of ⌘W, ⌘S, the tab commands,
  Quick Open, files opened from the tree, search results and anything else that opens a file.
- **AC-11 Group removal**: Closing or moving out a group's last tab removes that group; the other fills the panel.
  Closing the last tab of the only group hides the editor panel, as today.
- **AC-12 Drag in a row**: Dragging a tab (pointer events, 4 px threshold) within its own tab row moves it live as the
  pointer passes the other tabs.
- **AC-13 Drag to a group**: Dropping on either group's tab row inserts the tab at that position (a line marks the
  spot in the other row). Dropping in the middle of the other group moves the tab to the end of its row.
- **AC-14 Drag to an edge**: Dropping on the left or right 20% of the editor panel moves the tab into a new group on
  that side, or into the group on that side when two exist. Dropping it back on its own group, or splitting the only
  tab of the only group, does nothing.
- **AC-15 Drop preview**: While dragging, a highlighted half-pane overlay shows where the tab lands (the new group's
  half or the target group). Escape, or releasing outside the editor panel, cancels and restores the row order.
- **AC-16 Paths**: The tab tooltip shows the path relative to the project that contains the file (the deepest matching
  project root), or `~/…` for a file outside every project; a diff tab adds "(changes since HEAD)". Copy Relative Path
  copies the same text; Copy Path copies the absolute path. No breadcrumb bar.
- **AC-17 Reusable drop zones**: The edge-zone test and the overlay are shared pieces outside the editor feature, so
  dragging a session onto the session area (left / right 20% opens a session split) can reuse them.

## Decision

**Chosen option**: one document per file, one `EditorState` per (document, editor group), kept equal by forwarding
changes.

- Store: `groups: Array<EditorGroup>` (`{ id, tabs, activeId }`, one or two), `focusedGroupId`, and `activePath`
  derived from the focused group. `dirty` stays keyed by document id (the tab id), so copies share it. A tab is
  addressed by `TabRef = { groupId, tabId }`.
- Buffers: a file buffer holds `saved` and one slot per group (`{ state, view }`): the slot's own `EditorState` keeps
  its selection and undo history; `view` is set while a group's `EditorView` shows it. Each group has its own view.
  A local change in one view is forwarded to every other slot of that document (dispatched into its view, or applied
  to its stored state) with a `synced` annotation and `addToHistory: false`, so it is not forwarded again and undo
  stays per group, like a collaborator's edit. Diff tabs keep one `modified` text; their live views forward the same
  way.
- Opening a copy creates its slot from the current document. Moving a tab re-keys its slot to the target group, so
  undo and selection travel with it. A store subscription drops slots and buffers whose tab is gone.
- Drag: `trackPointerDrag` in `src/lib/drop-zones.ts` (threshold, window listeners, Escape, cleanup) and
  `dropZoneAt(rect, x)` → `left | right | center`; `DropOverlay` in `src/components/drop-overlay.tsx` draws the
  highlighted box in a portal. The editor feature only maps zones to its targets.

## Rationale

Sharing one `EditorState` between two views is impossible in CodeMirror (each view owns its state), and moving the
document into React would break the "buffers are not React state" rule. Forwarding changes is CodeMirror's own
split-view recipe and costs a small listener. Per-group undo matches how a collaborator's edits behave and keeps the
code free of a shared history. Pointer events instead of HTML5 drag and drop: WKWebView's native drag image and drop
events are unreliable inside the app, and pointer events give live reordering without a new dependency.

## Feature design

**Data model sketch** (`features/editor/types.ts`):

- `EditorGroup = { id: string; tabs: Array<EditorTab>; activeId: string | null }`
- `TabRef = { groupId: string; tabId: string }`
- `CloseRequest = { targets: Array<TabRef>; unsaved: Array<EditorTab> }`
- `TabDrag = { from: TabRef; tab; startIndex; target: DragTarget | null; overlay; marker; x; y }`
- `DragTarget = { kind: 'row'; groupId; index } | { kind: 'group'; groupId } | { kind: 'split'; side }`

**Key invariants**:

- `groups.length` is 1 or 2; a group in a pair is never empty; the lone group is empty only when no tab is open.
- Every slot of a document has the same text.
- `activePath` is the focused group's active tab's path.

**Critical test scenarios**:

- Split Right a dirty file, type in the right copy: the left copy shows it, both show the dot; close the right copy:
  no prompt (AC-8, AC-9).
- Close All with two unsaved files: one dialog lists both; Cancel keeps every tab (AC-6).
- Drag a tab to the right 20%: a new right group with that tab; drag its only tab back to the left row: the right
  group disappears (AC-11, AC-14).

## Build plan

1. Types, store (groups, focus, transfer, close) and the buffer slots with change forwarding, satisfies **AC-7–AC-11**.
2. `CodeEditor` per group; `EditorPanel` renders the groups in resizable panels, satisfies **AC-7**, **AC-10**.
3. Tab row look, close button, tooltip paths, satisfies **AC-1**, **AC-2**, **AC-16**.
4. Commands, context menu, macOS menu, close dialog, satisfies **AC-3–AC-6**.
5. Drop-zone helper, overlay and tab dragging, satisfies **AC-12–AC-15**, **AC-17**.
6. Docs: `docs/rules/ui/editor.md`, spec `ui/0003` table, `docs/PRD.md`.

## Consequences

**Positive**:

- Two views of one file without a shared-state library; undo and selection survive moving a tab.

**Negative / tradeoffs**:

- Undo is per group: ⌘Z in one copy does not undo what was typed in the other.
- Every keystroke in a split file also updates the other copy (one extra transaction).
- Groups and their sizes are lost on restart, like tabs.

## Follow-up

- [ ] Bind ⌘R U (Close Saved) and ⌘R W (Close All) once two-step keys land.
- [ ] Reuse `dropZoneAt`, `trackPointerDrag` and `DropOverlay` for dragging sessions onto the session area.
