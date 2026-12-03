# 0005. App state in one JSON file for the MVP

- Date: 2026-12-04
- Status: Accepted

## Context

The app must keep projects, sessions with their messages, and settings between launches.

## Decision

The frontend owns the state shape in Zustand stores. `lib/persist.ts` saves a versioned snapshot, debounced, through
the `save_state` command, which writes `state.json` atomically in the app data folder.

## Why

Smallest thing that works, with no schema or migrations to maintain while the shape still changes daily.

## Cost

The whole file is rewritten on every change, and long sessions make it large. Move sessions to SQLite (planned for
command history anyway) when the file passes a few MB or search across sessions is needed. `STATE_VERSION` gates any
breaking shape change.
