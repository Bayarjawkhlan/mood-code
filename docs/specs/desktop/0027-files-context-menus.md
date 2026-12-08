# 0027. Files tree: folder and file context menus

**Date**: 2026-12-08
**Status**: Proposed
**UI**: yes

## Summary

Right-clicking a folder or a file in the right sidebar's Files tree opens a full menu like Grok Build's and VS Code's:
create, reveal in Finder, open a terminal there, search inside a folder, cut, copy, paste, copy paths, rename and
delete. Delete moves to the Trash, after a confirm that can be switched off.

## Context

The owner's request of 2026-12-08 (item 1), with Grok Build screenshots of both menus, settled in Q2–Q4 and Q29:

- Folder: New File, New Folder, Reveal in Finder, Open in Integrated Terminal, Find in Folder (switches the right
  sidebar to Search and fills "files to include" with the folder), Cut, Copy, Paste, Copy Path, Copy Relative Path,
  Rename, Delete.
- File: Open to the Side, Reveal in Finder, Open in Integrated Terminal (opens the parent folder), Cut, Copy, Copy Path,
  Copy Relative Path, Rename, Delete.
- Delete: "add a setting to confirm or not; when there is no confirm, ⌘⌫ deletes at once."

## Requirements

**Acceptance criteria**:
- **AC-1 Folder menu**, in groups split by dividers: New File…, New Folder… | Reveal in Finder (⌥⌘R), Open in
  Integrated Terminal | Find in Folder… (⌥⇧F) | Cut (⌘X), Copy (⌘C), Paste (⌘V, disabled when nothing is cut or
  copied) | Copy Path (⌥⌘C), Copy Relative Path (⌥⇧⌘C) | Rename… (↩), Delete (⌘⌫). The project root folder has no
  Cut, Rename or Delete.
- **AC-2 File menu**: Open to the Side (⌃↩) | Reveal in Finder, Open in Integrated Terminal | Cut, Copy | Copy Path,
  Copy Relative Path | Rename…, Delete.
- **AC-3 Shortcuts**: the keys above work on the selected tree item while the Files tree has focus; they are commands in
  the shortcut registry (rebindable, shown in the menu). Outside the tree, ⌘C/⌘X/⌘V keep their usual meaning.
- **AC-4 New File / New Folder**: an inline name field appears inside the folder (expanded); ↩ creates, Esc cancels;
  a new file opens in the editor. An existing name shows an inline error.
- **AC-5 Open in Integrated Terminal**: opens a new terminal tab in the bottom panel, in the folder (or the file's
  parent folder), and shows the panel.
- **AC-6 Find in Folder**: switches the right sidebar to Search, sets "files to include" to the folder's path relative to
  the project plus `/**` (the root folder clears it), shows the include field, and focuses the query.
- **AC-7 Clipboard**: Cut and Copy put the items on Mood Code's own file clipboard (cut items show dimmed). Paste into a
  folder copies, or moves when they were cut (the clipboard then empties). A clash gets Finder's names: `name copy.ext`,
  then `name copy 2.ext`. Moving a file updates open editor tabs to the new path; moving a folder into itself is refused
  with a toast.
- **AC-8 Copy Path / Relative Path**: write the absolute path or the path relative to the project root to the system
  clipboard.
- **AC-9 Rename**: the item's name becomes an inline field with the name (without extension for files) selected; ↩ saves,
  Esc cancels; open tabs follow the new path; a clash shows an inline error.
- **AC-10 Delete**: moves the item to the system Trash. Settings → General → Confirmations gets **Confirm before moving
  files to Trash** (on by default); when on, a dialog asks first (names the item, or the count); when off, the menu item
  and ⌘⌫ act at once. Open tabs of deleted files close (unsaved ones ask first).
- **AC-11 Open to the Side**: opens the file in the other editor group, creating the second group when there is one.
- **AC-12**: the tree refreshes after every action without collapsing expanded folders.

## Decision

Rust commands for trash (the `trash` crate), copy and move (recursive, with the clash naming done in Rust and unit
tested); the frontend owns the menu, the clipboard state and inline editing. Paths are checked to stay inside the
project root, as the existing file commands do.

## Build plan

1. Rust: `fs_trash`, `fs_copy`, `fs_move` (+ clash naming tests) beside the existing file commands (AC-7, AC-10).
2. Commands and keys in the shortcut registry (AC-3).
3. Folder and file menus, inline new/rename fields (AC-1, 2, 4, 9, 11, 12).
4. Terminal, Search and clipboard wiring (AC-5, 6, 7, 8).
5. The confirm setting (AC-10), German strings, PRD line.
