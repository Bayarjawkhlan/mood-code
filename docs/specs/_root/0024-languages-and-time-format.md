# 0024. Languages (English, German) and time format

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Every string the desktop app shows can be translated. The app ships in English and German, picked in Settings →
Appearance → Language (System, English, Deutsch). A Time format setting (System, 12-hour, 24-hour) controls every
clock time the app prints. Translation uses Lingui: messages written in English in the code, extracted into PO
catalogs, compiled at build time.

## Context

Tasks 12 and 13 of the owner's overnight list of 2026-12-07: "add i18n with English and German" and "a time format
setting". Session was renamed Thread first (ADR 0014) so the catalogs start with the final words.

## Acceptance criteria

- **AC-1 Lingui**: `@lingui/core`, `@lingui/react`, the Vite plugin and the macro (SWC or Babel, whichever the
  desktop's Vite React plugin supports), `lingui.config.ts` in `apps/desktop`, catalogs in
  `apps/desktop/src/locales/{en,de}/messages.po`. `pnpm --filter @mood-code/desktop i18n:extract` updates them;
  catalogs compile through the Vite plugin, so nothing generated is committed except the PO files.
- **AC-2 Coverage**: every user-visible string in `apps/desktop/src` goes through Lingui: components (`<Trans>`,
  `useLingui().t`), constants used as labels (`msg` descriptors resolved at render), toasts, confirms, aria-labels,
  placeholders, tooltips, empty states, settings search keywords (both languages match), command palette names and
  the shortcut registry, which also feeds the native menu bar. Plurals use ICU plural syntax. Strings from Rust that
  reach the UI as errors stay English (logged and shown as-is), except menu labels, which the frontend sends.
  A check (`i18n:extract` with `--clean` in CI or a script) fails when the catalog is stale or a German entry is
  empty.
- **AC-3 German**: a complete, natural German catalog (du form, as in German developer tools; product terms Thread,
  Projekt, Sub-Thread, Fork; keys and code untouched). Layouts that break with longer German text are fixed (truncate
  with a title, or wrap).
- **AC-4 Language setting**: Settings → Appearance → **Language**: System (follows the OS language through the
  webview's `navigator.languages`, English when not German), English, Deutsch. Switching applies at once without a
  reload, including the native menu bar. Saved as `language` in settings (`persist.ts` parsing with a default).
- **AC-5 Time format**: Settings → Appearance → **Time format**: System, 12-hour (`3:05 PM`), 24-hour (`15:05`).
  One helper in `lib/` formats times and dates from the setting and the active language (`Intl.DateTimeFormat` with
  `hourCycle`, or date-fns with its `de` locale); every place that prints a time or date uses it (thread times,
  snooze options and menus, usage resets, schedules, limit notices, file and git times, About). Relative times
  ("3 min ago") are translated too.
- **AC-6 Mobile and web**: out of scope; their strings stay English for now.

## Out of scope

- Right-to-left languages, more languages, translating agent output or Rust error text.
