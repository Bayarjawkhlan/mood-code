# 0003. Final default keybindings

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

One rule picks every default shortcut: Cursor's key when Cursor has the same action, else T3 Code's key, else our
own. This spec applies the rule to every command, including the ones specs 0003–0007 add, and is built last.

## Context

Owner's grill of 2026-12-07, item 15 and decision Q6 (with ⌘1–⌘9 for sessions and no key for settle). Sources:
VS Code / Cursor macOS defaults plus the owner's `~/Library/Application Support/Cursor/User/keybindings.json`
(only ⌘I and ⌥⌘S overrides, irrelevant here); T3 Code's `~/.t3/userdata/keybindings.json`. Registry:
`src/features/shortcuts/commands.ts`; macOS menu accelerators: `src-tauri/src/menu.rs`.

## Requirements

**Acceptance criteria**:
- **AC-1 Defaults**: The registry's defaults are exactly:

| Command | Key | When |
|---|---|---|
| Command palette | ⌘⇧P | always |
| Settings | ⌘, | always |
| Quick open file | ⌘P | always |
| Toggle right sidebar (Files on active project) | ⌘B | always |
| Toggle left sidebar | ⌘⌥B | always |
| Toggle bottom panel | ⌘J | always |
| Toggle terminal | ⌃\` | always |
| New terminal | ⌃⇧\` | always |
| Split terminal | ⌘\\ | terminal focused |
| Kill terminal | ⌘W | terminal focused |
| Previous / next terminal | ⌘⇧[ / ⌘⇧] | terminal focused |
| Search tab | ⌘⇧F | always |
| Files tab | ⌘⇧E | always |
| Git tab | ⌃⇧G | always |
| New session | ⌘N | not terminal |
| New no-project session | ⌘⇧N | not terminal |
| Jump to session 1–9 | ⌘1–⌘9 | not in a palette |
| Send | ⌘↵ | composer |
| Stop turn | ⌘. | session focused |
| Model picker | ⌘⇧M | session focused |
| Dictation | ⌘⇧D | composer |
| Save / Save As | ⌘S / ⌘⇧S | editor |
| Format document | ⇧⌥F | editor |
| Split editor | ⌘\\ | editor |
| Close tab | ⌘W | editor |
| Close split | ⌘W | session |
| Reopen closed tab | ⌘⇧T | always |
| Previous / next tab | ⌘⇧[ / ⌘⇧] | editor |
| Find / in-file search | ⌘F | editor |
| Go back / forward | ⌃- / ⌃⇧- | always |
| Zoom in / out / reset | ⌘= (and ⌘+) / ⌘- / ⌘0 | always |

  Settle session, Snooze, Delete session, Fork and Open in split have no default key.
- **AC-2 Context**: A key bound in two contexts (⌘W, ⌘\\, ⌘⇧[ ]) acts by focus: terminal, then editor, then session, then app.
  The registry gains a `when` field with `terminal | editor | composer | session | always`.
- **AC-3 Menu**: macOS menu accelerators match AC-1 and never swallow a key the webview needs (⌘W, zoom keys);
  verified in the built app.
- **AC-4 Migration**: A user binding that equals the old default of the same command is reset to the new default;
  any other user binding stays. Conflicts created by the new defaults are listed in Settings → Keybindings.
- **AC-6 Tooltips**: Every icon-only button (no visible label) has a tooltip with its name and, when the action has a
  shortcut, the keys as keycaps (current binding, so it follows user rebinds), e.g. "Toggle right sidebar ⌘B". One
  shared `IconButton` / tooltip recipe; all existing icon-only buttons use it.
- **AC-5 Script shortcuts**: Shortcuts from project scripts (spec 0006) join the registry with `when: always` and
  appear in the conflict check.

## Build plan

One builder, after specs 0003–0007 land. Owns: `src/features/shortcuts/**`, `src-tauri/src/menu.rs`, the shortcut
lines in other features' command registrations. Update `docs/PRD.md`'s shortcut mentions.

## Critical test scenarios

1. Focus terminal, ⌘W → terminal tab closes, editor tab stays; focus editor, ⌘W → editor tab closes (AC-2).
2. ⌘3 → third session in the list shows in the focused split (AC-1).
3. A user who rebound ⌘B to something else keeps it; one who never touched it gets the new meaning (AC-4).
