# 0014. "Session" is renamed "Thread"

- Date: 2026-12-07
- Status: Accepted

## Context

Mood Code called one conversation with an agent CLI a session: the row in the left sidebar, its page, its splits,
sub-sessions, the Settings page for them and the keys in `state.json`. The agent CLIs use the same word for their own
conversation (Claude's `session_id` and `--resume`, OpenCode's `/session`, ACP's `session/new`), so one word meant
both the app's conversation and the CLI's. The owner asked for the change: "change understanding of session to
thread, no more session".

## Decision

Mood Code's conversation is a **thread** everywhere the app owns the word: the glossary, the PRD and the rules, every
user-visible string, the frontend code (`features/threads/`, `Thread`, `SubThread`, `threadId`, the `/threads/$threadId`
routes, the `thread.*` shortcut command ids) and the saved state.

"Session" stays only where it means something else:

- The provider CLI's own session: its id and resume id (Claude's `session_id`, `--resume`, `pendingStart.sessionId`,
  `providerSessionId`), OpenCode's `/session` API and ACP's `session/*` methods.
- The agent host in Rust (`src-tauri/src/agents/`), which manages the CLI process and its session for a thread:
  `SessionHost`, `SessionEvent`, `SessionOptions`, the `session_*` commands with their `sessionId` argument (the
  thread's id) and their wrappers in `ipc.ts`, the `'session'` approval answer and the `moveSession` and
  `allowForSession` capabilities. The memory module's per-CLI server (`SessionMemory`) and the text the agent and
  the curator model read keep the word too, since the agent knows its conversation as a session.
- Provider rate-limit vocabulary: Claude reports its 5-hour window as `"session"`; the UI calls it "5-hour".
- Generic meanings: shell sessions in terminal tests, the macOS event-source session state, `sessionStorage`.
- Specs and ADRs before this one, which are records of their time and keep their text.

Rust names follow one rule per category:

- Agent host commands, events and types (`agents/`): keep `session`; they are about the CLI side of a thread.
- Commands outside the agent host that take the app's id (`scratch_dir`, `scratch_remove`, `limit_resume_set`,
  `limit_resume_clear`, `checkpoint_*`): their argument is `thread_id`; the command names had no "session" in them.
- User-visible error text, wherever it is: "thread" when it names the app's conversation, "session" only when it
  names the provider's (for example "Could not find that prompt in the OpenCode session").

## Saved state

`STATE_VERSION` goes from 4 to 5. On load, `persist.ts` renames the old keys before parsing, reading an old key only
when its new key is missing; the next save writes only the new keys:

| Where                     | Old                                       | New                                     |
| ------------------------- | ----------------------------------------- | --------------------------------------- |
| `workspace`               | `sessions`, `lastSessionId`               | `threads`, `lastThreadId`               |
| each project              | `sessionDefaults`                         | `threadDefaults`                        |
| each thread               | `subSessions`                             | `subThreads`                            |
| each item                 | `kind: 'subSession'`, `subSessionId`      | `kind: 'subThread'`, `subThreadId`      |
| `settings`                | `confirmDeleteSession`, `newSessionProject` | `confirmDeleteThread`, `newThreadProject` |
| `shortcuts.overrides`     | `session.*` command ids                   | `thread.*`                              |
| `splits.splits[]`         | `sessionId`                               | `threadId`                              |
| `schedules.schedules[]`   | `chatSessionId`, `history[].sessionId`    | `chatThreadId`, `history[].threadId`    |

No Rust code reads these keys (`fs.rs` reads only `workspace.projects`, `providers.rs` only the legacy `accounts`).
Files on disk keep their names and places: scratch folders (`scratch/<id>`) and checkpoint refs are keyed by the same
ids as before.

## Why

- One word per meaning. With the CLI's conversation still a session, "thread" removes the ambiguity in code, docs
  and support questions, and matches the word Codex and other agent apps use for a conversation.
- Keeping `session` in the agent host keeps the code that speaks each CLI's protocol close to that protocol's words.
- Migrating on load, and bumping the version, keeps every saved thread: an older build refuses a version 5 file and
  backs it up instead of loading it without threads and saving an empty list over it.

## Cost

- The agent host takes a `sessionId` that is a thread's id, so readers of `agents/` and `ipc.ts` have to know the
  rule above (stated in [agents.md](../../apps/desktop/docs/rules/rust/agents.md)).
- `persist.ts` carries the key migration for as long as version 4 files may exist.
- A downgrade to a build before this change starts fresh, with the state kept as a backup file.
- Older specs and ADRs say "session" for what is now a thread.
