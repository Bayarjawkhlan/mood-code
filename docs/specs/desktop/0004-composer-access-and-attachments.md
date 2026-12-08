# 0004. Composer row: branch, four access levels with approvals, files and folders

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Under the message box, like T3 Code, sit a branch picker and an access picker. Access gets T3's four levels:
Supervised, Auto-accept edits, Auto and Full access. The first three can make the agent ask before acting, so the
chat shows approval cards. The paperclip opens a menu to attach files or a whole folder, not just images.

## Context

Owner's grill of 2026-12-07, items 18, 19, 21 and decisions Q9, Q10, Q11. Terms: **Access level**, **Approval** in
`GLOSSARY.md`. Today access is `'readOnly' | 'edit' | 'full'` (`src/lib/ipc.ts`), chosen per run, mapped to Claude
`--permission-mode plan | acceptEdits | bypassPermissions` (`src-tauri/src/agents/claude/protocol.rs`) and Codex
sandbox modes with `approvalPolicy: "never"` (`agents/codex/mod.rs`, `rpc.rs` refuses stray requests). In-app
approvals were out of scope in spec 0002. Claude runs over the stream-json control protocol and Codex over
`codex app-server`, so both can carry approval requests.

## Requirements

**Acceptance criteria**:
- **AC-1 Row**: Below the composer box, right-aligned: branch picker, then access picker. Hidden parts: the branch
  picker for no-project sessions and non-git folders.
- **AC-2 Branch picker**: Shows the project's current branch. Popover with a search field, local branches (current
  marked "current"), and "Create branch ‹text›" when the text matches none. Picking runs `git checkout` (create:
  `git checkout -b`) in the project folder. Disabled with a tooltip while a turn runs. Git errors (for example
  uncommitted changes in the way) show in a toast. Reuse `features/git` branch commands.
- **AC-3 Access picker**: Popover titled "Permissions" with four icon buttons in a segmented row (lock, pencil,
  shield-check, shield-off) and the selected level's name and one-line description below, exactly:
  Supervised — "Ask before commands and file changes."; Auto-accept edits — "Auto-approve edits, ask before other
  actions."; Auto — "Supported providers approve routine actions; others still ask."; Full access — "Allow commands
  and edits without prompts." The button in the row shows the icon and the level name.
- **AC-4 Per session**: Access is stored per session, starts from the default in Settings → Agents, and applies from
  the next turn. Settings → Agents offers the same four levels. Saved `readOnly` maps to Supervised, `edit` to
  Auto-accept edits, `full` to Full access.
- **AC-5 Mapping**: Claude: Supervised `default` + approvals; Auto-accept edits `acceptEdits` + approvals; Auto the
  CLI's `auto` permission mode if `claude --help` lists it, else `acceptEdits` + approvals; Full `bypassPermissions`.
  Codex: Supervised `approvalPolicy: "untrusted"`, sandbox `read-only`; Auto-accept edits `"on-request"` +
  `workspace-write`; Auto `"on-request"` + `workspace-write` with network allowed; Full `"never"` +
  `danger-full-access`. Verify each flag against the installed CLIs before relying on it.
- **AC-6 Approval cards**: When a CLI asks (Claude `can_use_tool` control request via `--permission-prompt-tool
  stdio`; Codex `item/commandExecution/requestApproval` and `item/fileChange/requestApproval`), the chat shows a card
  inline at the end of the transcript: tool name, the command or a diff summary / file list, and **Allow once**,
  **Allow for this session**, **Deny**. The session row and split header show a "needs approval" state; a system
  notification fires when the window is unfocused. Stopping the turn denies pending approvals. "Allow for this
  session" remembers the tool (Claude: the tool name plus, for Bash, the exact command prefix; Codex: the CLI's own
  session approval) for that session's lifetime. A remembered Bash prefix covers only a single plain command matched
  on a word boundary (any shell operator, substitution or redirection asks again); remembered file tools cover only
  paths inside the session's folders (never `.git` or agent config folders); WebFetch and outside folders are never
  remembered (code review 2026-12-07, H1).
- **AC-7 Attach menu**: The paperclip opens a menu: **Files…** (multi-select file picker) and **Folder…** (folder
  picker). Images are sent as images (as today). Other files and folders become chips in the composer and are added
  to the prompt as `@path` mentions (project-relative when inside the project). Paths outside the project are also
  passed to the agent as extra readable directories (Claude `--add-dir`, Codex `--add-dir` or its `writableRoots`
  equivalent) for that session. Drag and drop of files and folders onto the composer does the same.

- **AC-8 Skill chips** (added 2026-12-07): A `/name` that matches a known skill or command becomes an inline chip in
  the composer (cube icon + name in the accent colour, like T3) as soon as it is completed from the slash menu or
  typed followed by a space; Backspace at its end turns it back into text. Sent prompts keep the plain `/name` text.
  The same chip style shows for that token in the user's message bubble in the transcript.

## Decision

Extend the existing protocol modules rather than adding ACP. Approvals travel as a new agent event
(`approvalRequested { sessionId, requestId, kind, tool, detail }`) and a command `agent_answer_approval(sessionId,
requestId, decision: 'once' | 'session' | 'deny')`. The `Access` type becomes
`'supervised' | 'autoEdits' | 'auto' | 'full'` with a persist migration.

## Build plan

One builder. Owns: `src-tauri/src/agents/**`, `src/features/composer/**`, `sessions/components/session-composer.tsx`,
`sessions/components/chat-items.tsx` (approval card), `settings` access options, the `Access` type. Shares:
`lib/ipc.ts`, `lib/persist.ts`. Read `apps/desktop/docs/rules/rust/agents.md` first. Live-test every level against real Claude
(haiku) and Codex in a `/tmp` scratch repo; never in the owner's projects.

## Critical test scenarios

1. Supervised Claude session: "run `ls`" → card appears → Allow once → output shows; next `ls` asks again (AC-6).
2. Allow for this session on `ls` → second `ls` runs without a card (AC-6).
3. Codex Supervised: file edit asks; Deny → the agent reports it was refused (AC-5, AC-6).
4. Attach a folder outside the project → `@/abs/path` in the prompt, agent can list it (AC-7).
5. Branch picker during a run → disabled; after → switch to another branch, the Git tab updates (AC-2).
