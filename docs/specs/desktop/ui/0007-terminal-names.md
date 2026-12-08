# 0007. Terminal tab names and renaming

**Date**: 2026-12-07
**Status**: Implemented

## Summary

Terminal tabs are numbered again from 1 inside each project, so closing every terminal and opening a new one gives
"Terminal 1", and closing a tab renumbers the ones after it. A tab can be renamed by double clicking its name or from
its right click menu; clearing the name gives the number back. A terminal opened to run one command (a project script,
an install, later a chat Run button) is named after it and takes no number.

## Context

`newTerminal` named tabs `Terminal ${tabCounter}` from one counter for the whole app that never resets. The owner
opened five terminals, closed them all, and the next one was "Terminal 6". Numbers also ran across projects, so a
project's first terminal could be "Terminal 4". Double-click renaming existed, but the name it saved was frozen into
the same `title` field as the number, and there was no menu. Command tabs (scripts, spec `desktop/0006`; formatter
installs; provider sign-in) passed their own title into the same field. Terminals are not persisted, so the shape can
change without a migration.

## Requirements

**User stories**:
- As a developer, I want my terminals numbered 1, 2, 3 in each project, so the numbers mean "first, second, third".
- As a developer, I want to give a terminal a name ("server") and get its number back by clearing the name.
- As a builder of the chat Run button, I want one call that opens a terminal running a command, named after it.

**Acceptance criteria**:
- **AC-1 Numbering**: A tab with no custom name and no command name shows "Terminal N", where N is its position,
  counted left to right from 1, among such tabs with the same `cwdKey` (same project). Renamed and command tabs keep
  their names and take no number. [Terminal 1, "server", Terminal 2] plus a new one shows
  [Terminal 1, "server", Terminal 2, Terminal 3]; closing the first then shows [Terminal 1, "server", Terminal 2].
- **AC-2 Restart**: Closing every terminal of a project and opening one shows "Terminal 1". Another project's
  terminals do not change a project's numbers.
- **AC-3 Inline rename**: Double-clicking a tab's name turns it into a text field holding the shown name, selected.
  Enter and blur save; Escape cancels. Saving the unchanged shown name changes nothing (the tab keeps its number).
- **AC-4 Menu**: Right-clicking a terminal tab opens a context menu with Rename (the same inline field), Split
  Terminal (selects the tab; disabled at two panes) and Close Terminal. Close asks first when a command is running,
  like the ✕.
- **AC-5 Clear the name**: Saving an empty or all-space name removes the custom name: a plain tab gets its number
  back, a command tab its command name back.
- **AC-6 Clean names**: A saved name is trimmed and at most 40 characters (the field stops typing at 40).
- **AC-7 Command terminals**: A terminal opened to run one command is named after it: a script by the script's name,
  a formatter install and a provider sign-in by their existing titles, and a bare command by its first non-empty
  line (trimmed, cut to 40 characters with "…"). It can be renamed like any tab.
- **AC-8 One name everywhere**: Every place that names a terminal tab (the tab, its close button label and tooltip,
  the close confirmation) shows the computed name.

## Decision

**Chosen option**: compute the shown name on render; store only what the user or the opener chose.

`TerminalTab` drops `title` for `customTitle: string | null` (the user's rename) and `commandTitle: string | null`
(set once by the opener of a command terminal). `terminalTitles(tabs)` walks all tabs in order and returns a map from
tab id to shown name: `customTitle ?? commandTitle ?? 'Terminal N'`, N counted per `cwdKey`. The app-wide counter is
deleted.

## Feature design

**Data model**: `TerminalTab = { id, customTitle: string | null, commandTitle: string | null, paneIds, activePaneId }`;
`ProjectTerminalTab` adds `cwdKey`. Not persisted. `MAX_TERMINAL_TITLE_LENGTH = 40` in `terminal/constants.ts`.

**API surface** (`src/features/terminal/utils.ts`):

| Function | Inputs | Returns | Use |
|---|---|---|---|
| `newTerminal(cwd, cwdKey?, run?)` | `run: { command: string; title?: string }` | `{ tabId, paneId }` | A plain shell, or with `run` a shell that types `command` and Enter once it starts. Title defaults to the command's first line. |
| `openCommandTab(title, cwd, cwdKey, input, onActivity?)` | raw `input` with `\r` | `{ tabId, paneId }` | Command tabs that follow the shell's running / idle / exited state (scripts). |
| `renameTerminal(tabId, text)` | any text | void | Trims and caps; empty clears the custom name. |
| `terminalTitles(tabs)` | all tabs, in order | `Map<tabId, name>` | The one source of a shown name. |
| `commandInput(command)` | command text | string | Newlines to `\r`, plus the final `\r`. |

`cwdKey` follows `addTab`: `undefined` means the project the panel shows, `null` means no project.

**Value sourcing**:
| Value shown | Source |
|---|---|
| "Terminal N" | derived: position among unnamed, non-command tabs of the same `cwdKey` in store order |
| custom name | `customTitle`, set by `renameTerminal` |
| command name | `commandTitle`, set by `newTerminal(…, run)` or `openCommandTab` |

**Key invariants**: `customTitle` is never an empty string and never longer than 40 characters. Store order is tab
order, so the numbering never needs a stored index.

**Critical test scenarios**:
- Open three terminals, close Terminal 2: the third becomes Terminal 2. Verifies **AC-1**.
- Close all, open one: "Terminal 1". Verifies **AC-2**.
- Rename by double-click and by the menu; Escape cancels. Verifies **AC-3**, **AC-4**.
- Clear a name: the number comes back. Verifies **AC-5**.
- Run a project script: its tab keeps the script name and the plain tabs stay 1, 2. Verifies **AC-7**.

## Build plan

1. Types, store and `terminalTitles` / `renameTerminal` / `commandInput`; drop `tabCounter`. **AC-1**, **AC-2**,
   **AC-5**, **AC-6**.
2. `newTerminal(cwd, cwdKey, run)` and `openCommandTab` set `commandTitle`; scripts use `commandInput`. **AC-7**.
3. Tab button: inline rename from the shown name, context menu, labels from `terminalTitles`; close confirmation
   names the tab. **AC-3**, **AC-4**, **AC-8**.

## Consequences

**Positive**:
- Numbers are stable, short and per project; a rename is a separate fact that can be undone.

**Negative / tradeoffs**:
- A plain tab's number changes when a tab before it closes or is renamed, so "Terminal 3" is not a lasting handle.
- Two tabs can show the same name (a rename to "Terminal 1" next to a numbered "Terminal 1"); nothing prevents it.

## Follow-up

- [x] Chat "Run" button on shell code blocks calls `newTerminal(cwd, cwdKey, { command })` (spec `desktop/0014`).
