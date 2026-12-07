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
- Colours come from the `--code-*` variables in `themes.css` (see [theming.md](theming.md)); the editor has no theme
  of its own.
- The editor panel is not rendered while no tab is open (`useLayout().editorOpen === 'auto'`). Opening a file or
  closing the last tab resets it to `'auto'`; the top-bar toggle and `⌥⌘B` set `'shown'` or `'hidden'`. Its width in
  pixels lives in `useLayout().editorWidth`.
- Saving writes through `ipc.writeFile` (atomic in Rust), formatting first when format on save is on.
- Every shortcut is a command in the registry (`features/shortcuts`), never a CodeMirror or window key binding.
  A feature registers its commands with `registerCommands`; `<ShortcutHandler />` dispatches them from one
  capture-phase listener, and Settings → Keybindings rebinds them. Every command has a `when`
  (`always | terminal | editor | composer | session`); editor keys (`⌘S`, `⇧⌥F`, `⌘W`, `⌘F`) use `when: 'editor'`,
  which matches focus inside `[data-shortcut-context="editor"]`. A key bound in two contexts acts by focus: `⌘W`
  kills the terminal in the terminal and closes the tab in the editor. The macOS menu (`features/menu-bar`) replays
  its keys into the web view, so `⌘W` never closes the window. The defaults are spec
  `docs/specs/ui/0003-final-keybindings.md`.
- Closing a dirty tab asks Save, Don't save or Cancel in an in-app dialog. `window.confirm`, `alert` and `prompt`
  return at once in WKWebView, so the app never uses them.
- When a file changes on disk (`fs-changed` event) and its buffer is clean, it reloads; a dirty buffer is left alone.
- Planned, in order: LSP diagnostics and hover through a Rust language-server host, format on save with the project's
  formatter. See `docs/PRD.md`.
