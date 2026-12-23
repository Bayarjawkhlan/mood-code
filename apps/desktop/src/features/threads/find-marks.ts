import { EditorView } from '@codemirror/view'
import { FIND_SETTLE_MS, FIND_TARGET_GAP_PX, PROMPT_RAIL_TARGET_OFFSET_PX } from './constants'
import { foldWithPlaces, queryWords, shownSpan, wordSpans } from './find-text'
import type { Span } from './find-text'
import { scrollToTop } from './stick'
import type { FindPart, FindTarget } from './types'
import { flashElement } from './utils'

const MARKS = 'thread-find'
const CURRENT_MARK = 'thread-find-current'
const MARK_LIMIT = 500
// A word this close to the top of its row is shown with the row's first line.
const ROW_HEAD_PX = 96
const BLOCKS = 'p, li, td, th, dt, dd, pre, div, section, h1, h2, h3, h4, h5, h6, .block'

type Marks<T> = { all: ReadonlyArray<T>; current: T | null }

// The page has one set of highlights for all its chats, so each jump may only take away its own.
export const createMarks = <T>(paint: (name: string, ranges: ReadonlyArray<T>) => void) => {
  const owned = new Map<object, Marks<T>>()
  const repaint = () => {
    const marks = [...owned.values()]
    paint(
      MARKS,
      marks.flatMap(({ all }) => all)
    )
    paint(
      CURRENT_MARK,
      marks.flatMap(({ current }) => (current ? [current] : []))
    )
  }
  return {
    set: (owner: object, marks: Marks<T>) => {
      owned.set(owner, marks)
      repaint()
    },
    clear: (owner: object) => {
      if (owned.delete(owner)) repaint()
    }
  }
}

// WebKit before Safari 17.2 has no highlights: the row still flashes there.
const pageMarks = createMarks<Range>((name, ranges) => {
  if (typeof CSS === 'undefined' || !('highlights' in CSS)) return
  if (ranges.length > 0) CSS.highlights.set(name, new Highlight(...ranges))
  else CSS.highlights.delete(name)
})

type DomPoint = { node: Node; offset: number }

const isShown = (element: Element) => getComputedStyle(element).display !== 'contents'

const findRow = (scroller: HTMLElement, rowId: string) => {
  const id = CSS.escape(rowId)
  const row = scroller.querySelector<HTMLElement>(`[data-find-id="${id}"], [data-prompt-id="${id}"]`)
  if (!row || isShown(row)) return row
  return row.firstElementChild instanceof HTMLElement ? row.firstElementChild : null
}

// The part of a row a match is in: a tool call's output and the prompt an agent got have a place of their own.
const isInPart = (node: Node, row: HTMLElement, part: FindPart) => {
  const holder = node.parentElement?.closest<HTMLElement>('[data-find-part]')
  return (holder && row.contains(holder) ? holder.dataset.findPart : 'text') === part
}

const readText = (root: HTMLElement, part: FindPart) => {
  const pieces: Array<{ node: Text; start: number }> = []
  let text = ''
  let block: Element | null = null
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node instanceof HTMLBRElement) text += '\n'
    if (!(node instanceof Text) || node.parentElement?.closest('.cm-gutters, [aria-hidden=true]')) continue
    if (!isInPart(node, root, part)) continue
    const own = node.parentElement?.closest(BLOCKS) ?? null
    if (block && own !== block) text += '\n'
    block = own
    pieces.push({ node, start: text.length })
    text += node.data
  }
  const pointAt = (index: number, isEnd: boolean) => {
    let low = 0
    let high = pieces.length - 1
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      const start = pieces[middle]?.start ?? 0
      if (isEnd ? start < index : start <= index) low = middle
      else high = middle - 1
    }
    const piece = pieces[low]
    return piece ? { node: piece.node, offset: Math.min(piece.node.length, index - piece.start) } : null
  }
  return { text, pointAt }
}

const rangeBetween = (from: DomPoint | null, to: DomPoint | null) => {
  if (!from || !to) return null
  const range = document.createRange()
  range.setStart(from.node, from.offset)
  range.setEnd(to.node, to.offset)
  return range
}

const rangesIn = (row: HTMLElement, target: FindTarget): Marks<Range> => {
  const words = queryWords(target.query)
  if (words.length === 0) return { all: [], current: null }
  const { text, pointAt } = readText(row, target.part)
  const { folded, startOf, endOf } = foldWithPlaces(text)
  const rangeOf = ({ start, end }: Span) => rangeBetween(pointAt(startOf(start), false), pointAt(endOf(end), true))
  const place = lineInEditors(row, target)
  // CodeMirror builds only the lines near the view, so its own document says where the line is.
  const span = place ? null : shownSpan(folded, target, words)
  return {
    all: wordSpans(folded, words, MARK_LIMIT).flatMap((it) => rangeOf(it) ?? []),
    current: place ? rangeInEditor(place, words) : span && rangeOf(span)
  }
}

type EditorPlace = { view: EditorView; from: number; to: number; text: string }

const lineInEditors = (row: HTMLElement, { text, line, part }: FindTarget): EditorPlace | null => {
  const lines = text.split('\n')
  const wanted = lines[line]?.trim()
  if (!wanted) return null
  let before = lines.slice(0, line).filter((it) => it.trim() === wanted).length
  let last: EditorPlace | null = null
  for (const dom of row.querySelectorAll<HTMLElement>('.cm-editor')) {
    const view = isInPart(dom, row, part) ? EditorView.findFromDOM(dom) : null
    if (!view) continue
    for (let number = 1; number <= view.state.doc.lines; number += 1) {
      const found = view.state.doc.line(number)
      if (found.text.trim() !== wanted) continue
      last = { view, from: found.from, to: found.to, text: found.text }
      if (before === 0) return last
      before -= 1
    }
  }
  return last
}

const rangeInEditor = ({ view, from, to, text }: EditorPlace, words: ReadonlyArray<string>) => {
  if (from < view.viewport.from || to > view.viewport.to) return null
  const { folded, startOf, endOf } = foldWithPlaces(text)
  const [hit] = wordSpans(folded, words)
  if (!hit) return null
  return rangeBetween(view.domAtPos(from + startOf(hit.start), 1), view.domAtPos(from + endOf(hit.end), -1))
}

const openDetails = (row: HTMLElement, current: Range | null) => {
  const inner = current?.startContainer.parentElement?.closest<HTMLDetailsElement>('details:not([open])')
  const closed = current ? (inner ? [inner] : []) : row.querySelectorAll<HTMLDetailsElement>('details:not([open])')
  for (const details of closed) details.open = true
}

const scrollableParents = (element: Element, scroller: HTMLElement) => {
  const parents: Array<HTMLElement> = []
  for (let parent = element.parentElement; parent && parent !== scroller; parent = parent.parentElement)
    if (parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY))
      parents.push(parent)
  return parents
}

// A row near the start of the thread cannot scroll out from under a panel over its top, so the thread moves down.
const addRoomAbove = (scroller: HTMLElement, more: number) => {
  const lane = scroller.firstElementChild
  if (lane instanceof HTMLElement) lane.style.marginTop = `${Number.parseFloat(lane.style.marginTop || '0') + more}px`
}

// What is in view stays where it is.
export const removeRoomAbove = (scroller: HTMLElement) => {
  const lane = scroller.firstElementChild
  if (!(lane instanceof HTMLElement) || !lane.style.marginTop) return
  const top = scroller.scrollTop - Number.parseFloat(lane.style.marginTop)
  lane.style.marginTop = ''
  scroller.scrollTop = top
}

type JumpOptions = {
  scroller: HTMLElement
  target: FindTarget
  // The part of the chat the open panel covers from the top.
  coveredTop: () => number
}

// Goes to a row, marks the found words in it and follows it while the thread around it still changes height. Returns a
// function that ends the jump and takes its marks away.
export const jumpToTarget = ({ scroller, target, coveredTop }: JumpOptions) => {
  let lastTop: number | null = null
  let isSettling = true
  let frame = 0
  let flashed = false

  const owner = {}
  let markedRow: HTMLElement | null = null
  const mark = (row: HTMLElement) => {
    // WebKit paints a highlight in text that cannot be selected on the next text that can.
    row.dataset.findMarked = ''
    markedRow = row
    const marks = rangesIn(row, target)
    pageMarks.set(owner, marks)
    return marks.current
  }

  const topOf = (row: HTMLElement, current: Range | null) => {
    const hidden = current || target.query === '' ? null : lineInEditors(row, target)
    if (hidden) {
      const { view, from } = hidden
      return view.documentTop + view.lineBlockAt(from).top
    }
    return (current ?? row).getBoundingClientRect().top
  }

  const place = () => {
    const row = findRow(scroller, target.rowId)
    if (!row) return
    const current = mark(row)
    // Once: the person may close it again.
    if (lastTop === null && target.query !== '') openDetails(row, current)
    for (const parent of scrollableParents(current?.startContainer.parentElement ?? row, scroller)) {
      const box = parent.getBoundingClientRect()
      const top = (current ?? row).getBoundingClientRect().top
      if (top < box.top || top > box.bottom - 24) parent.scrollTop += top - box.top - parent.clientHeight / 3
    }
    const covered = coveredTop()
    const gap = covered > 0 ? covered + FIND_TARGET_GAP_PX : PROMPT_RAIL_TARGET_OFFSET_PX
    const rowTop = row.getBoundingClientRect().top
    const foundTop = topOf(row, current)
    const top = foundTop - rowTop < ROW_HEAD_PX ? rowTop : foundTop - PROMPT_RAIL_TARGET_OFFSET_PX
    const above = top - scroller.getBoundingClientRect().top + scroller.scrollTop - gap
    if (above < 0 && covered > 0) addRoomAbove(scroller, -above)
    const wanted = Math.max(0, above)
    if (lastTop === null || Math.abs(wanted - lastTop) > 2) {
      const isFar = Math.abs(wanted - scroller.scrollTop) > scroller.clientHeight * 2
      const isCalm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      scrollToTop(scroller, wanted, isFar || isCalm || lastTop !== null ? 'instant' : 'smooth')
      lastTop = wanted
    }
    if (!flashed) flashElement(row)
    flashed = true
  }

  const refresh = () => {
    frame = 0
    if (isSettling) return place()
    const row = findRow(scroller, target.rowId)
    if (row) mark(row)
  }
  const schedule = () => {
    if (frame === 0) frame = requestAnimationFrame(refresh)
  }

  place()
  const mutations = new MutationObserver(schedule)
  const row = findRow(scroller, target.rowId)
  if (row) mutations.observe(row, { childList: true, subtree: true, characterData: true })
  const sizes = new ResizeObserver(schedule)
  if (scroller.firstElementChild) sizes.observe(scroller.firstElementChild)
  const settle = () => {
    if (!isSettling) return
    isSettling = false
    sizes.disconnect()
  }
  const timer = window.setTimeout(settle, FIND_SETTLE_MS)
  scroller.addEventListener('wheel', settle, { passive: true })
  scroller.addEventListener('pointerdown', settle)
  return () => {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    mutations.disconnect()
    sizes.disconnect()
    scroller.removeEventListener('wheel', settle)
    scroller.removeEventListener('pointerdown', settle)
    pageMarks.clear(owner)
    if (markedRow) delete markedRow.dataset.findMarked
  }
}
