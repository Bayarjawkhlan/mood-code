import { isolateHistory } from '@codemirror/commands'
import { StateEffect, StateField } from '@codemirror/state'
import type { ChangeSet, EditorState, Transaction, TransactionSpec } from '@codemirror/state'
import { Decoration, EditorView, WidgetType } from '@codemirror/view'
import { nextWord, restOf } from './suggestion'

type Suggestion = { pos: number; text: string }

export const showSuggestion = StateEffect.define<Suggestion | null>()

export const hasOneCursor = ({ selection }: EditorState) => selection.ranges.length === 1 && selection.main.empty

const insertedAt = (changes: ChangeSet, pos: number) => {
  const inserted: Array<string | null> = []
  changes.iterChanges((from, to, _fromB, _toB, text) => {
    inserted.push(from === pos && to === pos ? text.toString() : null)
  }, true)
  return inserted.length === 1 ? (inserted[0] ?? null) : null
}

const followed = ({ pos, text }: Suggestion, { changes, docChanged, state }: Transaction): Suggestion | null => {
  const { head } = state.selection.main
  if (!hasOneCursor(state)) return null
  if (!docChanged) return head === pos ? { pos, text } : null
  const inserted = insertedAt(changes, pos)
  const length = head - pos
  if (inserted === null || length <= 0 || length > inserted.length) return null
  const rest = restOf(text, inserted.slice(0, length), inserted.slice(length))
  return rest === null ? null : { pos: head, text: rest }
}

class SuggestionWidget extends WidgetType {
  constructor(readonly text: string) {
    super()
  }

  override eq(other: SuggestionWidget) {
    return other.text === this.text
  }

  toDOM() {
    const dom = document.createElement('span')
    dom.className = 'cm-code-suggestion'
    dom.setAttribute('aria-hidden', 'true')
    const start = document.createElement('span')
    start.textContent = '\u200B'
    dom.append(start, this.text)
    return dom
  }

  override get lineBreaks() {
    return this.text.split('\n').length - 1
  }

  // The cursor is drawn here. A text that begins with a line break has no box of its own on the first line.
  override coordsAt(dom: HTMLElement) {
    const start = dom.firstElementChild?.getBoundingClientRect()
    return start ? { left: start.left, right: start.left, top: start.top, bottom: start.bottom } : null
  }

  override ignoreEvent() {
    return false
  }
}

export const shownSuggestion = StateField.define<Suggestion | null>({
  create: () => null,
  update: (shown, transaction) => {
    for (const effect of transaction.effects) if (effect.is(showSuggestion)) return effect.value
    if (!shown || (!transaction.docChanged && !transaction.selection)) return shown
    return followed(shown, transaction)
  },
  provide: (field) =>
    EditorView.decorations.from(field, (shown) =>
      shown
        ? Decoration.set(Decoration.widget({ widget: new SuggestionWidget(shown.text), side: 1 }).range(shown.pos))
        : Decoration.none
    )
})

export const acceptance = (state: EditorState, part: 'all' | 'word'): TransactionSpec | null => {
  const shown = state.field(shownSuggestion, false)
  if (!shown || state.readOnly) return null
  const insert = part === 'all' ? shown.text : nextWord(shown.text)
  return {
    changes: { from: shown.pos, insert },
    selection: { anchor: shown.pos + insert.length },
    annotations: isolateHistory.of('full'),
    scrollIntoView: true,
    // Not `input.complete`, whose lines the editor indents again.
    userEvent: 'input.suggestion'
  }
}
