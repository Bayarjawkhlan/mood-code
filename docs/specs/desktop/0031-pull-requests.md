# 0031. Pull requests: list and detail dialog, PRs linked to threads

**Date**: 2026-12-08
**Status**: Proposed
**UI**: yes

## Summary

A **Pull requests** dialog lists GitHub pull requests from every project and opens one in place, with a breadcrumb back
to the list: its summary, timeline, changed code, checks and every common action (merge, close, review, comment,
check out). When an agent's reply or a command it ran contains a pull request link, the pull request is tied to the
thread: the thread row shows `#3` and the chat shows a pull request card that opens the dialog.

## Context

The owner's request of 2026-12-08, item 4, with T3 Code screenshots: a PR view (`Bayarjawkhlan/mood-code #3`,
Merged, title, author, `main ← feat/native-i18n-motion`, `49 files +2,629 −335`, Summary / Timeline / Code tabs,
`7 of 13 running`, Reviewers, Labels, Description) and a **Pull requests** page (search "Search pull requests, or
label:bug", Sort, Filters, Views, All, refresh, empty state "No pull requests"). "When the agent's reply returns a GitHub
PR, open the Pull requests dialog … all actions should be there too. The Pull requests button goes in the right
sidebar's Git tab and in the git section of the thread menu."

Settled in Q18–Q21 and Q31: GitHub only (`gh`); the PR is linked and carded, never opened by itself; list and detail
live in **one breadcrumb dialog**, not a side panel or editor tab; all projects with a GitHub remote, starting on
**Mine**.

## Requirements

**Acceptance criteria**:
- **AC-1 Entry points**: a **Pull requests** button in the right sidebar's Git tab (next to Issues), a **Pull requests**
  item in the split ⋯ menu's git section, a palette command; all hidden when the GitHub source control provider is off.
- **AC-2 List**: breadcrumb `Pull requests`; search (text, `label:`, `author:`, `is:draft`), **Sort** (updated, created,
  most commented), **Filters** (project, state), **Views** (**Mine** = authored by me, **Review requested**, **All
  open**, **Closed**), refresh. Rows: project tile, `#n`, title, branch, author, updated time, checks summary icon,
  review state, draft/merged/closed badge. Empty state with **Check again**.
- **AC-3 Detail**: breadcrumb `Pull requests / mood-code #3` (the first part goes back). Header: repo + number (opens on
  GitHub), state badge, ⋯ menu, title, author, updated time, `gh pr checkout 3` copy chip, `base ← head`, files count
  and `+added −removed`. Tabs **Summary** (reviewers and labels editable, rendered description, checks list with status
  and **Re-run failed**), **Timeline** (commits, comments, reviews, events in order, a comment box at the bottom) and
  **Code** (the changed files with the app's diff view).
- **AC-4 Actions**: **Merge** (squash, merge commit or rebase, as the repo allows; "delete branch" checkbox), **Close** /
  **Reopen**, **Ready for review** / **Convert to draft**, **Comment**, **Approve** and **Request changes** (hidden on
  own PRs), edit reviewers and labels, **Update branch**, **Check out** (in the project's folder; asks when the tree
  has changes), **Open on GitHub**. Every action shows progress and the `gh` error text on failure.
- **AC-5 Link from threads**: when an agent reply, or the output of a command the agent ran, contains a
  `https://github.com/<owner>/<repo>/pull/<n>` URL for a repo of the thread's project, the PR is linked to the thread
  (saved in the thread). The thread row shows a PR icon with `#n` (coloured by state), its hover card shows the PR
  title, and the message gets a PR card (repo `#n`, state, title, author, opened time). Clicking the card or the badge
  opens the dialog on that PR. Nothing opens by itself.
- **AC-6 Freshness**: PR data loads with `gh` JSON output, refreshes when the dialog opens and every 60 s while it is
  open; linked PR states for thread rows refresh every 5 minutes and when the window gains focus.
- **AC-7 Phone**: the phone's thread view shows the PR badge (protocol field); no PR screens on the phone.

## Decision

Rust `git/pull_requests.rs` wraps `gh pr list|view|diff|merge|close|reopen|ready|review|comment|edit|checks|
checkout|update-branch` and `gh run rerun --failed`, returning typed JSON; the frontend dialog reuses the issues
dialog's shell and the diff view.

## Build plan

1. Rust `gh` wrappers with parsing tests (AC-2–4, AC-6).
2. Dialog: list, detail with tabs, actions (AC-2–4).
3. Thread link: URL detection with tests, thread field (state migration), row badge, hover card, chat card (AC-5).
4. Entry points, protocol field, German strings, PRD line (AC-1, AC-7).
