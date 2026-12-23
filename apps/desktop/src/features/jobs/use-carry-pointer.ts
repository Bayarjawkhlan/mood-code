import { useEffect, useRef } from 'react'
import { trackPointerDrag } from '@/lib/drop-zones'
import type { BoardColumn, DropTarget } from './board'
import { isSamePlace, placeOf } from './board'
import { useCarry } from './carry'
import type { JobColumn } from './types'
import { dropJob } from './utils'

const EDGE_PX = 36

const SCROLL_STEP_PX = 14

const under = (x: number, y: number, selector: string) =>
  document.elementsFromPoint(x, y).find((element) => element.matches(selector)) as HTMLElement | undefined

// Reads the target from the page: which column, which orderable group, and the card whose upper half is under it.
const targetAt = (x: number, y: number): DropTarget | null => {
  const column = under(x, y, '[data-board-column]')
  if (!column) return null
  const at = { column: column.dataset.boardColumn as JobColumn, groupKey: null, beforeId: null }
  const groups = [...column.querySelectorAll<HTMLElement>('[data-group]')]
  // Between two groups the lower edge of the upper one counts, so there is no dead strip.
  const group = groups.findLast((candidate) => candidate.getBoundingClientRect().top <= y) ?? groups[0]
  if (!group) return at
  const groupKey = group.dataset.group ?? null
  if (group.dataset.ordered === undefined) return { ...at, groupKey }
  const before = [...group.querySelectorAll<HTMLElement>('[data-job-card]')].find((card) => {
    const { top, height } = card.getBoundingClientRect()
    return y < top + height / 2
  })
  return { ...at, groupKey, beforeId: before?.dataset.jobCard ?? null }
}

const speedAt = (at: number, start: number, end: number) =>
  at < start + EDGE_PX ? -SCROLL_STEP_PX : at > end - EDGE_PX ? SCROLL_STEP_PX : 0

const scrollAt = (x: number, y: number) => {
  const list = under(x, y, '[data-board-scroll]')
  if (list) {
    const { top, bottom } = list.getBoundingClientRect()
    list.scrollTop += speedAt(y, top, bottom)
  }
  const board = under(x, y, '[data-board]')
  if (board) {
    const { left, right } = board.getBoundingClientRect()
    board.scrollLeft += speedAt(x, left, right)
  }
}

export const useCarryPointer = (columns: ReadonlyArray<BoardColumn>) => {
  const columnsRef = useRef(columns)
  const ghostRef = useRef<HTMLDivElement>(null)
  // The click that ends a drag must not open the card.
  const hasDragged = useRef(false)
  const frame = useRef(0)

  useEffect(() => {
    columnsRef.current = columns
  }, [columns])

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  const handlePointerDown = (event: React.PointerEvent) => {
    hasDragged.current = false
    if (event.button !== 0 || event.ctrlKey || !(event.target instanceof Element)) return
    if (event.target.closest('[data-no-carry]')) return
    const card = event.target.closest<HTMLElement>('[data-job-card]')
    const jobId = card?.dataset.jobCard
    if (!card || !jobId) return
    const box = card.getBoundingClientRect()
    const grip = { dx: event.clientX - box.left, dy: event.clientY - box.top, width: box.width }
    let at = { x: event.clientX, y: event.clientY }

    const follow = () => {
      const ghost = ghostRef.current
      if (ghost) ghost.style.transform = `translate(${at.x - grip.dx}px, ${at.y - grip.dy}px)`
      const target = targetAt(at.x, at.y)
      const { carry, aim } = useCarry.getState()
      if (carry && !isSamePlace(target, carry.target)) aim(target)
    }

    const keepScrolling = () => {
      scrollAt(at.x, at.y)
      follow()
      frame.current = requestAnimationFrame(keepScrolling)
    }

    const stop = () => {
      cancelAnimationFrame(frame.current)
      useCarry.getState().end()
    }

    trackPointerDrag(event.nativeEvent, {
      onStart: () => {
        const from = placeOf(columnsRef.current, jobId)
        if (!from) return
        hasDragged.current = true
        useCarry.getState().start({ jobId, by: 'pointer', from, target: from, grip: { ...grip, ...at } })
        frame.current = requestAnimationFrame(keepScrolling)
      },
      onMove: (move) => {
        at = { x: move.clientX, y: move.clientY }
      },
      onDrop: (drop) => {
        const isCarried = useCarry.getState().carry !== null
        const target = targetAt(drop.clientX, drop.clientY)
        stop()
        if (isCarried && target) dropJob(jobId, target)
      },
      onCancel: stop
    })
  }

  const handleClickCapture = (event: React.MouseEvent) => {
    if (!hasDragged.current) return
    hasDragged.current = false
    event.preventDefault()
    event.stopPropagation()
  }

  return { ghostRef, handlePointerDown, handleClickCapture }
}
