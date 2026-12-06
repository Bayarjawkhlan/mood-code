# Agent CLIs

Mood Code does not run its own agent loop. It drives the official CLIs the user is already signed in to, so their
subscription, tools, MCP servers and skills all apply. Each session keeps a long-lived CLI process and talks to it over
the CLI's own control protocol. See [ADR 0004](../../adr/0004-drive-official-agent-clis.md) and
[ADR 0009](../../adr/0009-long-lived-cli-sessions.md).

## Layout (`src-tauri/src/agents/`)

| File                   | Owns                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| `mod.rs`               | Wire types: `AccountRef`, `SessionOptions`, `SessionEvent`, `Catalog`, `SinkSlot`            |
| `host.rs`              | `SessionHost` (managed state), every `session_*` command, `provider_catalog`, idle reaping   |
| `ledger.rs`            | Per-session state the reader tasks share: provider id, running turn, prompt anchors, approvals |
| `approval.rs`          | Pending approvals, their prepared answers, Claude's "for this session" rules, card details   |
| `attachments.rs`       | `agent_inspect_paths`: whether attached paths are folders, and small images as base64       |
| `claude/protocol.rs`   | Launch arguments, control envelopes, user messages, `initialize` → `Catalog`                 |
| `claude/parse.rs`      | stream-json lines → `SessionEvent`s                                                          |
| `claude/transcript.rs` | Finding a prompt in the CLI's transcript file when the ledger no longer has it               |
| `claude/mod.rs`        | `ClaudeProcess`: spawn, stdin writer, stdout reader, control requests                        |
| `codex/rpc.rs`         | JSON-RPC framing and the refusals for server requests                                        |
| `codex/events.rs`      | app-server notifications → `SessionEvent`s, rate limits → usage windows (via `usage.rs`)     |
| `codex/rollout.rs`     | Copying a thread's rollout files from one `CODEX_HOME` to another                            |
| `codex/mod.rs`         | `CodexServer` (one per account), thread and turn calls                                       |
| `oneshot/`             | The old `agent_run` / `agent_cancel` one-shot runner, kept until the frontend moves over     |

## Flow

1. `ipc.sessionOpen({ sessionId, account, cwd, resumeId, options }, onEvent)` starts or reuses the session's process
   and returns `{ providerSessionId, running }`. Calling it again for the same session swaps the event channel and
   applies new options. `account` is an `AccountRef` (`{ provider, configDir }`).
2. `ipc.sessionSend(sessionId, messageId, text, images)` sends one prompt. `messageId` is an app uuid; it is the
   Claude message uuid and the Codex `clientUserMessageId`, and it is what rewind and fork point at. It fails while a
   turn is running: the app keeps its own queue and sends the next item after `turnDone`.
3. Events stream through the channel: `started`, `textDelta`, `text` (final), `tool`, `toolResult`, `subagent`,
   `turnDone`, `usage`, `notice`, `error`, `exited`. Events from a subagent carry `parentToolUseId`, the id of its
   `subagent` card.
4. `sessionInterrupt` stops the turn; it ends with `turnDone { stopped: true }`. `sessionRewind(beforeMessageId)` cuts
   the CLI conversation to just before that prompt. `sessionFork(newSessionId, upToMessageId | null)` copies the
   conversation (all of it, or through that prompt's answer) into a new session and returns its provider id.
   `sessionSideQuestion` asks Claude a `/btw` question without touching the turn. `sessionClose` ends the process.
5. When a CLI asks before a tool runs, the channel gets `approvalRequested { requestId, kind, tool, detail }` and the
   turn waits for `ipc.agentAnswerApproval(sessionId, requestId, 'once' | 'session' | 'deny')`. Every request ends
   with `approvalResolved { requestId, decision }`; `decision` is null when the CLI withdrew it or the turn ended.
   `sessionInterrupt` denies whatever is pending first.
6. A session with no running turn for 10 minutes loses its process. `sessionSend` reopens it with resume on its own.
7. `sessionMoveAccount(sessionId, account)` moves the conversation to another account of the same provider and
   resumes it there (`sessionOpen` with another account does the same). It fails while a turn runs.

## Providers

| Provider | Process                                                                                      | Per session                                   |
| -------- | -------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Claude   | `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --replay-user-messages` | one process |
| Codex    | `codex app-server`, one per account                                                          | one thread                                    |

| Operation  | Claude                                                                  | Codex                                       |
| ---------- | ----------------------------------------------------------------------- | ------------------------------------------- |
| New        | `--session-id <uuid>` (the app picks the id)                            | `thread/start`                              |
| Resume     | `--resume <id>`                                                         | `thread/resume`                             |
| Stop       | control request `interrupt`                                             | `turn/interrupt`                            |
| Rewind     | restart with `--resume <id> --resume-session-at <assistant uuid before>` | `thread/revert { beforeTurnId }`           |
| Fork       | `--resume <id> --fork-session --session-id <new> [--resume-session-at]` | `thread/fork { lastTurnId? }`               |
| Options    | `set_model`, `set_permission_mode`, `apply_flag_settings`               | sent with every `turn/start`                |
| Catalog    | the `initialize` response, cached per account                           | `model/list` and `account/read`             |
| Move       | copy `projects/<cwd>/<id>.jsonl` into the new `CLAUDE_CONFIG_DIR`, then `--resume` | copy `sessions/**/rollout-*-<thread>*.jsonl` to the same path in the new `CODEX_HOME`, then `thread/resume` |

Access levels map to each CLI's own switches. Claude always runs with `--permission-prompt-tool stdio`, so what it
would ask arrives as a `can_use_tool` control request; Codex asks with `item/commandExecution/requestApproval` and
`item/fileChange/requestApproval`. Options changed during a turn apply from the next turn.

| Access       | Claude `--permission-mode` | Codex `approvalPolicy` | Codex `sandbox` (thread) / `sandboxPolicy` (turn)      |
| ------------ | -------------------------- | ---------------------- | ------------------------------------------------------ |
| `supervised` | `default`                  | `untrusted`            | `read-only` / `readOnly`                               |
| `autoEdits`  | `acceptEdits`              | `on-request`           | `workspace-write` / `workspaceWrite`                   |
| `auto`       | `auto`                     | `on-request`           | `workspace-write` / `workspaceWrite`, network on       |
| `full`       | `bypassPermissions`        | `never`                | `danger-full-access` / `dangerFullAccess`              |

"Allow for this session" is Codex's own `acceptForSession`. Claude has no such answer, so the ledger keeps a rule (the
tool, or for Bash the exact command or the CLI's suggested `prefix:*`) and allows matching requests itself, also
after the process restarts. `SessionOptions.extraDirs` (attached folders outside the working folder) become Claude
`--add-dir` (a launch flag, so a change restarts the process before the next prompt) and Codex `writableRoots`.

## Rules

- Prompts go through stdin as data (stream-json or JSON-RPC), never as a CLI argument.
- Answer every request the CLI sends. Approvals wait for the user; other Claude control requests get an error and
  other Codex server requests a refusal (`rpc::refusal`). An unanswered request hangs the turn.
- A Claude allow must echo the tool input as `updatedInput`.
- A Claude user message sent during a turn is queued by the CLI; do not rely on that. Send only when idle.
- Claude's `total_cost_usd` is cumulative per process; `turnDone.costUsd` is the difference since the last result.
- Codex images are written to `<app cache>/agent-images/<sessionId>/` and sent as `localImage`; `sessionClose`
  deletes the folder and startup drops files older than a day. Claude images go inline as base64.
- Claude fast mode counts only when it comes from flag settings: launch with `--settings '{"fastMode":true}'` (or
  `apply_flag_settings`), otherwise `initialize` reports `fast_mode_disabled_reason: "sdk_opt_in_required"`. The
  catalog process launches with it so `Catalog.fastUnavailable` carries the account's real reason.
- A move overwrites the copy in the new account: it may hold an older version from an earlier move. Codex keeps an
  unsubscribed thread loaded and `thread/resume` then serves that stale copy, so moving into an account whose
  app-server has the thread loaded (`thread/loaded/list`) restarts that server first.

## Changing a parser

When a CLI changes its output, capture real lines from it in a scratch folder (never a real project) and add them to
the tests in `claude/parse.rs`, `claude/protocol.rs`, `codex/events.rs` or `codex/rpc.rs`. For Codex, regenerate the
schema with `codex app-server generate-json-schema --out <dir>` and check enum strings against it.

## Adding a provider

1. `src-tauri/src/agents/<provider>/` with a process type, a parser to `SessionEvent` and tests from real output.
2. A variant in `AgentKind`, its config-folder variable in `Account::config_env`, and an arm in each `SessionHost`
   operation.
3. The `AgentKind` union in `src/lib/ipc.ts` and the agent choices in the UI.
