# verify, panels and tools (specs 0003-0012, ui/0001-0003)

Tested commit 1711070 (`git archive HEAD` into /tmp/mc-vp-src; the worktree itself was never built into or edited). Real app: `pnpm tauri build --debug --no-bundle` with `CARGO_TARGET_DIR=/tmp/mc-vp-target` (an APFS clone of the worktree's target, so no cold compile), `MOOD_CODE_DATA_DIR=/tmp/mc-vp-data` and a fake `HOME=/tmp/mc-vp-home` (no `~/.claude`, `~/.codex`, shell history, `gh` login). Seeded with a v3 `state.json` (old layout keys, old shortcut overrides, accounts with fake emails) so the v3 to v4 migration ran. Scratch projects only in /tmp: mc-vp-proj (git + bare remote /tmp/mc-vp-remote.git, `.prettierrc`, a 2 MB file, a binary, a gitignored dir), -rs, -py, -nogit. `gh` was a stub script in /tmp/mc-vp-stubbin (canned JSON, no network); no real GitHub call was made. No agent turn was started (no CLI is signed in under the fake HOME). The owner's `~/.zsh_history` hash was identical before and after (cargo test ran with the fake HOME too).

Driving, and what that means for the evidence:
- The Mac's screen was locked (`CGSSessionScreenIsLocked = true`) for the whole run. The web view therefore reported `document.visibilityState = hidden`, `requestAnimationFrame` never fired (xterm stayed blank) and HID events (CGEvent keys, clicks, drags) did not reach the app. `postToPid` events were not delivered either. So I could not do real mouse or key input.
- Instead a hook script that exists only in the /tmp copy (`public/verify-hook.js`) reads DOM state and console, runs rAF from timers, turns CSS animations off, and dispatches synthetic key, pointer, mouse and contextmenu events. Consequences: synthetic events are not "user interaction" for react-resizable-panels (a synthetic drag resizes but does not persist; a synthetic keyboard resize does persist), Base UI popups opened with a pointer sequence and, with animations off, stay mounted in a `closed` state, so screenshots show stale popups (not an app bug; I checked `data-state`). Real drags, native drag and drop, hover-only controls, ⌘Q hold, native file pickers and the macOS key path were not exercised.
- Native menu accelerators were read through System Events: App, Edit (Undo, Redo, Cut, Copy, Paste, Select All, system items), View (Toggle Full Screen only), Window (Minimize, Zoom). No Close Window, no zoom items, no ⌘W, ⌘=, ⌘-, ⌘0 item.
- Window-only screenshots: `$TMPDIR/factory/panels/shots/vp-NN-*.png` (`$TMPDIR` = /var/folders/54/2trhr77d5vj_zc0w5rytycjh0000gn/T). Hook output: /tmp/mc-vp-out/console.json (one `console.error` in the whole run, the F1 crash).

Commands: `cargo test` 242 passed, 0 failed, 10 ignored; `cargo clippy --all-targets -- -D warnings` clean; `pnpm check-types` clean; `pnpm tauri build --debug --no-bundle` ok (its `beforeBuildCommand` runs `pnpm build`).

## Verdict: NOT READY (F1)

Opening a session from an empty split list throws in the real app and replaces the whole window with "Something went wrong!". That is the first click after the v3 migration, after closing the last split, and after deleting the only open session. Everything else is minor to moderate, plus a large set of ACs that could not be driven here (live agents, real mouse, bundled app).

Counts (pass / partial / fail / blocked):

| Spec | pass | partial | fail | blocked |
| --- | --- | --- | --- | --- |
| desktop/0003 panel layout (14) | 11 | 3 | 0 | 0 |
| ui/0001 splits (7) | 3 | 3 | 0 | 1 |
| desktop/0004 composer, access (8) | 3 | 2 | 0 | 3 |
| desktop/0005 git tab (8) | 5 | 2 | 0 | 1 |
| desktop/0006 search, scripts (8) | 7 | 1 | 0 | 0 |
| desktop/0007 terminal history (7) | 1 | 1 | 0 | 5 |
| ui/0002 themes (5) | 3 | 2 | 0 | 0 |
| ui/0003 keybindings (6) | 3 | 3 | 0 | 0 |
| desktop/0008 settings (8) | 2 | 5 | 0 | 1 |
| desktop/0009 schedules (8) | 2 | 3 | 0 | 3 |
| desktop/0010 issues (6) | 2 | 4 | 0 | 0 |
| desktop/0011 providers (8) | 2 | 3 | 0 | 3 |
| desktop/0012 memory (7) | 1 | 2 | 0 | 4 |

F1 is a defect that spans 0003 AC-2 and ui/0001 AC-1/AC-2; those rows are marked partial, not fail, because the layout states themselves render correctly.

## desktop/0003 panel layout

| AC | result | evidence |
| --- | --- | --- |
| 1 Regions | pass | Sidebar, sessions, editor area with bottom panel, full-height right sidebar (shots 14, 15). Handles: synthetic pointer drag moved all four; keyboard resize on the right handle persisted (`rightSidebarWidth` 542 in state.json). Real mouse drag not possible here. |
| 2 Flex | partial | No session: editor area + right sidebar fill the width (565 + 560 px); right sidebar and editor closed: session area fills (1125 px); editor area shows only with a file tab or the panel. But F1: going from "no splits" to a session throws. |
| 3 Bottom panel | pass | Terminal only inside the editor area (x 622-1125), never under sessions or the right sidebar; opening it with ⌥⌘T opened the right sidebar; with a file open: editor 475 px over terminal 380 px; no "move to right" button (shots 14, 15). Note F7 for migrated state. |
| 4 Top bar toggles | pass | Bottom panel, right sidebar, usage, settings, in that order; left sidebar has no settings button or tab row. Usage popover lists Claude, Codex, Claude 2 with "Not signed in" (meters themselves not seen, no sign-in) (shot 52). |
| 5 Right sidebar | pass | Picker (projects, No project, Add project…) and Files / Search / Git / Scripts tabs (shot 29); tab choice (`git`) survived a restart. |
| 6 Files tab header | pass | Header "MC-VP-PROJ"; New File created `newfile.ts` (opened in editor), same name again showed "newfile.ts already exists here. Choose another name.", Escape cancelled, New Folder created `newdir`. Hover-only visibility, Refresh and Collapse not driven. |
| 7 Active project | partial | Picking mc-vp-rs in the picker made `activeProjectKey` p-rs and the tree followed; focusing a split set it back to the split's project. After a restart the picked project was replaced by the focused split's (F6). |
| 8 ⌘B | pass | ⌘B opens Files on the active project and toggles; ⌘⌥B toggles the left sidebar (state.json after each key). |
| 9 Terminal per project | partial | Panel opened with ⌃\` started a shell in the active project root (`pwd` = /private/tmp/mc-vp-py, later mc-vp-proj). Focusing a session of another project swapped to "No terminal in mc-vp-rs yet." with a New terminal button (builder's documented decision, spec says start one when the panel opens). Other shells kept running not checked. |
| 10 Docked lists | partial | Settled sits at the very bottom, collapsible with count, expands upward (shot 58). Snoozed section, 10-row cap and "Show N more" not driven. |
| 11 Toolbar order | pass | Search field, project filter, schedules clock (spec 0009), new session. |
| 12 No "Open in" | pass | No Open-in entries in the Git tab, no command in `lib.rs`; Reveal in Finder only in the project page. |
| 13 Formatter alert | pass | mc-vp-rs: inline alert above the tabs, "This project has Rust files. Install rustfmt to format them?", `rustup component add rustfmt`, Not now / Install (shot 49). Install not clicked. |
| 14 Zoom | pass | ⌘= x3 + ⌘+ gave 1.4; 15 x ⌘- clamped at 0.5; ⌘0 reset; persisted 1.3 applied at launch (dpr 2.6) and ⌘= x3 saved 1.6. |

## ui/0001 session splits

| AC | result | evidence |
| --- | --- | --- |
| 1 Splits | partial | 1-3 splits with handles and a header (avatar, title, ×) (shot 32). At 3 splits plus the right sidebar each split is 193 px and the composer overflows (F3). Closing the last split works, but the next session open crashes (F1). |
| 2 Focus | partial | Focus ring on the header and active project follow focus; click on a row replaced the focused split's session (A \| B, click C gave A \| C); clicking A while shown focused split A. From an empty split list the click crashes (F1). |
| 3 Context menu | pass | Open in split, Copy path, Copy branch, Project settings…, Fork (disabled, no CLI session), Snooze, Settle, Delete session… (shot 30). Open in split disabled at 3 splits. |
| 4 Delete | pass | Confirm text, Delete: row removed and its split closed, remaining sizes rebalanced. A running turn not tested (no agent). |
| 5 Project settings | partial | Menu item present; Settings → Projects page exists (0008). The item's click not driven. |
| 6 URL, persistence | pass | Two splits, 67/33 and focus index survived a restart (shown at 341 / 240 px because of the 240 px minimum). |
| 7 Sub-sessions | blocked | No sub-session without a live agent. |

## desktop/0004 composer, access

| AC | result | evidence |
| --- | --- | --- |
| 1 Row | pass | Branch picker and access picker right-aligned under the box; branch picker absent for the non-git project. |
| 2 Branch picker | pass | Search field, Local list with "current", `main` checkout worked (`git branch --show-current`), "Create branch feature-z" created and switched, toast shown. Disabled while a turn runs not tested. |
| 3 Access picker | pass | "Permissions", four icon buttons (lock, pencil, shield-check, shield-off), names and descriptions exactly as the spec (read from the DOM) (shot 50). |
| 4 Per session | partial | Level shown and changed per session; Settings → Agents default and the `readOnly`/`edit`/`full` mapping not opened (v3 seed `edit` shows as Auto-accept edits). |
| 5 Mapping | blocked | Needs live Claude and Codex. |
| 6 Approval cards | blocked | Needs live Claude and Codex. |
| 7 Attach menu | partial | Menu with Files… and Folder… (shot 51). Native pickers, chips, `--add-dir` and drag and drop not driven. |
| 8 Skill chips | blocked | The composer is a contenteditable; the hook cannot type into it. |

## desktop/0005 git tab (and 0010 below)

| AC | result | evidence |
| --- | --- | --- |
| 1 Actions block | pass | Branch row, Commit & push split button with chevron, "Changes vs origin/main +0 −0" (shot 41). Create PR gating not seen. |
| 2 Message box | partial | Placeholder `Message (⌘↵ to commit on "main")`; ⌘↵ committed. ✨ generation needs an agent; Commit chevron entries not opened. |
| 3 Changes list | partial | Row with icon, name, `U` status; Stage newfile.ts made `git status` show `A `; Staged group heading not captured; discard confirm not driven (earlier round did). |
| 4 Default-branch guard | pass | ⌘↵ on `main` gave "Commit to default branch?" with Abort / Commit to main / Check out feature branch & continue; the last created `feat/add-newfile`, committed there. Commit & push on a feature branch committed and pushed (bare remote has `feat/add-newfile`). (The title for plain Commit differs from the spec's "Commit & push to default branch?"; the push variant has that title.) Setting toggle not opened. |
| 5 Commit message agent | blocked | Needs a live agent; Source control setting page not opened. |
| 6 Moves and removals | pass | No top-bar git popover or left Source control view; ⌃⇧G opens the Git tab. |
| 7 Progress | pass | Toasts "Committed d941533 and pushed to origin/feat/add-newfile"; list refreshed to "No changes". |
| 8 Not a git repo | pass | mc-vp-nogit: "This folder is not a git repository", Initialize repository (shot not kept; DOM text). |

## desktop/0006 search and scripts

| AC | result | evidence |
| --- | --- | --- |
| 1 Search tab | pass | Query, Match case, Whole word, regex, include/exclude behind "…". `useLayout` skipped `node_modules`, `debug.log` (gitignored), `blob.bin`, the 2 MB file. |
| 2 Results | pass | "4 results in 3 files", grouped by file with folder and count, matches highlighted; clicking the `a.ts` line opened it at the line with the match selected (`.cm-selectionBackground` 84 px, shot 34). 2,000 cap not driven. |
| 3 Live, cancellable | pass | Results after typing; `use[A-Z]\w+(` showed "Invalid regular expression: unclosed group", escaped version gave 1 result; ⌘⇧F focused the field (`aria-label` "Search in files"). Editor-selection prefill not driven. |
| 4 Scripts tab | pass | Empty state text, then row with icon, name, command, shortcut and run/stop button. |
| 5 Script dialog | partial | Name, shortcut recording (⇧⌘H), command, Save; icon picker, conflict warning, row context menu not driven. |
| 6 Running | pass | ▶ opened the bottom panel with a tab named "hello" in the project root; ⇧⌘H re-ran in the same tab (new `sleep 60` pid ~3 s later); ■ stopped it and the tab closed. |
| 7 Storage | pass | Script saved in `state.json` under the project and shown again after restart. |
| 8 Project page | pass | Scripts section on Settings → Projects → mc-vp-proj. |

## desktop/0007 terminal history

All of AC-1 to AC-5 are blocked here; see F2. In the unbundled `--no-bundle` binary the zsh integration was never loaded (`precmd_functions` empty, no `history.db` created, no ghost text), even with copies of `resources/shell` placed under both `target/debug/resources` and `../Resources` and a marker in the copied `.zshenv`. Running the same `ZDOTDIR` by hand in a pty loads it, so the files are fine and the app's resource-dir lookup is the open question (a bundled .app must be checked). The ghost-text-with-RPROMPT suspect could not be tested for the same reason.

| AC | result | evidence |
| --- | --- | --- |
| 1 Capture | blocked | F2. |
| 2 Scope | blocked | F2. |
| 3 Storage | blocked | F2 (`history.db` is created only when an integrated shell starts). |
| 4 Suggestion | blocked | F2. |
| 5 Fast | blocked | F2. |
| 6 Clear | partial | "Clear…" buttons exist in Settings → Terminal and on the project page; confirm and deletion not driven. |
| 7 Setting | pass | "Command suggestions" in Settings → Terminal. |

## ui/0002 theme variants

| AC | result | evidence |
| --- | --- | --- |
| 1 Variants | pass | Four `[data-theme]` blocks of 68 tokens in `src/styles/themes.css`, Theme default and unchanged. Theme Mix differs from Theme in one token (F4). |
| 2 Contrast | pass | Computed WCAG contrast from `themes.css`: muted text 5.02 / 5.02 / 5.02 / 5.37, ignored 4.83 / 4.83 / 4.83 / 5.17, deleted 5.06 / 5.06 / 5.06 / 5.42, ring 5.22 / 5.22 / 5.22 / 5.58 (Theme / Flat / Mix / Darker), all above 4.5. |
| 3 Setting | pass | Appearance first after General; four cards with previews, selected ringed (shot 27). Keyboard reach not tested. |
| 4 Live | partial | Clicking each card changed `<html data-theme>` and the variables at once; Flat sidebar `#282c34` = background, Darker sidebar `#1e2227` and background `#23272e` (also measured in screenshots after a restart). Open editors, chat code and terminal recolour not sampled. Persisted across restart. Startup flash: F5. |
| 5 Generator | partial | `scripts/themes/generate.ts`, `source/` with the four JSON files and `LICENSE.txt`, generated `themes.css` committed; `pnpm themes` not run. |

## ui/0003 final keybindings

| AC | result | evidence |
| --- | --- | --- |
| 1 Defaults | partial | Keybindings page matches the table (palette, settings, quick open, ⌘B, ⌘⌥B, ⌃\`, ⌃⇧\`, ⌘\\ / ⌘W / ⇧⌘[ ] by context, ⇧⌘F/E, ⌃⇧G, ⌘N, ⇧⌘N, ⌘1-9, ⌘↵, ⌘., ⇧⌘M, ⇧⌘D, ⌘S, ⌥⇧F, ⌘W, ⇧⌘T, ⌘F, ⌃-, ⌃⇧-, zoom). Missing, as the builder noted: Save As ⌘⇧S and Split editor ⌘\\. ⌘J not shown only because my seed overrode it. |
| 2 Context | partial | Registry lists ⌘W, ⌘\\, ⇧⌘[ ] under terminal and editor contexts; focus-based dispatch of ⌘W not driven. |
| 3 Menu | pass | System Events menu dump: no ⌘W, ⌘+/-/0 or ⌘, items; only standard Edit/View/Window items. |
| 4 Migration | pass | v3 overrides `view.toggleSidebar = ⌘B` and `view.sourceControl = ⇧⌘G` were dropped (equal to the old defaults); `view.toggleTerminal = ⌥⌘T` was kept; `defaultsVersion` 1 stamped. Conflict list not triggered. |
| 5 Script shortcuts | pass | ⇧⌘H from a script ran it (registry command with `always`). Conflict check not driven. |
| 6 Tooltips | partial | Tooltips with name and keycaps seen on Toggle right sidebar (⌘B), Hide sidebar (⌥⌘B), New session (⌘N), Dictate (⇧⌘D), Attach, Close split. A static scan found 57 aria-labelled buttons wrapped in `IconTooltip` and a few not (composer Send/Queue at `composer.tsx:452`); Send showed no tooltip, but the button was disabled, so inconclusive. |

## desktop/0008 settings additions

| AC | result | evidence |
| --- | --- | --- |
| 1 Nav groups | pass | Preferences (General, Appearance, Chat, Editor, Terminal, Keybindings, Voice), Agents (Agents, Providers, Projects, Memory, Source control) (shot 17). |
| 2 General | partial | Notifications select, In-app toast, two confirms, Quit with ⌘Q (Hold), Keep Mac awake, Time format present with the spec defaults. Effects not driven (no running turn, no real ⌘Q). |
| 3 Appearance | partial | Theme, Interface font size (14 standard), Chat width (Comfortable) present; effect not driven. |
| 4 Chat | partial | Send with and Tool calls present; effect not driven (composer cannot be typed into). |
| 5 Editor | partial | Code font, size, wrap, format on save, Diff layout, Hide whitespace present; effect not driven. |
| 6 Agents | blocked | Agents page not opened in this run. |
| 7 Applied live | partial | Theme and zoom apply live; others not tested. |
| 8 Projects | pass | List and detail with name, icon (Automatic / Choose icon / Choose file…), Pin, Archive, New sessions defaults, Memory, Scripts, Folder with Reveal, Clear terminal history, Remove… (shot 57). |

## desktop/0009 schedules

| AC | result | evidence |
| --- | --- | --- |
| 1 Entry | partial | Clock button opens Schedules in the focused split; empty state and card (name, description, "Paused") render (shots 53, 54); ⋯ menu, unread dot not driven. |
| 2 Page | pass | Breadcrumb, edit, delete, Run now, status switch, folder, repeat, agent, access, collapsible Instructions, History "No runs yet.", chat below (shot 55). |
| 3 Edit dialog | partial | Name, description, instructions, folder, agent/model/access, Repeat (Manual) render; repeat menu and cron preview not driven. |
| 4 Engine | blocked | Needs a timed run with a live agent; tray not checked. |
| 5 Runs as sessions | blocked | Same. |
| 6 Improve | blocked | Same. |
| 7 Import | pass | Dialog listed `daily-digest` and `weekly-clean` from the fake HOME's `~/.claude/scheduled-tasks`; importing one made a paused, Manual schedule with `INSTRUCTIONS.md` copied under the data dir; source files untouched. |
| 8 Persistence | partial | Schedule and its folder survived a restart and reopened in its split; delete not driven. |

## desktop/0010 GitHub issues (gh stubbed, see header)

| AC | result | evidence |
| --- | --- | --- |
| 1 Entry | partial | Issues icon in the Git tab header opens the large dialog "Issues · octocat/Hello-World". Disabled state for a project without a GitHub remote not checked. |
| 2 Toolbar | partial | Search, Sort (Newest), Filters, Refresh present; the stub saw `is:open sort:created-desc`. Sort and filter menus not opened (pointer events did not open them). |
| 3 List | partial | Rows with state icon, title, label chips, `#n by author · updated`, comment count, "3 of 3"; signed-out error state seen. Skeleton, empty text and Load more not driven. |
| 4 gh missing | pass | With the real `gh` signed out: "The GitHub CLI is not signed in", `gh auth login`, Retry (shot 45). The `brew install gh` variant not driven. |
| 5 Detail pane | pass | Title, state, label, assignees, Markdown body, comment, Start session from issue, Open on GitHub (shot 47). |
| 6 Start session | partial | Dialog closed and the start page showed the composer prefilled with "Fix #12: …", URL and body, nothing sent. It opens the start page, not a new session in a split. |

## desktop/0011 providers

| AC | result | evidence |
| --- | --- | --- |
| 1 Provider kinds | partial | Claude, Codex, OpenCode, Gemini, Muse Code instances listed; per-kind operation hiding not driven. |
| 2 OpenCode | partial | OpenCode detected (v1.19.6, "Authenticated · Free models"), 12 models listed from the live CLI with star, up, down, hide, filter (shots 19, 20). Session operations not driven. |
| 3 Gemini | partial | Shown "Not installed" with a red dot; the npm hint and sign-in step not opened. |
| 4 Muse Code | blocked | Detected v1.4.25, "Not signed in"; no turn. |
| 5 Providers page | pass | Instances with logo, version, status, switch; detail with Status + sign-in command + Sign in, Display name, Colour, Read usage limits, Runtime (binary path, config folder, launch arguments), Environment variables, Models, Delete instance (confirm "Delete Claude 2?") (shot 18). Fast-mode marker not seen. |
| 6 Add provider wizard | pass | Provider cards with install state, Identity (name "Claude 2", colour, config folder `~/.claude-2`), Config step "Sign in with the CLI's own login" with `CLAUDE_CONFIG_DIR='/tmp/mc-vp-home/.claude-2' claude auth login`, "Waiting for sign-in…", Finish later; the new instance appeared in the list and in the usage popover. Sign-in itself not run (shot 23, 25). The step indicator never highlights the current step (F8). |
| 7 Model picker | blocked | Not opened. |
| 8 Everything else per kind | blocked | Needs live agents. |

## desktop/0012 memory

| AC | result | evidence |
| --- | --- | --- |
| 1 Layout | partial | Settings → Memory read my hand-made vault (global `me/`, project folder) into grouped notes with labels and dates; app-created layout not seen (no curator run). |
| 2 Injection | blocked | Needs a live prompt. |
| 3 Memory server | blocked | Needs a live provider. |
| 4 Curator | blocked | Needs a live provider. |
| 5 Visible, undoable | partial | An injected memory item rendered "Saved to memory: Prefers pnpm over npm" with Undo (shot 59). Undo on my hand-made record failed with "Could not undo: That undo record does not match the vault", shown inline and harmless; a real curator change was not available. |
| 6 Settings → Memory | pass | Switch, vault location with Reveal / Change…, curator instance and model, searchable notes with Edit and Delete buttons per note (shot 26); per-project switch and "Show its memory" on the project page. |
| 7 Safety | blocked | Needs the curator. |

## Findings

### F1 [blocker] Opening a session from an empty split list crashes the whole window
where: `src/routes/sessions/route.tsx` (the `useEffect` on `[idsKey, groupRef]` calls `groupRef.current?.setLayout(splitsLayout(current))`; the `show()` effect above it adds the split to the store in the same commit, so the group has zero registered panels). The library message is `Invalid 0 panel layout: 100%` (`react-resizable-panels` 4.27 `Lt()`), console stack ends in `setLayout@…route-CIPT-69Y.js:159`.
repro (reproduced 8 times, also with the right sidebar closed, bottom panel closed and open, no editor tab): start the app with no open split, for example the first launch after the v3 migration (it shows the start page) or after clicking × on the last split or deleting the only shown session. Click any session in the left list.
expected: the session opens in a split.
actual: error boundary "Something went wrong!" with "Show Error: Invalid 0 panel layout: 100%". A restart recovers because the split was already stored. Not an artefact of the locked screen: the throw is the library's own layout validation and happened in the first build, before my hook patched rAF. Screenshots: vp-03-click.png, vp-07-crash.png, vp-13-crash2.png.
severity: blocker (ui/0001 AC-1/AC-2 and 0003 AC-2).

### F2 [major, unverified] Terminal shell integration (history, ghost text) did not load in the unbundled build
where: `src-tauri/src/terminal.rs:344-352` (`resource_dir()` + `resources/shell`) and `shell_args` at `:149`.
repro: run `tauri build --debug --no-bundle`, open a terminal, run `echo $precmd_functions`. Empty; `history.db` is never created; no ghost text. Copies of `resources/shell` under `target/debug/resources/shell` and `Resources/resources/shell` (marker added to `.zshenv`) made no difference, while `ZDOTDIR=<same dir> zsh -l -i` run by hand loads the hooks.
expected: a terminal started by the app loads `mood-code.zsh`.
actual: plain zsh. I could not tell whether this is only a quirk of the unbundled debug binary or a real lookup bug; a bundled .app (or `tauri dev`) must be checked before trusting the history feature. The suspect "ghost text missing with RPROMPT" is untested for the same reason.
severity: major until checked in a bundle.

### F3 [major] The composer is clipped in narrow splits
where: composer row in `src/features/composer/components/composer.tsx` inside `SplitPane` (min split width 193 px at three splits with the right sidebar open on a 1426 px window).
repro: right-click three sessions, Open in split twice. Query: Send buttons at x 501, 696, 890 while their splits end at 494, 689, 883; the branch picker starts at x 248, left of the first split (x 301). Screenshot vp-32-3splits.png.
expected: Send and the pickers stay inside the split (wrap or collapse to icons).
actual: Send is outside its split, the mic is half cut, the branch picker is pushed off the left edge.

### F4 [minor] Theme Mix is almost identical to Theme
where: `src/styles/themes.css`. `theme-mix` has 68 tokens; it differs from `theme` in exactly one, `--sidebar-foreground` (`#abb2bf` to `#959ba7`). Confirmed in the real window with `getComputedStyle`: background, sidebar, card, border, ring, syntax all equal. If Mix is meant to be visibly different (the spec preview shows a darker sidebar), the generator maps the wrong keys from `ThemeMix.json`.

### F5 [minor] One frame of the default theme at startup for Theme Darker (and Flat)
Window-only frames captured every 120 ms after launch with Darker saved: the first frame is uniformly `#282c34` (the default Theme page background); every later frame is `#1e2227` (sidebar) and `#23272e` (main). `tauri.conf.json` `backgroundColor` is `#21252b`, which never shows. The theme is applied only after `load_state`. Fix: write `data-theme` from a tiny inline script or `localStorage` before first paint.

### F6 [minor] A project picked in the right sidebar does not survive a restart
repro: pick mc-vp-rs in the picker (state `activeProjectKey` = `p-rs`), quit, relaunch with a split of an mc-vp-proj session: `activeProjectKey` is `p-ts`, the Files header shows MC-VP-PROJ. Spec 0003 AC-7 says it persists. Focus on load overrides it.

### F7 [minor] Migrated layout can show the bottom panel without the right sidebar
A v3 layout with `terminalOpen: true` migrates to `terminalOpen: true`, `rightSidebarOpen: false`. AC-3 says opening the panel also opens the sidebar, which holds for toggles (verified) but not for this state.

### F8 [minor] Add provider wizard: no current-step highlight, steps 2 and 3 on one screen
The "1. Provider, 2. Identity, 3. Config" row has the same style on every step; Identity and the config folder share one screen and the sign-in step appears after "Add".

### F9 [minor] Top bar title is stale on a schedule page
With the Schedules list or a schedule page focused in the split, the top bar still reads "mc-vp-proj / New session" (shots 53-55).

### F10 [minor] Gaps against the spec that the builders already listed
Save As ⌘⇧S and Split editor ⌘\\ not registered; Start session from issue opens the start page instead of creating a session; project switch with the panel already open shows a New terminal button.

### Suspects
- `dragDropEnabled: true`: in the code the only in-page drag consumers are CodeMirror's own text drag and `composer.tsx:188` (`onDragDropEvent`). Tabs, splits and the file tree have no HTML5 drag (no `draggable`, `onDrop`), so those three cannot break. CodeMirror text drag-move inside the editor needs a real mouse drag; not verified.
- Background flash on Darker: confirmed, F5.
- Mix almost identical to Theme: confirmed, F4.
- Ghost text missing with RPROMPT: blocked by F2.

### Notes (not defects)
- The PATH in this run resolves `claude` to `/usr/local/bin/claude` v1.0.57 and Muse v1.4.25, not the versions in the specs; this is the machine, not the app.
- Hook artefacts: with animations disabled, closed popups and dialogs stay mounted in `data-state="closed"` and show up in screenshots. One such stale Git guard dialog (empty branch name in its text) looked like a bug until I checked its state.
- Processes started: the real app, one instance at a time, each stopped by PID (last stop 62362); cargo test and clippy ran to completion. Nothing else is left running. Nothing in the repo changed apart from this file. Scratch data stays in /tmp/mc-vp-* (data dir, home, projects, remote, stub `gh`, hook output, target dirs).
