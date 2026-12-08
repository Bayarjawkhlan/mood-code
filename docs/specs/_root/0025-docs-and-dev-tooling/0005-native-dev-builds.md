# 0005. The phone app as a development build, with EAS

Part of [0025](index.md). Decision: [ADR 0018](../../../adr/0018-native-development-builds.md). Updates
[spec 0023](../0023-mobile-app/index.md) AC-1, which says Expo Go.

## Acceptance criteria

- **AC-1 Dev client**: `expo-dev-client` is installed with `pnpm exec expo install` in `apps/native`. The app starts
  the dev client, not Expo Go.
- **AC-2 Config file**: `app.json` becomes `app.config.ts`, typed with `ExpoConfig`. Every current value carries over
  unchanged: name, slug, version, scheme, icons, `ios.bundleIdentifier`, `infoPlist`, `android.package`, the adaptive
  icon and the plugins. `expo-updates`, which knip found listed in `app.json` but not installed, is either installed
  or removed from the config.
- **AC-3 Local builds**: `pnpm native:ios` (`expo run:ios`) builds and opens the app in the iOS simulator, and
  `pnpm native:android` (`expo run:android`) does the same on an Android emulator. `pnpm dev:native` then serves the
  dev client.
- **AC-4 Generated folders**: `ios/` and `android/` stay gitignored. `apps/native/docs/rules/structure.md` (0002)
  says native changes go through `app.config.ts` or a config plugin, followed by a rebuild.
- **AC-5 EAS**: `apps/native/eas.json` has four profiles:

  | Profile | Build | Distribution | Channel |
  | --- | --- | --- | --- |
  | `development` | dev client | internal | none |
  | `development-simulator` | dev client, `ios.simulator: true` | internal | none |
  | `preview` | release | internal | `preview` |
  | `production` | release, `autoIncrement` | store | `production` |

  `cli.appVersionSource` is `remote`. No credentials or project id are committed. `app.config.ts` reads the EAS
  project id from `extra.eas.projectId` once the owner has run `eas init`.
- **AC-6 Owner steps**: these are listed in `apps/native/docs/knowledge/release.md` and are not done by an agent:
  - `eas login`;
  - `eas init`, which adds the project id;
  - Apple and Google credentials on the first `eas build`;
  - a paid Apple developer account for TestFlight and for device builds that last longer than 7 days. The owner has
    none as of 2026-12-08, so iOS work uses the simulator until then; the `production` profile waits for it.
- **AC-7 No EAS in pull request CI**: CI checks native work with `expo-doctor`, `expo export` and the fingerprint
  (0004). EAS builds run by hand, or from a later workflow on release tags.
- **AC-8 Spec 0023**: AC-1 of spec 0023 is updated to say development builds, with a link to ADR 0018.

## Build plan

1. Install `expo-dev-client`, convert to `app.config.ts`, and settle `expo-updates`. **AC-1**, **AC-2**
2. Add the `native:ios` and `native:android` scripts and build once on the simulator. **AC-3**, **AC-4**
3. Add `eas.json`; write the owner steps in `release.md`. **AC-5**, **AC-6**
4. Update spec 0023. **AC-8**
