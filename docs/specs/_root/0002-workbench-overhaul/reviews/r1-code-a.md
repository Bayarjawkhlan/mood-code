# code review, round 1 (phase A)
verdict: changes

Reviewed at 1814cd3.

## Findings
### F1 [major] Files view stays on "Loading…" forever when the project folder is missing or unreadable
where: src-tauri/src/fs.rs:48, src/features/files/store.ts:22, src/features/files/components/file-tree.tsx:200
evidence: `read_entries` calls `std::fs::read_dir(root)?`; `useFiles.loadDir` only `console.error`s, so `children[project.path]` stays undefined and the tree renders "Loading…" for good.
fix: store a per-path error in `useFiles` and show "Folder not found: <path>" instead of "Loading…".

### F2 [major] Git colours and folder dots miss when the project is a subfolder of a repo
where: src-tauri/src/git.rs:45-52, src/features/files/utils.ts:146, src/features/git/components/git-view.tsx
evidence: porcelain paths are repo-root relative; non-ASCII names come back octal-escaped and quoted.
fix: in `git_status` use `-z`, `git rev-parse --show-prefix`, strip the prefix and drop entries outside it; unit-test the parse.

### F3 [major] An unreadable state.json silently turns off saving for the whole run
where: src/lib/persist.ts:165-168
evidence: for `kind: 'unreadable'` hydrate returns before subscribing `save`; no toast.
fix: have Rust rename the bad file to `state.json.bak-<ts>` and start fresh, so saving stays on; toast.error once.

### F4 [major] Snooze, Settle, Restore, Delete and Wake cannot be reached from the keyboard
where: src/features/sidebar/components/session-row.tsx:71, :173
fix: `group-focus-within/row:flex` on the action containers, `group-focus-within/row:hidden` on the logo/time they replace.

### F5 [minor] List sorts by `updatedAt` but shows `lastActivityAt`; running rows swap places
where: src/features/sidebar/components/sessions-view.tsx:38, src/features/workspace/store.ts:39
fix: sort by `turnStartedAt ?? lastActivityAt(session)`.

### F6 [minor] Top bar shows only "New session" while the start page names a project
where: src/features/shell/components/top-bar.tsx:28-29, src/routes/index.tsx:32
fix: one `useDraftProject()` helper in workspace/utils used by both.

### F7 [minor] "Add project…" in the filter popover changes the start page's project
where: src/features/workspace/utils.ts:111
fix: remove `setDraftProject` from `pickProjectFolder`; the palette already calls `startDraft`.

### F8 [minor] persist.ts parses fields too loosely
where: src/lib/persist.ts:61-88
fix: `oneOf` for defaultAgent/access, snap editorFontSize to EDITOR_FONT_SIZES, filter items by kind, null unknown projectId.

### F9 [minor] Every streamed event re-renders the whole session list and the top bar
where: sessions-view.tsx:24, session-row.tsx:26,52, top-bar.tsx:18
fix: memo rows, select primitives in TopBar, compute tooltip date lazily.

### F10 [minor] Project images are stored as base64 inside state.json
where: src/features/workspace/utils.ts:87, src/lib/persist.ts:46
fix: copy to `<data dir>/project-icons/<id>.<ext>` in Rust, persist the path, load as data URL via ipc.

### F11 [minor] File tree has tree roles but no tree keyboard support; sticky copies duplicate items
where: src/features/files/components/file-tree.tsx:49-57, :195, :203-213
fix: roving tabindex + arrow keys, or drop the roles; sticky overlay `aria-hidden`, `tabIndex={-1}`.

### F12 [minor] Scratch folders are never cleaned up and are not re-created
where: src/features/sessions/utils.ts:58-64, src/features/workspace/store.ts:126
fix: always call `ipc.scratchDir`; add `scratch_remove(session_id)` called from deleteSession.

### F13 [minor] `ProjectChoice` collapses to `string`
where: src/features/workspace/types.ts:45
fix: tagged union or branded ProjectId.

### F14 [nit] Descriptive comments
where: workspace/constants.ts:3, lib/highlighter.tsx:43, styles/globals.css header, main.tsx:22 (stale "theme never flash")

### F15 [nit] Dead "ignored" git branch
where: src/features/git/utils.ts:5, src/features/files/utils.ts:147

### F16 [nit] Circular import between editor and shell stores
where: src/features/editor/store.ts:4, src/features/shell/store.ts:3

### F17 [nit] MOOD_CODE_DATA_DIR honoured in release builds
where: src-tauri/src/store.rs:9-20
fix: document it as supported (it is the safe-testing hook) or gate behind debug_assertions.
