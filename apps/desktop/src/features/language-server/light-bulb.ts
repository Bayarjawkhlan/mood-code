import { RangeSet, StateEffect, StateField } from '@codemirror/state'
import type { EditorState, Extension } from '@codemirror/state'
import { EditorView, GutterMarker, ViewPlugin } from '@codemirror/view'
import type { ViewUpdate } from '@codemirror/view'
import { hasFix } from './actions'
import { createAsker } from './asker'
import { openQuickFixes } from './quick-fix'
import { onDiagnostics } from './utils'

const DELAY_MS = 300

const BULB =
  '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>'

class BulbMarker extends GutterMarker {
  toDOM() {
    const dom = document.createElement('span')
    dom.className = 'cm-light-bulb'
    dom.innerHTML = BULB
    return dom
  }
}

const marker = new BulbMarker()

const setBulb = StateEffect.define<number | null>()

const bulbField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update: (value, transaction) => {
    for (const effect of transaction.effects) {
      if (effect.is(setBulb)) return effect.value === null ? RangeSet.empty : RangeSet.of([marker.range(effect.value)])
    }
    return transaction.docChanged ? value.map(transaction.changes) : value
  }
})

export const bulbMarkers = (state: EditorState) => state.field(bulbField, false) ?? RangeSet.empty

export const pressBulb = (view: EditorView, line: { from: number }, event: Event) => {
  if (!(event.target instanceof Element) || !event.target.closest('.cm-light-bulb')) return false
  event.preventDefault()
  const { state } = view
  // The problem the bulb stands for is on this line, wherever the cursor has gone since.
  if (state.doc.lineAt(state.selection.main.head).from !== line.from)
    view.dispatch({ selection: { anchor: line.from } })
  openQuickFixes(view)
  return true
}

const theme = EditorView.theme({
  '.cm-light-bulb': { display: 'flex', color: 'var(--code-warning)', cursor: 'pointer' },
  '.cm-gutterElement:has(> .cm-light-bulb) .cm-diagnostic-dot': { display: 'none' }
})

export const lightBulb = (path: string): Extension => [
  bulbField,
  ViewPlugin.fromClass(
    class {
      stop: () => void

      asker = createAsker(async (signal) => {
        const { doc, selection } = this.view.state
        const line = doc.lineAt(selection.main.head)
        const has = !this.view.state.readOnly && (await hasFix(path, line.from, line.to))
        const { state } = this.view
        if (signal.aborted || state.doc !== doc) return
        this.set(has ? line.from : null)
      })

      constructor(readonly view: EditorView) {
        this.stop = onDiagnostics((changed) => {
          if (changed === path) this.asker.ask(DELAY_MS)
        })
        this.asker.ask(DELAY_MS)
      }

      set(pos: number | null) {
        const shown = bulbMarkers(this.view.state).iter()
        if ((shown.value ? shown.from : null) !== pos) this.view.dispatch({ effects: setBulb.of(pos) })
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.selectionSet) this.asker.ask(DELAY_MS)
      }

      destroy() {
        this.stop()
        this.asker.stop()
      }
    }
  ),
  theme
]
