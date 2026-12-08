# 0022. About page, in-app updates and the release pipeline

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Settings → About shows the app's version, build and links, and checks for updates. Updates come from the latest
GitHub release through Tauri's updater: signed artifacts and a `latest.json`. A GitHub Actions workflow builds and
signs macOS (Apple Silicon and Intel), Windows and Linux bundles when a version tag is pushed, and `pnpm release`
bumps the version and tags it. The landing site's download page (`apps/web`) already reads the same releases.

## Context

The owner's request of 2026-12-07 (phases 4 and 6): an About page with an updater, and a release pipeline. The repo
is `github.com/Bayarjawkhlan/mood-code`. No signing keys exist yet: the updater public key is a placeholder until the
owner generates one, and nothing is pushed or published by this work.

## Acceptance criteria

- **AC-1 About section**: Settings → About (last group, after everything else) shows the app icon, name, version
  (`0.1.0`), the build's commit (short SHA, set at build time) and date, the Tauri and webview versions, and links:
  website, GitHub, release notes for this version, licenses (the landing site's `/licenses`), report an issue. Search
  finds it by about, version, update, release, licence.
- **AC-2 Check for updates**: a **Check for updates** button and an **Automatically check for updates** switch (on by
  default, checks at launch and every 6 hours while running, never more than once an hour). States: checking; up to
  date (with the time checked); an update `x.y.z` available with its notes (Markdown) and **Download and install**;
  downloading with a progress bar; ready with **Restart now**; an error with the message and **Try again**. A dev
  build says updates are off for development builds.
- **AC-3 Updater**: `tauri-plugin-updater` and `tauri-plugin-process` (for the restart). Endpoint
  `https://github.com/Bayarjawkhlan/mood-code/releases/latest/download/latest.json`. The public key in
  `tauri.conf.json` is a placeholder string the release docs tell the owner to replace. All network and install work
  is in Rust commands wrapped in `ipc.ts`, per the IPC rules; the frontend never calls the plugin's JS API directly
  unless the IPC rules allow plugin wrappers (follow the rules). Quitting for the install ends running turns the same
  way a normal quit does (the quit handler's confirm).
- **AC-4 App menu**: **Check for Updates…** in the app menu (macOS) or Help menu opens Settings → About and starts a
  check. The native About item stays.
- **AC-5 Notice**: when an automatic check finds an update, a toast says "Mood Code x.y.z is available" with
  **View**, once per version (a skipped version is remembered in settings).
- **AC-6 Release workflow**: `.github/workflows/release.yml` runs on a `v*` tag push (and by hand): a matrix of
  macOS arm64, macOS x64, Windows x64 and Ubuntu 22.04, pnpm with the lockfile, Rust stable with cache, then
  `tauri-apps/tauri-action` creating a draft GitHub release with the bundles, the updater signatures and
  `latest.json`. Secrets it reads: `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and optional
  Apple signing and notarization secrets (`APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`,
  `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`); without them it still builds unsigned. A CI workflow
  (`ci.yml`) on pull requests and pushes to main runs `pnpm check-types`, `pnpm build`, cargo fmt, clippy and test.
- **AC-7 `pnpm release`**: `scripts/release.ts` (Node with type stripping) takes `patch`, `minor`, `major` or an exact
  version, refuses a dirty tree or a branch other than main, writes the version to `apps/desktop/package.json`,
  `tauri.conf.json` and `Cargo.toml` (and `Cargo.lock`), commits `chore(release): vX.Y.Z`, and tags `vX.Y.Z`. It
  never pushes; it prints the push command.
- **AC-8 Docs**: `apps/desktop/docs/knowledge/release.md`: generating the updater key (`pnpm tauri signer generate`), where the public key
  goes, which GitHub secrets to add, cutting a release, publishing the draft, and how the updater and the landing
  site's download page find it.

## Out of scope

- Auto-publishing releases, update channels (beta), delta updates, Windows code signing.
