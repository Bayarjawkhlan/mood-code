import { syntaxTree } from '@codemirror/language'
import type { EditorState, Extension } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { createAsker } from './asker'
import { toOffset, toPosition } from './protocol'
import type { LspDocumentHighlight } from './types'
import { askWhile, isEnabled, readyClient } from './utils'

const DELAY_MS = 200
const WRITE = 3

type Use = { from: number; to: number; isWrite: boolean }

const readMark = Decoration.mark({ class: 'cm-symbol-use' })
const writeMark = Decoration.mark({ class: 'cm-symbol-use cm-symbol-write' })

const marksOf = (uses: ReadonlyArray<Use>): DecorationSet =>
  uses.length < 2
    ? Decoration.none
    : Decoration.set(
        uses.map(({ from, to, isWrite }) => (isWrite ? writeMark : readMark).range(from, to)),
        true
      )

const NAME = /^[\p{L}_$][\p{L}\p{N}_$]*$/u
const NO_NAME = /comment|string|number|keyword|literal|text|content/i

// Without a server the same word counts, but only one that is a name: a grammar calls a keyword by the word itself.
const nameAt = (state: EditorState, pos: number) => {
  const range = state.wordAt(pos)
  if (!range) return null
  const word = state.sliceDoc(range.from, range.to)
  const kind = syntaxTree(state).resolveInner(range.from, 1).type.name
  return NAME.test(word) && kind !== word && !NO_NAME.test(kind) && syntaxTree(state).length > 0 ? word : null
}

const sameWords = (view: EditorView, pos: number): Array<Use> => {
  const word = nameAt(view.state, pos)
  if (!word) return []
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_$])${word.replace(/[\\$]/g, String.raw`\$&`)}(?![\\p{L}\\p{N}_$])`,
    'gu'
  )
  return view.visibleRanges.flatMap(({ from, to }) =>
    [...view.state.sliceDoc(from, to).matchAll(pattern)].map(({ index }) => ({
      from: from + index,
      to: from + index + word.length,
      isWrite: false
    }))
  )
}

const usesAt = async (path: string, view: EditorView, signal: AbortSignal): Promise<Array<Use> | null> => {
  const pos = view.state.selection.main.head
  const ready = isEnabled() ? readyClient(path, 'documentHighlightProvider') : null
  if (!ready) return sameWords(view, pos)
  const { doc } = ready.file
  if (doc !== view.state.doc) return null
  const params = { textDocument: { uri: ready.file.uri }, position: toPosition(doc, pos) }
  const found = await askWhile<Array<LspDocumentHighlight> | null>(
    ready.client,
    'textDocument/documentHighlight',
    params,
    signal
  )
  return (found ?? [])
    .map(({ range, kind }) => ({
      from: toOffset(doc, range.start),
      to: toOffset(doc, range.end),
      isWrite: kind === WRITE
    }))
    .filter(({ from, to }) => from < to)
}

const isInMark = (marks: DecorationSet, pos: number) => {
  let isIn = false
  marks.between(pos, pos, () => {
    isIn = true
    return false
  })
  return isIn
}

const theme = EditorView.theme({
  '.cm-symbol-use': {
    backgroundColor: 'color-mix(in srgb, var(--code-selection) 45%, transparent)',
    borderRadius: '2px'
  },
  '.cm-symbol-write': {
    backgroundColor: 'color-mix(in srgb, var(--code-selection) 75%, transparent)',
    boxShadow: 'inset 0 -1px 0 color-mix(in srgb, var(--foreground) 45%, transparent)'
  }
})

export const symbolMarks = (path: string): Extension => [
  ViewPlugin.fromClass(
    class {
      marks: DecorationSet = Decoration.none

      asker = createAsker(async (signal) => {
        const { doc, selection } = this.view.state
        const uses = selection.main.empty ? await usesAt(path, this.view, signal) : []
        if (signal.aborted || uses === null || this.view.state.doc !== doc) return
        this.show(marksOf(uses))
      })

      constructor(readonly view: EditorView) {
        this.asker.ask(DELAY_MS)
      }

      show(marks: DecorationSet) {
        if (marks.size === 0 && this.marks.size === 0) return
        this.marks = marks
        this.view.dispatch({})
      }

      update(update: ViewUpdate) {
        const { head, empty } = update.state.selection.main
        if (update.docChanged) this.marks = this.marks.map(update.changes)
        else if (update.selectionSet && empty && isInMark(this.marks, head)) return
        else if (!update.selectionSet && !(update.viewportChanged && this.marks.size > 0)) return
        if (update.selectionSet && !isInMark(this.marks, head)) this.marks = Decoration.none
        this.asker.ask(DELAY_MS)
      }

      destroy() {
        this.asker.stop()
      }
    },
    { decorations: (plugin) => plugin.marks }
  ),
  theme
]
