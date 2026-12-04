# Theming

- The app has one fixed dark theme, from the owner's Cursor theme (One Dark style). There are no other themes, no
  light mode and no theme setting. Why: [ADR 0008](../../adr/0008-single-fixed-theme.md).
- All colours are CSS variables on `:root` in `src/styles/globals.css`, as hex values:
  - shadcn tokens (`--background`, `--primary`, `--sidebar`, …) plus `--input-background` for inset fields;
  - `--code-*` for syntax and editor chrome (comment, keyword, string, number, function, support, type, variable,
    attribute, operator, punctuation, cursor, selection, line highlight, line numbers);
  - `--git-*` for file status (Tailwind `text-git-modified` and friends) and `--ansi-*` for terminal colours.
- `<html>` has the `dark` class statically in `index.html`, so the vendored shadcn `dark:` variants always apply. Do
  not toggle it.
- Components never use raw colours for surfaces or text; use the semantic tokens. The CodeMirror theme
  (`features/editor/utils.ts`) and the shiki theme for chat code (`lib/highlighter.tsx`) read the same `--code-*`
  variables, so a syntax colour changes in one place.
- Changing a colour: edit its variable in `globals.css`. Adding a syntax colour: add a `--code-*` variable, then map it
  in both the CodeMirror `HighlightStyle` and the shiki `tokenColors`.
- UI text is 13px: `text-sm` is remapped to 0.8125rem in `@theme`, and `body` uses it.
