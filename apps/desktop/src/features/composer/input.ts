import { insertNewline } from '@codemirror/commands'
import type { StateCommand } from '@codemirror/state'

// A bare newline only: no list, quote or fence continuation, so what is typed is what is sent.
export const newlineKey: StateCommand = insertNewline

export const enterKey =
  (sendsOnEnter: () => boolean, submit: () => boolean): StateCommand =>
  (target) =>
    sendsOnEnter() ? submit() : newlineKey(target)
