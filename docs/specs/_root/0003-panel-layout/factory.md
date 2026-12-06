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
- 2026-12-07 0005 git tab + 0010 issues built (issues list via gh api graphql search for speed, --repo from origin; Start session opens start page prefilled). Wave 2 gate green, committed a3b9889..5dd53aa. Wave 3 running: 0011 providers backend, 0009 schedules, 0008 settings + projects.
- 2026-12-07 0008 settings + projects built (all ACs except Memory on the project page, owed by 0012; Rust alone: clippy clean, 167 tests). Open: project page model picker writes the global last choice so the page snaps back; fixed-px text (114 places) ignores interface font size; code font not applied to open terminals; ⌘Q hold reads key state via CoreGraphics with a ⌘-only fallback.
- 2026-12-07 0009 schedules built (all ACs; cargo test 225; live haiku runs in /tmp; import parser tested on a /tmp copy). Engine: Rust fires `schedule-fired`, webview starts the run; close hides the window with background throttling off. Open: "any folder" schedule adds its folder to projects on first run; sessions in other splits marked unread while a schedule page is focused; tray icon is coloured, not a template.
- 2026-12-07 0011 providers backend built (OpenCode live with big-pickle, Muse live with echo provider via `muse acp`, Gemini fake-agent only; migration seeds providers.json from accounts). Wave 3 gate green (cargo test 225), committed 2bbed5b (providers), 82a5986 (schedules), 837b240 (settings). Wave 4 running: 0011 providers UI, 0012 memory. ui/0003 keybindings after them.
- 2026-12-07 0011 providers UI built (page, wizard, picker, capability hiding, commitInstance setting; never seen rendered — background webview didn't repaint). Open: `accounts_detect`/`account_inspect` Rust commands now unused; deleting an instance leaves its sessions on the kind's default folder.
- 2026-12-07 0012 memory built (cargo test 242; live Haiku in /tmp: injection + memory_read, curator saves one note for "always use pnpm", nothing for chatter; MCP per session for Claude/Codex/OpenCode/ACP). Committed 36e24db (memory), 3890865 (providers UI). Open: Muse MCP admission unverified; OpenCode memory toggle applies after its server restarts; curator only on Claude/Codex. Wave 4b: ui/0003 keybindings + tooltips.
- 2026-12-07 ui/0003 keybindings + tooltips built (shared IconButton tooltip on ~45 buttons; stamped migration of old defaults; script Replace fixed). Missing: Save As ⌘⇧S and Split editor ⌘\ (features don't exist). Committed below. Wave 5 next: verify in the app, fresh review, fixes, docs.
- 2026-12-07 wave 5 started at 1711070 (five_hour 64%): verify in the real app (all specs, report reviews/verify-panels.md), code review Rust (reviews/code-rust.md) and frontend (reviews/code-frontend.md) by Sonnet reviewers. Fix round follows.
- 2026-12-07 reviews in: frontend (H1 attachment grants parent dir, 6 M, 9 L) and Rust (H1 session allow-rules match compound shell commands, 8 M incl. memory trust model, 12 L). Decision: memory curator stays auto-applied with Undo (owner's choice) but writes are confined to me/notes/own project, the block says notes are data not instructions, MCP writes get the same Undo line. Fix builders running: frontend, Rust.
- 2026-12-07 frontend review fixes done (H1 grant confirm + never home/hidden; M1 branch switch blocked while a same-root session runs; M2 Full access confirm; M3 deleted instance unusable; M5 10 min approval timeout for schedule runs; M6; L1–L9; nits). Open: Settings → Agents default access can be set to Full without a confirm. Commit waits for the Rust fix builder.
- 2026-12-07 Rust review fixes done (H1 safe allow rules, M1–M7, most M8, L1–L10, L12; cargo test 261). Skipped: M8 same-named repos share memory (needs a path→slug mapping decision), L11 LiveSession refactor. Spec 0004 AC-6 updated with the narrower rule. Both fix rounds committed together. five_hour 82%: no new builders until the 21:10Z reset; verify still running; safety-net resume at 21:15Z.
- 2026-12-07 verify at 1711070 (reviews/verify-panels.md): NOT READY. F1 blocker (session click with no split crashes: setLayout before panels register) fixed by the foreman in route.tsx (wait for panels, ≤60 frames) — type-check/build green, not yet re-run in the app. Open: F2 shell integration didn't load in the unbundled build (check a bundled .app / tauri dev), F3 composer overflows narrow splits, F4 Mix theme maps wrong keys, F5 startup frame flash, F6 right-sidebar project pick not persisted, F7 migrated bottom panel without right sidebar, F8 wizard step highlight, F9 stale top bar title on schedule pages, F10 listed gaps.
- NEXT (after the 21:10Z reset): one fix builder for F2–F9 (+ re-check F1 in the app), then a short re-verify of F1–F3, then docs (PRD, docs/rules sync incl. ui/structure.md, specs → Implemented), vault project note, final report. five_hour 83% at 19:50Z.
