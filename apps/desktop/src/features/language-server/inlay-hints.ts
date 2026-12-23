import type { Extension, Text } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin, WidgetType } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { msg } from '@lingui/core/macro'
import { useSettings } from '@/features/settings/store'
import { registerCommands } from '@/features/shortcuts/store'
import { keys } from '@/features/shortcuts/utils'
import { createAsker } from './asker'
import { toOffset, toPosition } from './protocol'
import type { LspInlayHint } from './types'
import { askWhile, isEnabled, onRefresh, onServerReady, readyClient, serverRootOf } from './utils'

const SCROLL_MS = 120
const TYPING_MS = 400
const MARGIN_LINES = 60
const MAX_LENGTH = 40
const PARAMETER = 2

class HintWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly hasSpaceBefore: boolean,
    readonly hasSpaceAfter: boolean
  ) {
    super()
  }

  eq(other: HintWidget) {
    return (
      other.text === this.text &&
      other.hasSpaceBefore === this.hasSpaceBefore &&
      other.hasSpaceAfter === this.hasSpaceAfter
    )
  }

  toDOM() {
    const dom = document.createElement('span')
    dom.className = 'cm-inlay-hint'
    dom.textContent = this.text
    dom.setAttribute('aria-hidden', 'true')
    if (this.hasSpaceBefore) dom.style.marginLeft = '0.4ch'
    if (this.hasSpaceAfter) dom.style.marginRight = '0.4ch'
    return dom
  }
}

const labelOf = ({ label }: LspInlayHint) => {
  const text = typeof label === 'string' ? label : label.map(({ value }) => value).join('')
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}…` : text
}

const hintsIn = (doc: Text, hints: ReadonlyArray<LspInlayHint>): DecorationSet =>
  Decoration.set(
    hints.map((hint) => {
      const widget = new HintWidget(labelOf(hint), hint.paddingLeft === true, hint.paddingRight === true)
      return Decoration.widget({ widget, side: hint.kind === PARAMETER ? -1 : 1 }).range(toOffset(doc, hint.position))
    }),
    true
  )

// The lines in sight and some around them, so scrolling a little asks for nothing.
export const linesAround = ({ state, viewport }: EditorView, margin: number) => {
  const { doc } = state
  const first = Math.max(doc.lineAt(viewport.from).number - margin, 1)
  const last = Math.min(doc.lineAt(viewport.to).number + margin, doc.lines)
  return { from: doc.line(first).from, to: doc.line(last).to }
}

const isIn = (covered: { from: number; to: number } | null, { viewport }: EditorView) =>
  covered !== null && covered.from <= viewport.from && viewport.to <= covered.to

const theme = EditorView.theme({
  '.cm-inlay-hint': {
    padding: '0 3px',
    borderRadius: '3px',
    backgroundColor: 'color-mix(in srgb, var(--muted-foreground) 14%, transparent)',
    color: 'var(--muted-foreground)',
    fontSize: '0.86em',
    fontStyle: 'normal',
    userSelect: 'none'
  }
})

const isOn = () => useSettings.getState().editorInlayHints && isEnabled()

export const inlayHints = (path: string): Extension => [
  ViewPlugin.fromClass(
    class {
      hints: DecorationSet = Decoration.none
      covered: { from: number; to: number } | null = null
      stops: Array<() => void>

      asker = createAsker(async (signal) => {
        const ready = isOn() ? readyClient(path, 'inlayHintProvider') : null
        const { doc } = this.view.state
        if (!ready || ready.file.doc !== doc) return
        const range = linesAround(this.view, MARGIN_LINES)
        const params = {
          textDocument: { uri: ready.file.uri },
          range: { start: toPosition(doc, range.from), end: toPosition(doc, range.to) }
        }
        const found = await askWhile<Array<LspInlayHint> | null>(ready.client, 'textDocument/inlayHint', params, signal)
        if (signal.aborted || this.view.state.doc !== doc) return
        this.hints = hintsIn(doc, found ?? [])
        this.covered = range
        this.view.dispatch({})
      })

      constructor(readonly view: EditorView) {
        const again = () => {
          this.covered = null
          if (isOn()) this.asker.ask(SCROLL_MS)
        }
        this.stops = [
          onRefresh((kind, root) => {
            if (kind === 'inlayHint' && root === serverRootOf(path)) again()
          }),
          onServerReady((root) => {
            if (root === serverRootOf(path)) again()
          }),
          useSettings.subscribe((state, before) => {
            if (state.editorInlayHints === before.editorInlayHints) return
            again()
            if (state.editorInlayHints) return
            this.hints = Decoration.none
            view.dispatch({})
          })
        ]
        if (isOn()) this.asker.ask(SCROLL_MS)
      }

      update(update: ViewUpdate) {
        if (!isOn()) return
        if (update.docChanged) {
          this.hints = this.hints.map(update.changes)
          this.covered = null
          this.asker.ask(TYPING_MS)
        } else if (update.viewportChanged && !isIn(this.covered, update.view)) {
          this.asker.ask(SCROLL_MS)
        }
      }

      destroy() {
        this.asker.stop()
        for (const stop of this.stops) stop()
      }
    },
    { decorations: (plugin) => plugin.hints }
  ),
  theme
]

registerCommands([
  {
    id: 'editor.toggleInlayHints',
    title: msg`Show or hide inlay hints`,
    category: 'Editor',
    defaultKeys: keys('Ctrl+Alt+KeyI'),
    when: 'editor',
    run: () => {
      const { editorInlayHints, update } = useSettings.getState()
      update({ editorInlayHints: !editorInlayHints })
    }
  }
])
