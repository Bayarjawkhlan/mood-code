# 0011. Providers: Claude, Codex, OpenCode, Gemini and Muse Code

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Mood Code drives five agent CLIs: Claude Code, Codex (GPT), OpenCode, Gemini CLI and Muse Code. Settings gets a
Providers page like T3 Code's: a list of provider instances with an on/off switch and a detail page for each (path,
config folder, launch arguments, environment, models). Usage meters stay for Claude and Codex only.

## Context

Owner's answers of 2026-12-07: the provider list is exactly OpenCode, Gemini, Claude, GPT (Codex) and Muse Code; no
Grok, Antigravity or Pi; no special API-key or local-model UI (OpenCode handles its own providers). OpenCode is driven
through `opencode serve`. Screens: T3's Providers page (list + detail: status, display name and colour, usage access,
binary path, CLAUDE_CONFIG_DIR / CODEX_HOME, launch arguments, environment variables, models with favourites, order,
hidden, custom models, fast mode) and its "Add provider" wizard (Provider → Identity → Config).

Installed on the owner's Mac: Claude Code 2.1.337, Codex 0.172.0, OpenCode 1.19.6 (`opencode serve`, `opencode acp`),
Muse Code 0.1.0 (`/Users/bayarjavkhlan/.local/bin/muse`; headless `muse exec --json` JSONL events, `muse resume`,
`--model`, `--reasoning-effort`, `--workspace`, `--image`; Meta provider). Gemini CLI is not installed. Today:
Claude via stream-json control protocol, Codex via `codex app-server` (`src-tauri/src/agents/`), accounts and usage in
`accounts.rs` / `usage.rs`, Settings → Accounts.

## Requirements

**Acceptance criteria**:
- **AC-1 Provider kinds**: `claude`, `codex`, `opencode`, `gemini`, `muse`. Each kind maps the shared session
  operations (start, send, stop, resume, fork, rewind, side question, approvals, access levels, model and effort)
  onto its CLI; an operation a CLI cannot do is hidden in the UI for that session (for example no fork), never faked.
- **AC-2 OpenCode**: One `opencode serve` process per OpenCode instance, started lazily on a free localhost port,
  stopped on quit. Sessions, prompts, abort, fork and revert through its HTTP API; live updates from its event
  stream; models from its provider/model list (whatever providers the owner connected in OpenCode). Access levels map
  to OpenCode permission settings for the session (`edit`, `bash` ask / allow); approvals through its permission
  events.
- **AC-3 Gemini**: Gemini CLI in ACP mode (`gemini --experimental-acp`, or the flag the installed version uses):
  sessions, streaming, tool calls and approvals over ACP; access levels → Gemini approval modes (default, auto_edit,
  yolo). When `gemini` is missing the provider shows "Not installed" with `npm i -g @google/gemini-cli` and a
  "Sign in" step that runs `gemini` in a terminal tab.
- **AC-4 Muse Code**: Through `muse exec --json` per turn with `muse resume <uuid>` semantics for follow-ups (or a
  long-lived mode if `muse --help` offers one); model and reasoning effort passed through; access levels mapped to
  Muse's sandbox / policy options (verify with `muse sandbox --help`); unsupported operations hidden (AC-1).
- **AC-5 Providers page**: Settings → Providers replaces Settings → Accounts. Left: instances (logo, display name,
  version, "Authenticated · ‹plan›" / "Not signed in" / "Not installed" / "Disabled", switch). Right: detail —
  Status; Display name + colour; Usage access (Claude, Codex only); Runtime: binary path, config folder
  (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, OpenCode `XDG_CONFIG_HOME`/data dir, `GEMINI_CLI_HOME` or equivalent, Muse's
  config dir), launch arguments; Environment variables (values marked secret are stored in the macOS keychain, never
  in the state file); Models: filter, favourites (star), order (up/down), show/hide in picker, "Add custom model",
  fast mode marker where the CLI supports it; Delete instance (not for the last instance of a kind). "Checked Nm ago"
  with refresh re-detects versions and sign-in.
- **AC-6 Add provider wizard**: Step 1 Provider (Claude, Codex, OpenCode, Gemini, Muse Code cards), step 2 Identity
  (display name, colour, config folder — a new folder for a second account), step 3 Config (sign in by running the
  CLI's own login in a terminal tab; detects success). Existing accounts migrate into instances unchanged.
- **AC-7 Model picker**: Lists enabled instances and their visible models in the saved order with favourites first.
  Usage meters show only for Claude and Codex instances.
- **AC-8 Everything else keeps working per kind**: commit messages (spec 0005 setting may pick any instance),
  schedules (spec 0009) and memory (spec 0012) accept any instance.

## Decision

A `Provider` trait in `src-tauri/src/agents/` with one module per kind (`claude/`, `codex/`, `opencode/`,
`gemini/` (ACP client), `muse/`); the host dispatches by instance kind. One generic ACP client module so Gemini (and
any later ACP agent) shares it. Instances replace accounts in state with a migration (`AccountRef` → `InstanceRef`).

## Build plan

One builder (wave 3), possibly split: B1 = trait + OpenCode + Muse + migration; B2 = ACP client + Gemini; B3 =
Providers settings UI + wizard + picker. Owns `src-tauri/src/agents/**`, `accounts.rs`, `usage.rs`,
`src/features/models/**`, Settings → Providers. Live tests only in `/tmp` scratch folders with the cheapest model of
each provider; Gemini live tests are owed until the owner installs it (do not install it).

## Critical test scenarios

1. OpenCode session in `/tmp`: prompt → streamed reply; stop; fork → new session with history (AC-2).
2. Muse session: prompt, follow-up resumes the same Muse session (AC-4).
3. Add provider → Claude → new config folder → sign in → second Claude instance with its own usage (AC-6).
4. Hide a model → gone from the picker; star one → first (AC-5, AC-7).
