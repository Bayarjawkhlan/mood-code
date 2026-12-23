import { getIndentUnit, indentUnit } from '@codemirror/language'
import { RangeSetBuilder } from '@codemirror/state'
import type { EditorState, Text } from '@codemirror/state'
import { Decoration, EditorView, ViewPlugin } from '@codemirror/view'
import type { DecorationSet, ViewUpdate } from '@codemirror/view'
import { useSettings } from '@/features/settings/store'
import { columnsOf } from './indentation'
import { hasNewSetting } from './live-setting'

const MAX_GUIDES = 40
const MAX_BLANK = 200

// Null for a line with nothing on it, which takes its guides from the lines around it.
const columnsIn = (text: string, tabWidth: number) => {
  const space = /^[\t ]*/.exec(text)?.[0] ?? ''
  return space.length === text.length ? null : columnsOf(space, tabWidth)
}

export const guideCounter = (doc: Text, unit: number, tabWidth: number) => {
  const known = new Map<number, number | null>()
  const columnsAt = (number: number) => {
    let columns = known.get(number)
    if (columns === undefined) {
      columns = columnsIn(doc.line(number).text, tabWidth)
      known.set(number, columns)
    }
    return columns
  }
  const nearest = (number: number, step: 1 | -1) => {
    for (let at = number + step, count = 0; at >= 1 && at <= doc.lines && count < MAX_BLANK; at += step, count++) {
      const columns = columnsAt(at)
      if (columns !== null) return columns
    }
    return 0
  }
  const countAt = (number: number) => {
    const own = columnsAt(number)
    if (own !== null) return Math.ceil(own / unit)
    const above = nearest(number, -1)
    const below = nearest(number, 1)
    return above === below ? Math.ceil(below / unit) : Math.floor(Math.min(above, below) / unit) + 1
  }
  return (number: number) => (number < 1 || number > doc.lines ? 0 : Math.min(countAt(number), MAX_GUIDES))
}

// The guide of the block the cursor is in, or of the one its line opens or ends.
export const activeGuide = (countAt: (line: number) => number, line: number, first: number, last: number) => {
  const own = countAt(line)
  const inner = [line + 1, line - 1].find((at) => countAt(at) > own)
  const level = inner === undefined ? own : own + 1
  if (level === 0) return null
  let top = inner ?? line
  let bottom = top
  while (top > first && countAt(top - 1) >= level) top--
  while (bottom < last && countAt(bottom + 1) >= level) bottom++
  return { index: level - 1, top, bottom }
}

const decorations = new Map<string, Decoration>()

const guideLine = (count: number, unit: number, active: number | null) => {
  const key = `${count} ${unit} ${active ?? ''}`
  const known = decorations.get(key)
  if (known) return known
  const place = active === null ? '' : `;--cm-guide-active:${active * unit}ch`
  const style = `--cm-guide-unit:${unit}ch;--cm-guide-end:${count * unit}ch${place}`
  const decoration = Decoration.line({ attributes: { class: 'cm-guides', style } })
  decorations.set(key, decoration)
  return decoration
}

const guidesIn = (view: EditorView): DecorationSet => {
  if (!useSettings.getState().editorIndentGuides) return Decoration.none
  const { state } = view
  const { doc } = state
  const unit = getIndentUnit(state)
  const countAt = guideCounter(doc, unit, state.tabSize)
  const first = doc.lineAt(view.viewport.from).number
  const last = doc.lineAt(view.viewport.to).number
  const cursor = doc.lineAt(state.selection.main.head).number
  const active = cursor >= first && cursor <= last ? activeGuide(countAt, cursor, first, last) : null
  const builder = new RangeSetBuilder<Decoration>()
  let done = 0
  for (const { from, to } of view.visibleRanges) {
    const end = doc.lineAt(to).number
    for (let number = Math.max(doc.lineAt(from).number, done + 1); number <= end; number++) {
      done = number
      const count = countAt(number)
      if (count === 0) continue
      const isActive = active !== null && number >= active.top && number <= active.bottom
      const start = doc.line(number).from
      builder.add(start, start, guideLine(count, unit, isActive ? active.index : null))
    }
  }
  return builder.finish()
}

const cursorLine = ({ doc, selection }: EditorState) => doc.lineAt(selection.main.head).number

const isStale = ({ docChanged, viewportChanged, selectionSet, startState, state }: ViewUpdate) =>
  docChanged ||
  viewportChanged ||
  (selectionSet && cursorLine(startState) !== cursorLine(state)) ||
  startState.facet(indentUnit) !== state.facet(indentUnit) ||
  startState.tabSize !== state.tabSize

const QUIET = 'color-mix(in srgb, var(--code-line-number) 35%, transparent)'
const ACTIVE = 'var(--code-line-number)'

const guidesTheme = EditorView.baseTheme({
  '.cm-guides': {
    backgroundImage: [
      `linear-gradient(${ACTIVE}, ${ACTIVE})`,
      `repeating-linear-gradient(to right, ${QUIET} 0 1px, transparent 1px var(--cm-guide-unit))`
    ].join(', '),
    backgroundPosition: 'calc(var(--cm-guide-active, -100ch) + 6px) 0, 6px 0',
    backgroundSize: '1px 100%, var(--cm-guide-end) 100%',
    backgroundRepeat: 'no-repeat'
  },
  // The rows a wrapped line goes on in start at the edge, where a guide would cross their text.
  '.cm-lineWrapping .cm-guides, &.cm-lineWrapping .cm-guides': {
    backgroundSize: '1px 1lh, var(--cm-guide-end) 1lh'
  }
})

export const indentGuides = [
  ViewPlugin.define(
    (view) => ({
      decorations: guidesIn(view),
      update(update: ViewUpdate) {
        if (isStale(update) || hasNewSetting(update)) this.decorations = guidesIn(update.view)
      }
    }),
    { decorations: (plugin) => plugin.decorations }
  ),
  guidesTheme
]
