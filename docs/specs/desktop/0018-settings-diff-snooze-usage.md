# 0018. Settings for diffs, snooze, usage, limit resume, new session defaults and auto-settle

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Settings gets the T3 Code settings the owner asked for. Diff views get their own page with layout, whitespace, word
wrap, line numbers, context lines and diff colours. The Agents page becomes Sessions, grouped like T3 Code's Threads
page: new session defaults, snooze options, usage limits and auto-settle. A new Usage page shows each account's
limits with display options. A session stopped by a usage limit can resume on its own when the limit resets.

## Context

The owner's requests R17 and R18 of 2026-12-07, with T3 Code screenshots (Diffs & pull requests, Threads: Snooze,
Usage limits, New threads, Auto-settle, Text generation). Today Mood Code has two diff rows under Editor, four fixed
snooze choices, usage meters only in the top-bar popover and in each provider's page, an Agents page with default
agent, model, access and auto-settle, and no handling of a turn that stops on a rate limit.

Forces: settings are declarative rows in `SETTINGS_SECTIONS` and saved in `state.json`, so new fields need parsing
and defaults, and old state must load without a version bump. Other builders are changing Settings → Source control
and project icons in parallel, so edits to shared files stay small and additive. Mood Code drives the official CLIs,
so a limit is only known from what each CLI reports. Frontend code has no committed tests; Rust does.

## Requirements

**User stories**:
- As a developer reading diffs, I want to choose how a diff opens and looks, including colours I can tell apart.
- As a developer, I want my own snooze choices in every snooze menu.
- As a developer on a subscription, I want to see each account's usage, and to have a session that hit its limit
  continue when the limit resets, without watching the clock.
- As a developer, I want new sessions to start where and how I usually work.

**Acceptance criteria**:

Diffs (R17)
- **AC-1**: Settings → Diffs (Preferences, after Editor) has Diff layout (Side by side, Inline), Hide whitespace
  changes, Word wrap, Line numbers, Context lines (3, 5, 10 or 25 lines around changes, or Whole file) and Diff colours
  (Red & green, Blue & orange). Editor no longer lists the two diff rows.
- **AC-2**: a newly opened diff tab uses the layout and whitespace settings (each tab still switches); every open diff
  tab follows word wrap, line numbers and context lines at once.
- **AC-3**: Blue & orange recolours added and deleted lines and text in diff tabs, the `+N −N` counts in the Git tab
  and the session actions menu, and diff lines in chat tool output. Red & green keeps the theme's git colours.
- **AC-4**: Diff word wrap is its own setting; a state saved before it takes the old Editor word wrap value.

Sessions page (R18)
- **AC-5**: the Agents page is labelled Sessions (id `agents` unchanged) and shows four titled cards: New sessions,
  Snooze, Usage limits, Auto-settle.
- **AC-6 New sessions**: rows Default agent, Default model, Default effort, Fallback model, Access level and Project.
  Default effort lists the default model's efforts (disabled while the model is CLI default or offers none) and
  applies to the next new session like the model does; changing the agent or model resets it. Project is Active project (today's behaviour), No project, or one project; the new session page
  and the new session palette start on it when the user has not picked one.
- **AC-7 Fallback model**: None, or a connection and model. When a new session's choice was not picked by hand and its
  connection has a usage window at 100% that has not reset, the new session page switches to the fallback.
- **AC-8 Snooze options**: an editor lists the options soonest first, each "In N minutes / hours / days" or "Today /
  Tomorrow / a weekday at HH:MM", with a preview of the menu label and time, a remove button, Add option and a line
  "Menu now: …". Defaults: Today 18:00, In 1 hour, In 3 hours, Tomorrow 09:00, Monday 09:00. At most 8 options.
- **AC-9**: every snooze menu (row button, context menu) lists the options as the editor previews them: label on the
  left, time on the right, soonest first, a Today option whose time passed left out, options waking in the same
  minute shown once. Picking a duration counts from the click.
- **AC-10 Usage limits**: Resume after usage limits (off by default) and Snooze until limits reset (off by default).
- **AC-11 Auto-settle**: Auto-settle inactive sessions, Settle after N days and Keep sessions with unread replies
  (both hidden while auto-settle is off), and Settle schedule runs when they finish. Pinned sessions never
  auto-settle. With Keep unread on, an unread session is not auto-settled.

Limit reset and resume (R18)
- **AC-12**: when a Claude or Codex turn stops because the account hit its usage limit, the session shows a notice
  "Usage limit reached" with the reset time when known ("Resets 3:05 PM") or "Reset time unknown".
- **AC-13**: with Resume after usage limits on and a known reset time, the notice says "Resumes 3:06 PM" (one minute
  after the reset) with Cancel auto-resume; with it off, the notice offers Resume at reset. At that time the session
  sends "Continue where you left off." as a normal prompt. Sending any prompt first, or Cancel, drops the resume.
- **AC-14**: a scheduled resume survives an app restart, and a resume whose time passed while the app was closed or
  the Mac slept runs once soon after.
- **AC-15**: with Snooze until limits reset on and a known reset time, the session is snoozed until the reset.
- **AC-16**: the reset time comes from the CLI's limit event; when it has none, from the account's latest usage
  windows at 100%.

Usage page (R18)
- **AC-17**: Settings → Usage (Agents, after Providers) lists each enabled Claude and Codex connection that reads
  usage, with its meters and when they were read, like the top-bar popover.
- **AC-18**: rows Show usage as (Remaining, Used), Show per-model weekly limits, and Usage button in the top bar. Show
  usage as applies to every meter (Usage page, top-bar popover, provider page); per-model limits apply to the Usage
  page and the popover. Windows the CLI reports as other kinds stay hidden, as before.

Search (R18)
- **AC-19**: Settings search finds each new row by its title, description or card title, and the pages by keywords
  (snooze, presets, reset, resume, quota, rate limit, fallback, effort, context, colours, colorblind, wrap, line
  numbers). When some rows of a page match, search shows only those; a keyword that matches no row shows the page.

## Options considered

### Option 1: Schedule the resume in the web view (timer per session)

**Pros**: no Rust change. **Cons**: no committed tests (frontend has none); a sleeping Mac delays JS timers.

### Option 2: Schedule the resume in Rust, like schedules

A `LimitResumes` managed state holds `session id → resume time`, a loop re-reads the wall clock at least every 30 s and
emits `limit-resume-due`; the web view sends the prompt.

**Pros**: unit-tested timing; same pattern as `scheduler.rs`; the wall-clock check survives sleep. **Cons**: two more
commands and a global event.

## Decision

**Chosen option**: Option 2: schedule the resume in Rust; detect limits in the Claude and Codex parsers.

## Rationale

The owner asked for unit-tested scheduling, and only Rust has committed tests. `scheduler.rs` already solved firing
at a wall-clock time across sleep. Limit detection belongs in the parsers that already read the CLIs' rate-limit
events, with real lines in their tests.

## Feature design

**Data model** (all in `state.json`, no version bump):
- Settings: `diffWordWrap: boolean`, `diffLineNumbers: boolean` (true), `diffContext: '3' | '5' | '10' | '25' | 'all'`
  ('3'), `diffColors: 'redGreen' | 'blueOrange'`, `defaultEffort: string` ('' = CLI default), `fallbackInstance:
  string` ('' = none), `fallbackModel: string`, `newSessionProject: string` ('active' | 'none' | project id),
  `snoozePresets: Array<SnoozePreset>`, `resumeAfterLimit: boolean`, `snoozeUntilLimitReset: boolean`,
  `autoSettleKeepUnread: boolean`, `usageDisplay: 'left' | 'used'`, `usageModelWindows: boolean`, `usageInTopBar:
  boolean` (true).
- `SnoozePreset = { kind: 'after'; minutes: 1..43200 } | { kind: 'at'; day: 'today' | 'tomorrow' | weekday; time:
  'HH:MM' }`. Invalid entries are dropped on load; an empty or invalid list loads the defaults.
- Session: optional `limit: { hitAt: number; resetsAt: number | null; resumeAt: number | null }`.

**Wire**:
| Kind | Name | In | Out |
|---|---|---|---|
| Session event | `limitReached` | | `{ resetsAt: number \| null }` (Unix ms) |
| Command | `limit_resume_set` | `sessionId`, `resetsAt` | resume time (reset + 60 s) |
| Command | `limit_resume_clear` | `sessionId` | |
| Global event | `limit-resume-due` | | session id |

**Detection**: Claude `rate_limit_event` with `rate_limit_info.status: "rejected"` (reset: its `resetsAt`), or a
failed `result` whose text is `… usage limit reached|<epoch>`. Codex `error` (not retrying) or a failed
`turn/completed` whose `codexErrorInfo` is `usageLimitExceeded` (no reset time). OpenCode, Gemini and Muse are not
detected.

**Value sourcing**:
| Value | Source |
|---|---|
| Reset time | `limitReached.resetsAt`, else the latest `resetsAt` of the session account's usage windows at ≥ 100% |
| Resume time | `limit_resume_set`: `max(reset, now) + 60 s` |
| Menu label of a snooze option | T3 Code's rules: durations "In N hours"; today "This morning / afternoon / evening" by hour; tomorrow "Tomorrow"; Monday 2+ days out "Next week"; other weekdays their name ("Next …" a week out) |
| Snooze time shown | `toLocaleTimeString` hour and minute; a duration waking on another day adds the short weekday |

**Invariants**: a session has at most one scheduled resume; it is dropped when the session sends a prompt, is
deleted, or the user cancels. A resume never fires while a turn runs or before provider instances load.

**Critical test scenarios** (Rust unit tests):
- Claude rejected `rate_limit_event` and legacy `usage limit reached|<epoch>` result map to `limitReached`, verifies
  **AC-12**, **AC-16**.
- Codex `usageLimitExceeded` error and failed turn map to `limitReached` with no reset, verifies **AC-12**.
- Resume time is reset + 60 s, and now + 60 s for a reset in the past; due entries are taken once, others kept; the
  wait never exceeds the guard tick, verifies **AC-13**, **AC-14**.

## Build plan

1. Spec (this file). 
2. Rust: `limitReached` event and parser detection with tests, satisfies **AC-12**, **AC-16**.
3. Rust: `limit_resume.rs` (state, loop, commands) with tests, `lib.rs` registration, satisfies **AC-13**, **AC-14**.
4. Settings types, defaults, parsing, row groups and `dependsOn`, page moves and keywords, satisfies **AC-1**, **AC-4**,
   **AC-5**, **AC-10**, **AC-11**, **AC-18**, **AC-19**.
5. Diff tab and colour tokens, satisfies **AC-2**, **AC-3**.
6. Snooze presets: resolution, editor, menus, satisfies **AC-8**, **AC-9**.
7. New session defaults: effort, fallback, project, satisfies **AC-6**, **AC-7**.
8. Limit handling in sessions and its notice, satisfies **AC-12** to **AC-16**.
9. Usage page and display options, satisfies **AC-17**, **AC-18**.
10. PRD, rules docs, glossary.

## Decisions

- **Page names and grouping**: T3 Code's Threads page maps to the existing Agents page, relabelled Sessions (the
  glossary word); its id stays `agents` so saved dialog state and links keep working. Usage gets its own page next to
  Providers, because T3 Code's usage lives on its own page too.
- **Diffs page**: Mood Code's diff view is one file per editor tab, so T3 Code's "Default diff file state" (expanded or
  collapsed files) becomes Context lines (collapsed unchanged lines around each change, or the whole file). Word wrap
  and line numbers were asked for and apply to diff tabs only.
- **Diff colours**: Blue & orange uses fixed colorblind-safe hues (`light-dark()` pairs) through two new tokens,
  `--diff-added` and `--diff-deleted`; Red & green points them at the theme's `--git-added` and `--git-deleted`. File
  status colours (tree, Git list) stay as they are, as in T3 Code, where the setting covers additions, deletions and
  change counts.
- **Snooze**: T3 Code's preset model and labels, without its "Indefinitely" entry (Mood Code's snooze always has a wake
  time) and without custom date entry. The old four fixed choices map onto the defaults.
- **Limit resume**: off by default as asked. It resumes one minute after the reset, so the provider's window has
  surely rolled over, by sending "Continue where you left off." (the CLI keeps the conversation, so a short prompt
  continues it). Without a known reset time nothing is scheduled. Claude and Codex only: the other CLIs report no
  structured limit. A resume that hits a limit again with no later reset waits for Resume now, so a stale or partial
  reset time cannot loop. A due resume is dropped when the session was archived or settled, or the setting turned off.
- **Fallback model**: only applied when the user did not pick a model for the new session, so a hand pick always wins.
- **Auto-settle**: T3 Code's merged pull request rows do not apply (Mood Code does not link sessions to pull requests).
  The exclusion that does apply is Keep sessions with unread replies (off by default, so today's behaviour holds).
  Pinned sessions were already excluded.

## What does not apply

- **Text generation**: Mood Code generates no session titles (a title is the first prompt's first line) and no other
  text except commit messages, whose provider and model are already Settings → Source control → Commit message agent
  and model. T3 Code also keeps source control's model separate. No row is added; adding AI titles is a feature of its
  own.
- **Pull requests** (T3 Code's Diffs & pull requests page): Mood Code has no pull request panel or links.
- **Workspace** (New threads): Mood Code has no worktrees per session.
- **Indefinite snooze, custom snooze date**: see Decisions.

## Consequences

**Positive**: settings match T3 Code's grouping; limit stops no longer need babysitting; diffs are readable for
colour-blind users.

**Negative / tradeoffs**: Codex limits resume only when usage windows carry the reset time; a resumed turn costs usage
right after the reset; two more global IPC names.

**Neutral**: `SNOOZE_OPTIONS` is replaced by the `snoozePresets` setting.
