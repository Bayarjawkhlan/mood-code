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

### Notifications while the app is closed

`expo-notifications` adds the push entitlement to an iOS build by itself, even when `app.config.ts` leaves it out. So the
config lists it with `enableRemoteNotifications` on only when `EAS_PROJECT_ID` is set.

The desktop sends them through Expo's push service ([ADR 0032](../../../../docs/adr/0032-a-notification-names-nothing.md)). They work
only after these steps, which need the four above.

1. Apple, with the paid account: run `eas credentials`, pick iOS and the profile, and let it set up a push notifications
   key. EAS makes the key in the Apple account and keeps it. Expo Go and builds from before this step get no notifications.
2. Google: make a Firebase project, add an Android app with the package `app.moodcode.mobile`, and download its
   `google-services.json`. It goes into the build through `android.googleServicesFile` in `app.config.ts`; it is not a
   secret, but give it to EAS as a file variable rather than committing it.
3. Google: in Firebase, under Project settings, Service accounts, generate a private key. Upload that JSON file with
   `eas credentials`, Android, Google Service Account, for push notifications (FCM V1). It is a secret: never commit it.
4. Leave "Enhanced security for push notifications" off in the project's settings on expo.dev. It asks every sender for an
   access token, and the desktop has none.
5. Make a new build of each profile with `eas build`, install it on a phone, and turn notifications on in the app.
