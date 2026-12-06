# Mood Code: product

An open-source, desktop-only app (not monetised) that puts three tools in one lightweight window:

1. An agent harness for coding agents (Claude, Codex; later Gemini and Grok), like T3 Code but smaller in scope.
2. A code editor with Zed's feel: file tree, tabs, one built-in theme, no extension marketplace.
3. A Warp-style terminal (no AI) with command suggestions from a local history.

Problem: developers run an agent harness and a separate editor side by side, usually two Electron apps and two
Chromium runtimes. One Tauri app cuts that memory.

## What works today (phase A of spec 0002, 2026-12-04)

- **Look**: one One Dark theme for the app, the editor and chat code blocks; no theme or light/dark switch. Custom
  title bar: traffic lights, sidebar toggle, app mark and back/forward in the sidebar's top row; a top bar over the
  main area with `project / session title` and toggles for the sidebar and editor panel.
- **Layout**: resizable sidebar, session detail and code editor; the editor panel hides when no tab is open. ⌘B
  toggles the right sidebar, ⌥⌘B the left one, ⌘J the bottom panel.
- **Sidebar**: Sessions, Files and Source control views; Files and Source control follow the selected session's
  project.
- **Projects**: add a folder with the system picker; each project gets an avatar from its own favicon or logo, or
  initials. A project filter popover (search, pin, rename, change image, reveal, remove) narrows the session list.
- **Sessions**: one flat list, newest activity first, with project avatar, time, title, run status and agent logo.
  ⌘N opens a new-session palette (projects pinned then recent, ⌘1–⌘9, "No project" with ⇧⌘N); outside a palette
  ⌘1–⌘9 show the first nine sessions of the list. A no-project session runs in a scratch folder. Start a Claude or
  Codex session; send prompts; see replies (Markdown with highlighted code), tool calls with their output, errors and
  cost; stop a run; follow-up prompts resume the same CLI conversation. Snooze or settle a session; Snoozed and
  Settled sit at the end of the list.
- **Access level** per run: read only, edit files, or full access, mapped to each CLI's own permission switch.
- **Files**: lazy file tree with Material Icon Theme icons, indent guides, git colours (ignored files dimmed) and
  sticky ancestor folders while scrolling; live refresh from a file watcher.
- **Editor**: CodeMirror 6 tabs with dirty markers, ⌘S to save (atomic write), ⌘P fuzzy file finder, ⌘F search,
  multi-cursor, bracket matching, folding; grammars load on demand per language; clean buffers reload when the file
  changes on disk (for example after an agent edit).
- **Source control**: current branch and changed files (git status); click to open.
- **Shortcuts**: one registry of commands with Cursor's keys where Cursor has the action, else T3 Code's, else our
  own (spec `ui/0003`); keys act by focus (terminal, then editor, then app), are rebindable in Settings → Keybindings,
  and every icon-only button shows its name and current keys in a tooltip.
- **Settings**: a ⌘, dialog with Editor (font size, word wrap) and Agents (default agent, access level, model per
  agent) sections, search and Restore defaults. Everything persists between launches.

## Planned, in order

Spec 0002 phases B (long-lived CLI connections, queue, rewind and fork, composer, model picker across accounts,
usage limits) and C (git popover and actions, shortcuts, a first terminal, formatter) come first; the items below
continue from there.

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
