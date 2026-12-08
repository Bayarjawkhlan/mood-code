# 0023. Mood Code mobile: an Expo app that drives the desktop's threads

**Date**: 2026-12-07
**Status**: Proposed
**UI**: yes

## Summary

`apps/native` (first `apps/mobile`) is an Expo (React Native) app for iPhone and Android that pairs with a Mood Code desktop by QR and then
lists its threads, shows a thread's chat live, sends prompts, starts threads, stops turns, answers approvals,
snoozes and settles threads, opens a project's terminal and browses and reads its files. It talks only to the
desktop, over the encrypted protocol of spec 0021 (`@mood-code/protocol`), with no account and no server. The native
look follows T3 Code mobile's screens, described in [screens.md](screens.md), with Mood Code's name and icon.

## Context

The owner's request of 2026-12-07 (phase 5): "native views matching T3 Code mobile", plus a remote terminal and a
code viewer, no account, QR pairing, working off the same Wi-Fi, real time. The 14 reference screenshots show the
threads list, search, project picker, settings, pull requests, chat, Git and terminal menus, file tree and file
viewer, all in light mode with iOS 26 glass. They do not show pairing, approvals, tool calls, user messages or the
terminal itself; those are designed here in the same style.

## Acceptance criteria

- **AC-1 Stack**: Expo SDK (newest stable), Expo Router with typed routes, TypeScript strict, in the pnpm workspace as
  `@mood-code/native`, importing `@mood-code/protocol` and `@mood-code/protocol/client` from source. Runs as a development
  build (`expo-dev-client`, [ADR 0018](../../../adr/0018-native-development-builds.md)); it ran in Expo Go before. `pnpm dev:native` starts Metro. `pnpm check-types`
  covers it.
- **AC-2 Pairing**: first launch shows a welcome screen with **Scan QR code** (camera, `expo-camera`) and **Paste
  link**. Scanning a `moodcode://pair#…` link (also opened as a deep link) creates the device key pair, stores it in
  `expo-secure-store`, races the addresses in the link, and shows "Waiting for approval on <machine>" until the
  desktop allows it. Errors say what to do (expired code: show a new one; no address reachable: same Wi-Fi or
  Tailscale). Several desktops can be paired; one is active, switched in Settings.
- **AC-3 Connection**: a status capsule in the header shows Connected, Connecting or Offline with the reason. The
  client reconnects with backoff (1 s to 30 s), last good address first, and on reconnect re-fetches the thread list,
  the open thread's transcript tail and re-watches it. A revoked device (4403) forgets that desktop and says so. A
  version mismatch says which side to update.
- **AC-4 Threads list** (screens S1–S3): large title, active threads with project, title, status (Working with a
  pulse, Needs approval, Usage limit, Snoozed), preview and relative time; pinned first; a collapsible **Settled**
  group; a project filter chip; pull to refresh; search over titles; swipe to settle or snooze (snooze options from
  the desktop). Live: rows update from events without refetching.
- **AC-5 New thread** (S4): the compose button opens **Choose project** (search, the desktop's projects with icon
  colour and short name, path), then a composer; sending calls `startThread` and opens the thread.
- **AC-6 Thread chat** (S9): header with title and project, the transcript (user prompts, assistant Markdown with
  code blocks and copy, collapsed tool rows that expand to their detail and output, sub-thread rows, notices),
  loaded newest first with older pages on scroll up, streaming text as it arrives. Composer with send (queued
  while a turn runs, shown as such) and **Stop** while running. Approval cards (designed here) with **Allow once**,
  **Allow for this thread** and **Deny**; an approval answered on the desktop disappears.
- **AC-7 Terminal** (S11 menu, screen designed here): the terminal button lists the project's terminals and **New
  terminal**; the terminal screen renders the stream (xterm in a WebView, with a key bar for Esc, Tab, Ctrl, arrows),
  resizes to the screen, and closes from the header. The tab also appears on the desktop.
- **AC-8 Files and code viewer** (S12–S14): the folder button opens the project's file tree (lazy folders, type
  icons, search over loaded names), and a file opens read-only with syntax highlighting (Shiki or a highlighter that
  runs in Hermes, light and dark), line numbers, horizontal scroll and a truncation note over 1 MiB. Binary files say
  so.
- **AC-9 Settings** (S5–S6 as a sheet): Desktops (paired, active, last seen, connection over LAN or Tailscale, forget),
  Pair another desktop, Appearance (System, Light, Dark), About (version, protocol version, licenses).
- **AC-10 Look**: matches screens.md's palette, type scale, radii and spacing in light mode, with a dark mode derived
  from Mood Code's default dark theme. Native stack headers, form sheets with grabbers, native menus (`@expo/ui` or
  Expo Router toolbar menus) and SF Symbols via `expo-symbols` on iOS with a Material fallback on Android; glass via
  `expo-glass-effect` where available, solid fallback elsewhere. No web-style components.
- **AC-11 Platform**: iOS local network usage description and `NSAllowsLocalNetworking`; Android
  `usesCleartextTraffic` (frames are encrypted by the protocol, not TLS). Camera usage text. App icon from Mood Code's
  icon.

## Design

- `apps/native/src/app/`: `_layout.tsx` (providers, connection), `(onboarding)/welcome.tsx`, `pair.tsx`,
  `(main)/index.tsx` (threads), `thread/[threadId].tsx`, `thread/[threadId]/files.tsx`, `file.tsx`,
  `terminal/[terminalId].tsx`, `new-thread.tsx` (sheet), `settings.tsx` (sheet).
- `apps/native/src/`: `connection/` (a single client from `@mood-code/protocol/client`, desktops store in secure
  store, reconnect), `stores/` (Zustand: threads by id, transcripts by thread with paging and the streaming merge,
  approvals), `components/`, `theme/` (tokens from screens.md), `lib/`.
- The protocol client gets its random bytes from `expo-crypto`. No other network access.
- Out of scope for v1: pull requests (the Pulls tab), Git actions, diff review, notifications, attaching images,
  changing access level or model (spec 0021 keeps those off the protocol).
