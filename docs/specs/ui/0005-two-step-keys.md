# 0005. Two-step key bindings

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

A shortcut can now be two presses in a row, like VS Code's chords: ⌘R, then W. The first press waits for the second
and shows a small hint in the corner; Escape or any other key cancels. The menu bar shows such keys in the item's
title because macOS menus cannot. The developer Reload moves from ⌘R to ⌘⇧R so ⌘R is free to start these keys.

## Context

The registry (spec `ui/0003`) binds each command to one combination. Editor tab commands to come (Close Saved, Close
All) want VS Code-style two-step keys (VS Code's ⌘K U and ⌘K W; ⌘R U and ⌘R W here), and the
key space of single ⌘ combinations is nearly full. macOS menu accelerators are single combinations only, and the
shortcut handler sees every key in the capture phase before CodeMirror, xterm and text fields, so a first step can be
held there without the focused element ever seeing it. Saved overrides are plain strings in `state.json` and must keep
loading unchanged.

## Requirements

**User stories**:
- As a keyboard user, I want two-step shortcuts so that related commands share one easy prefix.
- As a user, I want to see that the app is waiting for a second key, and to back out of it with Escape.

**Acceptance criteria**:
- **AC-1 Format**: A binding is one combination (`"Meta+KeyR"`) or two joined by one space (`"Meta+KeyR KeyW"`). Every
  saved single-step override parses unchanged; no `DEFAULTS_VERSION` bump.
- **AC-2 Prefix**: A first step is a prefix only where a two-step binding that starts with it is active in the current
  focus (`when`, `unless`), picked by the same focus order and "your binding beats a default" rule as single keys.
  Elsewhere the key behaves as before.
- **AC-3 Swallow**: Pressing a prefix is swallowed (CodeMirror, the terminal and text fields never see it) and starts
  waiting. A held prefix's repeats are swallowed too.
- **AC-4 Hint**: While waiting, a small overlay in the bottom-left corner shows the first step and an ellipsis
  (`⌘R …`), in theme tokens, announced politely to screen readers.
- **AC-5 Run**: The next key, when it completes an active binding, runs that command with the focused element as
  target.
- **AC-6 Cancel**: Escape, or any key that completes no active binding, cancels; that key is swallowed. Bare modifier
  presses (⇧, ⌃, ⌥, ⌘ alone) keep waiting. Losing window focus, a mouse press, or choosing a macOS menu item (by
  click or by its key) cancels; the menu item then runs.
- **AC-7 Menu**: A menu item whose command has a two-step binding shows it in its title (`Close All [⌘R W]`) with no
  accelerator; choosing the item runs the command directly. Single-step items are unchanged.
- **AC-8 Recorder**: In Settings → Keybindings, after a first combination the recorder waits about one second
  (showing `⌘R …`): a second key in that time records a two-step binding, otherwise the single one is recorded. The
  first step obeys the reserved-key and typing-safety checks; the second step may be a plain key.
- **AC-9 Display**: Two-step bindings show as two keycaps with a gap (`⌘R` `W`) everywhere `ComboKeys` is used, are
  read as "Command R, then W", and are found by the keybindings search.
- **AC-10 Conflicts**: A single-step binding equal to another binding's first step in an overlapping context is a
  conflict, both when recording and in the conflicts list. Two two-step bindings that share only a prefix are not.
- **AC-11 Reload**: In development builds Reload is ⌘⇧R (`menu.rs` and the dev reserved list); ⌘R is free. Release
  builds have no Reload.
- **AC-12 Defaults**: No default changes. `keys('Meta+KeyR KeyW')` is how a command gets a two-step default.

## Options considered

### Option 1: Space-separated steps in the existing string

`"Meta+KeyR KeyW"`, a `KeyBinding` brand of which today's `KeyCombo` is the one-step subtype.

**Pros**: old strings are valid bindings as they are; overrides, `withKeys` and migration need no change; equality
still compares whole bindings.
**Cons**: every function that splits a binding must know about steps.

### Option 2: An array of combinations

`["Meta+KeyR", "KeyW"]` in the registry and in `state.json`.

**Pros**: no string parsing.
**Cons**: the saved shape changes, so a migration and a version bump; equality and map keys need serialising anyway.

## Decision

**Chosen option**: Option 1: space-separated steps, at most two.

## Rationale

The saved overrides and every caller already treat a binding as one opaque string compared by equality; keeping that
makes the change additive. VS Code uses the same space-separated form, so bindings read the same.

## Feature design

**Types** (`features/shortcuts/types.ts`):
- `KeyBinding`: one or two steps, `"<combo>"` or `"<combo> <combo>"`. `KeyCombo` (one step) is a subtype, so any
  combo is a binding. `Command.defaultKeys`, `KeyOverrides`, `KeyConflict.combo` and `Recorder.conflict.combo` are
  bindings.
- `Recorder.recording` gains `first: KeyCombo | null`, the step held while the recorder waits for a second key.
- The store gains `pendingKeys: KeyCombo | null`, the prefix the handler is waiting on.

**Helpers** (`features/shortcuts/utils.ts`): `parseBinding`, `keys` (now any binding), `stepsOf`, `singleStep`,
`formatCombo` / `speakCombo` (take a binding), `commandForKeys(commands, overrides, typed, chain)` returns the command
whose binding begins with what was typed, `isTypingSafe` checks the first step, `findConflict` / `listConflicts`
include prefix clashes.

**State transitions** (shortcut handler):
- idle → key resolves to a single-step binding → run, stay idle.
- idle → key resolves to a two-step binding's first step → swallow, `pendingKeys = combo`.
- waiting → bare modifier → stay waiting; held repeat → swallow, stay waiting.
- waiting → any other key → swallow, idle; run the command when `pending + key` is an active binding.
- waiting → window blur, mouse press, recorder start → idle.

**Value sourcing**:
| Action | Value | Source |
|---|---|---|
| Hint | `⌘R …` | `formatCombo(pendingKeys)` |
| Menu title | `Close All [⌘R W]` | item title + `formatCombo(keysOf(command))` |
| Recorder wait | ~1 s | `SECOND_STEP_MS` in `constants.ts` |

**Key invariants**: at most two steps; a second step never needs a modifier; only single-step bindings become menu
accelerators.

**Critical test scenarios**:
- Bind a command to ⌘R W in Settings; in a text field press ⌘R: hint shows, the field gets nothing; W runs it
  (AC-3–5).
- ⌘R then Escape, ⌘R then X, ⌘R then click away: hint goes, nothing runs, X types nothing (AC-6).
- ⌘R with ⇧ pressed in between still waits (AC-6).
- The command's menu item reads `… [⌘R W]` and runs it on click (AC-7).
- Recording ⌘R alone while another command has ⌘R W shows the conflict (AC-10).
- Unit tests (temporary, no frontend runner): parse, resolve, prefix by context, conflicts (AC-1, 2, 10).

## Build plan

1. Types, `parseBinding`, `keys`, `stepsOf`, formatting, `commandForKeys` by prefix, conflicts. **AC-1, 2, 9, 10, 12**
2. Shortcut handler waiting state and the corner hint. **AC-3–6**
3. Menu titles for two-step items. **AC-7**
4. Recorder second step, `ComboKeys` two keycaps, conflict wording. **AC-8–10**
5. Reload on ⌘⇧R. **AC-11**
6. Spec 0003, editor rules and PRD updates.

## Consequences

**Positive**: room for many more shortcuts behind a few prefixes; old bindings untouched.

**Negative / tradeoffs**:
- A two-step first step can never also run a single-step command in the same context; the conflicts list flags it.
- Recording a single combination now takes about one second to commit.
- Two-step keys are not menu accelerators, so macOS menu search does not show them as keys.
- Second steps match exactly: ⌘R then ⌘W is not ⌘R W.

**Neutral**: in development builds ⌘R no longer reloads; ⌘⇧R does.

## Follow-up

- [ ] Give Close Saved ⌘R U and Close All ⌘R W once the editor tab commands land.
