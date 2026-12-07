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
`src/features/shortcuts/commands.ts`; macOS menu: `src/features/menu-bar/` builds it, `src-tauri/src/menu.rs` shows it.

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
| Split editor right / left (spec `ui/0004`) | ⌘\\ / none | editor |
| Close tab | ⌘W | editor |
| Close other tabs (in the tab's editor group) | ⌥⌘T | editor |
| Close saved tabs / close all tabs (in the tab's editor group) | none | editor |
| Copy path / copy relative path (active tab) | ⌥⌘C / ⌥⇧⌘C | editor |
| Reveal in Finder (active tab) | ⌥⌘R | editor |
| Close split | ⌘W | session |
| Reopen closed tab | ⌘⇧T | always |
| Previous / next tab | ⌘⇧[ / ⌘⇧] | editor |
| Find / in-file search | ⌘F | editor |
| Go back / forward | ⌃- / ⌃⇧- | always |
| Zoom in / out / reset | ⌘= (and ⌘+) / ⌘- / ⌘0 | always |
| Close window (hides it, like the red button) | ⌘⇧W | always |
| Expand selection | ⌘I | editor |
| Copy line up / down | ⌥⇧↑ / ⌥⇧↓ | editor |
| Move line up / down | ⌥↑ / ⌥↓ | editor |
| Add next occurrence | ⌘D | editor |
| Select all occurrences | ⌘⇧L | editor |

  The selection keys are CodeMirror's own, so the editor behaves as before. Settle session, Snooze, Delete session,
  Fork, Open in split, Add project, Show scripts, Show keyboard shortcuts, Report an issue, Close saved tabs, Close all
  tabs and Split editor left have no default key; Close saved and Close all get ⌘R U / ⌘R W once two-step keys land.
- **AC-2 Context**: A key bound in two contexts (⌘W, ⌘\\, ⌘⇧[ ]) acts by focus: terminal, then editor, then session, then app.
  The registry gains a `when` field with `terminal | editor | composer | session | always`. A binding may have two
  steps (`"Meta+KeyR KeyW"`); their first step is resolved by the same focus rule (spec `ui/0005`).
- **AC-3 Menu**: The web view builds the macOS menu bar from the registry (`features/menu-bar`) and sends it with
  `menu_set`; it is rebuilt when a binding changes, so the shown keys are always the current ones. Until then the
  built-in menu from `menu.rs` stays. Menus: app (Settings…), File, Edit, Selection, View, Go, Session, Terminal,
  Window (the macOS window list) and Help (with macOS Help search). A menu key reaches the menu before the web view,
  so an item with keys replays them into the web view (`menu-command` event, then a keydown on the focused element):
  focus, `when`, `unless`, palettes and key recorders act exactly as for a real press, and a held key's repeats are
  flagged and ignored. A key shared by several commands goes on the first item only; the File → Close item owns ⌘W
  and Go → Previous / Next Tab own ⌘⇧[ ], so focus picks the command, and the other items run their own command
  directly. Only ⌘ chords that text fields leave alone, and chords a command claims in a shell, go on the menu:
  ⌃⇧G, ⌃- / ⌃⇧-, ⇧⌥F and the ⌥↑ ⌥↓ line moves show no keys there and still work in the web view. Script shortcuts
  are not in the menu. A two-step binding (⌘R then W, spec `ui/0005`) shows in the item's title, `Close All [⌘R W]`,
  with no accelerator, and the item runs its command directly. In development builds Reload is ⌘⇧R.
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
