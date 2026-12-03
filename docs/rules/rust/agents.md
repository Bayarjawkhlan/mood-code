# Agent CLIs

Mood Code does not run its own agent loop. It drives the official CLIs the user is already signed in to, so their
subscription, tools, MCP servers and skills all apply. See [ADR 0004](../../adr/0004-drive-official-agent-clis.md).

## Flow

1. The frontend calls `ipc.agentRun(request, onEvent)` with a `runId`, the agent, the project folder, the prompt, the
   provider's session id to resume (if any), a model and an access level.
2. `agents::agent_run` picks the provider's `Adapter`, builds its command, writes the prompt to stdin and reads stdout
   line by line.
3. The adapter turns each JSON line into zero or more `AgentEvent`s (`started`, `text`, `tool`, `toolResult`,
   `notice`, `error`, `done`), sent through the call's `Channel`.
4. `started` carries the provider's session id. The frontend stores it on the session and sends it back as
   `resumeId` on the next prompt, which continues the same conversation.
5. `agent_cancel(runId)` kills the child. If the process exits without a `done` event, the runner sends an `error`
   with the stderr tail and a `done`.

## Providers

| Provider | Command                                                                      | Resume                        |
| -------- | ---------------------------------------------------------------------------- | ----------------------------- |
| Claude   | `claude -p --output-format stream-json --verbose --permission-mode <mode>`   | `--resume <session_id>`       |
| Codex    | `codex exec --json --skip-git-repo-check <sandbox> [resume <thread_id>] -`   | `resume <thread_id>` before `-` |

Access levels map to each CLI's own safety switch:

| Access     | Claude `--permission-mode` | Codex                                        |
| ---------- | -------------------------- | -------------------------------------------- |
| `readOnly` | `plan`                     | `--sandbox read-only`                        |
| `edit`     | `acceptEdits`              | `--sandbox workspace-write`                  |
| `full`     | `bypassPermissions`        | `--dangerously-bypass-approvals-and-sandbox` |

## Adding a provider

1. `src-tauri/src/agents/<provider>.rs` with a struct implementing `Adapter` (`command`, `parse_line`), and a test
   built from real output lines.
2. A variant in `AgentKind` and an arm in `adapter_for`.
3. The `AgentKind` union in `src/lib/ipc.ts` and the agent choices in the UI.

Planned: move to ACP (Agent Client Protocol) once each CLI supports it, so approvals can be answered in the app
instead of being set up front.
