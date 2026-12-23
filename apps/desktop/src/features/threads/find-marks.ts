import { EditorView } from '@codemirror/view'
import { FIND_SETTLE_MS, FIND_TARGET_GAP_PX, PROMPT_RAIL_TARGET_OFFSET_PX } from './constants'
import { foldText, foldWithStarts, queryWords, wordSpans } from './find'
import { scrollToTop } from './stick'
import type { FindTarget } from './types'
import { flashElement } from './utils'

const MARKS = 'thread-find'
const CURRENT_MARK = 'thread-find-current'
const MARK_LIMIT = 500
// A word this close to the top of its row is shown with the row's first line.
const ROW_HEAD_PX = 96
const BLOCKS = 'p, li, td, th, dt, dd, pre, div, section, h1, h2, h3, h4, h5, h6, .block'

// WebKit before Safari 17.2 has no highlights: the row still flashes there.
const highlights = () => (typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : null)

const clearMarks = () => {
  highlights()?.delete(MARKS)
  highlights()?.delete(CURRENT_MARK)
  for (const row of document.querySelectorAll<HTMLElement>('[data-find-marked]')) delete row.dataset.findMarked
}

const isShown = (element: Element) => getComputedStyle(element).display !== 'contents'

const findRow = (scroller: HTMLElement, rowId: string) => {
  const id = CSS.escape(rowId)
  const row = scroller.querySelector<HTMLElement>(`[data-find-id="${id}"], [data-prompt-id="${id}"]`)
  if (!row || isShown(row)) return row
  return row.firstElementChild instanceof HTMLElement ? row.firstElementChild : null
}

const readText = (root: HTMLElement) => {
  const pieces: Array<{ node: Text; start: number }> = []
  let text = ''
  let block: Element | null = null
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text) || node.parentElement?.closest('.cm-gutters, [aria-hidden=true]')) continue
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

const NEEDLE_LEAD = 24
const NEEDLE_CHARS = 72

// The start of the matched line's first word in the row's text. Compared without spaces, which markdown and wrapped
// code change.
const placeInText = (folded: string, line: string, words: ReadonlyArray<string>) => {
  const wanted = foldText(line)
  const hit = wordSpans(wanted, words, 1)[0]
  if (!hit) return -1
  const lead = wanted.slice(Math.max(0, hit.start - NEEDLE_LEAD), hit.start).replace(/\s+/g, '')
  const needle = lead + wanted.slice(hit.start, hit.start + NEEDLE_CHARS).replace(/\s+/g, '')
  const at: Array<number> = []
  let squeezed = ''
  for (let index = 0; index < folded.length; index += 1) {
    const char = folded.charAt(index)
    if (/\s/.test(char)) continue
    squeezed += char
    at.push(index)
  }
  const found = squeezed.indexOf(needle)
  return found === -1 ? -1 : (at[found + lead.length] ?? -1)
}

const rangesIn = (root: HTMLElement, target: FindTarget) => {
  const words = queryWords(target.query)
  if (words.length === 0) return { all: [], current: null }
  const { text, pointAt } = readText(root)
  const { folded, startOf } = foldWithStarts(text)
  const place = placeInText(folded, target.line, words)
  let current: Range | null = null
  const all = wordSpans(folded, words, MARK_LIMIT).flatMap(({ start, end }) => {
    const from = pointAt(startOf(start), false)
    const to = pointAt(startOf(end), true)
    if (!from || !to) return []
    const range = document.createRange()
    range.setStart(from.node, from.offset)
    range.setEnd(to.node, to.offset)
    if (current === null && start <= place && place < end) current = range
    return [range]
  })
  return { all, current: current ?? all[0] ?? null }
}

// CodeMirror builds only the lines near the view, so a line further down is found in its document.
const lineInEditors = (row: HTMLElement, target: FindTarget) => {
  const line = foldText(target.line).trim()
  if (!line) return null
  for (const dom of row.querySelectorAll<HTMLElement>('.cm-editor')) {
    const view = EditorView.findFromDOM(dom)
    if (!view) continue
    for (let number = 1; number <= view.state.doc.lines; number += 1) {
      const { from, text } = view.state.doc.line(number)
      if (foldText(text).trim() === line) return { view, from }
    }
  }
  return null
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

  const mark = (row: HTMLElement) => {
    // WebKit paints a highlight in text that cannot be selected on the next text that can.
    row.dataset.findMarked = ''
    const { all, current } = rangesIn(row, target)
    const registry = highlights()
    if (registry) {
      if (all.length > 0) registry.set(MARKS, new Highlight(...all))
      else registry.delete(MARKS)
      if (current) registry.set(CURRENT_MARK, new Highlight(current))
      else registry.delete(CURRENT_MARK)
    }
    return current
  }

  const topOf = (row: HTMLElement, current: Range | null) => {
    const hidden = current ? null : lineInEditors(row, target)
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
    clearMarks()
  }
}
