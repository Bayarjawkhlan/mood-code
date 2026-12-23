# IPC

The frontend and Rust talk only through Tauri commands, one channel per streaming command, and a few global events.

| Kind          | Use for                                         | Example                               |
| ------------- | ----------------------------------------------- | ------------------------------------- |
| Command       | Request and response                            | `read_file`, `git_status`             |
| Channel       | A stream that belongs to one call or one object | `session_open` → `SessionEvent`s      |
| Global event  | Broadcasts with no single caller                | `fs-changed` with paths               |

- A channel can outlive its command. `session_open` stores its channel on the session, and every later event for that
  session (from `session_send`, `session_interrupt`, …) arrives on it. Opening the session again replaces the channel,
  so a remounted view calls `session_open` once more instead of keeping the old channel.
- Rust can also call into the web view: the page attaches a channel (`remote_attach`), Rust sends a request with an
  id on it, and the page answers with a command (`remote_reply`). Rust times the request out and answers for the page
  while none is attached; `on_page_load` drops the channel when the page reloads.
- Command names are `snake_case` in Rust and called through camelCase wrappers in `src/lib/ipc.ts`
  (`ipc.readFile`). Arguments are camelCase on the JS side; Tauri maps them to snake_case parameters.
- Every wire type has one definition per side: the Rust struct and its TypeScript type in `ipc.ts`. Keep them in step
  in the same commit.
- App commands need no capability entry; plugin APIs do (`src-tauri/capabilities/default.json`).
- Paths cross IPC as absolute strings. The frontend joins paths only with `joinPath` from `features/files/paths.ts`.
- The CSP in `tauri.conf.json` exists because any script in the web view can call file and process commands; its
  `style-src` nonce stays off, since a nonce voids the `'unsafe-inline'` that shiki, xterm and Radix need.
- `frame-src` allows only the `mood-preview` (`workspace/preview.rs`) and `mood-plugin` (`user_plugins/serve.rs`)
  schemes, so a page in its sandboxed frame cannot navigate to the web; a test in `preview.rs` keeps it that way.
- Preconnect, DNS prefetch and WebRTC ignore a frame's CSP in WebKit. `user_plugins/lockdown.rs` blocks the first two
  with a content rule list (macOS only) and `FRAME_SCRIPT` in `app/window.rs` removes WebRTC from every frame.
