# 0018. The phone app runs as a development build, not in Expo Go

- Date: 2026-12-08
- Status: Accepted

## Context

[Spec 0023](../specs/_root/0023-mobile-app/index.md) built the phone app to run in Expo Go, the store app that ships
a fixed set of native modules. That kept setup at zero, but it ties the app to Expo Go's SDK and modules: no config
plugins, no native module outside Expo Go's set, and nothing like the app users will install from a store.

## Decision

- The phone app runs as a development build: `expo-dev-client` installed, `app.json` replaced by `app.config.ts`, and
  builds made locally with `expo run:ios` and `expo run:android` (`pnpm native:ios`, `pnpm native:android`).
- `ios/` and `android/` are generated and gitignored. Native changes go through `app.config.ts` or a config plugin,
  then a rebuild; a Metro reload is not enough.
- EAS is set up with an `eas.json` holding `development`, `development-simulator`, `preview` and `production`
  profiles. The owner runs `eas init` once to link the Expo project. EAS builds run by hand or on release tags, never
  on pull requests.

## Why

- A development build is the app users will get, with the same native modules and config, so a problem shows up in
  development rather than after a store build.
- Config plugins and native modules become possible without a second migration later.
- Local builds cost nothing; the EAS free plan has a monthly build limit, so pull request checks use `expo export`
  and Expo's fingerprint check instead of real builds.

## Cost

- The first run needs Xcode or Android Studio and a native build of a few minutes; adding a native package means a
  rebuild.
- Running on a real iPhone needs an Apple developer team. Without a paid account, a device build expires after 7 days
  and TestFlight is not possible.
