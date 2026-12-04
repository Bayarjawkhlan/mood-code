# verify, phases A (re-check) and C

Tested commit 7811c3a (`git archive HEAD` into /tmp/mc-verify-src; the working tree holds a builder's uncommitted phase B edits, which were not tested). Real app: `tauri build --debug --no-bundle` (frontend embedded, so the CSP is enforced; `tauri dev` does not apply it) with `MOOD_CODE_DATA_DIR=/tmp/mc-verify-data`, own target dir and no dev port. A v1 `state.json` was seeded and migrated. Driven with CGEvent keys and clicks; DOM state and console read through a hook script that exists only in the /tmp copy (`public/verify-hook.js`: records `securitypolicyviolation`, console errors and warnings, and answers DOM queries through `write_file`/`read_file`). Hook proof: a deliberate probe (fetch and img to a blocked host) produced `connect-src` and `img-src` violations in the real web view. Window-only screenshots: `$TMPDIR/factory/workbench-overhaul/shots/verify-ac-NN-*.png` (`$TMPDIR` = /var/folders/54/2trhr77d5vj_zc0w5rytycjh0000gn/T).

Commands: `cargo test` 126 passed, 0 failed, 4 ignored; `cargo clippy --all-targets -- -D warnings` clean; `pnpm check-types` clean; `pnpm build` ok. Scratch: /tmp/mc-verify-proj (git + bare remote /tmp/mc-verify-remote.git, `.prettierrc`), -rs (Rust crate), -py (Python, no ruff installed).

## Verdict: NOT READY (F1, F2)

| AC | result | evidence |
| --- | --- | --- |
| A1 Theme | pass | Real window: body `rgb(40,44,52)`, aside `rgb(33,37,43)`, text `rgb(171,178,191)`, border `rgb(62,68,82)`, `html.dark`. Chat code block colours match (shot 11). No theme control in Settings (shot 13). Syntax per language not re-measured (unchanged since verify-a). |
| A2 Title bar | pass | Shots 02, 08: lights in sidebar row, toggle, mark, back/forward; top bar avatar, `project / title`, Git, three toggles. HID drag moved the window from the top bar and from the sidebar row; double-click zoomed and restored from both (window rect read before and after). |
| A3 App icon | pass | `src-tauri/icons` and `icon/` unchanged since verify-a (no commits touch them). |
| A4 Settings dialog | pass | ⌘, opens a modal over the page (shot 13): General, Editor, Agents, Accounts & usage, Voice, Source control, Terminal, Keybindings; breadcrumb, Restore defaults, close, search box. |
| A5 Tone | pass | Same density in dialog, popovers, sidebar (shots 13, 18, 40). Carried nits from verify-a not re-measured. |
| A6 Flat session list | pass | Flat list, avatar, project, `365d`, title, agent logo (shot 38). Running timer not re-driven (needs a live agent; no real run started). |
| A7 Project image | pass | Migrated v1 project p-ts got `public/favicon.svg` as `project-icons/p-ts.svg` by itself (verify-a problem 4 fixed); purple avatar in list. Change/Reset image not re-driven. |
| A8 New-session palette | pass | Re-check: on the start page, ⌘N then Enter, and ⌘N then ⌥⌘N, leave focus on the composer (`aria` "Message"). ⌘1/⌘3 pick the right project; palette lists MRU order, path, ⌘1-⌘9, No project ⌥⌘N, Add project, footer (shot 08). No console warning logged. |
| A9 No-project session | pass | Files and Source control show "No project / This session runs in a scratch folder." (shot 10); Git button disabled. First-send scratch creation not run (would start a real agent). |
| A10 Project filter | pass | Popover: search, Add project, All projects (checked), No project, project list (shot 40). Pin/gear/empty state not re-driven. |
| A11 Snoozed/Settled | partial | Settling a row creates "Settled 1" under the list; snooze menu offers 1h/3h/tomorrow/Monday (shot 38). Sticky bottom with overflow, expand and Wake not re-driven. |
| A12 Sidebar views | pass | Files and Source control follow the selected session's project (shots 10, 11, 24). |
| A13 File tree | partial | Material icons, named folders, `M` on README.md, dot on `src` (shots 11, 24, 27). Indent guides and sticky ancestors not re-driven (needs a deep tree). |
| A14 Editor auto-hide | pass | Re-check: sidebar handle drag +100 px moved it +100, -80 moved -80 (`state.json` 300). Editor handle: -100 px gives +100 px width, +50 gives -50 (state 610). A window dragged down to 932 px wide clamped the panel to 310 px and `editorWidth` stayed 610. Widths survived a restart (sidebar 300, editor 610, terminal 380). No tab: no panel; open file: panel; last tab closed: panel hides. ⌥⌘B empty state not re-run. |
| A15 Migration | pass | v1 `state.json` (theme ocean, mode light, font 15) loaded; app rewrote it as version 3: ids, titles and items kept (user item defaults added), `theme`/`mode` gone, font 15 kept, `lastSessionId` s-1. |
| C1 Git popover | pass | Popover: Open in (Finder, Cursor, VS Code, Terminal), branch switcher with search, "Create branch…" (made `feat-x`, checked out; switching back to `main` worked, `git branch` confirms), Commit & push with dropdown (Commit only, Push only, Edit message first, Commit, push & open PR), "Changes vs origin/main +0 −0" (shots 18, 19, 39). Commit & push with 2 changed files: toast "Writing commit message…", then commit `feat(a): export constant z from src/a.ts` on `main`, pushed (bare remote log matches). Not run: Commit only, Push only, Edit message first, PR via `gh`, the Open-in launches. |
| C2 Source control | pass | Changed list with `+N` and M/U (shot 24); row click opens a "HEAD → working tree" diff tab; side-by-side and inline toggle both render (shots 25, 26); stage and unstage change `git status` (`M ` and ` M`); discard asks "Discard changes to untracked.txt? … cannot be undone." with Cancel (file kept) and Delete file (file removed). |
| C3 Commit message setting | pass | Settings → Source control: "Always let me edit the commit message first" and "Message style". Effect of the toggle not run. |
| C4 Shortcuts | pass | Keybindings list and command palette (⇧⌘P, shot 17) show every default: ⌘P, ⇧⌘P, ⌘B, ⌘J, ⌥⌘B, ⌘, , ⌘N, ⌘W, ⇧⌘[ , ⇧⌘], ⇧⌘E, ⇧⌘G, ⌘S, ⌥⇧F, ⌘↵, ⌘. . Driven live: ⌘P, ⇧⌘P, ⌘,, ⌘N, ⌥⌘N, ⌘J, ⌥⌘B, ⇧⌘G, ⇧⌘E, ⌘S, ⌥⇧F, ⌘W (editor focus only, see F1). Not driven: ⇧⌘[ and ⇧⌘], ⌘Enter, ⌘. . |
| C5 Keybindings settings | pass | Click the key, press ⌘P on Toggle sidebar: "⌘P is already the shortcut for Go to file. Replace it…" with Replace/Cancel (shot 15). Rebound Toggle sidebar to ⌥⌘Y: applies at once, ⌘B no longer toggles, ⌥⌘Y does, palette shows ⌥⌘Y, `state.json` has the override, and it survived a restart. Reset one/all not clicked. |
| C6 Terminal | pass | ⌘J opens a panel under chat and editor in the project folder (`/private/tmp/mc-verify-proj`, shell prompt shows it); `pwd`, `git status` run; hide with ⌘J and show again keeps the same shell and scrollback; move to right and back works; new tab, split (two xterm), kill tab work (shots 31-36). ANSI green `#8cc265` and blue `#4aa5f0` exact; red is lifted (F3). Panel sizes (bottom 380, right 580) saved and restored after restart. Settings → Terminal has Font size and Shell. Font size and shell setting effects not run. |
| C7 Formatter | pass (F4) | TS: ⇧⌥F and ⌘S both format with `.prettierrc` (no semi, single quotes, 4 spaces) (shot 29); bundled Prettier chunk loaded under the CSP. Rust: ⇧⌥F ran rustfmt. Python project with no ruff: "Install Ruff? This project has Python files. Install Ruff to format them?" with Install / Not now (shot 37); Not now saved `formatter.declined {p-py:[ruff]}`; no prompt after restart. Install not clicked. Go, ruff format and a project Prettier/Biome not run. |

## CSP, ⌘W, restart checks

- CSP: zero `securitypolicyviolation`, console error or warning events across 6 runs of the real app: start page, chat code blocks (shiki), editor, diff tabs, terminal (xterm), Settings, project icon (svg file), quick open, git popover, Prettier format. No missing-chunk errors.
- ⌘W: with focus in the editor it closes the active tab. With focus anywhere else it closes the window and the app exits (F1).
- Restart: shortcut override, sidebar, editor, terminal sizes, terminal-open state and the formatter decline all persisted.

## Findings

### F1 [major] ⌘W closes the window and quits the app unless the editor has focus
where: `src/features/editor/utils.ts:482` (`editor.closeTab`, `when: 'editor'`); `src/features/shortcuts/components/shortcut-handler.tsx` returns without `preventDefault` when no command matches; the native File menu has Close Window ⌘W.
repro: open a file (⌘P), click the chat composer or a resize handle, press ⌘W. Same with no tab open. The window closes and the process exits (checked by PID; happened 3 times).
expected: ⌘W never closes the window (AC-C4 "⌘W close tab"); with no tab it should do nothing.
actual: window and app gone; in-memory state, queued prompts and running terminals are lost.

### F2 [major] "Save changes before closing?" saves silently; Cancel cannot keep the tab
where: `src/features/editor/utils.ts:432` (`window.confirm`).
repro: edit a file, ⌘W with editor focus. The file is already written (formatted) and the tab already closed when the native dialog appears; pressing Cancel or Esc changes nothing. Reproduced for a Markdown and a Rust file (disk content checked before answering).
expected: a blocking choice (Save / Don't save / Cancel).
actual: WKWebView `confirm` returns true at once, so every dirty close saves, and "Don't save" is impossible. Use an in-app dialog like the discard confirm in Source control.

### F3 [minor] Terminal red differs from the theme
where: `src/features/terminal/utils.ts:92` (`minimumContrastRatio: 4.5`). ANSI red `#e05561` renders as `rgb(231,118,128)`; green and blue are exact. AC-A1/C6 ask for the theme's ANSI colours.

### F4 [minor] Formatter prompt waits for a session in the project
where: `src/features/workspace/utils.ts:98` (`useActiveProject` ignores the draft project). Choosing the Python project in the new-session palette shows no prompt (shot 30); it appears once a session of that project is selected. Spec: "Opening a project…".

### F5 [minor] Avatar initials differ by place
Sidebar rows show "M" for `mc-verify-rs`/`-py`; the palette, filter and top bar show "MV" (shots 08, 38, 40).

### Notes (not defects)
- The first launch of a fresh app showed the model picker popover open on the start page (shot not kept); five later launches did not. Possibly a one-off tied to accounts detection; not reproduced.
- Not driven because they start a real agent or need tools not installed: running timers, first-send scratch folder, ruff/gofmt formatting, gh PR, Open in Finder/Cursor/VS Code.
- My first full-screen capture also caught another app's window; it was deleted and every later capture is window-only (`screencapture -l`). A second Mood Code instance by another builder (/tmp/mc-fixbc-target) was running; my input helper was locked to my own PID after I noticed it, and I sent it nothing.
- Processes started: the real app only (each stopped by PID; none left running). Nothing in the repo changed apart from this file.
