<div align="center">

<img src="apps/desktop/src-tauri/icons/128x128@2x.png" width="112" height="112" alt="Mood Code app icon">

# Mood Code

**Coding agents, a code editor and a terminal in one small desktop window, with a phone app to steer it.**

[![CI](https://github.com/Bayarjawkhlan/mood-code/actions/workflows/ci.yml/badge.svg)](https://github.com/Bayarjawkhlan/mood-code/actions/workflows/ci.yml)
[![Releases](https://img.shields.io/github/v/release/Bayarjawkhlan/mood-code?include_prereleases&label=release)](https://github.com/Bayarjawkhlan/mood-code/releases)

[Features](#features) · [Download](#download) · [Build from source](#build-from-source) · [Repository](#repository) ·
[Docs](#docs)

<img src="apps/web/public/shots/hero-1x.webp" width="1280" alt="Mood Code with the thread list on the left, a Claude Code thread in the middle and the Git panel on the right">

</div>

People who code with agents tend to run a harness and an editor side by side: two Electron apps and two Chromium
runtimes. Mood Code puts both, plus a terminal, in one Tauri window. It's open source and has no account, no relay and
no telemetry.

## Features

### Agents

- **Many agents, one composer.** Claude Code, Codex, OpenCode, Gemini CLI and Muse Code, plus Cursor, Qwen Code,
  MiniMax, Grok, Kiro, Kimi, Cline, Pi and any custom ACP agent you add. Ollama runs Claude Code on local models.
- **Threads in parallel.** Open as many thread splits as fit side by side. Each thread can run in its own git worktree.
- **Four access levels.** Supervised, Auto-accept edits, Auto and Full access. Approvals and the agent's questions show
  inline.
- **Inbox.** Threads that need you, threads that are working, and finished ones you haven't read, across every project.
- **Find sessions.** Search the sessions Claude Code, Codex, OpenCode, Cursor and Gemini CLI kept on your computer, and
  import them as threads, resuming in the same CLI session where it can.
- **Automations.** Agents that run on a timer, a GitHub event or a web call, each run kept in its automation's history.
- **Bots.** A named agent with its own soul, memory and chat. It acts on a schedule or a GitHub event, such as a failed
  CI run or an `@mention`, and hands code work to workers in their own worktrees.
- **Memory.** A Markdown vault your agents keep and you can browse, edit and undo on the Memory page.
- **Agent Hub.** Skills, instructions, hooks and MCP configs for every agent, editable in one place and kept in sync.
  Install a skill from a link after reviewing it.

### Editor and terminal

- **Editor.** CodeMirror 6 with tabs, diffs, ⌘P and ⌘F.
- **Language plugins.** One click installs a formatter, a language server and a linter for each language, from pinned,
  checksummed downloads.
- **Terminal.** PTY tabs per project, with command suggestions from your local history.
- **Git.** Changes, commits, branches, pull requests and review notes on diff lines.
- **Themes.** Nineteen dark and light themes, plus imported VS Code themes and file icon themes.

### Everywhere else

- **Phone app** (iOS and Android). Pair by QR over an encrypted, direct link, then read and drive threads, answer the
  Inbox, steer automations and open terminals while your Mac sits on the desk.
- **Environments.** Another computer running Mood Code becomes a place to run threads, or lends this one memory and
  CPU.
- **Activity monitor and open ports.** See what each thread and terminal costs in CPU and memory, and stop a runaway
  dev server.
- **Usage.** Usage meters for Claude and Codex, and a dashboard of cost and tokens from each CLI's own logs.
- **Languages.** English and German.

## Download

Get the latest build from [GitHub Releases](https://github.com/Bayarjawkhlan/mood-code/releases/latest):

| Platform | File |
| --- | --- |
| macOS, Apple silicon | `Mood.Code_<version>_aarch64.dmg` |
| macOS, Intel | `Mood.Code_<version>_x64.dmg` |
| Windows x64 | `Mood.Code_<version>_x64-setup.exe` or `.msi` |
| Linux x64 | `.AppImage`, `.deb` or `.rpm` |

Once installed, the app updates itself from Settings → About.

- The macOS builds aren't signed yet: macOS blocks the first launch until you right-click the app and choose Open.
- The Windows builds aren't signed either, so SmartScreen warns on the first run.
- The Linux builds need glibc 2.39 or later (Ubuntu 24.04 and newer).
- On Intel Macs, dictation offers only the Whisper models: the Parakeet models need ONNX Runtime, which has no Intel
  Mac build.

The phone app isn't in the App Store or Google Play yet.

## Build from source

You need:

- Node 24 or later
- pnpm
- Rust (stable)
- at least one signed-in agent CLI, such as `claude` or `codex`

```sh
pnpm install
pnpm desktop                                  # the desktop app (tauri dev), on its own dev data
MOOD_CODE_DATA_DIR=/tmp/mood-dev pnpm desktop # the same, with a throwaway data folder
```

`pnpm desktop` and `pnpm tauri build --debug` make **Mood Code Dev**. Its data is in `~/.mood-code-dev` and in an app data
folder ending in `.moodcode.dev`, so it never opens the installed app's threads, bots or memory.

`MOOD_CODE_DATA_DIR` works in dev and release builds. The app keeps `state.json` and its scratch folders there, so
use it whenever you test and your threads stay untouched.

| Command | What it does |
| --- | --- |
| `pnpm desktop` | Runs the desktop app |
| `pnpm dev:web` | Runs the website |
| `pnpm native:ios`, `pnpm native:android` | Builds and runs the phone app |
| `pnpm check` | Runs format, lint, types, tests and builds for the whole repo; must pass before a change is done |

## Repository

A pnpm workspace with three apps and a shared protocol:

| Path | What it is |
| --- | --- |
| [`apps/desktop`](apps/desktop) | The desktop app: React frontend, Rust backend (Tauri 2) |
| [`apps/native`](apps/native) | The phone app: Expo, iOS and Android |
| [`apps/web`](apps/web) | The website, prerendered to static pages |
| [`packages/protocol`](packages/protocol) | The messages between the desktop and the phone |

## Docs

- [AGENTS.md](AGENTS.md): the place to start. Each app has its own.
- [docs/PRD.md](docs/PRD.md): what the product does today.
- [docs/knowledge/architecture.md](docs/knowledge/architecture.md): how the apps fit together.
- [GLOSSARY.md](GLOSSARY.md): the names a user sees.
- `docs/adr/`: decisions.
- [Desktop release](apps/desktop/docs/knowledge/release.md): cutting a release and how the updater works.
