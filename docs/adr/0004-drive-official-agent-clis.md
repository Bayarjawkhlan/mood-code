# 0004. Drive the official agent CLIs instead of calling model APIs

- Date: 2026-12-04
- Status: Accepted

## Context

Mood Code needs Claude and Codex (later Gemini and Grok) agents. It could call model APIs with the user's keys and run
its own agent loop, or drive the official CLIs.

## Decision

Spawn the official CLIs in headless JSON mode (`claude -p --output-format stream-json`, `codex exec --json`) and map
their events to one `AgentEvent` type. Move to ACP (Agent Client Protocol) when each CLI supports it well.

## Why

- Users keep their subscriptions, sign-in, tools, MCP servers, skills and settings with no setup in the app.
- No agent loop, tool sandbox or prompt engineering to maintain.
- Each CLI's own session id gives conversation memory through `--resume` / `exec resume`.

## Cost

- Output formats belong to the CLIs and can change; each adapter is covered by tests built from real output.
- Permissions are chosen up front per run (access level), not answered interactively, until ACP lands.
- Billing terms for headless use are set by each vendor and can change. Re-check them before relying on a
  subscription for headless runs.
