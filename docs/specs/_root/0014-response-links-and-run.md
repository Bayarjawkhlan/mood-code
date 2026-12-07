# 0014. Clickable file paths and Run buttons in agent responses

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

File paths in an agent's reply become links when the file really exists: a path in inline code, a Markdown link to a
path, and the file named on a tool card (Read, Edit, Write). Clicking one opens the file in the editor, jumps to the
line when the path ends in `:42`, and shows it selected in the Files tree. Shell code blocks get a Run button that
opens a terminal in the session's folder, named after the command, and runs it.

## Context

The owner's decisions of 2026-12-07. Agents name files all the time ("I changed `src/greet.ts:42`"), and today the
user has to find each one by hand in the tree or with ⌘P. Shell snippets have to be copied into a terminal. Spec
`ui/0007` already added `newTerminal(cwd, cwdKey, { command, title? })` for this Run button, and spec `ui/0004` made
every opened file go to the editor group used last.

Forces: the web view never touches the file system (`AGENTS.md`), so whether a path exists must come from Rust, and a
long transcript can name hundreds of paths, so the checks must be batched and remembered. Plain prose is full of words
that look like file names ("see the README.md"), so only text the agent marked as code or as a link is considered.
Another change in flight adds `src/components/markdown-link.tsx` (web links open in the browser, other links do
nothing); this work must slot into it rather than replace it.

## Requirements

**User stories**:
- As a developer, I want to click a file the agent mentions and land on it in the editor and the tree.
- As a developer, I want to run a shell snippet from the agent's reply in a terminal with one click.

**Acceptance criteria**:
- **AC-1 Where paths are linked**: in an assistant message, inline code whose whole text is a path, and a Markdown
  link whose target is a path (not `http(s)://`, `mailto:` or `#…`; a `file://` target is read as its path). On a
  tool card, the detail text when it is a path, or each path of a comma-separated list (Codex edits). Paths in plain
  prose, in code blocks and in user messages are not linked.
- **AC-2 Path forms**: relative paths resolve against the session's folder (its working folder: a schedule's folder,
  else its project's path, else its scratch folder); absolute paths and `~/` paths are taken as they are. `.` and
  `..` segments are resolved. A path may end in `:line` or `:line:col` (`src/greet.ts:42`, `src/greet.ts:42:7`); a
  Markdown link target may also end in `#L42`. The suffix is not part of the checked path.
- **AC-3 Only existing paths**: a path becomes a link only when the file or folder exists, checked by a Rust command
  (`fs_resolve_paths`). Checks are batched (one call per burst of renders) and cached for the app's life; a negative
  answer, and the answer for a changed path, is dropped on the next `fs-changed` event so a file the agent creates
  later turns into a link. A missing path renders as before (inline code stays code, a link's label becomes plain
  text).
- **AC-4 Look**: a linked path keeps its code look, takes the link colour (`--code-function`, the colour of Markdown
  links and CodeMirror links), shows a pointer and an underline on hover, and is keyboard focusable. Its tooltip is
  the resolved absolute path.
- **AC-5 Open a file**: clicking a file path opens it in the editor group used last (the editor appears if no tab was
  open) and shows the right sidebar on the Files tab with the file selected, its parent folders expanded and the row
  scrolled into view. Clicking a path inside a tool card's summary does not fold or unfold the card.
- **AC-6 Line**: with `:line` (and `:col`), the editor moves the cursor to that line (and column, 1-based) and scrolls
  it to the middle, like a search result. A line past the end goes to the last line.
- **AC-7 Folder**: a folder path only reveals the folder in the Files tree (expanded parents, selected, scrolled
  into view); it opens nothing in the editor.
- **AC-8 Which tree**: the tree reveal uses the session's location when the path is inside it, else the project whose
  folder holds the path; that location becomes the active project if it was not. A path outside every location opens
  in the editor without a tree reveal; a folder outside every location is revealed in Finder.
- **AC-9 Run button**: a fenced code block tagged `bash`, `sh`, `zsh`, `shell` or `console` shows **Run** next to
  **Copy** in its top-right corner (shown on hover and focus). Every highlighted code block gets Copy.
- **AC-10 Run**: Run opens the bottom panel and starts a new terminal tab in the session's folder, under the session's
  location (`cwdKey`), named after the command's first line (spec `ui/0007`, AC-7), which runs the command. No
  confirmation. The session's location becomes the active project if it was not, so the tab is the one shown.
- **AC-11 What runs**: a multi-line block runs as if pasted (each line entered in turn). In a `console` block only
  lines starting with `$ ` run, with `$ ` removed; the other lines are output and are skipped. In the other shell
  languages a line starting with `$ ` loses that prefix. Blank lines at the start and end are dropped. A block with
  nothing left to run shows no Run button.
- **AC-12 Composable link handler**: path links are built from exported pieces (`PathLink`, `openPathLink`,
  `PathScopeProvider`), so `markdown-link.tsx` can hand non-web links to them without knowing about sessions.

## Decision

**Chosen option**: resolve and check paths in Rust in batches, cache on the frontend, and render links through a
small `response-links` feature that chat rendering calls from three places (inline code, links, tool detail).

## Feature design

**Data model**: nothing persisted. Frontend cache: `Map<scopeRoot + "\n" + rawPath, ResolvedPath | null>`, in
`features/response-links/utils.ts`. Files store gains `revealing: string | null` (a path the tree should scroll to).

**API surface**:

| Piece | Inputs | Output | Notes |
|---|---|---|---|
| `fs_resolve_paths` (Rust, `fs.rs`) | `base: string \| null`, `paths: string[]` (max 500) | `Array<{ path, isDir } \| null>` | `~/` from the home folder; relative needs an absolute `base`; lexical `.`/`..`; `metadata` decides exists and kind. |
| `ipc.fsResolvePaths(base, paths)` | same | same | wrapper in `lib/ipc.ts` |
| `parsePathRef(text, { href })` | inline code text or a link target | `{ raw, line, column } \| null` | `null` for text that is not path-shaped (spaces, globs, URLs, no `/` or `.`) |
| `usePathTarget(raw, root)` | | `ResolvedPath \| null \| undefined` (undefined while checking) | `useSyncExternalStore` over the cache; queues a check when missing |
| `openPathLink(href, scope)` | a link target and the scope (`usePathScope()`) | `Promise<boolean>` | parses, resolves (cache or Rust), then opens or reveals; `false` when it is not a path or does not exist |
| `openResolvedPath(target, ref, scope)` | | void | the open/reveal itself (AC-5 to AC-8) |
| `shellCommand(code, language)` | block text, fence language | `string \| null` | AC-11; `null` for a non-shell language or nothing to run |
| `runShellCommand(command, scope)` | | void | AC-10, through `newTerminal(root, key, { command })` |
| `PathScopeProvider` / `usePathScope()` | `sessionId` | `{ root, key } \| null` | set by `ChatTranscript` |
| `PathLink` | `href`, `children` | link or plain text | for Markdown links |
| `InlineCodePath` | react-markdown `code` props | linked or plain `<code>` | inline code only (no language class, no newline) |
| `ToolDetailPaths` | `detail` | spans with links | tool card summary |
| `CodeBlockFrame` | `code`, `language`, the highlighted block | block with Copy and, for shell, Run | in the code block corner |

**Value sourcing**:

| Value | Source |
|---|---|
| session folder (`root`) | `session.cwd` ?? project `path` ?? `session.scratchPath` (same rule as `sessionRootIn` in `sessions/utils.ts`) |
| location key (`cwdKey`) | `locationKeyOf(session)` (project id, else scratch path) |
| exists / is folder | `fs_resolve_paths` |
| line, column | the `:line:col` or `#Lline` suffix |
| terminal title | `newTerminal`'s default: the command's first non-empty line, cut to 40 characters |
| link colour | `--code-function` |

**Key invariants**: the frontend never reads the file system; a link is never shown for a path the last check found
missing; a reveal never expands folders outside the location root.

**Security model**: `fs_resolve_paths` only reports whether paths exist and whether they are folders; it reads no
contents. Run types the command the user clicked into a shell they can see; nothing runs without a click.

**Critical test scenarios**:
- `` `src/greet.ts` `` in a reply is a link; clicking opens it and selects it in the tree. **AC-1**, **AC-5**
- `` `src/greet.ts:3` `` puts the cursor on line 3. **AC-2**, **AC-6**
- `` `src/missing.ts` `` stays plain code. **AC-3**
- A Read card's path is a link and clicking it does not fold the card. **AC-1**, **AC-5**
- A `bash` block's Run opens a terminal named after the command and runs it. **AC-9**, **AC-10**
- A `console` block runs only its `$` lines. **AC-11**
- Rust unit tests: relative, absolute, `~/`, `..`, missing, folder, no base. **AC-2**, **AC-3**

## Build plan

1. `fs_resolve_paths` in `fs.rs` with tests, registered in `lib.rs`; `ipc.fsResolvePaths`. **AC-2**, **AC-3**
2. `features/response-links/`: parsing, batched cache with `fs-changed` invalidation, scope context, open and run
   actions. **AC-2**, **AC-3**, **AC-5** to **AC-8**, **AC-10**, **AC-11**
3. Files store `revealing` and the tree effect that expands, selects and scrolls. **AC-5**, **AC-7**
4. Components (`PathLink`, `InlineCodePath`, `ToolDetailPaths`, code block actions) and the `path-link` utility in
   `globals.css`. **AC-4**, **AC-9**, **AC-12**
5. Wire into `chat-items.tsx` (`code`, `a`, `pre`, tool detail) and wrap `ChatTranscript` in the scope provider.
   **AC-1**

## Consequences

**Positive**:
- Agent replies become navigable without new UI; Run closes the copy-paste loop for setup commands.

**Negative / tradeoffs**:
- A path in prose ("edit src/greet.ts") stays plain; agents that do not use backticks get no links.
- The cache keeps one entry per distinct path for the app's life; negatives are re-checked only after a file event in
  the watched (active) root, so a file created elsewhere links after the next event there or a restart.
- Run gives no confirmation, so a destructive snippet runs on one click (the owner's choice).

**Neutral**:
- Until `markdown-link.tsx` lands, chat's `a` renderer is `ChatLink`: path targets go to `PathLink`, other links keep
  today's plain anchor. When it lands, `MarkdownLink` hands non-web hrefs to `PathLink` and chat uses `MarkdownLink`.

## Follow-up

- [ ] Clickable `file:line:col` in terminal output (PRD "Planned") can reuse `parsePathRef` and `openResolvedPath`.
