# 0008. Prompt rail and subagent groups in the session chat

**Date**: 2026-12-07
**Status**: Implemented

## Summary

A long session chat gets a slim rail of short marks on its left edge, one per prompt the user sent. Hovering a mark
shows that prompt and the reply it got; clicking it scrolls the chat to the prompt and flashes it. When the agent
starts several subagents at once, they show as one folding card ("3 subagents, 2 working · 1 done") instead of a
stack of separate cards, and each entry still opens its own page. Both copy how T3 Code does it.

## Context

Owner requests R9 and R10, each with a T3 Code screenshot. A session with dozens of turns is hard to move around in:
the only tools are the scroll bar and the composer's prompt history. T3 Code solves it with a "timeline minimap"
(`TimelineMinimap.tsx`, `timelineMinimapItems.ts`, `MessagesTimeline.logic.ts` in `apps/web/src/components/chat/`).

Parallel subagents (Claude's `Task`/`Agent` tool, Codex collab agents) each add a `subSession` chat item, so three
parallel runs render as three full cards with only a spinner each: no shared status, no timing, no hint of what a
running subagent is doing. T3 Code folds subagent items of one turn into a group (`V2SubagentGroup` in
`TimelineV2EventRow.tsx`, `subagentDisplay.ts`).

The chat is not virtualised: `SessionChat` renders every row in one `overflow-y-auto` element and keeps
stick-to-bottom in a ref. Splits can make a chat as narrow as about 300px, where the side gutter is the 16px padding.
`SubSession` records `createdAt` but not when a run ended.

## Requirements

**User stories**:
- As a developer in a long session, I want to see where my prompts are and jump to one, so I can reread a turn
  without scrolling blind.
- As a developer running parallel subagents, I want one compact card with their combined status and timing, and to
  see what each is doing right now.

**Acceptance criteria**:
- **AC-1 Rail shown**: The main chat of a session (single, split or embedded layout) shows the prompt rail on its
  left edge when it has 2 or more user prompts; with 0 or 1 it shows nothing. Sub-session pages show no rail.
- **AC-2 One mark per prompt**: Marks are 2px strips in prompt order, top to bottom, 8px apart, the rail centred
  vertically in the scroll area and never taller than the scroll area minus 4rem. When the rail is too short for
  every mark at 5px spacing, neighbouring prompts share a strip; hover, click and keys still resolve single prompts.
- **AC-3 Hover preview**: Hovering the rail picks the prompt nearest the pointer, widens its strip and its
  neighbours (fisheye), and shows a card beside it: the prompt as one truncated line, then the turn's last reply as
  plain text, at most three lines. An image-only prompt reads "Image" / "N images". Leaving the rail hides the card.
- **AC-4 Click to jump**: Clicking the rail smooth-scrolls the chat so the chosen prompt sits 24px below the top of
  the scroll area (instant under `prefers-reduced-motion`), stops sticking to the bottom, and flashes the prompt
  bubble with a ring for about 1.2s. The preview hides on the click and returns on the next pointer move.
- **AC-5 Current prompt**: Strips of turns visible in the scroll area (a turn runs from its prompt to the next one)
  are lit; the current prompt's strip (the first prompt whose top is in view, else the turn being read) is
  emphasised: full foreground colour and longer. It updates while scrolling, streaming and resizing.
- **AC-6 Narrow and splits**: In a gutter 48px or wider the rail sits 16px from the left edge; narrower, it sits 4px
  from the edge inside the padding so it does not cover text until hovered. The preview card never exceeds the
  chat's width.
- **AC-7 Keyboard and wheel**: The rail is one focusable button labelled "Jump to prompt: …". Arrow Up/Down, Home and
  End move the preview, Enter or Space jumps, Escape hides the preview. A wheel over the rail scrolls the chat.
- **AC-8 Group**: Two or more subagent cards next to each other in the shown transcript render as one collapsible
  group. Side chats are never grouped; a lone subagent keeps the existing card.
- **AC-9 Group header**: Up to three stacked agent logos (then "+N"), "N subagents", a status summary in the order
  working, done, failed, stopped ("2 working · 1 done"; each count coloured alone: working in the running hue,
  failed in destructive, the rest muted), the
  elapsed time from the earliest start to the latest end (live while any runs) and a chevron.
- **AC-10 Group open state**: A group with a running member is open; it closes when every member finishes, unless
  the user toggled it, which then wins. A group with no running member loads closed.
- **AC-11 Group entry**: Each entry is a link to its sub-session page with the agent logo and a status dot, the
  run's description as title (its agent type when empty), a sub line, a status label, its elapsed time (live while
  running) and a chevron. While running, the sub line is its latest activity (last tool name and detail, or the
  last reply's first line, else "Starting…"); when finished it is the agent type.
- **AC-12 End time**: A subagent that leaves `running` records `endedAt`. When a turn ends, every subagent run still
  `running` ends with it: `failed` when the turn failed, `stopped` otherwise (stopped or done without the run's final
  event), with `endedAt` set to the turn's end. A final event that arrives later still sets the run's status. Runs
  saved before this change have none and show no elapsed time once finished. No state version bump.

## Options considered

### Option 1: DOM-measured rail over the existing scroll element (chosen)

Mark each prompt bubble with `data-prompt-id`, measure their rects against the scroll element on scroll, resize and
transcript change (one `requestAnimationFrame` per burst), and draw the rail as an absolute overlay.

**Pros**: no change to how the chat scrolls or renders; every prompt is in the DOM, so measuring is exact.
**Cons**: O(prompts) rect reads per frame while scrolling; fine for hundreds of prompts, would need caching for
thousands.

### Option 2: Virtualise the chat first (as T3 Code does with LegendList)

**Pros**: scales to huge transcripts; the list hands out visible ranges.
**Cons**: a large rewrite of stick-to-bottom, streaming and response links for a navigation aid. Not asked for.

## Decision

**Chosen option**: Option 1. `PromptRail` is an overlay inside a new relative wrapper around the chat's scroll
element; `SubagentGroup` replaces runs of subagent cards in `ChatTranscript`.

## Rationale

The chat holds every row in the DOM, so measuring rects is exact and cheap, and it leaves stick-to-bottom, streaming
batches and response links alone. T3 Code's geometry, merge rule, fisheye and preview are copied because the owner
asked for "the way it works in T3 Code"; only its virtualised-list plumbing is left out.

## Feature design

**Data model**: `SubSession` gains `endedAt?: number` (`workspace/types.ts`), parsed in `lib/persist.ts`. No other
persisted change. Rail state is transient component state.

**Value sourcing**:
| Value shown | Source |
|---|---|
| Rail items | user items of `session.items`, in order |
| Preview prompt / reply | `UserItem.text` (or image count); last `assistant` item before the next user item, markdown stripped, first 1,500 chars |
| Current / lit strips | rects of `[data-prompt-id]` bubbles against the scroll element |
| Group members | consecutive `subSession` items whose sub-session has `kind: 'subagent'`, after `filterTranscript` |
| Group elapsed | min `createdAt` to max `endedAt`; to now while any runs; none if a finished member lacks `endedAt` |
| Entry activity | last item of `SubSession.items` |
| Agent logo | the session's `agent` |

**Constants** (`sessions/constants.ts`): `PROMPT_RAIL_MIN_PROMPTS = 2`, `PROMPT_RAIL_SPACING_PX = 8`,
`PROMPT_RAIL_MIN_MARK_SPACING_PX = 5`, `PROMPT_RAIL_TARGET_OFFSET_PX = 24`, `PROMPT_RAIL_WIDE_GUTTER_PX = 48`,
`PROMPT_FLASH_MS = 1200`.

**Key invariants**: the rail never changes scroll position except on a jump; grouping never reorders items; a
group's key is its first item's id, so open state survives a member being added.

**Critical test scenarios**:
- Seeded session with 12 prompts: rail visible, hover previews, click jumps and flashes. **AC-1**–**AC-4**.
- Scroll through the chat: lit strips and the current strip follow. **AC-5**.
- Same session in a three-way split: rail sits in the padding, preview fits. **AC-6**.
- Seeded turn with three running and a finished turn with done + failed subagents: one open live group, one closed
  group with "1 done · 1 failed"; entries open their pages. **AC-8**–**AC-11**.

## Build plan

1. `endedAt` on `SubSession`: type, persist parser, set in `upsertSubagent` and on every turn end. **AC-12**.
2. Helpers in `sessions/utils.ts`: rail items, plain-text preview, mark count and index, pointer index; transcript
   grouping, status summary, group timing, entry activity. **AC-2**, **AC-3**, **AC-8**, **AC-9**, **AC-11**.
3. `SubagentGroup` component and its use in `ChatTranscript`. **AC-8**–**AC-11**.
4. `PromptRail` component, `data-prompt-id` and flash classes on the user bubble, wrapper in `SessionChat`.
   **AC-1**–**AC-7**.
5. PRD and verification in an isolated debug build with a seeded data dir.

## Consequences

**Positive**:
- Long sessions are navigable; parallel subagents read as one unit with live progress.

**Negative / tradeoffs**:
- Rect reads per scroll frame grow with the number of prompts.
- The strip under the pointer can briefly cover the first characters of a reply in a narrow split while hovered.
- Grouping uses the shown transcript, so an assistant line between two launches splits them into two groups.

## Decisions taken without the owner

- **Hidden under 2 prompts**, as T3 Code (`TIMELINE_MINIMAP_MIN_ITEMS = 2`).
- **Always visible in narrow gutters.** T3 Code hides the rail until hover when the gutter is under 48px; splits are
  common here, so the rail stays visible and moves into the 16px padding instead.
- **Flash on jump.** T3 Code does not highlight the target; the owner's brief asked for it.
- **No previous / next chevrons** above and below the rail (T3 shows them on hover); the arrow keys do the same.
- **Main chat only.** Sub-session pages rarely have more than one prompt.
- **Only subagent runs are grouped.** "Tool calls started together" is read as the tool calls that start subagents;
  ordinary tool rows are already one-line collapsibles and T3 Code folds them with a different work-log feature.
- **A lone subagent keeps its card**, as T3 Code groups only 2 or more.
- **Groups open while running** and close themselves when done, unless toggled. T3 Code always starts closed, but
  its screenshot shows a running group open, and live status is the point of R10.
- **Entry title is the description** ("Editor tabs and editor groups" in the screenshot), not the agent type, which
  moves to the sub line once the run ends.
- **The rail claims its own pointerdowns.** At a split's left edge it lies inside a panel separator's hit area, and
  `react-resizable-panels` starts a resize on any unprevented pointerdown there; a window capture listener prevents
  the default for pointerdowns on the rail only.
- **Counts coloured one by one.** T3 Code colours the whole status line; "2 done · 1 failed" in red read as all
  failed, so only the failed count is red.
- **Running hue** `#61afef` (dark) / `#2a76c6` (light), the app's existing unread/working blue, darkened for AA on
  light themes; done uses `--git-added`.

## References

**Project sources**: `GLOSSARY.md` (Turn, Sub-session, subagent run); spec `desktop/0014` (response links, untouched).
T3 Code `apps/web/src/components/chat/` (`TimelineMinimap.tsx`, `MessagesTimeline.logic.ts`,
`TimelineV2EventRow.tsx`, `V2LifecycleRow.tsx`) and `packages/client-runtime/src/state/subagentDisplay.ts`.

## Verification

Isolated debug build (`tauri build --debug --no-bundle`, own target dir, `MOOD_CODE_DATA_DIR` in `/tmp`) with a
seeded session of 12 prompts, a finished group (2 done, 1 failed) and a group of 4. Running members cannot be seeded
(the loader restores them as stopped), so the live-status shots came from a build with that one line patched out;
the patch was never committed. Checked: AC-1 to AC-6, AC-8 to AC-12. Not driven: AC-7 keys and wheel, light themes.
