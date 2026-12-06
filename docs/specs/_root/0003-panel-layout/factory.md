# Factory: Panels and tools (specs _root/0003–0007, ui/0001–0003)

specs: _root/0003-panel-layout, ui/0001-session-splits, _root/0004-composer-access-and-attachments, _root/0005-git-tab,
_root/0006-search-and-scripts, _root/0007-terminal-history, ui/0002-theme-variants, ui/0003-final-keybindings, _root/0008-settings-additions.
branch: factory/panels-and-tools   worktree: /Users/bayarjavkhlan/Documents/projects/mood-code-factory-panels   base: main 04cf819
ship policy: commit on the branch, do not push or merge until the owner says so.
usage policy: check the 5-hour window before each wave (/tmp/mc-factory/usage.sh); at ≥ 85% schedule a one-off
continuation in the owner's T3 thread at the reset time and stop.

## Waves

1. 0003 layout · 0004 composer/access · 0007 terminal history · ui/0002 themes (parallel, disjoint owners)
2. ui/0001 splits · 0005 git tab · 0006 search and scripts (need 0003's right sidebar registry)
3. settings additions · ui/0003 keybindings
4. verify (real app) and code review, fix rounds, docs (PRD, rules)

## Log

- 2026-12-07 grill: 17 decisions, all accepted as recommended, plus: settings and a new usage toggle move to the top
  bar's right toggles; Files tab header with New File / New Folder / Refresh / Collapse (tree itself not
  collapsible); ⌘+ / ⌘- zoom; missing-formatter notice becomes a right-sidebar alert. GLOSSARY: Active project,
  Access level, Approval, Project script, Command history, Split. ADR 0010 supersedes 0008.
- 2026-12-07 round-2 questions not asked (owner said build): terminal tabs per project swap with the active project;
  picking a project in the right sidebar makes it active; editor tabs stay global; commit-message agent is a setting.
- 2026-12-07 specs written; settings survey of T3 Code Nightly and Grok Build running (delegated, screen-driving).
- 2026-12-07 settings survey: T3 Code Nightly fully surveyed; Grok Build ("Grok Bot" 1.7.0) stuck on a forced-update screen, not clicked. Spec 0008 written from T3's list.
- 2026-12-07 wave 1 launched: 0003 layout, 0004 composer/access, 0007 terminal history, ui/0002 themes.
- 2026-12-07 ui/0002 themes built (AC-1–5 done in code; Mix only differs in sidebar text; window bg in tauri.conf.json fixed at #21252b may flash on Darker). Waiting for the rest of wave 1 before committing.
- 2026-12-07 0003 layout built (all ACs in code; cargo test 150, clippy clean; TS red only from 0004 in progress). Decisions: active-project change with panel already open shows a "New terminal" button instead of auto-starting a shell (keeps focus in chat); ⌘B always opens Files; Git tab shows the old git view until 0005. Open: fs_create_* checks roots from state.json (400 ms save lag); docs/rules/ui/structure.md needs a sync.
- 2026-12-07 owner added: tooltips with shortcuts on icon-only buttons (ui/0003 AC-6); schedules feature and GitHub issues dialog (grill round asked, specs pending answers).
- 2026-12-07 grill (schedules, issues): Q1–Q9 accepted as recommended except Q8: issues only for the repo of the project picked in the right sidebar. Specs 0009 schedules (wave 3) and 0010 GitHub issues (wave 2, after 0005) written. GLOSSARY: Schedule, Schedule run.
- 2026-12-07 0007 terminal history built (AC-6 partial: per-project clear button waits for ui/0001's dialog; gates green at the time). Project roots passed from the frontend on terminal_open; ⌃C (130) not a failure; no ghost text with RPROMPT. Note: its first test runs appended 16 lines to the owner's ~/.zsh_history, removed again by the builder.
- 2026-12-07 0004 composer/access built (AC-6 partial: badge not yet in session-row; live-verified with Claude haiku and Codex in /tmp). Open: dragDropEnabled true breaks in-app drags (CodeMirror text drag). Default access autoEdits. Wave 1 gate green (check-types, build, cargo test 150, clippy) and committed 6a746af..8323b5a. Providers (Gemini, API key, local) asked as a grill round, spec 0011 pending.
- 2026-12-07 session restart: wave 2 builders had written nothing; relaunched. Owner: providers only Claude, Codex, OpenCode (API key / local models via OpenCode); provider detail page like T3; Settings → Projects with project detail (project settings dialog dropped from ui/0001, clear history and scripts move there); app-level memory vault requested (grill round asked).
- 2026-12-07 grill (providers, projects, memory): providers = Claude, Codex, OpenCode (opencode serve), Gemini (ACP), Muse Code; no API-key/local-model UI; Providers page + wizard (0011); Settings → Projects (0008 AC-8); memory vault + curator + MCP (0012). New wave plan: 3 = 0008, 0011, 0009; 4 = 0012, ui/0003; 5 = verify, review, fix, docs.
- 2026-12-07 ui/0001 splits built (AC-5 partial until Settings → Projects; badge in row + split headers). Focusing a split adds a history entry; structure.md needs a sync line.
- 2026-12-07 0006 search + scripts built (all ACs; cargo test 165). Open: Keybindings 'Replace' on a script combo leaves the script row showing the old shortcut.
