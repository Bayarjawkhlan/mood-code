import { useLingui } from '@lingui/react/macro'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ROW_HEIGHT } from '../constants'
import {
  buildRows,
  filesUnder,
  isTicked,
  sortedFiles,
  tickState,
  tickedIn,
  withFilesTicked,
  withMatchTicked
} from '../results'
import { useSearch } from '../store'
import type { ResultRow as Row, TickState } from '../types'
import { matchesIn, openMatch, relativeFolder, replaceFiles, replaceMatch, replaceable, revealMatch } from '../utils'
import { ResultRow } from './result-row'

const OVERSCAN = 12

const rowDomId = (index: number) => `search-result-${index}`

export const SearchResults = ({ root }: { root: string }) => {
  const { t } = useLingui()
  const places = useSearch((state) => state.places)
  const allFiles = useSearch((state) => state.places?.files ?? state.files)
  const view = useSearch((state) => state.view)
  const ticks = useSearch((state) => state.ticks)
  const collapsed = useSearch((state) => state.places?.collapsed ?? state.collapsed)
  const showReplace = useSearch((state) => state.showReplace && state.places === null)
  const canReplace = useSearch((state) => replaceable(root, state) !== null)
  const setTicks = useSearch((state) => state.setTicks)
  const setCollapsed = useSearch((state) => state.setCollapsed)
  const setPlaces = useSearch((state) => state.setPlaces)
  const setReviewing = useSearch((state) => state.setReviewing)

  const scrollRef = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState({ first: 0, count: 60 })
  const [activeId, setActiveId] = useState<string | null>(null)

  // Batches arrive every frame while a search runs; sorting may lag behind the scrolling, never block it.
  const files = useDeferredValue(allFiles)
  const sorted = useMemo(() => sortedFiles(files), [files])
  const rows = useMemo(() => buildRows(root, sorted, view, collapsed), [root, sorted, view, collapsed])
  const activeIndex = useMemo(() => rows.findIndex((row) => row.id === activeId), [rows, activeId])

  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller) return
    const measure = () => {
      const first = Math.max(Math.floor(scroller.scrollTop / ROW_HEIGHT) - OVERSCAN, 0)
      const count = Math.ceil(scroller.clientHeight / ROW_HEIGHT) + 2 * OVERSCAN
      setVisible((now) => (now.first === first && now.count === count ? now : { first, count }))
    }
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    scroller.addEventListener('scroll', measure, { passive: true })
    return () => {
      observer.disconnect()
      scroller.removeEventListener('scroll', measure)
    }
  }, [])

  const filesOf = (row: Row) => (row.kind === 'folder' ? filesUnder(row.path, sorted) : [row.file])

  const tickOf = (row: Row): TickState =>
    row.kind === 'match' ? (isTicked(row.file, row.index, ticks) ? 'on' : 'off') : tickState(filesOf(row), ticks)

  const handleTick = (row: Row, isOn: boolean) =>
    setTicks(
      row.kind === 'match'
        ? withMatchTicked(row.file, row.index, ticks, isOn)
        : withFilesTicked(filesOf(row), ticks, isOn)
    )

  const handleToggle = (row: Row) => {
    if (row.kind === 'match') return
    const next = new Set(collapsed)
    if (!next.delete(row.id)) next.add(row.id)
    if (places) setPlaces({ ...places, collapsed: next })
    else setCollapsed(next)
  }

  const handleOpen = (row: Row) => {
    setActiveId(row.id)
    if (row.kind === 'match' && places) revealMatch(row.file.path, row.match)
    else if (row.kind === 'match') openMatch(root, row.file.path, row.match)
    else if (row.kind === 'file' && showReplace) setReviewing(row.file.path)
    else handleToggle(row)
  }

  const handleReplace = (row: Row) => {
    if (row.kind !== 'match') {
      void replaceFiles(root, filesOf(row))
      return
    }
    // The next match takes over, so one after another needs no pointer.
    const next = rows[rows.indexOf(row) + 1]
    setActiveId(next?.kind === 'match' && next.file === row.file ? row.id : (next?.id ?? null))
    void replaceMatch(root, row.file, row.index)
  }

  const moveTo = (index: number) => {
    const at = Math.min(Math.max(index, 0), rows.length - 1)
    const row = rows[at]
    const scroller = scrollRef.current
    if (!row || !scroller) return
    setActiveId(row.id)
    const top = at * ROW_HEIGHT
    if (top < scroller.scrollTop) scroller.scrollTop = top
    else if (top + ROW_HEIGHT > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = top + ROW_HEIGHT - scroller.clientHeight
    }
  }

  const isInView = (index: number) => {
    const scroller = scrollRef.current
    const top = index * ROW_HEIGHT
    return (
      scroller !== null && top >= scroller.scrollTop && top + ROW_HEIGHT <= scroller.scrollTop + scroller.clientHeight
    )
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.shiftKey) return
    const row = rows[activeIndex]
    const isAction = event.key === 'Enter' || event.key === ' '
    // Nothing happens to a row that is out of sight, or again while a key is held down.
    if (isAction && row && (event.repeat || !isInView(activeIndex))) {
      event.preventDefault()
      moveTo(activeIndex)
      return
    }
    const page = Math.max(Math.floor((scrollRef.current?.clientHeight ?? 0) / ROW_HEIGHT) - 1, 1)
    if (event.metaKey) {
      if (event.key !== 'Enter' || !row || !showReplace || tickOf(row) === 'off') return
      event.preventDefault()
      handleReplace(row)
      return
    }
    switch (event.key) {
      case 'ArrowDown':
        moveTo(activeIndex + 1)
        break
      case 'ArrowUp':
        moveTo(activeIndex - 1)
        break
      case 'PageDown':
        moveTo(activeIndex + page)
        break
      case 'PageUp':
        moveTo(activeIndex - page)
        break
      case 'Home':
        moveTo(0)
        break
      case 'End':
        moveTo(rows.length - 1)
        break
      case 'ArrowRight':
        if (row && row.kind !== 'match' && row.isCollapsed) handleToggle(row)
        else moveTo(activeIndex + 1)
        break
      case 'ArrowLeft':
        if (row && row.kind !== 'match' && !row.isCollapsed) handleToggle(row)
        else if (row) {
          for (let at = activeIndex - 1; at >= 0; at--) {
            const above = rows[at]
            if (above && above.kind !== 'match' && above.depth < row.depth) {
              moveTo(at)
              break
            }
          }
        }
        break
      case 'Enter':
        if (row) handleOpen(row)
        break
      case ' ':
        if (row && showReplace) handleTick(row, tickOf(row) !== 'on')
        break
      default:
        return
    }
    event.preventDefault()
  }

  const shown = rows.slice(visible.first, visible.first + visible.count)
  return (
    <div
      ref={scrollRef}
      role='tree'
      tabIndex={rows.length > 0 ? 0 : -1}
      aria-label={t`Search results`}
      aria-multiselectable={showReplace}
      aria-activedescendant={activeIndex >= 0 ? rowDomId(activeIndex) : undefined}
      onKeyDown={handleKeyDown}
      onFocus={() => {
        if (activeIndex < 0) moveTo(0)
      }}
      className='group/results min-h-0 flex-1 overflow-y-auto outline-none'
    >
      <div className='relative' style={{ height: rows.length * ROW_HEIGHT + (rows.length > 0 ? 8 : 0) }}>
        {shown.map((row, offset) => {
          const index = visible.first + offset
          return (
            <ResultRow
              key={row.id}
              id={rowDomId(index)}
              row={row}
              folder={row.kind === 'file' && view === 'list' ? relativeFolder(root, row.file.path) : null}
              isActive={index === activeIndex}
              tick={showReplace ? tickOf(row) : null}
              ticked={
                !showReplace || row.kind === 'match'
                  ? 0
                  : row.kind === 'file'
                    ? tickedIn(row.file, ticks)
                    : matchesIn(filesOf(row), ticks)
              }
              onOpen={() => handleOpen(row)}
              onToggle={() => handleToggle(row)}
              onTick={(isOn) => handleTick(row, isOn)}
              canReplace={canReplace}
              onReplace={() => handleReplace(row)}
              style={{ top: index * ROW_HEIGHT }}
            />
          )
        })}
      </div>
    </div>
  )
}
