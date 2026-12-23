import type { Extension, Text } from '@codemirror/state'
import { Prec } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { useSettings } from '@/features/settings/store'
import { createAsker } from './asker'
import { linesAround } from './inlay-hints'
import { toPosition } from './protocol'
import { coloredTokens } from './semantic-tokens'
import type { TokenColor } from './semantic-tokens'
import type { LspSemanticLegend, LspSemanticTokens } from './types'
import { askWhile, isEnabled, onRefresh, onServerReady, readyClient, serverRootOf } from './utils'

const SCROLL_MS = 100
const TYPING_MS = 400
const MARGIN_LINES = 80
// A server that can only color a whole file is not asked for one that takes it long.
const MAX_WHOLE = 300_000

const MARKS: Record<TokenColor, Decoration> = {
  type: Decoration.mark({ class: 'cm-token-type' }),
  function: Decoration.mark({ class: 'cm-token-function' }),
  constant: Decoration.mark({ class: 'cm-token-constant' }),
  support: Decoration.mark({ class: 'cm-token-support' }),
  variable: Decoration.mark({ class: 'cm-token-variable' })
}

const theme = EditorView.theme({
  '.cm-token-type': { color: 'var(--code-type)' },
  '.cm-token-function': { color: 'var(--code-function)' },
  '.cm-token-constant': { color: 'var(--code-number)' },
  '.cm-token-support': { color: 'var(--code-support)' },
  '.cm-token-variable': { color: 'var(--code-variable)' }
})

const isOn = () => useSettings.getState().editorSemanticColors && isEnabled()

type Range = { from: number; to: number }

const colorsIn = async (path: string, doc: Text, range: Range, signal: AbortSignal): Promise<DecorationSet | null> => {
  const ready = isOn() ? readyClient(path, 'semanticTokensProvider') : null
  if (!ready || ready.file.doc !== doc) return null
  const provider = ready.client.serverCapabilities?.semanticTokensProvider
  const legend: LspSemanticLegend | undefined = provider?.legend
  if (!provider || !legend) return null
  const hasRange = Boolean(provider.range)
  if (!hasRange && (!provider.full || doc.length > MAX_WHOLE)) return null
  const textDocument = { uri: ready.file.uri }
  const found = await askWhile<LspSemanticTokens | null>(
    ready.client,
    hasRange ? 'textDocument/semanticTokens/range' : 'textDocument/semanticTokens/full',
    hasRange
      ? { textDocument, range: { start: toPosition(doc, range.from), end: toPosition(doc, range.to) } }
      : { textDocument },
    signal
  )
  if (!found) return null
  const tokens = coloredTokens(doc, found.data, legend, range)
  return Decoration.set(
    tokens.map(({ from, to, color }) => MARKS[color].range(from, to)),
    true
  )
}

export const semanticColors = (path: string): Extension => [
  // Above the grammar's colors, so these are the inner ones.
  Prec.highest(
    ViewPlugin.fromClass(
      class {
        colors: DecorationSet = Decoration.none
        covered: Range | null = null
        stops: Array<() => void>

        asker = createAsker(async (signal) => {
          const { doc } = this.view.state
          const range = linesAround(this.view, MARGIN_LINES)
          const colors = await colorsIn(path, doc, range, signal)
          if (signal.aborted || !colors || this.view.state.doc !== doc) return
          this.colors = colors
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
              if (kind === 'semanticTokens' && root === serverRootOf(path)) again()
            }),
            onServerReady((root) => {
              if (root === serverRootOf(path)) again()
            }),
            useSettings.subscribe((state, before) => {
              if (state.editorSemanticColors === before.editorSemanticColors) return
              again()
              if (state.editorSemanticColors) return
              this.colors = Decoration.none
              view.dispatch({})
            })
          ]
          if (isOn()) this.asker.ask(0)
        }

        update(update: ViewUpdate) {
          if (!isOn()) return
          if (update.docChanged) {
            this.colors = this.colors.map(update.changes)
            this.covered = null
            this.asker.ask(TYPING_MS)
            return
          }
          const { viewport } = update.view
          const isCovered =
            this.covered !== null && this.covered.from <= viewport.from && viewport.to <= this.covered.to
          if (update.viewportChanged && !isCovered) this.asker.ask(SCROLL_MS)
        }

        destroy() {
          this.asker.stop()
          for (const stop of this.stops) stop()
        }
      },
      { decorations: (plugin) => plugin.colors }
    )
  ),
  theme
]
