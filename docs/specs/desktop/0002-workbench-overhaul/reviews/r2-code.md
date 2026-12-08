# code review, round 2
verdict: changes

Reviewed 22e6498, 7811c3a, 8ad79b6. `pnpm check-types` passes.

## Round 1, phase A (r1-code-a)
- F1 fixed: per-path errors in useFiles (cfa02f4)
- F2 fixed: `-z` status with `--show-prefix` strip (206543e)
- F3 fixed: backup_state moves the bad file to `.bak-<ts>`, saving stays on; toast delivery see F2 below
- F4 fixed: group-focus-within on row actions (962138d)
- F5 fixed: list sorts by listOrderAt (turnStartedAt ?? lastActivityAt)
- F6 fixed: one useDraftProject for top bar and start page
- F7 fixed: pickProjectFolder no longer sets the draft project
- F8 fixed: oneOf for agent/access, nearest FONT_SIZES, unknown projectId nulled
- F9 fixed: memo rows, primitive selectors in TopBar, lazy date title
- F10 fixed: icons written to project-icons/<id>.<ext>, old data URLs migrated on hydrate
- F11 fixed: roving tabindex and arrow keys, sticky copies aria-hidden (cfa02f4)
- F12 fixed: scratch_remove on delete, scratch dir requested every time
- F13 fixed: branded ProjectId
- F14 fixed: listed comments removed or reworded
- F15 fixed: `ignored` now feeds DirEntry.isIgnored, documented in git/types.ts
- F16 not fixed: editor/store.ts <-> shell/store.ts import cycle remains (skipped on purpose per ledger)
- F17 fixed: documented as supported in apps/desktop/docs/rules/rust/structure.md

## Round 1, security
- F1 fixed: tracked or out-of-node_modules `.bin` entries ignored; fails open on git errors, see F3 below
- F2 fixed: Codex commit messages run with tool features off
- F3 fixed: process groups and killpg on timeout, curl pinned to https/TLS 1.2
- F4 fixed: is_safe_id on resume ids and pending starts, `--resume=` form
- F5 fixed: size checks before cat-file and read
- F6 fixed: content length checked up front, download aborts past MODEL_SIZE
- F7 fixed: sample rate 8k–192k, 10 minute cap
- F8 fixed: strict CSP, terminal shell limited to /etc/shells

## Round 1, phases B and C (r1-code-bc)
- F1 partial: pendingStart persisted and passed through session_open, but cleared at the wrong time, see F1 below
- F2 fixed: chat cut after a successful rewind, restore failure has its own toast
- F3 fixed: ChatRow and ChatItemView memoized, handlers stable, slices selected separately
- F4 fixed: flag_settings always sends effortLevel, null for Default
- F5 fixed: interrupt error toasts, turn state left alone
- F6 fixed: FileSnapshot taken / notGitRepo / none with matching reasons
- F7 fixed: moves by id, edit of a sent prompt re-queued with a toast
- F8 fixed: subSessionsShownIn after edit from here
- F9 fixed: removal blocked while sessions use the account (gap see F5 below)
- F10 fixed: /btw only for Claude
- F11 fixed: one parseChoice, ACCESS_OPTIONS, accountIdProvider
- F12 fixed
- F13 fixed
- F14 fixed: Undo restores account, catalog, usage, favorites at their index, lastChoice

## New findings
### F1 [major] A pending start persists after the prompt is sent, so quitting mid-turn breaks the session on restart
where: src/features/sessions/utils.ts (cleared on turnDone); src-tauri/src/agents/host.rs (Rust clears at send)
evidence: a new session persists `pendingStart: {kind:'new'}`. Rust drops claude_start right after send_user, the
frontend keeps it until turnDone. Quit during the first turn → restart relaunches with `--session-id <id>` for a
conversation the CLI already saved; after edit from here `{kind:'resumeAt'}` re-applies `--resume-session-at`.
fix: clear pendingStart when `ipc.sessionSend` resolves in runTurn; drop the turnDone clear.

### F2 [minor] The "state could not be read" notice is likely lost
where: src/main.tsx; src/routes/__root.tsx
evidence: StartupNotice fires after setTimeout(0); `<Toaster>` lives in `__root`, which renders only after
`router.load()` resolves, so Sonner drops the toast.
fix: raise the notice from the root component after `<Toaster/>` mounts.

### F3 [minor] The `.bin` trust check runs the formatter whenever git fails
where: src-tauri/src/formatter.rs (git_tracks)
evidence: any non-zero exit counts as untracked; exit 128 (dubious ownership, broken repo, no git) passes.
fix: only exit 1 means untracked; on other failures allow only when the folder is not a repository.

### F4 [nit] The kill_group comment states a condition its callers don't meet
where: src-tauri/src/process.rs
fix: reword.

### F5 [nit] The account-removal guard misses sessions that use the account implicitly
where: src/features/settings/components/accounts-section.tsx
fix: count `sessionChoice(session).accountId`.
