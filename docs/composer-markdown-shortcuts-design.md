# Markdown shortcuts in the thread composer

The thread composer stays a CodeMirror editor and gains markdown live preview: typing ``` then Shift+Enter opens a
fenced code block with a "Plain text" language picker; `1. ` and `* ` (or `- `) start ordered and bullet lists;
inline `code`, **bold** and _italic_ are styled. Markdown markers hide unless the cursor is on them. The text sent to
the agent is exactly the markdown typed; nothing is converted. Sent prompts in the thread show the same formatting.

## Terms

- **thread composer**: the prompt box at the bottom of a thread and on the new-thread screen; one CodeMirror editor in
  `apps/desktop/src/features/composer/components/composer.tsx`. Avoid: input, chat box.
- **rich block**: a code block or list the composer draws as formatted UI rather than raw markdown characters.
  Avoid: widget.

## Why

Typing ``` in the composer stays literal text, and typing `1. ` does not start a list. The owner wants the behaviour of
the composer in their screenshots: ``` opens a code block with a language picker, `1. ` starts an ordered list, and
Shift+Enter on an empty item leaves the list.

## Locked decisions

### Keep CodeMirror and add markdown decorations (Q1)

| Option                                                  | UX    | Correct | Risk | Cost  |
| ------------------------------------------------------- | ----- | ------- | ---- | ----- |
| **A. CodeMirror + markdown decorations**                | mixed | good    | good | good  |
| B. Rich-text editor (Tiptap/ProseMirror) → markdown     | good  | mixed   | poor | mixed |
| C. CodeMirror input helpers only, no visual boxes       | mixed | good    | good | good  |

**Decision: A.** Includes lists, ``` + Shift+Enter, and `* ` + space for bullets.

- B lost: every composer feature is a CodeMirror extension in `src/features/composer/utils.ts` (~500 lines): skill
  chips, file chips, image chips, `@` and `/` completion, Backspace deleting a chip, up-arrow recall, per-thread
  drafts, dictation insert, Enter/Shift+Enter. All would be rebuilt as Tiptap nodes and Suggestion plugins, and drafts
  and recall would move from plain text to editor JSON converted to markdown. BlockNote fits worse still: its own `/`
  menu clashes with the skill menu. A rewrite of several days, with every composer feature to re-test.
- C lost: no visible code box or list layout, far from the screenshots.
- A's weak spot: markers are real text, only styled or hidden, so the look is close to but not identical to a
  rich-text editor.

### Keys in lists (Q2)

| Option                                                                     | UX    | Correct | Risk | Cost |
| -------------------------------------------------------------------------- | ----- | ------- | ---- | ---- |
| **A. Shift+Enter: next item; on empty item: leave list. Enter still sends** | good  | good    | good | -    |
| B. Enter adds an item inside a list, Cmd+Enter sends                        | mixed | mixed   | poor | -    |

**Decision: A.** B lost: the send key would change by context, risking sending half a list or being unable to send.

### Fence lines hide when the cursor is elsewhere (Q5)

| Option                                                       | UX    | Correct | Risk  | Cost |
| ------------------------------------------------------------ | ----- | ------- | ----- | ---- |
| **A. Hide ``` lines unless the cursor is on them (Obsidian)** | good  | mixed   | mixed | good |
| B. Always show them, dimmed                                   | mixed | good    | good  | good |

**Decision: A.** B lost on looks. A's risk: arrow keys, selection and Backspace across a hidden fence must be handled
carefully; a bug there feels broken. B is the fallback if A proves unstable.

## Routine choices

- **Scope (Q3):** ``` code block with language picker; `1. ` ordered list; `- ` and `* ` bullet list; inline `code`,
  **bold** and _italic_ styling.
- **Language picker (Q4):** a "Plain text" picker on the block's top edge. Choosing a language writes it after the
  opening fence (```` ```ts ````) and turns on syntax colours; typing the language by hand works too. Reuse the language
  packages in `src/features/editor`.
- **Leaving a code block (Q6):** Shift+Enter on two empty lines at the end of the block leaves it; Down arrow on the
  last line also moves out below. One blank line inside code stays normal.
- **Inline styling (Q7):** only a closed pair with no space just inside it styles, following CommonMark as parsed by
  `@codemirror/lang-markdown`. `snake_case`, `a * b` and paths stay plain.
- **Inline markers (Q8):** `**`, `_` and backticks hide unless the cursor is inside that styled span, the same rule as
  fences.
- **Sent prompts (Q9):** prompts in the thread render with the same formatting, via the shared `sentPromptTheme` /
  `promptExtensions`.

## Verified facts

- The composer is CodeMirror 6 (`@codemirror/view`, `state`, `commands`, `autocomplete`).
- Chips are `Decoration.replace` widgets with `EditorView.atomicRanges` (`src/features/composer/utils.ts`); hidden
  markdown markers can use the same pattern.
- Enter/Shift+Enter handling lives in `src/features/composer/input.ts`.
- `promptExtensions` (mention highlight, skill, file and image chips, theme) is shared with the sent-prompt view.
- Nothing in the repo has a "Plain text" picker; the screenshots came from another app.

## Risks

- Hidden markers (Q5, Q8) can make cursor movement, selection and Backspace feel wrong; needs focused tests.
- Markdown decorations must not break the chip widgets, which are also atomic ranges, when the two overlap.
- Odd paths such as `**/*.ts` may still style part of a line; the sent text is never changed.
- The picker's language list must stay in step with the editor's language packages.

## Deferred

None.

## Open threads

None.
