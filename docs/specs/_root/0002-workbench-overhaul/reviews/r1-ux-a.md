# ux review, round 1 (phase A)
verdict: changes

Method: `git archive 1814cd3` into a clean folder, Vite on :1470, Chromium via Playwright with a mocked
`window.__TAURI_INTERNALS__` (variants: no projects; 12 sessions over 4 projects incl. a 62-char name and a 130-char
title; 66 sessions). 1440x900, plus 900x700 and 800x600. Scripts: `$TMPDIR/factory/workbench-overhaul/ux-a/`.
Screenshots: `$TMPDIR/factory/workbench-overhaul/shots/ux-a-*.png`. The real window was not opened in this round. The
verify run already covered the title bar and traffic lights.

What works: the flat list reads like the T3 reference, and 66 sessions with sticky Snoozed/Settled behave (30, 32,
33). The palette and the filter popover work from the keyboard: arrows, Enter, ⌘1-⌘9, ⌥⌘N, Tab reaches pin and gear on
the highlighted project, and Esc returns focus to the trigger (13, 20, 21). Settings matches the T3 shape: `/` focuses
search, Esc clears the search and then closes, and Restore defaults offers an Undo toast (41-45). Editor auto-hide and
its empty state work (53-55).

## Findings
### F1 [major] Row actions are mouse-only: Snooze, Settle, Restore, Delete, Wake
where: Sessions list, keyboard Tab through rows and the expanded Settled/Snoozed groups (AC-A11 "Settle and Snooze stay on row hover")
evidence: The action containers are `hidden group-hover/row:flex` (`src/features/sidebar/components/session-row.tsx:74`, `:174`), so they are `display:none` unless the pointer is over the row. Tab from "Fix pnpm build" goes straight to the next row. Tab from a settled row goes to the Settings gear. The buttons were only reachable on the row under the mouse. This fails WCAG 2.1.1. Shot: ux-a-12-row-focus.png (only the hovered row shows its actions).
fix: Hide with opacity instead of `display:none` and also reveal on focus: `opacity-0 group-hover/row:opacity-100 group-focus-within/row:opacity-100` for both containers. Keep the agent logo hidden under the same condition.

### F2 [major] Delete of a settled session is instant, with no confirm and no undo
where: Sessions > Settled expanded > hover row > Delete
evidence: One click removed the session and its history (rows 63 to 62). No alert dialog and no toast appeared (`ParkedRow` calls `deleteSession` directly, `session-row.tsx:179`). Removing a project already asks for confirmation (`project-filter.tsx` RemoveProjectDialog). Losing a whole conversation to a stray click on a 20px icon is worse. Shot: ux-a-35-after-delete.png.
fix: Show a sonner toast "Session deleted" with Undo, keeping the session for about 5 s before the real delete, the same pattern as Restore defaults. Or reuse the AlertDialog: "Delete “<title>”? Its chat history is removed. The project folder is not touched." with Cancel / Delete.

### F3 [major] Start page heading breaks with a long project name
where: ⌘N > pick "enterprise-customer-relationship-management-platform-monorepo" > start page (AC-A8)
evidence: The inline project button grows to the full width. The avatar sits at the far left, the chevron at the far right, the name wraps over two lines and the "?" drops to a fourth line. Shot: ux-a-15-start-long-project.png.
fix: In `src/routes/index.tsx` cap the button (`max-w-[min(28rem,100%)]`) and put the name in a `truncate` span with `title={project.path}`. Keep the "?" inside the same `inline-flex` so it never wraps alone.

### F4 [major] Text contrast below WCAG AA 4.5:1 for several token pairs
where: Global tokens (`src/styles/globals.css`), every screen
evidence (measured on the composited colours):
- Placeholder `--muted-foreground #8b919d` on the session search field (`bg-input/60` over sidebar = #31363f): **3.73:1** (sessions-view.tsx:47).
- Muted text on `--background #282c34`: **4.42:1**. This covers the top-bar project name, the settings breadcrumb "Settings", "Restore defaults", the start-page lead "What should we build in" (20px medium does not count as large) and the scratch-folder hint.
- Muted 11px meta (project name, time, "Worked …") on the selected row `--sidebar-accent #2c313a`: **4.13:1**.
- Ignored files `--git-ignored #5c6370` on the sidebar: **2.55:1**, and **2.16:1** when the row is selected (ux-a-53-editor-open.png: `dist`, `node_modules`, `.env`).

Passing: muted on the sidebar 4.86, settings descriptions on the card 4.86, nav 5.16, foreground 7.2, Failed red 4.64, git modified 8.9, git added 7.9.
fix: Lift `--muted-foreground` to about `#959ba7` (4.68:1 on #2c313a, 5.02 on #282c34, 5.52 on the sidebar; 4.23 on the current search field). Also make the sidebar search field `bg-input-background` (#1d1f23, where muted reaches 5.2). For ignored names, use `#7f848e` (4.1:1 on the sidebar) or keep `#5c6370` only for the icon. This is a deliberate step away from the One Dark ignored colour, so note it in ADR 0008.

### F5 [major] The default focus ring is nearly invisible (1.8:1)
where: Every button that relies on the base `outline-ring/50` (title row, top bar, sidebar view switch, gear, filter trigger, New session)
evidence: The ring is `#4d78cc` at 50% alpha, about 1.89:1 against the sidebar and 1.80:1 against the background. The non-text minimum for a focus indicator (WCAG 1.4.11) is 3:1. On "Hide sidebar" it reads as a faint grey box (ux-a-60-focus-barbutton.png). Rows that use the full `ring-ring` (3.57:1) are fine.
fix: In `globals.css` base, use `outline-ring` (full alpha) and give `:focus-visible` a 2px outline with a 1px offset for buttons and links.

### F6 [minor] The start page and the top bar disagree about the project when a filter is set
where: Filter popover > choose fresh-project > start page
evidence: The list is filtered to fresh-project, but the heading still says "What should we build in acme-web" (the last session's project). The top bar shows a plain "New session" with no project. Shot: ux-a-22-filter-empty.png.
fix: When `projectFilter` is a project id (or NO_PROJECT) and no draft is set, default the start page to it. Show `<avatar> project / New session` in the top bar whenever the start page has a project.

### F7 [minor] First launch has no Add project path on the main surface, and adding a project lands on a dead end
where: First launch (no projects) > Filter > Add project…
evidence: The first screen says "What should we build without a project?". The sidebar says "No sessions yet / Start one in a project or in a scratch folder." There is no Add project button, so it only exists inside the palette and the filter popover (ux-a-01-first-launch.png). After Add project from the filter, the filter switches to the new project and the sidebar shows "No active sessions in new-app" with only "Show all projects" (ux-a-05-after-add-project.png).
fix: Add a secondary "Add project…" button next to "New session ⌘N" in the empty list. In the filtered empty state, add "New session in <name>" as the primary button and keep "Show all projects" as a ghost link.

### F8 [minor] Settings returns focus to <body> on close
where: Open a session row > ⌘, > Esc twice
evidence: After closing, `document.activeElement` is BODY, so keyboard users start again from the top of the page. The palette restores focus correctly. Settings does not, because its open autofocus is prevented and nothing records the previous element.
fix: In `settings-dialog.tsx`, store `document.activeElement` when the dialog opens and focus it in `onCloseAutoFocus`, the same pattern as `new-session-palette.tsx`.

### F9 [minor] The palette hides "No project" and "Add project…" when the search has no match
where: ⌘N > type "zzzz"
evidence: Only "No project matches." remains, so the user has to clear the search to add the folder they were looking for (ux-a-16-palette-nomatch.png).
fix: Mark both items `forceMount` (cmdk), or show "Add project…" inside `CommandEmpty`.

### F10 [minor] The file tree has `role="tree"` but no arrow-key navigation, and every row is a Tab stop
where: Files view, keyboard
evidence: Each row is a `<button role="treeitem">`, so Tab walks row by row (Refresh > Collapse > .github > dist > …). With 40 children that is 40+ stops before reaching the gear. ↑/↓/←/→ do nothing. The sticky copies are also separate tree items. Code: `file-tree.tsx:48`.
fix: Use a roving tabindex: only the selected row gets `tabIndex=0`. ↑/↓ move between rows, → expands or enters, ← collapses or goes to the parent, Enter opens. Give sticky rows `aria-hidden`.

### F11 [minor] The composer's access control is a native `<select>`
where: Start page and session composer ("Edit files")
evidence: The OS-styled select with a system chevron sits next to the custom Claude/Codex toggle. It looks different from the settings Select, which has the same options and descriptions (ux-a-01-first-launch.png, ux-a-46-settings-access-open.png). This is the "cheap" look the owner called out, and AC-A5 asks for the same density everywhere. If the phase B composer replaces this control, check the replacement instead.
fix: Use the same shadcn `Select` with descriptions that `setting-control.tsx` uses for `access`, at `size="sm"`.

### F12 [minor] Copy: snooze labels and the no-project heading
where: Row hover > Snooze menu, and the start page with no project
evidence: The menu reads "Snooze until / 1 hour / 3 hours / Tomorrow / Next week", which gives "until 1 hour". "Tomorrow" is +24 h and "Next week" is +7 days (`workspace/constants.ts:6`), so a snooze at 23:00 wakes at 23:00. The heading "What should we build without a project?" is awkward. The palette group heading "Other" is vague, and with no projects it is the only group (ux-a-03-empty-palette.png).
fix: Use the label "Snooze for" with "1 hour", "3 hours", "Until tomorrow 9:00" and "Until Monday 9:00", and compute those times. For no project, use "What should we build?" with a "No project" chip. Rename the "Other" group to "Start without a project" or drop the heading.

### F13 [minor] A row's accessible name is only its title
where: Session rows (`session-row.tsx:44`), parked rows
evidence: `aria-label={session.title}` replaces the visible project, time, status and agent, so a screen reader hears "Fix pnpm build, link" and nothing on Failed or Running. Truncated titles also have no `title` tooltip.
fix: Drop the aria-label so the content is read, or build it: `${title}, ${project}, ${status}, ${time}`. Add `title={session.title}` to line 2.

### F14 [nit] Polish
where: Settings, palette, list
evidence:
- The keyboard ring on the settings nav "Agents" is clipped at the top by the scroll container (ux-a-41-settings-focus-ring.png).
- The settings section heading repeats the breadcrumb ("Settings / Agents" then "Agents").
- The palette does not mark pinned projects (the T3 reference shows a pin).
- The selected session row is only 1.18:1 against the sidebar, much weaker than the reference.
- Avatar initials are 7px.
- "Passed to the Claude CLI as --model" is implementation talk for a settings row.
fix:
- Add `p-0.5` or `ring-inset` to the nav list.
- Drop the in-page h2, or turn it into a group title once sections have groups.
- Show a small filled pin before the ⌘ hint.
- Use `bg-[#2c313a]` plus a 2px left accent, or `#323844`.
- Use 8px minimum or a single letter at xs.
- Write "Model name, e.g. opus. Leave empty for the CLI's default."
