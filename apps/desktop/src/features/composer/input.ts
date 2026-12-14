import { insertNewline } from '@codemirror/commands'
import type { StateCommand } from '@codemirror/state'

// Enter never continues a list or opens a code block: Shift+Enter does that, so Enter only sends or breaks the line.
export const enterKey =
  (sendsOnEnter: () => boolean, submit: () => boolean): StateCommand =>
  (target) =>
    sendsOnEnter() ? submit() : insertNewline(target)
