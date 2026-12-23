import { highlightingFor, syntaxTree } from '@codemirror/language'
import type { Extension, Line } from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'
import type { ViewUpdate } from '@codemirror/view'
import { highlightTree } from '@lezer/highlight'
import { useSettings } from '@/features/settings/store'
import { useSymbols } from '@/features/symbols/store'
import type { CodeSymbol } from '@/features/symbols/types'
import { symbolsAround } from '@/features/symbols/utils'

const MAX_LINES = 5
// In a low editor, such as a peek, the code itself needs the room.
const MAX_SHARE = 1 / 3
const MAX_LENGTH = 1_000

type StickyLine = { from: number; to: number; number: number }

type Layout = {
  lines: ReadonlyArray<StickyLine>
  // How far the last line has been pushed up by the end of its block.
  pushed: number
  lineHeight: number
  gutter: number
  numbers: number
  scrollLeft: number
  top: number
  right: number
}

// For a moment after an edit the symbols of a long file still belong to the text before it.
const isBehind = (path: string, view: EditorView) => {
  const known = useSymbols.getState().byPath[path]
  return known !== undefined && known.doc.length !== view.state.doc.length
}

const symbolsIn = (path: string, view: EditorView): ReadonlyArray<CodeSymbol> =>
  isBehind(path, view) ? [] : (useSymbols.getState().byPath[path]?.symbols ?? [])

type Header = { symbol: CodeSymbol; line: Line }

// The first lines of the blocks around a place, from the outside in.
const headersAround = (view: EditorView, symbols: ReadonlyArray<CodeSymbol>, pos: number) => {
  const { doc } = view.state
  const headers: Array<Header> = []
  for (const symbol of symbolsAround(symbols, pos)) {
    if (symbol.to > doc.length) break
    const line = doc.lineAt(symbol.nameFrom)
    if (line.to < symbol.to && line.from !== headers.at(-1)?.line.from) headers.push({ symbol, line })
  }
  return headers
}

const maxLines = (view: EditorView) =>
  Math.min(MAX_LINES, Math.floor((view.scrollDOM.clientHeight * MAX_SHARE) / view.defaultLineHeight))

const linesAt = (path: string, view: EditorView): Pick<Layout, 'lines' | 'pushed'> => {
  const symbols = symbolsIn(path, view)
  const lines: Array<StickyLine> = []
  const lineHeight = view.defaultLineHeight
  const scrollTop = view.scrollDOM.scrollTop - view.documentPadding.top
  if (symbols.length === 0 || scrollTop <= 0) return { lines, pushed: 0 }
  const limit = maxLines(view)
  let pushed = 0
  while (lines.length < limit && pushed === 0) {
    const top = scrollTop + lines.length * lineHeight
    const block = view.lineBlockAtHeight(top)
    // Both ends of the line, since a block can start behind an indentation and end before a comma.
    const header =
      headersAround(view, symbols, block.to)[lines.length] ?? headersAround(view, symbols, block.from)[lines.length]
    if (!header || view.lineBlockAt(header.line.from).top >= top) break
    const over = Math.max(top + lineHeight - view.lineBlockAt(header.symbol.to).bottom, 0)
    if (over >= lineHeight) break
    pushed = over
    const { from, to, number } = header.line
    lines.push({ from, to: Math.min(to, from + MAX_LENGTH), number })
  }
  return { lines, pushed }
}

const textOf = (view: EditorView, { from, to }: StickyLine) => {
  const { state } = view
  const text = document.createDocumentFragment()
  let at = from
  const add = (end: number, className: string) => {
    if (end <= at) return
    const span = document.createElement('span')
    span.className = className
    span.textContent = state.sliceDoc(at, end)
    text.append(span)
    at = end
  }
  const highlighter = { style: (tags: Parameters<typeof highlightingFor>[1]) => highlightingFor(state, tags) }
  highlightTree(
    syntaxTree(state),
    highlighter,
    (start, end, className) => {
      add(start, '')
      add(end, className)
    },
    from,
    to
  )
  add(to, '')
  return text
}

const theme = EditorView.baseTheme({
  '.cm-stickyLines': {
    position: 'absolute',
    left: '0',
    zIndex: '1',
    overflow: 'hidden',
    backgroundColor: 'var(--background)',
    boxShadow: '0 1px 0 var(--border)',
    fontFamily: 'var(--font-mono)',
    lineHeight: '1.6',
    cursor: 'pointer'
  },
  '.cm-stickyLine': {
    position: 'relative',
    zIndex: '1',
    display: 'flex',
    overflow: 'hidden',
    backgroundColor: 'var(--background)',
    whiteSpace: 'pre'
  },
  // The end of its block pushes the last one up, behind those before it.
  '.cm-stickyLine:last-child': { zIndex: '0' },
  '.cm-stickyLine:hover': { backgroundColor: 'var(--code-line-highlight)' },
  '.cm-stickyNumber': {
    flex: 'none',
    boxSizing: 'border-box',
    // The space CodeMirror leaves beside a line number and before the text of a line.
    paddingRight: '3px',
    textAlign: 'right',
    color: 'var(--code-line-number)'
  },
  '.cm-stickyText': { minWidth: '0', flex: '1', paddingLeft: '6px', overflow: 'hidden' }
})

const rowOf = (view: EditorView, line: StickyLine, { gutter, numbers, lineHeight }: Layout) => {
  const row = document.createElement('div')
  row.className = 'cm-stickyLine'
  row.dataset.from = String(line.from)
  row.style.height = `${lineHeight}px`
  const number = document.createElement('span')
  number.className = 'cm-stickyNumber'
  number.style.width = `${numbers}px`
  number.style.marginRight = `${gutter - numbers}px`
  number.textContent = numbers > 0 ? String(line.number) : ''
  const text = document.createElement('span')
  text.className = 'cm-stickyText'
  text.append(textOf(view, line))
  row.append(number, text)
  return row
}

const createPlugin = (view: EditorView, path: string) => {
  const { scrollDOM } = view
  const dom = document.createElement('div')
  dom.className = 'cm-stickyLines'
  dom.setAttribute('aria-hidden', 'true')
  dom.hidden = true
  let shown = ''

  // Other gutters can stand before the line numbers.
  const numbersEnd = () => {
    const gutter = scrollDOM.querySelector<HTMLElement>('.cm-lineNumbers')
    return gutter ? gutter.offsetLeft + gutter.offsetWidth : 0
  }

  const read = (): Layout | null => {
    const isOn = useSettings.getState().editorStickyScroll
    if (isOn && isBehind(path, view)) return null
    return {
      ...(isOn ? linesAt(path, view) : { lines: [], pushed: 0 }),
      lineHeight: view.defaultLineHeight,
      gutter: scrollDOM.querySelector<HTMLElement>('.cm-gutters')?.offsetWidth ?? 0,
      numbers: numbersEnd(),
      scrollLeft: scrollDOM.scrollLeft,
      top: scrollDOM.offsetTop,
      right: scrollDOM.offsetWidth - scrollDOM.clientWidth
    }
  }

  const write = (layout: Layout | null) => {
    if (!layout) return
    const { lines, pushed, lineHeight, gutter, numbers, scrollLeft, top, right } = layout
    dom.hidden = lines.length === 0
    if (lines.length === 0) return
    const next = [gutter, numbers, lineHeight, ...lines.map(({ from }) => from)].join()
    if (next !== shown) {
      shown = next
      dom.replaceChildren(...lines.map((line) => rowOf(view, line, layout)))
    }
    dom.style.top = `${top}px`
    dom.style.right = `${right}px`
    dom.style.height = `${lines.length * lineHeight - pushed}px`
    dom.style.tabSize = String(view.state.tabSize)
    for (const text of dom.querySelectorAll('.cm-stickyText')) text.scrollLeft = scrollLeft
    if (dom.lastElementChild instanceof HTMLElement) dom.lastElementChild.style.marginTop = `${-pushed}px`
  }

  const refresh = () => view.requestMeasure({ key: dom, read, write })

  const marginAt = (pos: number) => {
    if (!useSettings.getState().editorStickyScroll) return 0
    const own = view.state.doc.lineAt(pos).from
    const above = headersAround(view, symbolsIn(path, view), pos).filter(({ line }) => line.from < own)
    return Math.min(above.length, maxLines(view)) * view.defaultLineHeight
  }

  const handleClick = (event: MouseEvent) => {
    if (event.button !== 0 || !(event.target instanceof Element)) return
    const from = event.target.closest<HTMLElement>('.cm-stickyLine')?.dataset.from
    if (from === undefined) return
    event.preventDefault()
    const line = view.state.doc.lineAt(Math.min(Number(from), view.state.doc.length))
    const anchor = line.from + (/^\s*/.exec(line.text)?.[0].length ?? 0)
    view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'start' }) })
    view.focus()
  }

  const handleWheel = (event: WheelEvent) => scrollDOM.scrollBy(event.deltaX, event.deltaY)

  dom.addEventListener('mousedown', handleClick)
  dom.addEventListener('wheel', handleWheel, { passive: true })
  scrollDOM.addEventListener('scroll', refresh, { passive: true })
  const stopSymbols = useSymbols.subscribe((state, before) => {
    if (state.byPath[path] !== before.byPath[path]) refresh()
  })
  const stopSettings = useSettings.subscribe((state, before) => {
    if (state.editorStickyScroll !== before.editorStickyScroll) refresh()
  })
  view.dom.append(dom)
  refresh()

  return {
    // The room a moved cursor keeps to the top edge, so the lines never cover it.
    margin: 0,
    update(update: ViewUpdate) {
      // Coming back to a file moves no cursor, and must go to the exact place it was left at.
      const hasMoved = update.selectionSet || update.docChanged
      this.margin = hasMoved ? marginAt(update.state.selection.main.head) : 0
      const isRead = syntaxTree(update.startState) !== syntaxTree(update.state)
      if (update.docChanged || isRead) shown = ''
      if (update.docChanged || isRead || update.geometryChanged) refresh()
    },
    destroy: () => {
      stopSymbols()
      stopSettings()
      scrollDOM.removeEventListener('scroll', refresh)
      dom.remove()
    }
  }
}

export const stickyScroll = (path: string): Extension => {
  const plugin = ViewPlugin.define((view) => createPlugin(view, path))
  return [
    plugin,
    theme,
    EditorView.coveredMargins.of((view) => {
      const margin = view.plugin(plugin)?.margin ?? 0
      return margin > 0 ? { top: view.scrollDOM.getBoundingClientRect().top + margin, elt: view.contentDOM } : null
    })
  ]
}
