# 0001. MVP shell: harness, editor and sidebar

- Date: 2026-12-04
- Status: Implemented

## Summary

The first runnable skeleton: a Tauri 2 window with a sidebar (sessions, files, git), a session view that drives the
Claude Code and Codex CLIs, and a CodeMirror editor, with themes and persisted state. What it does is listed in
`docs/PRD.md`; how it is built is in `docs/rules/`.

## Scope

In: projects, sessions with snooze and settle, agent runs with resume and cancel, file tree, editor tabs with save
and quick open, git status, settings with themes, JSON state file.

Out (next specs): terminal, LSP, diffs, worktrees, memory vault, Gemini and Grok.

## Known gaps

- Open editor tabs are not restored after a restart.
- A file deleted on disk stays open in its tab until closed.
- No confirmation before closing the window with unsaved buffers.
- The session list re-renders on every streamed event; fine for now, revisit with long sessions.
- The main JS chunk is about 1.5 MB, mostly Material file icons; lazy-load them if startup suffers.
