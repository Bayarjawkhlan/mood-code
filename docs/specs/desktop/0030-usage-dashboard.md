# 0030. Usage dashboard: cost and tokens from the providers' logs

**Date**: 2026-12-08
**Status**: Proposed
**UI**: yes

## Summary

The top bar's usage button keeps its popup with each account's remaining limits and gains an **Open usage dashboard**
button. The dashboard is a full-window dialog, like T3 Code's, with Cost, Tokens and Limits tabs over 24 hours, 7, 30
or 90 days. Its numbers come from the agent CLIs' own log files on this Mac, so they count every session, not only
Mood Code's; cost is an estimate at API prices.

## Context

The owner's request of 2026-12-08, item 9 ("add those tokens and cost usage dashboards"), with two T3 Code screenshots:
`Usage / All environments / All providers`, range tabs, Cost / Tokens / Limits, a big total ("$4,512.53, 406 sessions
· API estimate"), per-provider line, a daily area chart, Totals (processed, cached input, uncached input, output, cache
savings), Cost by type bar (input, cache read, cache write, output), and a Breakdown table by Model or Day (#, model,
cost, share, tokens). Settled in Q16 ("first a popup with the usage percentages, then a button that opens the dialog
with all the tabs"), Q17, Q27 (read the logs) and Q28 (Claude and Codex, plus Muse, OpenCode and Gemini if possible).

## Requirements

**Acceptance criteria**:
- **AC-1 Entry**: the usage popup keeps today's meters and gets **Open usage dashboard** at its bottom; Settings → Usage
  gets the same button; a command **Open Usage Dashboard** in the palette.
- **AC-2 Dialog**: breadcrumb `Usage / All providers ▾` (provider filter), range tabs **Past 24h**, **7 days**,
  **30 days** (default), **90 days**, mode tabs **Cost**, **Tokens**, **Limits**, a refresh button and close (Esc).
- **AC-3 Cost tab**: the total cost with the session count and "API estimate"; one line per provider (sessions, share,
  tokens, cost); a daily cost area chart (hourly for 24h); Totals (processed tokens, cached input, uncached input,
  output, cache savings = what cached input would have cost uncached); Cost by type bar and legend; Breakdown table by
  **Model** or **Day** with rank, provider icon, name, a share bar, cost, share and tokens.
- **AC-4 Tokens tab**: the same layout counting tokens: total processed tokens, daily processed tokens chart, Tokens by
  type, the same Breakdown.
- **AC-5 Limits tab**: today's per-account limit meters (the popup's content, larger).
- **AC-6 Sources**: Claude Code from `~/.claude/projects/**/*.jsonl` (and each Claude account's config folder),
  counting each assistant message once (by message id + request id) with its model and its input, cache write, cache
  read and output tokens. Codex from `~/.codex/sessions/**/*.jsonl` (and each Codex account's `CODEX_HOME`), from its
  token count events per turn. OpenCode, Gemini CLI and Muse Code are read when their local logs record tokens per
  model; a provider with no readable logs is left out of the filter, not shown as zero.
- **AC-7 Prices**: cost = tokens × a bundled price table per model (input, output, cache write, cache read), sourced
  from LiteLLM's MIT `model_prices_and_context_window.json` plus the newest Claude and OpenAI models; a model with no
  price counts its tokens and shows "—" for cost.
- **AC-8 Speed**: scanning runs in Rust off the main thread, caches per file (size + mtime) in the app data folder, and
  a refresh reads only new or changed files. The dialog shows a skeleton while the first scan runs.
- **AC-9 Numbers**: compact formats (`11.1B`, `261K`, `$4,512.53`, `<0.1%`) follow the app's language.

## Decision

A Rust `usage/` scanner per provider producing one record shape (time, provider, model, session, token kinds), an
aggregate command per range and filter, and a frontend dialog with a small SVG area chart (no chart library).

## Build plan

1. Rust scanners for Claude and Codex with tests on captured lines; the file cache (AC-6, AC-8).
2. Price table and cost maths with tests (AC-7).
3. Aggregation command (AC-3, AC-4).
4. Dialog, chart, popup button, Settings button, command (AC-1–5, AC-9).
5. OpenCode, Gemini and Muse scanners where their logs allow (AC-6). German strings, PRD line.
