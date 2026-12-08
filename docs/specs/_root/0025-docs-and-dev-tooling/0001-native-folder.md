# 0001. The phone app moves to `apps/native`, routes into `src/app/`

Part of [0025](index.md). Decision: [ADR 0017](../../../adr/0017-native-folder-and-per-app-docs.md).

## Acceptance criteria

- **AC-1 Rename**: `apps/mobile` becomes `apps/native` (a `git mv`, so history follows). The package is
  `@mood-code/native`; the root script `dev:mobile` becomes `dev:native`. `pnpm-lock.yaml` is regenerated with
  `pnpm install`, not edited by hand.
- **AC-2 Unchanged identity**: the bundle id and Android package `app.moodcode.mobile`, the scheme `moodcode`, the
  display name, the website's `/mobile` page and the desktop's `src-tauri/src/remote/` module keep their names.
- **AC-3 Routes**: every file in `apps/mobile/app/` moves to `apps/native/src/app/` with the same relative path.
  Expo Router finds `src/app` without config; if typed routes or `+native-intent.tsx` need a path setting, set it in
  the app config.
- **AC-4 Other folders stay**: `src/connection/`, `src/stores/`, `src/theme/`, `src/dev/`, `src/features/`,
  `src/components/` and `src/lib/` keep their place. The stores are app-wide state written by the connection, the
  same exception norway-salmon makes for its session store.
- **AC-5 References**: every mention of `apps/mobile`, `@mood-code/mobile` or `dev:mobile` is updated: root
  `package.json`, ADR 0013 (a note pointing to ADR 0017, the body left as history), ADR 0015, spec 0023's paths, the
  comment in `apps/desktop/src-tauri/src/remote/pairing.rs`, `apps/native/.gitignore` paths and
  `apps/native/scripts/xterm-assets.mts` output paths. A final `grep -rn "apps/mobile\|@mood-code/mobile\|dev:mobile"`
  outside `node_modules` and `.git` returns only history (old ADR bodies, old review files).
- **AC-6 Still runs**: `pnpm check-types` and `pnpm build` pass, and `pnpm dev:native` starts Metro and loads the
  welcome screen.

## Build plan

1. `git mv apps/mobile apps/native`, rename the package and script, `pnpm install`. **AC-1**
2. `git mv apps/native/app apps/native/src/app`; fix relative imports that crossed the old boundary (imports through
   `@/` need no change). **AC-3**, **AC-4**
3. Update every reference listed in AC-5 and grep. **AC-5**, **AC-2**
4. Run the checks and start Metro. **AC-6**
