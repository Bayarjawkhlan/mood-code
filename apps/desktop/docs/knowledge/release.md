# Releasing Mood Code

A release is a merged pull request that changes the version in `src-tauri/tauri.conf.json`. The **Release** workflow
(`.github/workflows/release.yml`) then builds macOS (Apple Silicon and Intel), Windows x64 and Linux x64 bundles and
attaches them, their updater signatures and `latest.json` to a **draft** GitHub release tagged `vX.Y.Z`. Nothing reaches users until you publish the draft. Two platform limits: Intel Mac builds leave out the Parakeet
speech models, since ONNX Runtime ships no Intel Mac library, and the Linux bundles are built on Ubuntu 24.04, so they
need glibc 2.39 or later. Spec:
[0022](../../../../docs/specs/desktop/0022-about-updates-release.md).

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

In `src-tauri/tauri.conf.json`, replace `REPLACE_WITH_UPDATER_PUBLIC_KEY` under `plugins.updater.pubkey`
with the whole contents of `mood-code.key.pub` (one base64 line), and commit it.

Until then Settings → About says "Updates aren't set up for this build" and the app never checks.

### 3. Add the GitHub secrets

Repository → Settings → Secrets and variables → Actions → New repository secret:

Set all six `APPLE_*` secrets together to sign with Developer ID and notarize. The certificate must be a Developer ID
Application certificate. Apple Development certificates cannot sign a public release for notarization. Set none of
them to use ad hoc signing.

| Secret                               | Value                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------- |
| `TAURI_SIGNING_PRIVATE_KEY`          | The contents of `~/.tauri/mood-code.key`                                   |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Its password                                                               |
| `APPLE_CERTIFICATE`                  | Base64 Developer ID Application `.p12`: `openssl base64 -A -in cert.p12` |
| `APPLE_CERTIFICATE_PASSWORD`         | The `.p12` export password                                               |
| `APPLE_SIGNING_IDENTITY`             | `Developer ID Application: Your Name (TEAMID)`                           |
| `APPLE_ID`                           | Your Apple ID email for notarization                                     |
| `APPLE_PASSWORD`                     | An app-specific password from appleid.apple.com                          |
| `APPLE_TEAM_ID`                      | Your 10-character team ID                                                |

The two `TAURI_SIGNING_*` secrets are required: with the updater on, a build without them fails. When all Apple
secrets are unset, macOS builds use ad hoc signing and Gatekeeper may require the user to allow the app in System
Settings → Privacy & Security. Ad hoc releases also lose their granted macOS permissions on every update, because macOS
ties a grant to the signature; only Developer ID signing prevents that. If any Apple secret is set, the Release workflow requires all six before building.
Windows builds are not code signed, so SmartScreen warns on first run.

## Cutting a release

On an up-to-date, clean `main`:

```sh
pnpm release patch
```

The argument is `patch` (0.1.1 → 0.1.2), `minor`, `major` or an exact version such as `0.2.0`.

`pnpm release` refuses a dirty tree, a branch other than `main`, a `main` out of sync with `origin/main`, or a version whose tag
already exists. It creates the branch `release/vX.Y.Z`, writes the version to `package.json`,
`src-tauri/tauri.conf.json`, `Cargo.toml` and `Cargo.lock`, commits `chore: release vX.Y.Z`, pushes the branch, opens
its pull request with `gh` and switches back to `main`. It never tags: the `main` ruleset only takes changes through a
pull request, and the tag must be on the squash-merged commit.

Merge the pull request once its checks pass. The push to `main` starts the Release workflow. Its first job reads the
version from `tauri.conf.json` and builds only when no tag or release (draft included) exists for it, so other changes
to that file never start a release. tauri-action creates the draft release, and GitHub creates the `vX.Y.Z` tag when
you publish it.

You can also run the workflow by hand from the Actions tab; it then builds the version in `tauri.conf.json` without
the check.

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
- **The website's download page and the Mac buttons on its home page** (`apps/web`) read `https://api.github.com/repos/Bayarjawkhlan/mood-code/releases/latest`
  and matches the asset names tauri-action gives (`Mood Code_0.1.1_aarch64.dmg`, `_x64.dmg`, `_x64_en-US.msi`,
  `_x64-setup.exe`, `_amd64.AppImage`, `_amd64.deb`). It updates as soon as the release is published.

## Local builds

`pnpm tauri build` makes plain bundles without updater artifacts, so it needs no key. Only the release workflow
turns `createUpdaterArtifacts` on (with `--config`). To make signed updater bundles locally:

```sh
TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/mood-code.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD='…' \
  pnpm tauri build --config '{"bundle":{"createUpdaterArtifacts":true}}'
```

On a Mac, `pnpm tauri build` signs with the first Apple Development certificate in the keychain, so granted permissions
survive a rebuild. `APPLE_SIGNING_IDENTITY` overrides it. Without a certificate the build is ad hoc signed. Switching
between a local build and a downloaded release still changes the signature: press **Request** in Settings → Permissions
for screen recording and accessibility; for Full Disk Access, remove Mood Code from the list and add it again.

`pnpm tauri build --debug` makes **Mood Code Dev**, with its own data and permissions. Under `pnpm desktop` there is no app bundle, so macOS may check the terminal's permissions instead of Mood Code's.

Dev builds never check for updates.

## CI

Pull requests and `main` are checked by `.github/workflows/ci.yml` ([spec 0025](../../../../docs/specs/_root/0025-docs-and-dev-tooling/0004-ci-gate.md)).
