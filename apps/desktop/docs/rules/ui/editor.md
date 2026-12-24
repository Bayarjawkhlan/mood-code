# Editor

The editor aims for Zed's feel: fast, minimal chrome, keyboard first.

- The panel holds one or two **editor groups** (never "splits", which hold threads), side by side in resizable
  panels, each with its own tab row. The store keeps `groups` (left to right), `focusedGroupId` (the group used last:
  ⌘W, ⌘S, the tab commands and every file that opens target it) and `activePath` (its active tab). A tab is addressed
  by `TabRef { groupId, tabId }`; the tab id is the document id, so `dirty` is keyed by it and shared by copies. A
  group whose last tab closes or moves out is removed. Spec
  [ui/0004](../../../../../docs/specs/desktop/ui/0004-editor-tabs-and-groups.md).
- CodeMirror 6, one `EditorView` per group and one `EditorState` per (file, group): a file buffer has one slot per
  group that shows it. Switching tabs swaps the state (`attachView` / `detachView`), which keeps undo history and
  selection per group.
- A file open in both groups is one document. A local change is forwarded to the other slot (into its view, or onto
  its stored state) with the `synced` annotation and `addToHistory: false`, so it is never forwarded back and undo
  stays per group. Diff copies forward between their live views the same way. Moving a tab re-keys its slot, so undo
  travels with it; a store subscription drops slots and buffers whose tab is gone. Never give two views one state.
- Buffers live in a module-level map in `features/editor/buffers.ts`, not in React or Zustand. The editor store holds
  only groups, tabs, focus, dirty flags, the close request and the drag in progress.
- `isPreview` and `isPinned` are marks on a tab, and `tabs.ts` keeps their rules: one preview per group, pinned tabs
  first. A preview is replaced only without unsaved text or an open disk change; `setDirty` takes the mark off. Where one click opens a file,
  `openFile` and `revealInFile` get `{ isPreview: true }`.
- Closing goes through `requestClose(targets)`: only the last open copy of a dirty document asks, and one dialog lists
  every unsaved file of a Close Others or Close All.
- Tab dragging uses pointer events: `trackPointerDrag`, `dropZoneAt` (left / right 20% of the panel) and
  `DropOverlay` from `lib/drop-zones.ts` and `components/drop-overlay.tsx`, shared with any other drag onto a split
  area. HTML5 drag and drop is not used.
- Settings that change at runtime (font size, word wrap, language) go through a `Compartment` and are applied with
  `reconfigure`, never by rebuilding the state.
- Languages load on demand from `@codemirror/language-data`: each grammar is its own chunk, fetched the first time a
  file of that type opens. Do not import a language package statically.
- Colours come from the `--code-*` variables in `themes.css` (see [theming.md](theming.md)); the editor has no theme
  of its own.
- The editor panel is not rendered while no tab is open (`useLayout().editorOpen === 'auto'`). Opening a file or
  closing the last tab resets it to `'auto'`; the top-bar toggle and `⌥⌘B` set `'shown'` or `'hidden'`. Its width in
  pixels lives in `useLayout().editorWidth`.
- `saveDoc` is the only way to save. It compares with the disk, runs the steps of `save-steps.ts` (organize imports), formats
  when format on save is on, tidies (`tidy.ts`), then writes. Auto save (`auto-save.ts`) goes through it as `'typing'`, which only writes, or `'left'`, which also
  formats and tidies; neither writes while `diskChanges` has an entry for the file.
- Indentation comes from the user's choice in the bottom line, then `.editorconfig`, then the file, then the setting
  (`resolveIndent` in `indentation.ts`). `.editorconfig` is read in Rust (`workspace/editor_config.rs`) when a file opens
  and again when one changes. `paste.ts` moves pasted lines to where they belong in one step with the paste.
- The bottom line (`editor-status-bar.tsx`) reads `useStatus` (`status.ts`), a store of its own because the cursor moves
  with every key. Encodings other than UTF-8 and UTF-16 open for reading only.
- A text over `LARGE_TEXT` or with a line over `LONG_LINE` is in `useStatus().large`: no grammar, no language server, no
  wrapping, no marks, linked tags or Emmet. Over 50 MB Rust sends only the first part, for reading.
- The editor's inputs check `isComposing` and key code 229 on Enter: WebKit marks the Enter of an input method only by
  the code.
- Formatting goes through `formatDocument` (`features/formatter/utils.ts`), which sends the formatter settings with
  every call. Rust (`formatter/`) picks the formatter: a project's own Prettier or Biome, then the first enabled
  custom formatter, then the language plugin's formatter (`features/plugins/`, spec `desktop/0057`). Only the bundled Prettier runs in the web view.
  [spec 0013](../../../../../docs/specs/desktop/0013-formatters.md).
- Every shortcut is a command in the registry (`features/shortcuts`), never a CodeMirror or window key binding.
  A feature registers its commands with `registerCommands`; `<ShortcutHandler />` dispatches them from one
  capture-phase listener, and Settings → Keybindings rebinds them. Every command has a `when`
  (`always | terminal | editor | composer | thread`); editor keys (`⌘S`, `⇧⌥F`, `⌘W`, `⌘F`) use `when: 'editor'`,
  which matches focus inside `[data-shortcut-context="editor"]`. A key bound in two contexts acts by focus: `⌘W`
  kills the terminal in the terminal and closes the tab in the editor. The macOS menu (`features/menu-bar`) replays
  its keys into the web view, so `⌘W` never closes the window. A binding may be two steps (`keys('Meta+KeyR KeyW')`):
  the handler swallows the first step, shows a corner hint, and runs or cancels on the next key
  ([spec ui/0005](../../../../../docs/specs/desktop/ui/0005-two-step-keys.md)). The defaults are
  [spec ui/0003](../../../../../docs/specs/desktop/ui/0003-final-keybindings.md).
- Tabs, cursors, scroll, folds and unsaved text survive a restart (`session.ts`, Rust `workspace/editor_state.rs`): at
  most a second after a key the text is in the window's own folder in the data folder, never in the project. A draft goes
  when its text is saved or thrown away. Every change of a document ends in `refreshDirty`, which writes the draft. A text over
  2 MB is written less often, by its size. Closing a window asks only when `askBeforeClosing` is on or a text could not be
  kept (too big, or the write failed). A quit and an update's restart wait for that write and ask in the same case
  (`QuitGuard`); a quit from the Dock, a logout and a shutdown give no notice, so only the regular write covers them.
- Closing the last copy of a dirty tab asks Save, Don't save or Cancel in an in-app dialog. `window.confirm`, `alert`
  and `prompt` return at once in WKWebView, so the app never uses them.
- When a file changes on disk (`fs-changed` event, window focus) `syncWithDisk` in `buffers.ts` reads it. A clean buffer
  reloads line by line and out of undo history, so cursors, folds and scroll stay. A dirty one keeps its text and gets a
  `diskChanges` entry in the store, which `DiskChangeBar` shows with Compare, Merge both, Take theirs and Keep mine. The
  bar never takes the focus on its own, only after a ⌘S that has to ask first.
- Every write goes through `writeFileAt` with the version the text started from (`workspace/text.rs`), so nothing on disk
  is replaced that the editor has not shown. A diff buffer follows the same rules and carries a `revision`; every view of
  it rebuilds when it moves.
- The find bar is ours (`find.tsx`, `find-state.ts`, `components/find-bar.tsx`). Its state is a `StateField`, so it
  stays with the file and group. Matches and replacements come from the Rust engine the Search tab uses, so both
  always agree; until an answer is there, the last marks move with the text. A selection the bar makes carries
  `byFind`, so it does not count as the user's own.
- Text changed from outside the views (replace in files, a rename) goes through `unsavedTexts` and `editUnsavedText`
  in `buffers.ts`: an unsaved file changes in the editor and stays unsaved.
- Symbols of a file come from its language server, else its Lezer tree, else Rust (`features/symbols/watch.ts`). They
  are kept only for files an editor shows and move along with edits. The outline, the breadcrumbs, sticky scroll and Go to
  symbol all read `useSymbols`; what is drawn from it changes with every key.
- `features/navigation` holds the ways between places: Go to file's queries, back and forward, references, Peek, the
  breadcrumbs and sticky scroll. A peek is an editor group the store does not list.
- `features/git-editor` holds Git in the editor. All line maths runs on the text on screen, 150 ms after the last key; Rust
  gets the whole new text of the index and refuses when the index moved. `staging.ts` reads what is staged, staging and
  unstaging from one alignment of the last commit, the index and the screen.
- `features/git/undo.ts` holds the undos of everything discarded in a window.
- An unused language server runs on for a while (`RELEASE_MS`), so looking through files does not restart it.
- Language features (specs `desktop/0034`, `desktop/0057`) live in `features/language-server/`: a generic
  `@codemirror/lsp-client` client with one shared workspace per project and server (not `LSPPlugin`, whose workspace
  is per view while our views swap states). A file gets the servers its installed language plugin includes
  (`SERVERS` in its constants, narrowed by `languages`, so HTML and CSS files get different servers of one plugin).
  Settings a server needs come from Rust with its start and answer `workspace/configuration`. Hover, diagnostics,
  definition, completions and signature help (spec `desktop/0065`) are our own extensions; buffers report open, edit,
  save and close there. The tab stops of server snippets,
  Emmet and own snippets are in `features/snippets/session.ts`.
- The way of a language server's change: `language-server/apply.ts`, `edits_prepare` in Rust, the Search tab's preview
  (`search/changes.ts`), `edits_apply` with its undo. The timer behind marks, hints, colors and the light bulb is in
  `language-server/asker.ts`; the question about imports is in `files/import-moves.ts`.
- Many files in one editor live in `features/excerpts/`. `excerpts.ts` (positions, moved through change sets) and
  `undo.ts` know no view. `views.ts` ties them to the buffers: a tab of the kind `excerpts` lists its files, and
  `buffers.ts` holds each open in the hidden group `excerptsGroup(tabId)`. `documentsIn` and `openDocuments` in
  `editor/tabs.ts` give the files behind tabs. `state.ts` keeps edits inside the excerpts, and `syntax.ts` reads each
  file with its own grammar. The lists that open this way are in `sources.ts`.
