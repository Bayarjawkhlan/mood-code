# Editor

The editor aims for Zed's feel: fast, minimal chrome, keyboard first.

- CodeMirror 6, one `EditorView` for the panel and one `EditorState` per open tab. Switching tabs swaps the state
  (`view.setState`), which keeps undo history, selection and scroll per file.
- Buffers live in a module-level map in `features/editor/utils.ts`, not in React or Zustand. The editor store holds
  only tabs, the active path and dirty flags.
- Settings that change at runtime (font size, word wrap, language) go through a `Compartment` and are applied with
  `reconfigure`, never by rebuilding the state.
- Languages load on demand from `@codemirror/language-data`: each grammar is its own chunk, fetched the first time a
  file of that type opens. Do not import a language package statically.
- Colours come from the `--code-*` variables in `globals.css` (see [theming.md](theming.md)); the editor has no theme
  of its own.
- The editor panel is not rendered while no tab is open (`useLayout().editorOpen === 'auto'`). Opening a file or
  closing the last tab resets it to `'auto'`; the top-bar toggle and `⌥⌘B` set `'shown'` or `'hidden'`. Its width in
  pixels lives in `useLayout().editorWidth`.
- Saving writes through `ipc.writeFile` (atomic in Rust), formatting first when format on save is on.
- Every shortcut is a command in the registry (`features/shortcuts`), never a CodeMirror or window key binding.
  A feature registers its commands with `registerCommands`; `<ShortcutHandler />` dispatches them from one
  capture-phase listener, and Settings → Keybindings rebinds them. Editor keys (`⌘S`, `⌘W`, `⇧⌥F`) use
  `when: 'editor'`, which matches focus inside `[data-shortcut-context="editor"]`.
- When a file changes on disk (`fs-changed` event) and its buffer is clean, it reloads; a dirty buffer is left alone.
- Planned, in order: LSP diagnostics and hover through a Rust language-server host, format on save with the project's
  formatter. See `docs/PRD.md`.
