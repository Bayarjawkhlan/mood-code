# Agent CLIs

Mood Code does not run its own agent loop. It drives the official CLIs the user is already signed in to (Claude Code,
Codex, OpenCode, Gemini CLI, Muse Code and the ACP agents below), so their subscription, tools, MCP servers and skills all apply. Each thread
keeps a long-lived CLI process (or a session on a shared server) and talks to it over the CLI's own protocol. Spec:
[0011](../../../../../docs/specs/desktop/0011-providers.md). See [ADR 0004](../../../../../docs/adr/0004-drive-official-agent-clis.md) and
[ADR 0009](../../../../../docs/adr/0009-long-lived-cli-sessions.md).

In this module "session" is the CLI's side of a thread: its process, its provider session and the host state for it,
keyed by the thread's id. So `SessionHost` and the `session_*` commands keep the name
([ADR 0014](../../../../../docs/adr/0014-session-renamed-thread.md)).

## Layout (`src-tauri/src/agents/`)

| File                   | Owns                                                                                         |
| ---------------------- | -------------------------------------------------------------------------------------------- |
| `mod.rs`               | Wire types: `AgentKind`, `InstanceRef` (alias `AccountRef`), `SessionOptions`, `SessionEvent`, `Catalog`, `SinkSlot` |
| `provider.rs`          | The `Provider` trait (per kind: program, subcommand, config-folder variables, sign-in, capabilities) and `Runtime` (how one instance starts: program, launch arguments, environment) |
| `host.rs`              | `SessionHost` (managed state), every `session_*` command, `provider_catalog`, idle reaping; dispatches on `Live` per kind |
| `ledger.rs`            | Per-session state the reader tasks share: provider id, running turn, prompt anchors, approvals |
| `approval.rs`          | Pending approvals, their prepared answers, Claude's "for this session" rules, card details   |
| `question.rs`          | Agent questions (Claude `AskUserQuestion`, Codex `request_user_input`): parsing and answers  |
| `ask.rs`               | One question to Claude or Codex without tools or project files (commit messages, pull request text, titles, the memory curator), the cheap models, the model name check |
| `title.rs`             | `thread_title`: the prompt for a thread's title, the texts marked as data, the answer cleaned to one plain line |
| `attachments.rs`       | `agent_inspect_paths`: whether attached paths are folders, and small images as base64       |
| `claude/protocol.rs`   | Launch arguments, control envelopes, user messages, `initialize` → `Catalog`                 |
| `claude/parse.rs`      | stream-json lines → `SessionEvent`s                                                          |
| `claude/transcript.rs` | Finding a prompt in the CLI's transcript file when the ledger no longer has it               |
| `claude/mod.rs`        | `ClaudeProcess`: spawn, stdin writer, stdout reader, control requests                        |
| `codex/rpc.rs`         | JSON-RPC framing and the refusals for server requests                                        |
| `codex/events.rs`      | app-server notifications → `SessionEvent`s, rate limits → usage windows (`providers/usage/mod.rs`) |
| `codex/rollout.rs`     | Copying a thread's rollout files from one `CODEX_HOME` to another                            |
| `codex/mod.rs`         | `CodexServer` (one per account), thread and turn calls                                       |
| `ollama.rs`            | The Ollama `Provider` (runs `claude`), the server address check, the environment that points Claude Code at the server, `/api/tags` → models, the setup probe (`/api/tags`, `/api/version`, `/api/ps`) |
| `*/kind.rs`, `gemini.rs`, `muse.rs` | Each kind's `Provider` impl; Gemini's and Muse's ACP flags and access → mode mapping |
| `opencode/mod.rs`      | `OpenCodeServer` (one `opencode serve` per instance), HTTP calls, the `/global/event` reader |
| `opencode/events.rs`   | Server events → `SessionEvent`s, permission asks, turn end                                    |
| `acp/mod.rs`           | `AcpProcess`: a generic Agent Client Protocol client over stdio (Gemini, Muse, any later ACP agent) |
| `acp/events.rs`        | `session/update` → `SessionEvent`s, permission options → answers, modes, catalogs            |
| `acp/kinds.rs`         | `AcpAgent`: the table-driven `Provider` for Cursor, Qwen, MiniMax, Grok, Kiro, Kimi, Cline and Pi; `CustomKind` for custom agents; generic mode names |
| `oneshot/`             | The old `agent_run` / `agent_cancel` one-shot runner, kept until the frontend moves over     |

## Flow

1. `ipc.sessionOpen({ sessionId, account, cwd, resumeId, options }, onEvent)` starts or reuses the session's process
   and returns `{ providerSessionId, running }`. Calling it again for the same session swaps the event channel and
   applies new options. `account` is an `InstanceRef` (`{ provider, configDir, instanceId? }`); the host resolves it
   through `providers/` to a `Runtime` (binary path, launch arguments, environment with keychain secrets). A ref
   without `instanceId` resolves by kind and config folder, so threads saved before instances keep working.
2. `ipc.sessionSend(sessionId, messageId, text, images)` sends one prompt. `messageId` is an app uuid; it is the
   Claude message uuid and the Codex `clientUserMessageId`, and it is what rewind and fork point at. It fails while a
   turn is running: the app keeps its own queue and sends the next item after `turnDone`.
3. Events stream through the channel: `started`, `textDelta`, `text` (final), `tool`, `toolResult`, `subagent`,
   `turnDone`, `usage`, `limitReached`, `notice`, `error`, `exited`. Events from a subagent carry `parentToolUseId`,
   the id of its `subagent` card. `limitReached { resetsAt }` comes before the failed `turnDone` of a turn stopped by
   the account's usage limit: Claude's `rate_limit_event` with `status: "rejected"` (or a legacy `usage limit
   reached|<epoch>` result), Codex's `codexErrorInfo: "usageLimitExceeded"` (no reset time). Other kinds never send it.
4. `sessionInterrupt` stops the turn; it ends with `turnDone { stopped: true }`. `sessionRewind(beforeMessageId)` cuts
   the CLI conversation to just before that prompt. `sessionFork(newSessionId, upToMessageId | null)` copies the
   conversation (all of it, or through that prompt's answer) into a new thread and returns its provider id.
   `sessionSideQuestion` asks Claude a `/btw` question without touching the turn. `sessionClose` ends the process.
5. When a CLI asks before a tool runs, the channel gets `approvalRequested { requestId, kind, tool, detail }` and the
   turn waits for `ipc.agentAnswerApproval(sessionId, requestId, 'once' | 'session' | 'deny')`. Every request ends
   with `approvalResolved { requestId, decision }`; `decision` is null when the CLI withdrew it or the turn ended.
   `sessionInterrupt` denies whatever is pending first. A Deny may carry the user's reason
   (`agentAnswerApproval(…, reason)`); only Claude passes it on.
6. Questions arrive as `questionRequested { requestId, questions }` instead of an approval and wait for
   `ipc.agentAnswerQuestion(sessionId, requestId, answers | null)`, one answer per question (labels joined with `, `,
   or own text); every one ends with `questionResolved { requestId, answers }`, `answers` null when it went
   unanswered. Claude gets them back as `updatedInput.answers` keyed by question text, Codex as `answers` keyed by
   question id; the `AskUserQuestion` tool call and its result never reach the transcript.
7. **Suggested prompts.** With `options.suggestPrompts`, Claude Code starts with `--prompt-suggestions true` and sends a
   `prompt_suggestion` line about a second after `result`, from the second reply on; it becomes `promptSuggestion` and
   is dropped once the next turn runs. A CLI ends at a flag it does not know, so `ClaudeProcess::spawn` looks for it in
   `--help` first. Codex is asked with `ipc.sessionGuessNextPrompt(sessionId, messageId)` (`thread/sample`, from 0.164),
   and `sessionStopGuess`, the next prompt or closing the session cancels it. It answers `text`, `nothing` or `stopped`;
   only `stopped` is asked again for the same turn. The page picks the threads (`getsSuggestedPrompts`): no jobs,
   sub-threads, bots, automations, helpers, answers to another project or other computers. `may_suggest` in `host.rs`
   refuses again what it can see: a read-only session, an unfinished job's `no_push`, a bot, an automation, an answer, and
   a limited or shared turn. It cannot see a sub-thread or a finished job.
8. A session with no running turn for 10 minutes loses its process. `sessionSend` reopens it with resume on its own.
9. `sessionMoveAccount(sessionId, account)` moves the conversation to another account of the same provider and
   resumes it there (`sessionOpen` with another account does the same). It fails while a turn runs.

## Providers

Instances live in `providers.json` in the data folder (`providers/`), created on first run from the accounts in
`state.json` with the same ids (`<kind>:default`, `<kind>:<config folder>`; new ones `<kind>:<uuid>`), so saved model
choices and favourites keep pointing at them. Every kind always has at least one instance. Secret environment variables
are stored in the macOS keychain (service `Mood Code provider environment`, account `<instance id>/<NAME>`).

| Provider | Process                                                                                      | Per session                                   |
| -------- | -------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Claude   | `claude -p --input-format stream-json --output-format stream-json --verbose --include-partial-messages --replay-user-messages` | one process |
| Codex    | `codex app-server`, one per account                                                          | one thread                                    |
| OpenCode | `opencode serve --hostname 127.0.0.1 --port 0`, one per instance, started lazily; a watchdog shell in its process group kills it when the app exits or dies | one OpenCode session |
| Gemini   | `gemini --experimental-acp` (or `--acp` when `--help` lists it)                              | one process                                   |
| Muse     | `muse acp`                                                                                   | one process                                   |
| Cursor, Qwen, MiniMax, Grok, Kiro, Kimi, Cline | `agent acp`, `qwen --acp`, `mcode acp`, `grok agent stdio`, `kiro-cli acp`, `kimi acp`, `cline --acp` | one process |
| Pi       | `pi-acp` (an adapter that drives `pi --mode rpc`)                                            | one process                                   |
| Ollama   | Claude's command, with `ANTHROPIC_BASE_URL=<server address>`, `ANTHROPIC_AUTH_TOKEN=ollama`, `ANTHROPIC_API_KEY=""` and `ANTHROPIC_DEFAULT_{HAIKU,SONNET,OPUS}_MODEL=<model>`; a thread with no model gets the server's first one | one process |
| Custom   | the instance's own launch command: `binaryPath` (a bare name is looked up on `PATH`) plus `launchArgs` | one process                   |

| Kind     | Config folder sets                                              | Signed in when                                       |
| -------- | --------------------------------------------------------------- | ---------------------------------------------------- |
| OpenCode | `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME` = `<dir>/config`, `/data`, … | always (its free models need no sign-in); the plan lists connected providers |
| Gemini   | `GEMINI_CLI_HOME` (files in `<dir>/.gemini`)                     | `oauth_creds.json`, or `GEMINI_API_KEY` / `GOOGLE_API_KEY` set |
| Muse     | `XDG_CONFIG_HOME` (files in `<dir>/muse`)                        | `muse/auth.json`, or `META_API_KEY` set              |
| Other ACP agents | nothing (no documented variable; instances differ by environment) | a known credential file (Cursor, Qwen, Pi) or an API key variable; agents whose sign-in can't be read count as signed in and report their own auth error |
| Ollama   | `CLAUDE_CONFIG_DIR`, as Claude                                   | never asked: the server answers `/api/tags` with at least one model; `sign_in_command` then holds the next setup step (`ollama serve`, `ollama pull`) and `InstanceStatus.ollama` says which |
| Custom   | nothing                                                          | always                                               |

| Operation  | OpenCode (HTTP)                                                      | Gemini, Muse and the other ACP agents                  |
| ---------- | -------------------------------------------------------------------- | ------------------------------------------------------ |
| New        | `POST /session` with the access level's `permission` rules           | `session/new`                                          |
| Resume     | `GET /session/{id}`, then `PATCH` its permission rules               | `session/resume` if offered, else `session/load`       |
| Send       | `POST /session/{id}/prompt_async`; a known `/command` goes to `/command` | `session/prompt`; its response ends the turn       |
| Stop       | `POST /session/{id}/abort`                                           | `session/cancel` notification                          |
| Rewind     | `DELETE` the prompt's message and every later one                    | not offered (hidden)                                   |
| Fork       | `POST /session/{id}/fork { messageID: next prompt }`                 | not offered (hidden)                                   |
| Options    | model and `variant` (effort) sent with every prompt                  | access → `session/set_mode`; for Gemini and Muse, model, effort and Muse's sandbox are launch flags, so a change restarts the process and resumes; other ACP agents get the model through `session/set_config_option` (or `session/set_model`) after `session/new` |
| Catalog    | `GET /config/providers` (`provider/model` ids, variants as efforts) and `GET /command` | a throwaway `session/new` in the scratch folder: `configOptions` (or legacy `models`), commands; Muse falls back to `muse exec --list-models` |

`Capabilities` (`provider.rs`, sent by `providers_kinds`) says per kind which of fork, rewind, side question, images,
effort, fast, move and usage exist; the UI hides the rest.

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
Claude Code refuses `bypassPermissions` in a process that did not start with it, so raising a thread to `full` ends the
process, and the next prompt resumes the session in a new one (`cannot_reach`).

| Access       | Claude `--permission-mode` | Codex `approvalPolicy` | Codex `sandbox` (thread) / `sandboxPolicy` (turn)      |
| ------------ | -------------------------- | ---------------------- | ------------------------------------------------------ |
| `supervised` | `default`                  | `untrusted`            | `read-only` / `readOnly`                               |
| `autoEdits`  | `acceptEdits`              | `on-request`           | `workspace-write` / `workspaceWrite`                   |
| `auto`       | `auto`                     | `on-request`           | `workspace-write` / `workspaceWrite`, network on       |
| `full`       | `bypassPermissions`        | `never`                | `danger-full-access` / `dangerFullAccess`              |

| Access       | OpenCode session rules                         | Gemini mode       | Muse mode (+ flag)                     |
| ------------ | ---------------------------------------------- | ----------------- | -------------------------------------- |
| `supervised` | `edit` ask, `bash` ask                         | `default`         | `promptUnmatched`                      |
| `autoEdits`  | `edit` allow, `bash` ask                       | `autoEdit`        | `onRequest`                            |
| `auto`       | `edit` allow, the rest OpenCode's defaults     | `autoEdit`        | `onRequest`                            |
| `full`       | `*` allow                                      | `yolo`            | `allowAll` + `--disable-sandbox`       |

A Codex thread that may only read (reviewers, planners, Research jobs, capped bot turns) gets the `mood-code-read` permission profile
instead of a sandbox: with `read-only`, an allow rule in `~/.codex/rules` still runs its command outside the sandbox.
`lock_down` also switches off every MCP server Codex would load for that folder, the project's `.codex/config.toml`
included. It refuses to start when one is named `mood-code`: Codex merges the tables, so it could change our own server.

A Research job's thread (`HelperRole::Research`) is locked like a reviewer's, but works in the project folder and has four
job tools. `SessionOptions.reads_web` gives it `WebSearch` and `WebFetch` on Claude and `web_search = "live"` on Codex. The
page asks for that only when the job and its text are the owner's own, and a limited session never gets it. A session
that reads the web cannot read `KEY_FILES` (`limits.rs`) and, on Claude, loads no settings, since an allow rule there
could open files outside the folder. A sign-in kept in `~/.claude/settings.json` (`apiKeyHelper`, `env`) is lost with it.
On Codex, Git history and the tool folders stay readable.

Extra folders become OpenCode `external_directory` allow rules and ACP `additionalDirectories` (when the agent offers
them). OpenCode asks with `permission.asked` and is answered with `POST /permission/{id}/reply` (`once` / `reject`);
"for this session" is kept as a ledger rule like Claude's (never OpenCode's `always`, which it may save beyond the
session; `external_directory` and `webfetch` get no rule). ACP asks with `session/request_permission`; the answer
selects the offered `allow_once` or `reject_once` option, and for the session an `allow_always` option whose id or
name does not say it is saved (`save`, `future`, `permanent`), else `allow_once`.

The `'session'` answer ("Allow for this thread" in the UI) is Codex's own `acceptForSession`. Claude has no such answer, so the ledger keeps a rule
(`approval::AllowRule`) and allows matching requests itself, also after the process restarts: Bash the exact command,
or the CLI's suggested `prefix:*` only for a single command with no shell operators, substitutions or redirections;
file tools only for paths inside the working folder and extra folders, never under `.git`, `.claude`, `.codex` or
`.opencode`; WebFetch never; other tools by name. `SessionOptions.extraDirs` (attached folders outside the working folder) become Claude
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

- OpenCode runs with a random `OPENCODE_SERVER_PASSWORD` (basic auth, user `opencode`) and the HTTP client skips the
  system proxy. Every call passes `?directory=<cwd>`; one `/global/event` stream serves all of an instance's sessions,
  routed by `sessionID`. The prompt's text part carries `metadata.moodMessageId` (the app's message id), which survives
  forks, so rewind and fork find prompts by it. Rewind deletes messages instead of OpenCode's revert, which would also
  restore files.
- ACP `session/load` replays the conversation as updates; they are dropped while the load runs. Agents lock a session
  while a process holds it, so a restart waits for the old process to exit before resuming.
- Ollama threads are Claude Code processes (`Live::Claude`), so every Claude arm in the host matches `claude_kinds!()`.
  Its catalog reads the models from `/api/tags` on every call (they change with each pull) and keeps only the
  commands of a cached Claude `initialize`. Its own variables come last in the environment and an instance cannot
  set them.
- Commit messages and one-shot runs support Claude and Codex only.

## Memory and simulator tools

When memory is on for a thread (`OpenRequest.memory`), the host prepends the Memory block (`memory/block.rs`) to the
first prompt and to the first prompt after a rewind or fork; a prompt starting with `/` keeps it for the next one.
Mood Code's MCP server (`ToolServer` in `memory/mod.rs`, named `mood-code`) is the app binary with
`--memory-mcp [--vault <dir> [--project <slug>]] [--simulators <data dir>]`: the memory tools when memory is on, the
simulator tools (spec `desktop/0032`) when `OpenRequest.simulators` is set and Xcode or the Android SDK is found. It is
registered per session, never in the user's CLI config. The memory tools and the simulator tools that only look
(`simulator_list`, `simulator_snapshot`, `simulator_screenshot`) never ask; the other simulator tools ask like other
tools:

| Provider | Registration                                                                                          |
| -------- | ----------------------------------------------------------------------------------------------------- |
| Claude   | `--mcp-config <json>` plus `--allowedTools` for the tools that never ask                               |
| Codex    | `thread/start` / `thread/resume` `config` `{"mcp_servers.mood-code": {…, tools: {<tool>: {approval_mode: "approve"}}}}` |
| OpenCode | `OPENCODE_CONFIG_CONTENT` when the instance's server starts (shared, so no project; the block names the scope); `permission_rules` ask for `mood-code_simulator_*` where they ask for `bash` |
| ACP agents | ACP `mcpServers` in `session/new`, `session/resume` and `session/load`                             |

When the project has a soul (`<project>/SOUL.md`), the block and the description of `project_soul_update` say when to update
it (`soul::CORE`) and when not (`soul::NOT_CORE`); the curator's prompt uses the same two texts. `memory_read` shows a
revision under a soul, and an update must send it back, so it never replaces a part the agent has not seen.

The block also gives the vault folder, so an agent that did not start the server can read the files.

A bot's chat and workers open with `OpenRequest.bot` (`{ botId, role }`). The host puts the `<bot>` block
(`bots/context.rs`: who the bot is, its `SOUL.md` and `MEMORY.md`, its skills by name and description, and for the chat
its projects with their folders, the worker rule and the triggers it came with)
in front of the Memory block on the first prompt, after a rewind or fork, and on any prompt where the block's hash
differs from the last one sent, so an edited soul or memory reaches the agent on its next turn. The memory tools show a
bot's notes (`bots/<handle>/`) only to that bot's own sessions (`--own-bot`), and on OpenCode, where threads share one
server, to none; the owner's Memory page and its graph list them all.

A bot's look around opens with the role `look`: Supervised, and `bots/look.rs` answers every request itself, so only
reading `git` and `gh` commands on the bot's own projects and repositories run and nobody is asked. A command the facts
in `agents/approval.rs` do not explain is refused. That only holds when every command reaches the app, so a look starts
Claude Code with `--strict-mcp-config`, `--setting-sources ""`, a fixed `--tools` list and an `ask` rule for `Bash`
(`claude/protocol.rs`), and `session_open` refuses every provider but Claude Code and Ollama: `codex app-server` and
the ACP agents apply the user's own allow rules and have no option to leave them out.

Every prompt says who it is for (`WorksFor` in `features/workspace/types.ts`): the owner, or a request with its access.
A bot's prompt without a mark is somebody else's at Supervised (`worksForOf` in `features/bots/caps.ts`), never the
owner's. What a bot tool may do follows from that turn (`worksFor`), not from the bot's own access, and the origin
travels on when a turn starts, resumes or wakes another. `session_send` gets it as `own_turn`, `shared` and `limited`: in a
thread that holds somebody else's prompts, the `<bot>` and Memory blocks leave out the notes, and the memory tools,
which ask the app before each call in any bot thread (`memory/mcp.rs`, `Gate`), are refused.

`limited` marks a turn for somebody else: its answers are public, so it must not read outside its folders without the
owner's approval (`agents/limits.rs`). A session whose `limited` changed is started again before the turn.

| Provider | How a limited turn is held                                                                             |
| -------- | ------------------------------------------------------------------------------------------------------ |
| Codex    | A permission profile per access level in the thread's `config` (`limited_config`), chosen with `permissions`; an allow rule in the owner's Codex config does not lift it. The owner's MCP servers, apps and plugins are off. An older Codex that does not answer with the profile is refused |
| Claude Code, Ollama | `--strict-mcp-config` and `--setting-sources ""`, and never above `acceptEdits`: `auto` and `bypassPermissions` read everything. Reading a `.env` file is denied everywhere, and every shell command asks when one is in the folder |
| Others   | Nothing holds them (`Capabilities.limits_reads` is false): refused unless the bot's `open_reads` is on |

`limits_reads` is true for the adapters where a run against a scratch file showed that a read, a symlink out of the
folder and a shell command are all blocked or asked.

The thread tools (`orchestration/tools.rs`, specs `desktop/0071` and `desktop/0086`)
come from the same server when `OpenRequest.threads` is set: the server gets `--threads <port> --thread-token <token>`
and forwards each call over loopback to the app (`orchestration/`), which hands it to the web view. OpenCode never
gets them, because its server is shared by every thread on the instance. Only `thread_create`, `thread_send` and
`project_ask` ask in the CLI; `thread_handoff` asks on a card in the app. The `automation_*` tools (spec `desktop/0087`) come with them:
`automation_list` and `automation_history` only read, and every other one waits for the user's yes on a card, whatever
the access level, because it lets an agent run later unwatched. The card's change is kept in Rust and applied once.

`project_ask` opens its sub-thread with `OpenRequest.asks`. Rust then locks the options (`SessionOptions::locked`), keeps
every turn `limited` to that project's folder whatever the page sends, denies `.env` files, and gives the agent only
`memory_search` and `memory_read` over that project's notes, so it needs an agent that `can_be_read_only`. Before each turn
`memory::check_asked` looks again whether the project, and every project inside its folder, still shares its memory.

Every memory tool call reads `memory-access.json` in the data folder (`memory/access.rs`): the page writes there which
projects use and share their memory. A missing or broken file refuses every call.

`thread_approve` answers a sub-thread's permission request for its parent's agent. `orchestration/policy.rs` decides,
from the facts each adapter gives in `agents/approval.rs` when it raises the request. A coordinator may allow only a
command or file change whose every input field, path and word the app knows and checked, whatever the tool is called;
everything else is `NotUnderstood` and stays with the user. So do protected files, elevated commands and requests that
only offer "always". The same facts decide an automation's always-allow rules (`automation/rules.rs`). Each adapter fills in these facts and makes its request ids with `unique_request_id`.

## Changing a parser

When a CLI changes its output, capture real lines from it in a scratch folder (never a real project) and add them to
the tests in `claude/parse.rs`, `claude/protocol.rs`, `codex/events.rs`, `codex/rpc.rs`, `opencode/events.rs` or
`acp/events.rs`. OpenCode serves its OpenAPI document at `/doc`; `muse acp --provider echo` answers without sign-in. For Codex, regenerate the
schema with `codex app-server generate-json-schema --out <dir>` and check enum strings against it.

## Adding a provider

1. A module in `src-tauri/src/agents/` with a `Kind` implementing `Provider`, a process or server type, a parser to
   `SessionEvent` and tests from real output. An ACP agent only needs an `AcpAgent` entry in `acp/kinds.rs` (launch line, install and sign-in hints, credential files) and an arm in the `acp_kinds!` macro in `mod.rs`. New ACP kinds are seeded turned off.
2. A variant in `AgentKind` (and `AgentKind::ALL`), an arm in `provider()`, and an arm in each `SessionHost`
   operation. `providers/` then seeds a default instance for it on the next start.
3. The `AgentKind` union in `src/lib/ipc.ts` and the agent choices in the UI.
