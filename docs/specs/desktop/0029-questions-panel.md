# 0029. Questions panel: agent questions and approvals above the composer

**Date**: 2026-12-08
**Status**: Proposed
**UI**: yes

## Summary

When the agent asks the user multiple-choice questions (Claude's `AskUserQuestion`), Mood Code shows them in a panel
that takes the composer's place, one question at a time, with numbered options and a box for an own answer. Answers can
be changed until Submit. Approvals move into the same panel. Today these questions show as raw JSON.

## Context

The owner's request of 2026-12-08, item 10, with a T3 Code screenshot ("Approvals 1/2", numbered options with
descriptions, "Type your own answer, or leave this blank to use the selected option", **Next**): "make approvals like
this design, and make it possible to re-answer and change an answer before sending." A second screenshot shows Mood
Code today: `Question {"questions":[{"header":"Notify","multiSelect":false,"options":[…` printed as text.

Settled in Q14–Q15: a new glossary term **Question** (not an **Approval**), and one panel for both.

Claude Code asks through its permission callback: the `AskUserQuestion` tool arrives as a `can_use_tool` request whose
input holds `questions[]` (`question`, `header`, `options[{label, description}]`, `multiSelect`); the host answers
allow with `updatedInput` = the input plus `answers: { [question text]: "label" | "label, label" | own text }`. Codex's
app-server has a request for user input in some versions; support it when the protocol has it, else leave Codex alone.

## Requirements

**Acceptance criteria**:
- **AC-1 Detect**: an `AskUserQuestion` request from Claude never reaches the approval card or the transcript as JSON;
  it opens the Questions panel. The thread row shows the "Input" state (like an approval) while it waits, and the
  phone app gets it as a pending request it can answer with the same data.
- **AC-2 Panel**: the panel sits where the composer is, same column width. Header: **Questions** and `1/2` with a
  dropdown listing each question's header and its current answer, to jump to any question. Body: the question text, then
  options numbered 1…n, each with its label and description; the selected one is marked.
- **AC-3 Pick**: clicking an option or pressing its number selects it and, for a single-choice question, moves to the
  next question. Multi-select questions show checkboxes; numbers toggle; **Next** moves on.
- **AC-4 Own answer**: the composer's text box stays below the options with the placeholder "Type your own answer, or
  leave this blank to use the selected option"; text there is the answer for the current question and wins over the
  selection. Attachments and model controls are hidden while the panel is open.
- **AC-5 Change before sending**: going back (dropdown, ↑ through the list, or a **Back** button) shows the earlier
  answer selected and its own text kept; changing it does not touch later answers. Nothing reaches the agent until
  **Submit** on the last question (⌘↩ from anywhere submits when every question has an answer).
- **AC-6 Send**: Submit answers the request with the chosen labels (comma-joined for multi-select) or the own text per
  question; the transcript then shows a compact card: each header with its answer.
- **AC-7 Stop**: the stop button stays; stopping the turn or the agent cancelling the request closes the panel and the
  transcript says the questions went unanswered.
- **AC-8 Approvals in the panel**: tool approvals use the same panel: the tool and what it wants (command, file, diff
  summary) as the question, and the options **Allow once**, **Allow for this thread**, **Deny** (numbered 1–3); the text
  box sends a denial with the typed reason. Several pending approvals queue as `1/n`. The old inline approval card goes.

## Decision

Model a pending Question beside the pending Approval in the thread state; both render through one panel component.
The Claude adapter routes `AskUserQuestion` permission requests to it; the answer goes back through the existing
permission response path.

## Build plan

1. Rust: parse `AskUserQuestion` input, a `Question` pending request type (also in `packages/protocol`), the answer
   response; adapter tests with a captured line (AC-1, AC-6, AC-7).
2. Frontend: the panel with navigation and keys (AC-2–5), the transcript answer card (AC-6).
3. Approvals moved into the panel (AC-8).
4. Phone: show and answer a Question (protocol types). German strings, GLOSSARY already has the term, PRD line.
