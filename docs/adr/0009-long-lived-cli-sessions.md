# 0009. Long-lived CLI sessions

- Date: 2026-12-04
- Status: Accepted
- Amends: [0004](0004-drive-official-agent-clis.md)

## Context

ADR 0004 drives the official CLIs one prompt at a time (`claude -p`, `codex exec`). Each prompt pays the CLI's start-up
cost, and a one-shot run cannot be stopped without killing it, cannot be rewound, forked or asked a side question, and
does not report the CLI's models, commands or usage. Spec 0002 phase B needs all of those.

## Decision

Keep driving the official CLIs, but keep their processes alive and talk to them over their own control protocols:

- Claude Code: one `claude -p --input-format stream-json --output-format stream-json` process per open session, with
  the control protocol (`initialize`, `interrupt`, `set_model`, `set_permission_mode`, `apply_flag_settings`,
  `side_question`). Every prompt carries a uuid the app chooses, so rewind (`--resume-session-at`) and fork
  (`--fork-session --session-id`) can find it again.
- Codex: one `codex app-server` (JSON-RPC over stdio) per account, with one thread per session (`thread/start`,
  `thread/resume`, `thread/fork`, `thread/revert`, `turn/start`, `turn/interrupt`). Prompts carry the same app uuid as
  `clientUserMessageId`.
- An account is a provider plus an optional config folder (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`). A session moves to
  another account of the same provider by copying the CLI's own conversation file (Claude transcript, Codex
  rollout) into the new folder and resuming there; the old account keeps its copy.
- A session with no running turn for 10 minutes is closed. The next prompt reopens it with `--resume` or
  `thread/resume` inside `session_send`, so the frontend never sees the difference.
- Approvals stay off: access levels map to Claude's permission mode and Codex's sandbox, and any approval the CLI still
  asks for is refused so it never hangs.

## Why

- Stop, side questions and live model changes need a process that outlives a turn.
- Rewind and fork become CLI operations instead of re-sending history.
- Models, efforts, fast mode, slash commands and usage come from the CLI itself, so they stay current without app
  releases.

## Cost

- The app now owns process lifetimes: idle reaping, restart on death, and errors when a CLI exits mid-turn.
- Both control protocols are less documented than the JSON output of ADR 0004 and can change with a CLI update. The
  parsers are tested against captured real lines; re-capture after upgrading a CLI.
- A Claude rewind or fork only becomes part of the CLI's transcript when the next prompt is sent. Until then it lives in
  the app's memory and is lost if the app quits.
