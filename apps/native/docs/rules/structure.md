# Native structure

## Folders

| Folder                    | Holds                                                                            |
| ------------------------- | -------------------------------------------------------------------------------- |
| `src/app/`                | Expo Router routes: the screens and `_layout.tsx`                                |
| `src/features/<feature>/` | UI and helpers one feature owns (`chat`, `files`, `git`, `pairing`, `pull-requests`, `settings`, `terminal`, `threads`, `usage`) |
| `src/components/`         | UI shared across screens and features                                            |
| `src/connection/`         | The socket, session, sync and secure storage                                     |
| `src/stores/`             | Every Zustand store                                                              |
| `src/theme/`              | Palette, fonts, `useTheme`                                                       |
| `src/locales/`            | Lingui catalogs and `i18n.ts` ([translations](i18n.md))                          |
| `src/lib/`                | Small helpers and hooks that no feature owns                                     |
| `src/dev/`                | The mock desktop                                                                 |

## What may import what

| From          | May import                                                                      |
| ------------- | ------------------------------------------------------------------------------- |
| `app/`        | Anything                                                                        |
| `features/`   | `components`, `connection`, `stores`, `theme`, `lib`, `locales`, other features |
| `components/` | `components`, `theme`, `stores`, `lib`, `locales`; never `features` or `connection` |
| `connection/` | `stores`, `lib`, types from `locales`                                           |
| `stores/`     | Types from `connection`; never its functions                                    |
| `lib/`, `theme/` | Packages, their own folder and `locales`                                     |
| `locales/`    | Packages and its own folder                                                     |

`src/dev/flag.ts` is the only `dev/` file imported statically; the rest loads with `import()` behind the environment
check ([architecture](../knowledge/architecture.md#mock-desktop)).

## Routes

- The route file is the screen: it owns the screen's state, store reads and handlers, and may define small components
  used only there. No `<Feature>Screen` wrapper.
- `src/app/_layout.tsx` owns navigation: every screen has a `Stack.Screen` entry there with its presentation and header
  options. A new route adds its entry.

## Native code

`ios/` and `android/` are generated. Never edit them: change `app.config.ts` or add a config plugin, then rebuild
([release](../knowledge/release.md)).
