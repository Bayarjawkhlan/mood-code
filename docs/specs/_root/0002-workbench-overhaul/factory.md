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
- 2026-12-04 spec: phase B refined from the protocol lookup (Claude stream-json control protocol, Codex app-server, git checkpoints for file revert, local Whisper for voice since Apple Speech is impractical in WKWebView; Ultracode confirmed Claude-only).
