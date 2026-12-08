# 0026. Small fixes: hidden files, schedule dialog, chat column, split menu, usage keychain, gitignore

**Date**: 2026-12-08
**Status**: Proposed
**UI**: yes

## Summary

Six small fixes from the owner's wave 3 list. Finder's `.DS_Store` files stop showing in the tree and in search. The
Edit schedule dialog keeps a fixed width and wraps long instructions. A thread's messages and its composer share one
centred column. The split's ⋯ menu loses the items that live in the thread list. Reading Claude usage no longer asks
for the keychain password. Each app gets its own `.gitignore`.

## Context

The owner's requests of 2026-12-08 (items 2, 3, 5, 6 and the first half of 8), settled in a grilling session (Q5–Q9,
Q30):

- **Item 2**: ".DS_Store shows in all folders; no need, Grok Build doesn't show that file."
- **Item 3**: "Edit schedule dialog gets a width error" (screenshots: the Name field and the Instructions textarea run
  past the dialog's right edge; scrolling sideways moves the whole dialog body).
- **Item 5**: "Thread input should be centred with the response, not the whole view; the right card must not change the
  input position. Input and thread response should line up." (Screenshot: messages start at x≈456, the composer at
  x≈648, with the ⋯ menu open.)
- **Item 6**: "Remove Pin thread, Archive thread, Open thread in split, because a thread is split from the thread's
  right-click or by dragging. Fork thread should be below Project settings."
- **Item 8 (first half)**: "I don't want to write my password every time to see usage." The keychain dialog reads
  "mood-code wants to access key 'Claude Code-credentials'". `providers/accounts.rs` reads the item in-process with
  `security-framework`; macOS ties "Always Allow" to the code signature, and every dev rebuild is a new signature.
  Claude Code itself writes and reads the item with `/usr/bin/security`, which the item's access list already trusts.
  The owner accepts at most one prompt, then usage must always show (Q9).
- **gitignore** (added after round 1): ".gitignore has no `.tanstack` etc.; each app should have its own .gitignore;
  the root one only root files."

## Requirements

**Acceptance criteria**:
- **AC-1 Hidden files**: `.DS_Store` and `Thumbs.db` never appear in the Files tree, in Search results or in ⌘P. Other
  dotfiles (`.env`, `.gitignore`) still show. No setting.
- **AC-2 Schedule dialog**: the Edit schedule and New schedule dialogs have a fixed maximum width (fits the window with
  a margin), every field fits inside it, the Instructions textarea wraps long lines (no sideways scroll anywhere in the
  dialog) and keeps vertical scrolling.
- **AC-3 One chat column**: in every split, the message list and the composer (with its branch and access row) share one
  column: same max width, same left edge, centred in the split. Opening the split's ⋯ menu, the right sidebar or a
  popover never moves the messages or the composer; menus float above.
- **AC-4 Split ⋯ menu**: order is the project row (copy path and reveal icons), **Project settings…**, **Fork
  thread**, a divider, the branch, **Commit & push**, **Changes vs …**. **Open thread in split…**, **Pin thread** and
  **Archive thread** are gone from this menu and stay in the thread list's right-click menu.
- **AC-5 Usage keychain**: Claude credentials are read by running `/usr/bin/security find-generic-password -s <service>
  -w` (service per account, as today), never through the in-process keychain API. Opening the usage popover or
  refreshing usage shows no keychain dialog on a Mac where Claude Code is signed in. The token is kept in memory for the
  app's run and read again only when a request with it fails as unauthorised. Linux and Windows keep their file paths.
- **AC-6 gitignore**: the root `.gitignore` keeps only repo-wide entries (`node_modules`, OS files, editor folders,
  logs, `.env*.local`, `.claude/settings.local.json`, `.claude/worktrees`, `/graft/`, `.ignore`). `apps/desktop` and
  `apps/web` get their own `.gitignore` (`dist`, `.tanstack`, `.vite`, `coverage`); `apps/native` and
  `packages/protocol` add `coverage`. `git status --ignored` lists the same ignored paths as before, plus any `.tanstack`.

## Decision

Fix each in place; no new modules. AC-5 shells out to `security` instead of the framework call, so the trusted
`security` binary is the one asking the keychain.

## Build plan

1. AC-1: one shared list of hidden names in `workspace/` used by the tree listing, the watcher, Search and the quick-open
   index; a unit test.
2. AC-2: the schedule dialog's width and the textarea's `white-space`/wrap.
3. AC-3: the thread view layout: one column wrapper for messages and composer.
4. AC-4: the split header's ⋯ menu items.
5. AC-5: `providers/accounts.rs` keychain read via `std::process::Command`, an in-memory cache, retry once on 401.
6. AC-6: the `.gitignore` files.
