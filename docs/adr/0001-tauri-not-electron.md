# 0001. Tauri 2 instead of Electron or a native UI

- Date: 2026-12-04
- Status: Accepted

## Context

Developers today run an agent harness and a code editor side by side, and both are usually Electron apps, so they pay
for two Chromium runtimes. Mood Code exists to put both in one lightweight window.

## Decision

Tauri 2: a Rust backend and the system webview (WKWebView on macOS) for a React UI.

## Why

- One process with the OS webview uses a fraction of Electron's memory and ships a small binary.
- Rust is a good fit for the heavy parts still to come: PTYs, file watching, fuzzy search, language-server hosting.
- A web UI keeps shadcn, Tailwind and CodeMirror, so the UI is fast to build. A fully native UI (or Zed's GPUI) would
  mean writing every widget.

## Cost

- Webview differences between macOS, Windows and Linux must be tested on each.
- Every system call crosses IPC; the IPC layer must stay small and typed (see `apps/desktop/docs/rules/rust/ipc.md`).
