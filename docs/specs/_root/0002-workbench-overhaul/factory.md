# Factory: Workbench overhaul

spec: docs/specs/_root/0002-workbench-overhaul/index.md
branch: factory/workbench-overhaul   worktree: /Users/bayarjavkhlan/Documents/projects/mood-code-factory-workbench-overhaul   base: main (local; origin/main lags at v0.0.1)
ship policy: ask before merge. Owner is asleep and said "don't ask me, build"; repo rule forbids pushing unasked, so each phase ends committed on the branch, not pushed, until the owner says "push to main" or "open a PR".
stage: build (phase A)
round: 0
pr:

## Log

- 2026-12-04 preflight: worktree from local main (b00fdda, unpushed MVP commit); 15 change requests from the owner with screenshots; gh auth ok, origin is GitHub.
- 2026-12-04 grill: round 1 asked (Q1–Q21); owner added 8 more requests (project picker, project filter, persistent CLI sessions with queue/edit/fork, rich composer + mic, cross-account model picker, CLI options like fast/effort/ultracode). Round 2 asked.
- 2026-12-04 grill done: 38 decisions, all accepted as recommended (Q36 "no" read as "no in-app approvals now", matching the recommendation). GLOSSARY.md written.
- 2026-12-04 spec: index.md written by the foreman (owner asked not to be asked again, so no architect interview); self cross-check fixed slice overlaps (useLayout moved to shell, title row ownership, theme-removal split). Phase B slices to be refined after the protocol lookup.
- 2026-12-04 build A: wave A1 launched (A-S1 shell, A-S2 sessions, A-S3 file tree, A-S4 settings, A-S5 icon).
- 2026-12-04 build A wave A1 committed (5e1a3ac settings, a52cb26 shell, 60a091c sessions + file tree — the file-tree slice landed inside the sessions commit by a commit-ordering slip, 5b4abb0 deps, 068042d icon). Gate green: check-types, build, cargo test 11/11, clippy clean.
- 2026-12-04 build: A2 integration (code highlighting in chat, palette mount, ignored files dimmed, app mark, FileIcon everywhere, MOOD_CODE_DATA_DIR, docs) running in parallel with wave B1 (B-S1 agent host, B-S2 accounts/usage/checkpoints, B-S3 voice, B-S4 composer).
- 2026-12-04 build A2 committed (9fbb544). verify A: 12/15 pass, A8 and A14 partial, resize broken (reviews/verify-a.md).
- 2026-12-04 build B wave B1 committed (d77a00e composer, 68b59a7 voice, 0652559 accounts/usage/checkpoints, 14d0692 agent host). Gate green: cargo test 65, clippy clean, check-types, build. Live end-to-end runs passed for Claude (haiku) and Codex in /tmp scratch.
- 2026-12-04 fix round A1 (verify findings) and B1 integration (ipc merge, account move, Claude fast opt-in, image cleanup) running in parallel.
- 2026-12-04 fix A1 committed (1814cd3); B1 integration committed (6e5b45c: AccountRef/Account split, one UsageWindow in ms with an `other` kind, session_move_account incl. Codex rollout copy, Claude fast opt-in — fast stays off because the owner's account has extra usage disabled, image cleanup). Note: the live Codex move test left one scratch thread (cwd /tmp/mc-move/work) in the owner's ~/.codex history.
- 2026-12-04 review A round 1 (code, ux, ui) running; wave B2 (B-S5 engine UI, B-S6 picker + settings) running; C-S1 git and C-S3 terminal queued (5-subagent limit).
- 2026-12-04 review A: ux round 1 → changes (reviews/r1-ux-a.md: F1 row actions hover-only, F2 settled delete without confirm, F3 long project name breaks start heading, F4 contrast, F5 focus ring). C-S1 git launched in its slot; C-S3 terminal waits for the next one.
- 2026-12-04 review A: code round 1 → changes (reviews/r1-code-a.md: 4 major, 9 minor, 4 nit). F2 (git_status subfolder/-z) handed to C-S1, which owns git.rs. C-S3 terminal launched.
- 2026-12-04 review A: ui round 1 → pass (reviews/r1-ui-a.md, 7 minor, 5 nit). Fix A round 1 part 1 launched on unowned files (tokens/contrast, focus ring, tooltip/input/dialog recipes, icon stroke, file tree missing-folder + keyboard, comments); part 2 (sidebar, persist, start page, settings, editor items) waits for B-S5/B-S6/C-S1.
- 2026-12-04 build B-S6 committed (2629db4: model picker, accounts & usage, General/Voice/Source control/Terminal sections; real-account run owed after B-S5 lands). Wiring items sent to B-S5. C-S4 formatter launched (editor hookup and prompt mount left to the foreman).
- 2026-12-04 fix A round 1 part 1 committed (cfa02f4: contrast, focus ring, input-field/modal recipes, tooltip, 1.5px icons, file tree keyboard and missing-folder state; cargo test 112). ADR 0008 notes the lifted text colours. Part 2 leftovers: settings-dialog blur/shadow → modal recipes; sidebar search, project-filter rename, prompt queue → input-field; feature rings → focus-ring.
- 2026-12-04 build C-S1 committed (206543e: 16 git commands, project-relative `-z` status with prefix strip (code F2), popover, branch picker, commit & push with generated message, source control view, diff tabs; live on /tmp scratch repo + bare remote; real-app run owed). Commit-message CLI isolated with `--setting-sources project` (global CLAUDE.md leaked otherwise). lib.rs staged with git lines only. 095cb84 deleted colour #f47285 for AA on hovered rows. C-S2 shortcuts launched.
- 2026-12-04 spec: phase B refined from the protocol lookup (Claude stream-json control protocol, Codex app-server, git checkpoints for file revert, local Whisper for voice since Apple Speech is impractical in WKWebView; Ultracode confirmed Claude-only).
