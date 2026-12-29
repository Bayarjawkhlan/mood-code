# Native structure

## Folders

| Folder                    | Holds                                                                            |
| ------------------------- | -------------------------------------------------------------------------------- |
| `src/app/`                | Expo Router routes: the screens and `_layout.tsx`                                |
| `src/features/<feature>/` | UI and helpers one feature owns (`automations`, `bots`, `chat`, `drawer`, `files`, `git`, `inbox`, `issues`, `jobs`, `looks`, `notes`, `pairing`, `previews`, `projects`, `pull-requests`, `push`, `schedules`, `search`, `security`, `sessions`, `settings`, `simulators`, `terminal`, `threads`, `usage`, `worktrees`) |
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
- A page reached from the drawer goes in `src/app/(main)/` and gets a `Drawer.Screen` entry in its `_layout.tsx`.
- Every other screen has a `Stack.Screen` entry in `src/app/_layout.tsx` with its presentation and header options.
  [Which is which](../knowledge/architecture.md#the-drawer-and-what-is-pushed-over-it).
- A new row on a settings screen adds its label to `src/features/settings/search.ts`, or the search misses it. A setting
  of the computer goes in `server-rows.ts` beside it, and search finds it there.

## Native code

`ios/` and `android/` are generated. Never edit them: change `app.config.ts` or add a config plugin, then rebuild
([release](../knowledge/release.md)).
