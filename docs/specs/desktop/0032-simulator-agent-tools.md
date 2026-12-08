# 0032. Simulator tools for agents

**Date**: 2026-12-08
**Status**: Proposed
**UI**: yes (settings only)

## Summary

Agents in Mood Code threads get tools to drive an iOS simulator (Android later): list and boot simulators, install and
launch an app, tap, type, swipe, read the screen and take screenshots, so an agent can test what it built. The simulator
still opens in its own window, as today; screenshots the agent takes show in the chat.

## Context

The owner's request of 2026-12-08, item 13 ("a thread can open a small emulator to test its own work", with a T3 Code
screenshot of a phone simulator floating over a thread). Settled in Q22 ("only the agent tools; the current simulator
window is fine"), Q32 and Q33. T3 Code drives devices with the `agent-device` CLI. Spec `desktop/0020` already finds
Xcode and lists simulators; spec `desktop/0012`'s built-in MCP server already serves memory tools to every provider.

## Requirements

**Acceptance criteria**:
- **AC-1 Tools**: Mood Code's built-in MCP server adds `simulator_list`, `simulator_boot`, `simulator_install_app`,
  `simulator_launch_app`, `simulator_open_url`, `simulator_snapshot` (the accessibility tree with element refs),
  `simulator_tap` (by ref or point), `simulator_type`, `simulator_swipe`, `simulator_press` (home, back, keys),
  `simulator_screenshot` (returns the PNG as an image result) and `simulator_shutdown`. Every provider that takes MCP
  servers gets them.
- **AC-2 Engine**: the tools run Callstack's MIT `agent-device` CLI (or, if it proves unfit, `simctl` plus the smallest
  helper that can tap and type), downloaded into Mood Code's data folder on first use, version-pinned and checksummed
  like the Ruff and shfmt downloads.
- **AC-3 Window**: booting opens the simulator in its own window as spec 0020 does; nothing renders inside Mood Code.
- **AC-4 Chat**: a simulator tool call shows as a tool card naming the action and device; a screenshot result shows the
  image inside the card, clickable into the image viewer (spec 0028).
- **AC-5 Switch**: Settings → Simulators gets **Agents can use simulators** (on by default when Xcode is ready), with
  the engine's version or "Downloads on first use". Off removes the tools from new threads.
- **AC-6 Access levels**: under Supervised the tool calls ask like other tools; boot, tap and type never touch project
  files.
- **AC-7 Android**: the same tools for Android emulators via `adb` when the Android SDK is ready (second step; may land
  later).

## Decision

Extend the existing MCP server instead of shipping a second one, so every provider gets the tools with no new config.

## Build plan

1. Engine download and wrapper in Rust with tests for argument building (AC-2).
2. MCP tools (AC-1, AC-6) and the setting (AC-5).
3. Tool card and screenshot rendering (AC-4). German strings, PRD line.
4. Android (AC-7).
