# 0009. Schedules

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Mood Code can run an agent on its own at set times, like Claude desktop's scheduled tasks. A schedule opens like a
session: its settings and run history on top, and a chat with an agent that edits its instructions below. Every run
is a normal session. After a run you can ask the agent to improve the instructions from what happened; nothing
changes without your OK.

## Context

Owner's request of 2026-12-07 with Claude desktop screenshots (list of cards, detail page, ⋯ menu, edit dialog,
repeat menu Manual / Hourly / Daily / Weekdays / Weekly / Custom). Grill Q1–Q6, all accepted. Fact: Claude desktop
keeps only the instructions in `~/.claude/scheduled-tasks/<name>/SKILL.md` (front matter `name`, `description`); its
timing, on/off state and history live inside that app, which alone runs them. The Claude Code CLI has only cloud
routines (`/schedule`, no local folders) and session-scoped cron, so Mood Code builds its own scheduler. Terms:
**Schedule**, **Schedule run**.

## Requirements

**Acceptance criteria**:
- **AC-1 Entry**: A clock button in the sidebar header opens **Schedules** in the focused split: cards (name,
  description two lines, "Active · Daily at 8:00" or "Paused", unread dot after a new run) and a ⋯ menu Run now /
  Pause or Resume / Edit / Delete (confirm). "New schedule" button; empty state.
- **AC-2 Schedule page**: Opens in a split like a session. Header: breadcrumb "Schedules / ‹name›", edit, delete,
  **Run now**. Top area: description; status switch + "Next run: today at 8:00"; folder; repeat; access level and
  agent/model. Right column: **History** (time, status icon: running / done / failed / needs approval / skipped with
  reason; click opens the run session). Bottom: the schedule chat (a session whose cwd is the schedule folder
  `~/.mood-code/schedules/<id>/`, told by a system prompt that its job is to edit `INSTRUCTIONS.md` with the owner).
  The current instructions show in a collapsible "Instructions" block that live-updates when the file changes.
- **AC-3 Edit dialog**: Name*, description*, instructions (Markdown, tall field), folder (project / any folder /
  none → scratch), agent + model, access level (default Auto), repeat: Manual / Hourly (minute) / Daily (time) /
  Weekdays (time) / Weekly (weekday + time) / Custom (5-field cron, validated with a "next 3 runs" preview); shows the
  local time zone. Save / Cancel.
- **AC-4 Engine**: A Rust scheduler computes next run times and starts runs as sessions (prompt = INSTRUCTIONS.md
  plus a one-line header with the run time) in the chosen folder with the chosen agent, model and access. Runs while
  the app is open; closing the window keeps the app alive in the menu bar (tray item: Open Mood Code, Quit) so
  schedules keep firing; ⌘Q quits. A run missed while the app was closed runs once at the next launch (history notes
  "Ran late"). If the previous run is still going, the new one is recorded "Skipped (still running)". Paused schedules
  never run. System sleep: the next due time after wake runs once.
- **AC-5 Runs as sessions**: Runs appear in the session list with a clock badge and the schedule name, and in the
  History. Approvals during a run notify (spec 0004). Setting (Agents): "Settle schedule runs automatically when they
  finish" (default on).
- **AC-6 Improve**: Each history entry has **Improve from this run**: it sends the run's transcript (trimmed to the
  last 40k chars) to the schedule chat with "Propose changes to the instructions from this run". The agent writes its
  proposal to `INSTRUCTIONS.proposed.md`; the page shows a diff card **Apply** / **Discard**. Per-schedule switch
  "Suggest improvements after each run" (default off) does this automatically after each finished run. Only Apply
  changes `INSTRUCTIONS.md`.
- **AC-7 Import**: "Import from Claude desktop" lists `~/.claude/scheduled-tasks/*/SKILL.md` (name, description);
  chosen ones are copied in as **paused** schedules with repeat Manual, with a note to set the time and to turn the
  task off in Claude desktop. Claude's files are never modified.
- **AC-8 Persistence**: Schedule settings and history (run id, session id, times, status) persist in app state;
  instructions are files. Deleting a schedule removes its folder and settings but keeps its run sessions.

## Decision

A `scheduler` Rust module with one tokio task that sleeps until the earliest next run (recomputed on change, on wake
and every minute as a guard); cron parsing with the `croner` crate; tray icon via Tauri's tray API with
`RunEvent::ExitRequested` prevented on window close. Runs reuse the agent host's `session_open` / send path.

## Build plan

One builder, wave 3 (after 0003, 0004 and ui/0001). Owns: new `src-tauri/src/scheduler.rs`, tray setup in
`lib.rs`, new `src/features/schedules/**`, new routes for the Schedules list and page. Shares: `lib/ipc.ts`,
`lib/persist.ts`, the sidebar header (one button), session row (clock badge), splits (a split can hold a schedule).
Live-test with a Manual and an Hourly schedule using Claude haiku in a `/tmp` folder.

## Critical test scenarios

1. Daily schedule due in 2 minutes → run starts on time, appears in History and the session list, settles when done
   (AC-4, AC-5).
2. Close the window → run still fires; quit, wait past the time, relaunch → one late run (AC-4).
3. Improve from this run → diff card → Apply → INSTRUCTIONS.md changed; Discard leaves it (AC-6).
4. Import job-responses → paused, Manual, instructions copied, `~/.claude` untouched (AC-7).
