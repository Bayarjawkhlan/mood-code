# 0028. Composer: code blocks, inline image chips, image viewer, sent prompts as written

**Date**: 2026-12-08
**Status**: Proposed
**UI**: yes

## Summary

The composer learns two things T3 Code has: typing three backticks and Enter opens a code block with a language
picker, and every attached image gets a chip in the text where it was added, kept in step with the thumbnails. Clicking
any image opens a full-window viewer. A sent prompt shows in the thread exactly as it looked in the composer.

## Context

The owner's requests of 2026-12-08, items 7, 8 (second half), 11 and 12, settled in Q10–Q13:

- **Item 7**: "Three backticks then the next line should open [a code block with a language list] like T3 Code."
- **Item 8**: "A thread message should show the message exactly like the input. For reference, research T3 Code's
  thread input."
- **Item 11**: "Add images' links inline in the input, because that shows where an image relates to. Removing it from
  the list of images updates the input and removes the link; removing the link removes it from the list."
- **Item 12**: "We need an image dialog like this [T3's full-window viewer with arrows and '3/18'], because uploaded
  images become too small to recognise."

The composer is a CodeMirror 6 editor with atomic chip decorations for skills and files (`features/composer/utils.ts`).

## Requirements

**Acceptance criteria**:
- **AC-1 Open a block**: typing ` ``` ` at the start of a line and pressing ↩ turns it into a code block: a framed area
  with a language pill at its top left (default **Plain text**). Pasting text that is already a fenced block shows as a
  block too.
- **AC-2 Language picker**: the pill opens a searchable list (Plain text first, then languages A–Z with their icons);
  picking one highlights the block's code in that language. Typing a language right after the backticks
  (` ```ts `) picks it.
- **AC-3 Keys inside a block**: ↩ adds a line, ⌘↩ sends, ↓ on the last line or ↩ on a second empty last line leaves the
  block onto a new line below; ⌫ in an empty block removes it. Tab indents inside a block.
- **AC-4 What is sent**: the agent receives a normal fenced block (` ```lang `, or bare ` ``` ` for Plain text).
- **AC-5 Image chips**: pasting, dropping or attaching an image inserts a chip at the cursor (or at the end when the
  composer was not focused): a small thumbnail and the file name. The thumbnail row above the text stays.
- **AC-6 Kept in step**: removing a thumbnail removes its chip; deleting a chip (⌫ over it, cut, select and delete)
  removes the image. Undo of a chip deletion brings the image back.
- **AC-7 Sent form**: images are numbered in text order; the agent receives `[Image #N]` where each chip was, and the
  images in that order. Restored drafts and queued prompts keep their chips.
- **AC-8 Sent prompt view**: a sent prompt in the thread renders with the composer's own look in a read-only view:
  same font, line breaks, code blocks with their language and highlighting, skill, file and image chips. No markdown
  rendering beyond what the composer shows. Long prompts keep the existing collapse.
- **AC-9 Image viewer**: clicking an image (a composer thumbnail, a chip, or an image in a sent prompt) opens a
  full-window viewer over the app: the image fitted to the window, its name and position (`3/18`) below, ‹ and › buttons
  and ←/→ keys to move between that prompt's (or the composer's) images, Esc or a click on the backdrop closes it.

## Decision

Build both on the existing CodeMirror composer: code blocks as a block decoration over fenced ranges with
`@codemirror/language-data` for nested highlighting; image chips as atomic widgets bound to attachment ids, with a
transaction filter that keeps the attachment list and the chips in step. The sent prompt view mounts the same editor
setup read-only, so both always match.

## Build plan

1. Fenced block parsing, decoration, language pill and picker, keys (AC-1–4) with Vitest tests for the parsing.
2. Image chips and the attachment sync (AC-5–7) with tests for numbering and serialisation.
3. Read-only prompt view in the thread (AC-8).
4. Image viewer dialog (AC-9). German strings, PRD lines.
