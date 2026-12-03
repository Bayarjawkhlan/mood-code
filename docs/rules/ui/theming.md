# Theming

- All colours are CSS variables on `:root` in `src/styles/globals.css`, named as in shadcn (`--background`,
  `--primary`, `--sidebar`, …) plus `--code-*` for syntax colours.
- Every token is computed from three variables: `--theme-hue`, `--theme-tint` (how much the greys lean towards the
  hue) and `--theme-accent` (chroma of `--primary`). A theme is one line that sets those three:
  `[data-theme="blue"] { --theme-hue: 255; --theme-tint: 0.014; --theme-accent: 0.17; }`.
- Light is `:root`, dark is `.dark`. `features/settings/utils.ts` sets `data-theme` and the `dark` class on
  `<html>`; `mode: 'system'` follows `prefers-color-scheme`.
- Adding a theme: add its line in `globals.css` and its entry in `THEMES` in `features/settings/constants.ts`. Nothing
  else changes.
- Components never use raw colours for surfaces or text. The CodeMirror theme reads the same variables, so the editor
  follows the app theme with no extra code.
