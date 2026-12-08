# Native

Rules for `apps/native` (`@mood-code/native`), the **phone app** ([GLOSSARY.md](../../GLOSSARY.md)): an Expo app for
iPhone and Android. Repo-wide rules are in the root [AGENTS.md](../../AGENTS.md). Paths in this app's docs are relative
to `apps/native/`.

## Always apply

- Add packages with `pnpm exec expo install <pkg>` from `apps/native`: this app takes Expo's versions.
- Development builds only, no Expo Go. `ios/` and `android/` are generated; native changes go in `app.config.ts` or a
  config plugin and need a rebuild.
- Every user-visible string goes through Lingui ([translations](docs/rules/i18n.md)).

## Read when the task touches

| Doc                                              | When                                                                  |
| ------------------------------------------------ | --------------------------------------------------------------------- |
| [Structure](docs/rules/structure.md)             | Where a file goes, what may import what, adding a screen              |
| [Conventions](docs/rules/conventions.md)         | Naming, function style, component order, errors, platform checks      |
| [Styling](docs/rules/styling.md)                 | Any UI: colours, fonts, icons, native controls, safe areas, keyboard  |
| [Translations](docs/rules/i18n.md)               | Any user-visible string, plurals, the German catalog, the language    |
| [Animation](docs/rules/animation.md)             | Motion, gestures, haptics, things that appear or disappear            |
| [Architecture](docs/knowledge/architecture.md)   | Stack, routes, stores, the mock desktop, development builds           |
| [Connection](docs/knowledge/connection.md)       | Pairing, the socket, the session, sync, secure storage, reconnect     |
| [Release](docs/knowledge/release.md)             | Local builds, EAS profiles, the owner's setup steps                   |
