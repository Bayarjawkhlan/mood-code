# 0013. Formatters page, built-in formatters per language and custom formatters

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Mood Code formats ten languages out of the box, one built-in formatter each. Tools that are small and single-file
(Ruff, clang-format, shfmt, google-java-format) are downloaded into Mood Code's own folder the first time they are
needed, never bundled. Tools that belong to a language's own toolchain (rustfmt, gofmt, swift-format, CSharpier,
ktlint) are used from the Mac, and Mood Code shows the command that installs them. A new Settings → Formatters page
shows what is used for each language and lets the user add their own formatter commands.

## Context

The owner's decisions of 2026-12-07. Terms: **Formatter** and **Custom formatter** in `GLOSSARY.md`. Before this
spec, `formatter.rs` resolved a project's own Prettier or Biome, the bundled Prettier, rustfmt, gofmt and Ruff, and
installed missing tools by running shell installers (`curl … | sh`, `brew install go`) after a project scan. That
covered three languages, ran third-party scripts, and gave no way to choose or switch off a formatter.

## Requirements

**User stories**:
- As a developer, I want a file in any of the ten common languages to format on save without setting anything up.
- As a developer, I want to see and choose which formatter runs, and to add my own for other file types.

**Acceptance criteria**:
- **AC-1 Built-ins**: one built-in per language: Prettier (JS, TS, JSX, TSX, CSS, SCSS, Less, HTML, JSON, YAML,
  Markdown; the project's own Prettier or Biome when present, else the bundled Prettier), Ruff (Python), rustfmt
  (Rust), gofmt (Go), google-java-format (Java), clang-format (C, C++), CSharpier (C#), swift-format (Swift), ktlint
  (Kotlin), shfmt (shell). Black and other alternatives only through custom formatters.
- **AC-2 Pinned downloads**: Ruff, clang-format, shfmt and google-java-format download from official sources only
  (GitHub releases of astral-sh/ruff, mvdan/sh, google/google-java-format; the PyPI `clang-format` wheel, of which
  only the binary is extracted) for the Mac's architecture into `<data dir>/formatters/<tool>/<version>/`. Versions,
  URLs, sizes and sha256 checksums are constants; a download whose checksum does not match is discarded and nothing
  is installed. Network and file work run in Rust, with progress streamed to the UI.
- **AC-3 Install prompt**: the first time a file is formatted and its downloadable tool is missing, the formatter
  alert in the right sidebar offers **Install <tool> (<size>)**; Settings → Formatters has the same button. Each
  Install button shows the download size.
- **AC-4 Uninstall**: only downloaded tools have Uninstall. It asks first and deletes only
  `<data dir>/formatters/<tool>/`, and is refused while that tool is downloading. System tools are never removed or
  changed.
- **AC-5 Own copy first**: once Mood Code's copy of a downloadable tool is installed it is used even when the same
  tool is on the PATH; until then the system one is used.
- **AC-6 Toolchain formatters**: rustfmt, gofmt, swift-format (standalone, or Xcode 16+'s through `xcrun`), CSharpier
  and ktlint are used from the system. When one is missing, the alert and its Settings row show the install command
  with **Copy** and **Run in terminal** (a new terminal tab that runs it). The old auto-run shell installers are gone.
- **AC-7 Settings → Formatters**: a page with search keywords. One row per language: the formatter used, where it was
  found (path, "bundled" or "project's own"), its version, installed or missing, Install/Uninstall, and a **Use for
  formatting** switch. A switched-off formatter is skipped. A project's own Prettier or Biome has its own switch and
  can only be switched off.
- **AC-8 Declined prompts**: the per-project "Not now" choices are listed on the page, by project, and can be reset.
- **AC-9 Custom formatters**: **Add formatter** asks for a name, file types (extensions such as `.ts, .tsx` and exact
  names such as `Dockerfile`) and a command; **Choose file…** fills the command with a program picked on disk. Each
  can be edited, switched off, deleted and dragged to reorder; the higher one wins when two claim a file. They apply
  in every project and persist in the settings slice of `state.json`.
- **AC-10 Custom command contract**: the command gets the file's text on stdin and prints the formatted text on
  stdout. `{file}` passes the file path, never spliced into the shell string: the path travels in the environment
  variable `MOOD_CODE_FILE` and `{file}` becomes a reference to it quoted for where it stands (bare, inside `"…"` or
  inside `'…'`). After `$(`, a backtick, `$'` or a `#` comment, `{file}` is refused with an error that points to
  `"$MOOD_CODE_FILE"`. The command runs in the project root (the file's folder outside a project) with a 20 s timeout. A
  failure, empty output or more than 32 MB of output (any formatter) toasts the command's stderr or the reason and
  leaves the text unchanged.
- **AC-11 Priority**: for a file, the project's own formatter (Prettier or Biome, when switched on), then the first
  enabled custom formatter whose types match, then the built-in for its language (when switched on), else none.

## Decision

Resolution stays in Rust (`formatter/`), stateless: each `format_resolve` / `format_text` call carries the user's
formatter settings (custom list, switched-off tools, project switch). The bundled Prettier still runs in the web view.
Downloads are plain HTTPS GETs with `reqwest` (connect and stall timeouts; redirects only over https to GitHub's and
PyPI's own hosts), hashed while streaming, extracted with the `flate2`, `tar` and `zip`
crates, then moved into place in one rename.

## Feature design

**Data model** (settings slice, `state.json`):
- `customFormatters: Array<{ id, name, fileTypes: string[], command, enabled }>`: order is priority.
- `disabledFormatters: Array<FormatterTool>`: built-ins switched off.
- `useProjectFormatter: boolean` (default true).
- `formatter.declined: Record<projectId, FormatterTool[]>` (existing slice).

`FormatterTool`: `prettier | ruff | rustfmt | gofmt | googleJavaFormat | clangFormat | csharpier | swiftFormat |
ktlint | shfmt`.

**Pinned releases** (`formatter/download.rs`):

| Tool | Version | Source | arm64 size |
|---|---|---|---|
| Ruff | 0.17.6 | `github.com/astral-sh/ruff/releases` `ruff-<arch>-apple-darwin.tar.gz` | 9.5 MB |
| shfmt | 3.15.0 | `github.com/mvdan/sh/releases` `shfmt_v3.15.0_darwin_<arch>` | 3.5 MB |
| google-java-format | 2.0.0 | `github.com/google/google-java-format/releases` `google-java-format_darwin-arm64` | 31.5 MB |
| clang-format | 23.1.5 | PyPI `clang_format-23.1.5-py2.py3-none-macosx_*.whl`, member `clang_format/data/bin/clang-format` | 1.6 MB |

google-java-format publishes no Intel Mac build; on Intel the row says so and suggests a custom formatter.

**IPC**:

| Command | Inputs | Output | Errors |
|---|---|---|---|
| `format_resolve` | root, path, config | `{ source: project\|custom\|builtin\|none, name, tool? }` | |
| `format_text` | root, path, text, config | formatted text | `FormatError` (`missing`, `failed`, `timedOut`, `unsupported`) |
| `formatters_status` | root? | per tool: path, source, version, download info; the project's own formatter | |
| `formatter_download` | tool, progress channel | status of the tool | checksum, network, unsupported arch |
| `formatter_uninstall` | tool | status of the tool | not a downloadable tool |

**Key invariants**:
- Uninstall removes only a folder under `<data dir>/formatters/` named by a constant.
- A file path never becomes part of a shell string.
- A tool reported as installed by Mood Code always matched its checksum.

**Critical test scenarios** (Rust unit tests, no network, temp dirs only):
- Priority project → custom → built-in, and switches, verifies **AC-11**, **AC-7**.
- File-type matching for extensions, multi-dot extensions and exact names, verifies **AC-9**.
- Checksum mismatch rejects; tar.gz and zip extraction pick only the binary, verifies **AC-2**.
- Own copy preferred over a PATH copy, verifies **AC-5**.
- Custom command: stdin to stdout, `{file}` with spaces and quotes, failure stderr, timeout, empty output, verifies
  **AC-10**.

## Build plan

1. Spec and docs, then split `formatter.rs` into `formatter/` (prettier config, resolution, runner), **AC-1**.
2. Built-in table, toolchain lookup and version probes, `formatters_status`, **AC-1**, **AC-6**, **AC-7**.
3. Pinned downloads with checksum, extraction, uninstall, own-copy preference, **AC-2**, **AC-4**, **AC-5**.
4. Custom formatter matching and execution, priority, **AC-9**, **AC-10**, **AC-11**.
5. Frontend: settings fields and parsing, formatter utils, alert (install with size, copy, run in terminal),
   **AC-3**, **AC-6**, **AC-8**.
6. Settings → Formatters page: language rows, project row, declined list, custom formatter list and dialog, **AC-7**,
   **AC-8**, **AC-9**.
7. Verify in an isolated debug build (port 1433, temp data dir): install, format and uninstall shfmt; add a custom
   formatter; check priority.

## Consequences

**Positive**:
- Ten languages format with no setup for the four downloadable tools; no third-party install scripts run.

**Negative / tradeoffs**:
- Pinned versions age; bumping one means new URLs, sizes and checksums in `download.rs`.
- Toolchain formatters still need the user to install a toolchain.
- The alert now appears on the first format of a file whose tool is missing, not after a project scan.

**Neutral**:
- New crates: `tar`, `zip` (deflate only); `flate2` was already in the tree.
