# Code review, frontend (main...1711070)

Fresh Sonnet reviewer, read only, `git diff main...HEAD -- src/ scripts/`. Deep: persistence, shortcuts, sessions, composer, search, git, scripts, schedules, memory, models, settings. Skimmed: editor, file tree, sidebar, issues. Not run. Counts: critical 0, high 1, medium 6, low 9, nit 4. `persist.ts` migrations (v4, accounts → providers, access rename) judged sound; Rust migrates legacy accounts at startup.

Foreman notes: M5 (memory on by default) is the owner's decision (spec 0012 AC-6), not a defect. M3's Read only → Supervised mapping was decided in spec 0004; the one-click Full access is the finding.

## High
- **H1** `composer/utils.ts:384`, `sessions/utils.ts:612`: attaching a file outside the project grants its parent folder (`/etc/x` → `/`, `~/.ssh/key` → `~/.ssh`), persisted in `session.extraDirs` and re-sent on every open; `parseSession` accepts any absolute path. Fix: confirm before granting, never grant `/` or home, don't persist.

## Medium
- **M1** `composer/components/branch-picker.tsx:65`: checks only this session's `isRunning`; switching branch under another running session on the same root changes its files mid-turn. Disable while any session on that root runs.
- **M2** `composer/components/access-picker.tsx:41`: Full access in one click, no confirmation, even mid-turn.
- **M3** `sessions/utils.ts:68`: `usableChoice` treats a deleted instance as usable; dangling `instanceId` in project defaults, schedules, last choice; `instanceRefOf` falls back to `configDir: null` (maybe the wrong account).
- **M4** `memory/store.ts:9`, `memory/utils.ts:81`: on by default (owner's decision, kept).
- **M5** `schedules/utils.ts:170`: unattended runs use `access: 'auto'`; an approval wait has no timeout, the run stays `running`, later firings are skipped.
- **M6** `settings/components/provider-env.tsx:136`: toggling a saved secret off and on loses `hasSavedSecret`; Save overwrites the keychain value with an empty string.

## Low
- **L1** `shortcuts/utils.ts:147`: `migrateOverrides` effectively a no-op (`withKeys` never stores an override equal to a default); overrides colliding with new defaults (`Meta+Digit1`–`9`, `Meta+Minus`, `Meta+Equal`, `Ctrl+Minus`) silently shadowed by registration order.
- **L2** `search/utils.ts:40,47`: Enter and "Search again" don't cancel the running search; `cancelSearch` doesn't bump `searchId`, so stale hits keep arriving.
- **L3** `right-sidebar/components/right-sidebar.tsx:29`: tablist lacks arrow keys and `aria-controls`.
- **L4** `sessions/components/chat-items.tsx:141`: approval card not announced, takes no focus; buttons re-enable before `approvalResolved`, a second click can fire.
- **L5** `sessions/utils.ts:520`: `dirsChanged` cleared before `sessionSetOptions` succeeds.
- **L6** `models/store.ts:102,138`: `update`/`setModels` write the whole record back; concurrent edits overwrite each other.
- **L7** `models/store.ts:85,266`: sign-in watch runs `detect` every 3 s for 10 min, clearing failed catalog loads and toggling `detecting` each time.
- **L8** `issues/utils.ts:8`: untrusted issue text goes straight into the agent prompt; remote images in issues blocked by CSP show as broken.
- **L9** `schedules/store.ts:133`: a schedule with an invalid `choice` is dropped on load; a corrupt `repeat` becomes `manual` while `enabled` stays true.

## Nit
- `settings/utils.ts:134` spec reference in a comment (comment rule).
- `settings/components/provider-detail.tsx:308` `key={JSON.stringify(instance.env)}` to force a remount.
- `composer/components/branch-picker.tsx` and `git/components/branch-picker.tsx` share a name.
- Raw Tailwind palette colours (`amber-*`, `emerald-*`, `red-*`) where tokens exist.
