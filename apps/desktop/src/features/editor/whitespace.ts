import { RangeSetBuilder } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { useSettings } from '@/features/settings/store'
import { hasNewSetting } from './live-setting'

const SPACES = / +|\t/g

const spaces = Decoration.mark({ class: 'cm-shown-spaces' })
const tab = Decoration.mark({ class: 'cm-shown-tab' })

type Span = { from: number; to: number }

export const overlapsOf = (spans: ReadonlyArray<Span>, within: ReadonlyArray<Span>) =>
  within.flatMap((outer) =>
    spans
      .map((span) => ({ from: Math.max(span.from, outer.from), to: Math.min(span.to, outer.to) }))
      .filter(({ from, to }) => from < to)
  )

const marksIn = (view: EditorView): DecorationSet => {
  const shown = useSettings.getState().editorWhitespace
  if (shown === 'off') return Decoration.none
  const { doc, selection } = view.state
  const spans = shown === 'all' ? view.visibleRanges : overlapsOf(selection.ranges, view.visibleRanges)
  const builder = new RangeSetBuilder<Decoration>()
  for (const { from, to } of spans) {
    for (const match of doc.sliceString(from, to).matchAll(SPACES)) {
      const start = from + match.index
      builder.add(start, start + match[0].length, match[0] === '\t' ? tab : spaces)
    }
  }
  return builder.finish()
}

const ARROW =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 20'><path stroke='%23888' stroke-width='1' fill='none' d='M1 10H196L190 5M190 15L196 10'/></svg>"

const whitespaceTheme = EditorView.baseTheme({
  '.cm-shown-spaces': {
    backgroundImage: 'radial-gradient(circle at 50% 55%, var(--code-line-number) 0.07em, transparent 0.09em)',
    backgroundSize: '1ch 100%',
    backgroundPosition: 'left center'
  },
  '.cm-shown-tab': {
    backgroundImage: `url("data:image/svg+xml,${ARROW}")`,
    backgroundSize: 'auto 100%',
    backgroundPosition: 'right 90%',
    backgroundRepeat: 'no-repeat'
  }
})

export const whitespaceMarks = [
  ViewPlugin.define(
    (view) => ({
      decorations: marksIn(view),
      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged || update.selectionSet || hasNewSetting(update))
          this.decorations = marksIn(update.view)
      }
    }),
    { decorations: (plugin) => plugin.decorations }
  ),
  whitespaceTheme
]
