# IPC

The frontend and Rust talk only through Tauri commands, one channel per streaming command, and a few global events.

| Kind          | Use for                                         | Example                       |
| ------------- | ----------------------------------------------- | ----------------------------- |
| Command       | Request and response                            | `read_file`, `git_status`     |
| Channel       | A stream that belongs to one call               | `agent_run` → `AgentEvent`s   |
| Global event  | Broadcasts with no single caller                | `fs-changed` with paths       |

- Command names are `snake_case` in Rust and called through camelCase wrappers in `src/lib/ipc.ts`
  (`ipc.readFile`). Arguments are camelCase on the JS side; Tauri maps them to snake_case parameters.
- Every wire type has one definition per side: the Rust struct and its TypeScript type in `ipc.ts`. Keep them in step
  in the same commit.
- App commands need no capability entry; plugin APIs do (`src-tauri/capabilities/default.json`).
- Paths cross IPC as absolute strings. The frontend joins paths only with `joinPath` from `features/files/utils.ts`.
