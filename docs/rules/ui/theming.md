# Theming

- The app has four dark themes, the four variants of the owner's Cursor theme: Theme (the default), Theme Flat, Theme
  Mix and Theme Darker. There is no light mode and no theme import. Why: [ADR 0010](../../adr/0010-theme-variants.md).
- Settings → Appearance → Theme picks one (`theme` setting, ids in `THEMES` in `features/settings/constants.ts`). The
  settings store sets `data-theme` on `<html>`; every colour is a CSS variable, so the UI, CodeMirror and chat code
  recolour without any React work.
- All colours are CSS variables in `src/styles/themes.css`, generated, as hex values. `:root` (with
  `[data-theme="theme"]`) holds Theme; `[data-theme="theme-flat"]`, `"theme-mix"` and `"theme-darker"` hold the
  others. Every block has every token:
  - shadcn tokens (`--background`, `--primary`, `--sidebar`, …) plus `--input-background` for inset fields and
    `--titlebar` for the top bar (Theme Mix's darker title bar);
  - `--code-*` for syntax and editor chrome (comment, keyword, string, number, function, support, type, variable,
    attribute, operator, punctuation, cursor, selection, line highlight, line numbers);
  - `--git-*` for file status (Tailwind `text-git-modified` and friends) and `--ansi-*` for terminal colours.
- `themes.css` is never edited by hand. `pnpm themes` runs `scripts/themes/generate.ts`, which reads the vendored
  theme files in `scripts/themes/source/` (MIT, licence alongside) and maps each token to a workbench colour or a
  `tokenColors` scope. Commit the regenerated file.
- Contrast: text that falls under WCAG AA 4.5:1 on its surfaces is lifted by the generator, per variant, only where
  that variant's own value fails: muted text `#959ba7`, sidebar text `#959ba7`, ignored files `#9298a3`, deleted files
  `#f47285`; the focus ring is `#6b9cff` (3:1). The generator stops with an error if a lift itself fails.
- The saved theme is applied before first paint: `src-tauri/src/window.rs` creates the main window with an
  initialization script that sets `data-theme` and a matching window background (a test keeps its colours equal to
  `themes.css`).
- `<html>` has the `dark` class statically in `index.html`, so the vendored shadcn `dark:` variants always apply. Do
  not toggle it.
- Components never use raw colours for surfaces or text; use the semantic tokens. The CodeMirror theme
  (`features/editor/utils.ts`) and the shiki theme for chat code (`lib/highlighter.tsx`) use `var(--code-*)`, so they
  follow the theme on their own. xterm cannot take CSS variables: `features/terminal/utils.ts` reads the computed
  values when a terminal opens and again for every open terminal when the theme changes. Nothing else reads colours
  from JS.
- A preview of another variant (the theme cards) sets `data-theme` on its own element; the variables cascade from
  there.
- Changing a colour: change the mapping or the lift in `generate.ts`, then `pnpm themes`. Adding a token: add it to
  `TOKENS` there (every variant gets it), run `pnpm themes`; for a syntax colour, also map it in the CodeMirror
  `HighlightStyle` and the shiki `tokenColors`.
- UI text is 13px: `text-sm` is remapped to 0.8125rem in `@theme`, and `body` uses it.
