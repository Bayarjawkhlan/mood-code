# 0012. App memory vault

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Mood Code keeps a small Markdown memory at `~/.mood-code/vault/` that works with every provider. Each session starts
with a short list of note labels (global and for its project); the agent reads a whole note only when it needs it,
through a memory tool server built into the app. A cheap "curator" model decides, very strictly, what is worth
saving after a session goes idle. A switch turns the whole thing off for people who keep their own vault.

## Context

Owner's request and grill of 2026-12-07 (Q5–Q8 accepted). PRD "Planned 4" sketched this. Terms: **Memory vault**,
**Memory curator** in `GLOSSARY.md`. Providers: spec 0011 (Claude, Codex, OpenCode, Gemini, Muse Code); all of them
accept MCP servers except possibly Muse (check `muse --help` / its config; if it has no MCP, it gets the labels and
the vault path and reads notes as files).

## Requirements

**Acceptance criteria**:
- **AC-1 Layout**: `vault/index.md` (one line per file or folder below: `- [[path]]: label`, ≤ 120 chars),
  `vault/me/` (`index.md`, `preferences.md` and other small notes about the user), `vault/notes/` (`index.md`, dated
  decisions and lessons), `vault/<project-slug>/` (`index.md`, `overview.md`), `vault/<project-slug>/notes/`
  (`index.md`, notes). Each note: front matter (`type`, `scope`, `date`, `project` when scoped) and ≤ ~10 lines. Each
  index ≤ 60 lines. Created lazily. `<project-slug>` is the project folder's name; `vault/.projects.json` maps each
  slug to its project path, so a second repo with the same folder name gets `<name>-2` (owner, 2026-12-07).
- **AC-2 Injection**: On a session's first prompt (and after rewind or fork) Mood Code prepends a "Memory" block:
  the global `index.md`, `me/index.md` and the project's `index.md` (labels only, ≤ ~1,500 tokens, trimmed oldest
  first), plus one line on how to read notes. Later turns send nothing extra.
- **AC-3 Memory server**: A built-in MCP server (stdio, `mood-code --memory-mcp` or a small sidecar) offering
  `memory_search(query, scope?)`, `memory_read(path)`, `memory_write(scope, title, body)` (write only when the user
  explicitly asks to remember something). Registered for every session of every provider that supports MCP, using
  each CLI's own per-session config flag (no edits to the user's global CLI config).
- **AC-4 Curator**: When a session has been idle 10 minutes or is settled, a curator run (default Claude Haiku;
  configurable instance + model) reads the session transcript (trimmed) and the indexes and either does nothing
  (the usual case) or makes ≤ 3 changes: update an existing note, add a new note, or prune / merge when an index is
  over its cap. Test for saving: still true and useful a month from now, not already in the repo, its docs or the
  vault, not a one-off. It decides global (`me/`, `notes/`) vs project. Runs once per session per idle period.
- **AC-5 Visible and undoable**: Each curator change shows a line in that session's chat ("Saved to memory: ‹label›"
  / "Updated memory: …") with **Undo** (restores the previous file contents and index line).
- **AC-6 Settings → Memory**: "Use Mood Code memory" (default on; off = no block, no server, no curator); vault
  location; curator instance and model; a searchable list of notes grouped by scope (edit opens the note in the
  editor; delete removes the file and its index line). Project page (spec 0008 AC-8): per-project switch and a link
  to its memory.
- **AC-7 Safety**: The vault never stores secrets (the curator prompt forbids it and a regex check rejects
  key-like strings); notes are written atomically; the curator never edits files outside the vault.

## Decision

Plain files are the source of truth (Obsidian-compatible); search is a simple in-memory scan (the vault is small by
design). The curator is a one-shot run through the provider layer (spec 0011), like commit messages.

## Build plan

One builder, wave 4 (after 0011). Owns new `src-tauri/src/memory/**`, new `src/features/memory/**`, the injection
point in the agent host's first-prompt path, Settings → Memory. Shares `lib/ipc.ts`, `lib/persist.ts`. Live-test the
curator with Haiku on a `/tmp` scratch session and a temporary `MOOD_CODE_DATA_DIR`/vault, never the owner's vault.

## Critical test scenarios

1. New session in mood-code → the first prompt carries the labels; asking "what package manager?" makes the agent
   call `memory_read` on the preferences note (AC-2, AC-3).
2. Session where the user says "always use pnpm here" → idle 10 min → one project note saved, chat line with Undo;
   Undo restores (AC-4, AC-5).
3. A chatty session with nothing durable → curator saves nothing (AC-4).
4. Switch off → next session has no block and no memory tools (AC-6).
