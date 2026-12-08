# Native builds and release

## Local builds

From the repo root:

```sh
pnpm native:ios       # build, install and open on the iOS simulator (needs Xcode)
pnpm native:android   # the same on an Android emulator (needs Android Studio)
pnpm dev:native       # afterwards: serve the JavaScript to the development build
```

`ios/` and `android/` are generated and gitignored. A change to `app.config.ts`, a config plugin or a native package
needs a new build; a Metro reload is not enough.

## No Apple developer account yet

As of 2026-12-08 there is none, so iOS work uses the simulator until there is one. A build on a real iPhone would
expire after 7 days, TestFlight and the App Store are closed, and the `production` profile waits for the account.

## EAS profiles

In `eas.json`. App versions are managed by EAS (`appVersionSource: remote`).

| Profile                 | Build                           | Distribution | Channel      |
| ----------------------- | ------------------------------- | ------------ | ------------ |
| `development`           | Development client              | Internal     | none         |
| `development-simulator` | Development client, iOS simulator | Internal   | none         |
| `preview`               | Release                         | Internal     | `preview`    |
| `production`            | Release, auto-incremented       | Store        | `production` |

The channels have no effect yet: `expo-updates` is not installed.

EAS builds are run by hand (or later on release tags), never on pull requests.

## The owner's one-time steps

An agent does not do these. Run them from `apps/native` with the EAS CLI (`pnpm dlx eas-cli@latest <command>`).

1. `eas login`.
2. `eas init`, which creates the project and its id. `app.config.ts` reads the id from the `EAS_PROJECT_ID`
   environment variable into `extra.eas.projectId`, so set that variable where you run `eas` commands.
3. Give the Apple and Google credentials on the first `eas build`.
4. Buy a paid Apple developer account for TestFlight and for device builds that last longer than 7 days.
