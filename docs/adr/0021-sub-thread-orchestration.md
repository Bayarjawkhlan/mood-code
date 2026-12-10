# 0021. Sub-thread tools reach the app over a loopback token bridge

- Date: 2026-12-10
- Status: Accepted

## Context

Agents in Mood Code threads should start, message, read and wait on other threads (spec `desktop/0071`). The tools
have to live on Mood Code's built-in MCP server, which each CLI starts as its own stdio child process
(`mood-code --memory-mcp`), outside the app. Thread state (items, queue, turns, worktrees) lives in the web view's
workspace store; the Rust side holds sessions and git, not threads. The alternatives were moving thread state into
Rust, a separate MCP server inside the app over HTTP, or the MCP process reading and writing `state.json`.

## Decision

- The app listens on `127.0.0.1` on a random port. Each thread with thread tools gets a random 256-bit token at
  session start; the MCP process gets `--threads <port> --thread-token <token>`, and the token alone names the
  calling thread. A call is one JSON line `{ token, tool, args }` answered by one line `{ text, isError }`.
- The app forwards the call to the web view over a Tauri channel and waits for `threads_reply` (60 s, or the wait
  plus 30 s for `thread_wait`). The web view runs the call against its store, as a user action would.
- The rules (which account, which provider, which access, cap and depth, the posted result) are pure Rust in
  `orchestration/policy.rs`, called through `threads_plan` and `threads_result`, so they are unit tested without a
  web view.
- OpenCode gets no thread tools: one server serves every thread on an instance, so it cannot carry a per-thread
  token.

## Why

- The web view already owns thread lifecycles (queue, turns, wake, sidebar); a second owner in Rust would need the
  whole thread model moved first.
- A token per thread keeps an agent from acting as another thread, and loopback keeps the port off the network.
- Keeping the policy in Rust gives one tested place for the decisions the handoff fixed (Q13, Q14).

## Cost

- Tool calls fail while the main window is loading; the agent sees "Mood Code is still loading".
- A long `thread_wait` holds a socket and a pending reply for up to 31 minutes; Codex gets `tool_timeout_sec` 1860
  so it does not give up first.
- The port and tokens live only in memory, so an agent process that outlives an app restart loses its thread tools
  until the thread's session is opened again.
