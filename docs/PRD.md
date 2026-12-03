# Mood Code: product

An open-source, desktop-only app (not monetised) that puts three tools in one lightweight window:

1. An agent harness for coding agents (Claude, Codex; later Gemini and Grok), like T3 Code but smaller in scope.
2. A code editor with Zed's feel: file tree, tabs, a few built-in themes, no extension marketplace.
3. A Warp-style terminal (no AI) with command suggestions from a local history.

Problem: developers run an agent harness and a separate editor side by side, usually two Electron apps and two
Chromium runtimes. One Tauri app cuts that memory.

## What works today (MVP, 2026-12-04)

- **Layout**: three resizable panels: sidebar, session detail, code editor.
- **Sidebar**: header icon tabs for Sessions, Files and Source control, plus contextual actions (add project,
  refresh, collapse folders). Footer with Snoozed and Settled lists and Settings.
- **Projects**: add a folder with the system picker; projects group sessions in the sidebar.
- **Sessions**: start a Claude or Codex session per project; send prompts; see replies (Markdown), tool calls with
  their output, errors and cost; stop a run; follow-up prompts resume the same CLI conversation. Search by title.
  Snooze (1 hour, 3 hours, tomorrow, next week) or settle a session; restore or delete settled ones.
- **Access level** per run: read only, edit files, or full access, mapped to each CLI's own permission switch.
- **Files**: lazy file tree that respects `.gitignore`, with Material file icons; live refresh from a file watcher.
- **Editor**: CodeMirror 6 tabs with dirty markers, ⌘S to save (atomic write), ⌘P fuzzy file finder, ⌘F search,
  multi-cursor, bracket matching, folding; grammars load on demand per language; clean buffers reload when the file
  changes on disk (for example after an agent edit).
- **Source control**: current branch and changed files (git status); click to open.
- **Settings**: 14 colour themes, light/dark/system, editor font size and word wrap, default agent, access level,
  model override per agent. Everything persists between launches.

## Planned, in order

1. Terminal: PTY sessions (portable-pty), command blocks from OSC 133 shell marks, SQLite + FTS5 command history with
   suggestions ranked by frequency, recency, folder and prefix; argument completion from Fig's MIT autocomplete specs.
2. Editor intelligence: format on save with the project's own formatter, TypeScript language server, Problems panel,
   clickable `file:line:col` in terminal output. Language servers downloaded per language, Zed-style; DAP last.
3. Agents: diffs of agent edits in the editor, git worktree per session, PR flow (link a PR, watch CI and reviews),
   handing a session between agents, Gemini and Grok adapters, ACP for interactive approvals.
4. Memory: a Markdown vault (global `~/.mood-code/vault` and per project), labels sent with every prompt, whole notes
   read on demand through a built-in MCP server (`memory_search`, `memory_read`, `memory_write`).

## Open questions

- Licence: MIT/Apache-2.0, or GPL-3.0 (the only choice that allows copying Zed code).
- Billing for headless CLI runs is set by each vendor and has changed during 2026; re-check before release.
- Tauri identifier is `io.github.bayarjawkhlan.moodcode`. It is hard to change later (app data folder, keychain,
  signing), so decide before the first public build.
