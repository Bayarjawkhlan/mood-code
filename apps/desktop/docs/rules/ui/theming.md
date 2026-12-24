# Theming

- Nineteen built-in themes, dark and light: Mood (id `theme`, the default, never removed), Mood Darker, Mood Light,
  five GitHub themes, Dark Modern, Light Modern, Monokai, and T3 Code's Ocean, Grove, Iris and Ember as Dark and Light
  each. Users add their own (below). Why: [ADR 0012](../../../../../docs/adr/0012-open-theme-list-and-user-themes.md),
  [ADR 0022](../../../../../docs/adr/0022-mood-themes-and-identity-tokens.md), specs `desktop/0016` and `desktop/0077`.
- Settings → Appearance → Theme picks one (`theme` setting, a string). Built-in ids, labels and each theme's `scheme`
  (`dark` or `light`) are in `THEMES` in `features/settings/constants.ts`; the picker (`features/themes`) groups the
  cards into Dark, Light and Custom. A saved id that is neither built in nor a user theme falls back to `theme`
  (`lib/persist.ts`).
- Light or dark (`features/themes/scheme.ts`): `themeFollowsSystem` changes `theme` with the computer, and `themeOther`
  is the last theme used in the other scheme. `theme` stays the one shown, so nothing else needs to know. A user theme
  or one without the other side falls back to Mood or Mood Light. Only the main window follows, before it
  opens the IDE windows, and it corrects a theme that arrives in an older copy from one of them. Rust paints the saved theme first, so a scheme that
  changed while the app was closed shows a moment later.
- The settings store sets `data-theme` on `<html>` and toggles its `dark` class from the scheme (`themeScheme`, which
  also knows user themes). Every colour is a CSS variable, so the UI, CodeMirror and chat code recolour without any
  React work.
- All colours are CSS variables in `src/styles/themes.css`, generated, as hex values. `:root` (with
  `[data-theme="theme"]`) holds Mood; every other theme has its own `[data-theme]` block. Every block has
  `color-scheme` and every token:
  - shadcn tokens (`--background`, `--primary`, `--sidebar`, …) plus `--input-background` for inset fields and
    `--titlebar` for the title bar in theme previews;
  - `--code-*` for syntax and editor chrome (comment, keyword, string, number, function, support, type, variable,
    attribute, operator, punctuation, cursor, selection, line highlight, line numbers, and error, warning and info
    for diagnostics);
  - `--git-*` for file status (Tailwind `text-git-modified` and friends) and `--ansi-*` for terminal colours.
- Identity roles (`--rail`, `--panel`, `--raise`, `--line`, `--line2`, `--fg2`, `--signal`, `--ok`, `--warn`, `--bad`;
  Tailwind `bg-rail`, `border-line`, `text-fg2`, `text-signal`, …) are aliases in `globals.css` on `:root` and every
  `[data-theme]`, derived from the tokens above. New UI uses them. Never add them to `themes.css` or `TOKENS`: `:root`
  would then give every stored user theme Mood's values.
- `--diff-added` and `--diff-deleted` (`globals.css`, Tailwind `text-diff-added`) colour diff tabs, `+N −N` counts
  and chat diff lines. They point at `--git-added` / `--git-deleted`, or at the fixed blue and orange pair when
  Settings → Diffs → Diff colors sets `data-diff-colors="blueOrange"` on `<html>`.
- `themes.css` is never edited by hand. `pnpm themes` runs `scripts/themes/generate.ts`. It reads the theme files in
  `scripts/themes/source/`: the Mood themes in `mood/` (the owner's own; they `include` vendored files for syntax
  colours) and the vendored `theme/`, `primer/`, `vscode/`, `t3code/` (each MIT with its licence alongside).
  It also writes the same values to `packages/themes/themes.json`, which the phone app builds its palettes from;
  commit both. A new built-in theme also gets a place in `THEME_FAMILIES` in `packages/themes/index.ts`.
- The mapping lives in `src/lib/theme-map.ts`, shared by the generator (Node with type stripping: relative imports
  only, no enums or path aliases) and the app's theme import. It parses JSONC, follows VS Code's `include` chain, and
  maps each token (`TOKENS`) to a workbench colour or a `tokenColors` scope. Scopes match the way VS Code matches them
  (`constant` covers `constant.numeric`). A key the theme leaves out takes VS Code's own default for that scheme
  (`DEFAULTS`). T3 Code palettes go through `t3PaletteTheme()` (its roles as VS Code keys) with Dark Modern or Light
  Modern code colours. Never copy this logic elsewhere. Commit the regenerated file.
- Per-theme mapping overrides live in `VARIANTS` in the generator. Monokai uses its inactive selection for
  `--accent`, because its active one is too light for coloured text.
- Selection: `--code-selection` is opaque (flattened over the editor) and lifted to 1.8:1 against `--background`;
  the generator fails if `--foreground` drops under 3:1 on it. The editor highlights the active line only while the
  selection is empty, because CodeMirror paints line backgrounds over its selection layer.
- Contrast: muted text, sidebar text and git status colours must keep WCAG AA 4.5:1 on their surfaces, and the focus
  ring 3:1. Where a theme's own value fails, the generator lifts it toward white on a dark theme or black on a light
  one, just far enough to pass, and prints each lift. The Mood sources are tuned to pass without lifts; keep it that
  way when changing them. The generator stops with an error if a lift cannot pass.
- The saved theme is applied before first paint: `src-tauri/src/app/window.rs` creates the main window with an
  initialization script that sets `data-theme` and the `dark` class, and a matching window background. A test keeps
  its backgrounds and schemes equal to `themes.css`. For a user theme it also injects the theme's block into
  `<style id="user-themes">`, after checking every name and value. `index.html` ships `class="dark"` for the default
  theme.
- User themes (`features/themes`) are `settings.userThemes`: `{ id: 'user-…', label, scheme, tokens, origin,
  collection }`, finished token values, never a source. The settings store writes them all into
  `<style id="user-themes">` with `themeBlock()`, the same format as `themes.css`. Create theme edits every token with
  a live preview (`<style id="theme-draft">`, `data-theme="theme-draft"`); Add theme searches Open VSX, installs a
  VSIX, or reads a file, pasted JSON or an https link. Rust (`appearance/themes.rs`) does every request and the checksum and
  returns the package's text files; `themesFromPackage` / `themesFromText` map them with `theme-map.ts`. Values that
  are not hex colours are dropped before they reach CSS.
- Light themes are real: never hard-code a colour or opacity that only works on a dark background. Use the semantic
  tokens, a `dark:` variant, or `light-dark()` (it follows each block's `color-scheme`).
- The CodeMirror themes (`features/editor/utils.ts`, `features/composer/utils.ts`) and the shiki theme for chat code
  (`lib/highlighter.tsx`) use `var(--code-*)`, so they follow the theme on their own. CodeMirror's light and dark base
  styles follow through `colorScheme()` in `features/editor/utils.ts`; every editor view includes it. xterm cannot
  take CSS variables: `features/terminal/utils.ts` reads the computed values when a terminal opens and again for every
  open terminal when the theme changes. The memory graph's canvas (`features/memory/graph-canvas.ts`) reads them
  the same way, and lifts folder colours to 4.5:1 on the background. The toaster takes the scheme in `main.tsx`. Nothing
  else reads colours from JS.
- A preview of another theme (the theme cards) sets `data-theme` on its own element; the variables cascade from there.
- Changing a colour: change the mapping or a `DEFAULTS` entry in `theme-map.ts`, or a variant override in
  `generate.ts`, then `pnpm themes`. Adding a token: add it to `TOKENS` in `theme-map.ts` (every theme gets it; stored
  user themes fall back to Theme's value until edited), run `pnpm themes`; for a syntax colour, also map it in the
  CodeMirror `HighlightStyle` and the shiki `tokenColors`. Adding or removing a built-in theme also changes `THEMES`
  in `constants.ts` and in `app/window.rs`, and needs an ADR.
- UI text is 13px: `text-sm` is remapped to 0.8125rem in `@theme`, and `body` uses it. Section labels use the
  `label` utility (uppercase mono 10.5px, 0.08em tracking, muted).
- Shape: every `rounded-*` step is `--radius` (3px); only `rounded-full` stays round (avatars, dots). Hairlines are
  1px `border-line`. Shadows only on popovers, menus, dialogs and tooltips; no gradients, glass or backdrop blur.
  Primary buttons are ink (`bg-foreground text-background`); secondary and outline are outlined.
- Fonts: IBM Plex Sans and IBM Plex Mono are bundled (`src/styles/fonts.css`, from `@fontsource`, latin and
  latin-ext, sans 400/500/600 and mono 400/500) and are the defaults. `--ui-font-family` (Interface font) and
  `--code-font-family` (Code font) are set on `<html>` by the settings store; `--font-sans` and `--font-mono` point at them. The pickers list installed families from `fonts_list`
  (Rust, `fontdb`, cached per run). xterm reads `--code-font-family` when a terminal opens and again for every open
  terminal when the setting changes.
