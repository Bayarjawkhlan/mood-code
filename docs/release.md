# Releasing Mood Code

A release is a version tag pushed to GitHub. The **Release** workflow (`.github/workflows/release.yml`) builds macOS
(Apple Silicon and Intel), Windows x64 and Linux x64 bundles and attaches them, their updater signatures and
`latest.json` to a **draft** GitHub release. Nothing reaches users until you publish the draft. Spec:
[0022](specs/_root/0022-about-updates-release.md).

## One-time setup

### 1. Generate the updater key

The updater only installs bundles signed with your private key.

```sh
pnpm tauri signer generate -w ~/.tauri/mood-code.key
```

It asks for a password and writes `~/.tauri/mood-code.key` (private) and `~/.tauri/mood-code.key.pub` (public). Keep
the private key and its password in your password manager. If you lose them, installed copies can never update again;
you would have to ship a new public key in a build that people install by hand.

### 2. Put the public key in the app

In `apps/desktop/src-tauri/tauri.conf.json`, replace `REPLACE_WITH_UPDATER_PUBLIC_KEY` under `plugins.updater.pubkey`
with the whole contents of `mood-code.key.pub` (one base64 line), and commit it.

Until then Settings → About says "Updates aren't set up for this build" and the app never checks.

### 3. Add the GitHub secrets

Repository → Settings → Secrets and variables → Actions → New repository secret:

| Secret                               | Value                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------- |
| `TAURI_SIGNING_PRIVATE_KEY`          | The contents of `~/.tauri/mood-code.key`                                   |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Its password                                                               |
| `APPLE_CERTIFICATE`                  | Optional. The Developer ID Application `.p12`, base64: `base64 -i cert.p12` |
| `APPLE_CERTIFICATE_PASSWORD`         | Optional. The `.p12` export password                                       |
| `APPLE_SIGNING_IDENTITY`             | Optional. `Developer ID Application: Your Name (TEAMID)`                   |
| `APPLE_ID`                           | Optional. Your Apple ID email, for notarization                            |
| `APPLE_PASSWORD`                     | Optional. An app-specific password from appleid.apple.com                  |
| `APPLE_TEAM_ID`                      | Optional. Your 10-character team ID                                        |

The two `TAURI_SIGNING_*` secrets are required: with the updater on, a build without them fails. Without the Apple
secrets the macOS builds are unsigned; macOS then blocks the first launch until the user right-clicks the app and
chooses Open. Windows builds are not code signed, so SmartScreen warns on first run.

## Cutting a release

On an up-to-date, clean `main`:

```sh
pnpm release patch        # 0.1.0 → 0.1.1; also minor, major, or an exact version such as 0.2.0
git push origin main v0.1.1
```

`pnpm release` refuses a dirty tree or a branch other than `main`. It writes the version to
`apps/desktop/package.json`, `tauri.conf.json`, `Cargo.toml` and `Cargo.lock`, commits `chore(release): vX.Y.Z` and
tags `vX.Y.Z`. It never pushes; it prints the push command.

Pushing the tag starts the Release workflow. You can also run it by hand from the Actions tab; it then builds the
version in `tauri.conf.json` and tags that commit `vX.Y.Z` if the tag does not exist yet.

## Publishing the draft

When all four jobs pass, open the repository's Releases page, review the draft **Mood Code vX.Y.Z**, write the notes
and choose **Publish release**.

The release notes shown in the app come from `latest.json`, which the workflow wrote from the release body it had at
build time. Editing the draft's description changes the GitHub page only; to change the in-app notes, edit `notes` in
the `latest.json` asset before publishing.

## How the app and the website find a release

- **The updater** fetches `https://github.com/Bayarjawkhlan/mood-code/releases/latest/download/latest.json`. GitHub
  redirects `releases/latest` to the newest published release that is not a draft or a prerelease, so a draft is
  invisible. `latest.json` names the bundle and signature for each platform; the app downloads the one for its
  platform, checks the signature against the public key, installs it and restarts. It checks at launch and every 6
  hours (Settings → About → Automatically check for updates), and on **Check for Updates…** in the app menu.
- **The download page** (`apps/web`, `/download`) reads `https://api.github.com/repos/Bayarjawkhlan/mood-code/releases/latest`
  and matches the asset names tauri-action gives (`Mood Code_0.1.1_aarch64.dmg`, `_x64.dmg`, `_x64_en-US.msi`,
  `_x64-setup.exe`, `_amd64.AppImage`, `_amd64.deb`). It updates as soon as the release is published.

## Local builds

`pnpm tauri build` makes plain bundles without updater artifacts, so it needs no key. Only the release workflow
turns `createUpdaterArtifacts` on (with `--config`). To make signed updater bundles locally:

```sh
TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/mood-code.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD='…' \
  pnpm tauri build --config '{"bundle":{"createUpdaterArtifacts":true}}'
```

Development builds (`pnpm app`) never check for updates.

## CI

`.github/workflows/ci.yml` runs on pull requests and pushes to `main`: `pnpm check-types`, `pnpm build`, then
`cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and `cargo test` in `apps/desktop/src-tauri`, on macOS.
