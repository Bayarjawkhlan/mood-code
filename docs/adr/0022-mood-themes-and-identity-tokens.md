# 0022. Mood themes and identity tokens

- Date: 2026-12-12
- Status: Accepted
- Amends: [0012](0012-open-theme-list-and-user-themes.md)

## Context

Spec [desktop/0077](../specs/desktop/0077-mood-identity-redesign.md) gives Mood Code a look of its own. Its rules sheet
names the colour roles every screen uses (rail, panel, raise, line, line2, fg2, signal, ok, warn, bad) and draws the
default theme in graphite and paper, with a light pair.

## Decision

- The default theme (id `theme`, kept so saved settings still match) is **Mood**: graphite `#1a1a18`, paper-white
  text `#ece9e2`, warm greys and signal blue `#62adf2`. `theme-darker` is **Mood Darker**. A new light theme, **Mood
  Light** (`mood-light`, paper `#ece9e2`), brings the built-in list to nineteen.
- Their sources are the owner's own files in `scripts/themes/source/mood/`. Mood and Mood Darker include the vendored
  Theme files for syntax and terminal colours; Mood Light includes Light Modern. The ADR 0008 fixed lifts are gone:
  the Mood values pass the generator's contrast checks as written.
- The identity roles are CSS aliases in `globals.css`, set on `:root` and every `[data-theme]` element, derived from
  the generated tokens (`--rail` from `--sidebar`, `--ok` from `--git-added`, and so on). They are not in `themes.css`
  or `TOKENS`, so user themes, theme previews and imported themes get them without being stored again.

## Why

Aliases keep one source of truth per colour: a theme author's sidebar is the rail, their git colours are the status
colours. Putting the roles in `themes.css` would put Mood's values on `:root`, where every stored user theme that lacks
them would inherit Mood's graphite instead of its own.

## Cost

- The roles cannot be set separately from the tokens they follow; a theme that wants a rail unlike its sidebar cannot
  say so yet.
- Users of the old default see a new palette on the next launch.
