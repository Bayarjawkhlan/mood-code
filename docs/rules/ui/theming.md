# Theming

- The app has exactly ten themes, dark and light: Theme (the default, never removed), Theme Darker, GitHub Dark
  Default, GitHub Dark Dimmed, GitHub Dark High Contrast, GitHub Light Default, GitHub Light High Contrast, Dark Modern,
  Light Modern and Monokai. There is no theme import. Why: [ADR 0011](../../adr/0011-github-and-vscode-themes.md).
- Settings → Appearance → Theme picks one (`theme` setting). Ids, labels and each theme's `scheme` (`dark` or `light`)
  are in `THEMES` in `features/settings/constants.ts`; the picker groups the cards by scheme. A saved id that is not in
  the list falls back to `theme` (`lib/persist.ts`).
- The settings store sets `data-theme` on `<html>` and toggles its `dark` class from the scheme. Every colour is a CSS
  variable, so the UI, CodeMirror and chat code recolour without any React work.
- All colours are CSS variables in `src/styles/themes.css`, generated, as hex values. `:root` (with
  `[data-theme="theme"]`) holds Theme; every other theme has its own `[data-theme]` block. Every block has
  `color-scheme` and every token:
  - shadcn tokens (`--background`, `--primary`, `--sidebar`, …) plus `--input-background` for inset fields and
    `--titlebar` for the top bar;
  - `--code-*` for syntax and editor chrome (comment, keyword, string, number, function, support, type, variable,
    attribute, operator, punctuation, cursor, selection, line highlight, line numbers);
  - `--git-*` for file status (Tailwind `text-git-modified` and friends) and `--ansi-*` for terminal colours.
- `themes.css` is never edited by hand. `pnpm themes` runs `scripts/themes/generate.ts`. It reads the vendored theme
  files in `scripts/themes/source/` (`theme/`, `primer/`, `vscode/`, each MIT with its licence alongside). It follows
  VS Code's `include` chain, parses JSONC, and maps each token to a workbench colour or a `tokenColors` scope. Scopes
  match the way VS Code matches them (`constant` covers `constant.numeric`). A key the theme leaves out takes VS Code's
  own default for that scheme (`DEFAULTS` in the generator). Commit the regenerated file.
- Per-theme mapping overrides live in `VARIANTS` in the generator: Theme and Theme Darker keep their grey secondary
  button, comment-coloured muted text and syntax-coloured git status. Monokai uses its inactive selection for
  `--accent`, because its active one is too light for coloured text.
- Contrast: muted text, sidebar text and git status colours must keep WCAG AA 4.5:1 on their surfaces, and the focus
  ring 3:1. Where a theme's own value fails, the generator lifts it toward white on a dark theme or black on a light
  one, just far enough to pass, and prints each lift. Theme and Theme Darker use the fixed lifts from ADR 0008
  instead (muted and sidebar text `#959ba7`, ignored `#9298a3`, deleted `#f47285`, ring `#6b9cff`). The generator
  stops with an error if a lift cannot pass.
- The saved theme is applied before first paint: `src-tauri/src/window.rs` creates the main window with an
  initialization script that sets `data-theme` and the `dark` class, and a matching window background. A test keeps
  its backgrounds and schemes equal to `themes.css`. `index.html` ships `class="dark"` for the default theme.
- Light themes are real: never hard-code a colour or opacity that only works on a dark background. Use the semantic
  tokens, a `dark:` variant, or `light-dark()` (it follows each block's `color-scheme`).
- The CodeMirror themes (`features/editor/utils.ts`, `features/composer/utils.ts`) and the shiki theme for chat code
  (`lib/highlighter.tsx`) use `var(--code-*)`, so they follow the theme on their own. CodeMirror's light and dark base
  styles follow through `colorScheme()` in `features/editor/utils.ts`; every editor view includes it. xterm cannot
  take CSS variables: `features/terminal/utils.ts` reads the computed values when a terminal opens and again for every
  open terminal when the theme changes. The toaster takes the scheme in `main.tsx`. Nothing else reads colours from
  JS.
- A preview of another theme (the theme cards) sets `data-theme` on its own element; the variables cascade from there.
- Changing a colour: change the mapping, a `DEFAULTS` entry or a variant override in `generate.ts`, then
  `pnpm themes`. Adding a token: add it to `TOKENS` there (every theme gets it), run `pnpm themes`; for a syntax
  colour, also map it in the CodeMirror `HighlightStyle` and the shiki `tokenColors`. Adding or removing a theme also
  changes `THEMES` in `constants.ts` and in `window.rs`, and needs an ADR.
- UI text is 13px: `text-sm` is remapped to 0.8125rem in `@theme`, and `body` uses it.
