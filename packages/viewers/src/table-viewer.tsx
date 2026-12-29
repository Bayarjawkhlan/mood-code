import { useEffect, useMemo, useRef, useState } from 'react'
import type { ClipboardEvent, KeyboardEvent, PointerEvent } from 'react'
import { MAX_ROWS_DRAWN, PAGE_ROWS, ROW_HEIGHT } from './constants'
import { DEFAULT_LABELS } from './labels'
import type { ViewerLabels } from './labels'
import { columnWidths, rangeText, spanOf } from './table-layout'
import type { CellPlace } from './table-layout'
import type { Cell, TablePage, TableSort, TableSource } from './types'

const OVERSCAN = 12

const SEARCH_DELAY_MS = 200

type Asked = { source: TableSource; search: string; sort: TableSort | null }

// The answers and the picked cells belong to one question, and a new one starts with none of them.
type For<T> = { asked: Asked; value: T }

type Pick = { anchor: CellPlace; head: CellPlace }

type Pages = { byIndex: ReadonlyMap<number, TablePage>; total: number | null; known: number }

const NO_PAGES: Pages = { byIndex: new Map(), total: null, known: 0 }

const withPage = (pages: Pages, index: number, page: TablePage): Pages => ({
  byIndex: new Map(pages.byIndex).set(index, page),
  total: page.total,
  // Without a total, one more row than is known keeps the end in reach, and scrolling there asks for more.
  known: Math.max(pages.known, page.total ?? index * PAGE_ROWS + page.rows.length + (page.hasMore ? 1 : 0))
})

type TableViewerProps = { source: TableSource; name: string; labels?: ViewerLabels }

export const TableViewer = ({ source, name, labels = DEFAULT_LABELS }: TableViewerProps) => {
  const gridRef = useRef<HTMLDivElement>(null)
  const [typed, setTyped] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState<TableSort | null>(null)
  const asked = useMemo<Asked>(() => ({ source, search, sort }), [source, search, sort])
  const [answer, setAnswer] = useState<For<Pages> | null>(null)
  const [problem, setProblem] = useState<For<string> | null>(null)
  const [picking, setPicking] = useState<For<Pick> | null>(null)
  const [view, setView] = useState({ top: 0, height: 600 })

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed), SEARCH_DELAY_MS)
    return () => clearTimeout(timer)
  }, [typed])

  const requested = useRef<{ asked: Asked | null; indexes: Set<number> }>({ asked: null, indexes: new Set() })
  useEffect(() => {
    gridRef.current?.scrollTo({ top: 0 })
  }, [asked])

  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const sizes = new ResizeObserver(() => setView({ top: grid.scrollTop, height: grid.clientHeight }))
    sizes.observe(grid)
    return () => sizes.disconnect()
  }, [])

  const pages = answer?.asked === asked ? answer.value : NO_PAGES
  const failure = problem?.asked === asked ? problem.value : null
  const pick = picking?.asked === asked ? picking.value : null
  const count = Math.min(pages.known, MAX_ROWS_DRAWN)
  const first = Math.max(Math.floor(view.top / ROW_HEIGHT) - OVERSCAN, 0)
  const last = Math.min(Math.ceil((view.top + view.height) / ROW_HEIGHT) + OVERSCAN, count)
  const firstPage = Math.floor(first / PAGE_ROWS)
  const lastPage = Math.max(Math.floor(Math.max(last - 1, 0) / PAGE_ROWS), firstPage)

  useEffect(() => {
    if (requested.current.asked !== asked) requested.current = { asked, indexes: new Set() }
    const { indexes } = requested.current
    const isLatest = () => requested.current.asked === asked
    for (let index = firstPage; index <= lastPage; index++) {
      if (indexes.has(index)) continue
      indexes.add(index)
      asked.source.load({ offset: index * PAGE_ROWS, search: asked.search, sort: asked.sort }).then(
        (page) => {
          if (!isLatest()) return
          setAnswer((before) => ({
            asked,
            value: withPage(before?.asked === asked ? before.value : NO_PAGES, index, page)
          }))
        },
        (error: unknown) => {
          const reason = error instanceof Error ? error.message : String(error)
          if (isLatest()) setProblem({ asked, value: labels.failed(reason) })
        }
      )
    }
  }, [asked, firstPage, lastPage, labels])

  const rowAt = (index: number): ReadonlyArray<Cell> | null =>
    pages.byIndex.get(Math.floor(index / PAGE_ROWS))?.rows[index % PAGE_ROWS] ?? null

  const handleSort = (column: number) =>
    setSort((before) => {
      if (before?.column !== column) return { column, isDescending: false }
      return before.isDescending ? null : { column, isDescending: true }
    })

  const pickCell = (place: CellPlace, isExtended: boolean) =>
    setPicking({ asked, value: { anchor: isExtended && pick ? pick.anchor : place, head: place } })

  const handlePick = (event: PointerEvent, place: CellPlace) => {
    if (event.button !== 0) return
    pickCell(place, event.shiftKey)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (pick === null || event.target instanceof HTMLInputElement) return
    const steps: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1]
    }
    const step = steps[event.key]
    if (!step || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    const place = {
      row: Math.min(Math.max(pick.head.row + step[0], 0), count - 1),
      column: Math.min(Math.max(pick.head.column + step[1], 0), source.columns.length - 1)
    }
    pickCell(place, event.shiftKey)
    const grid = gridRef.current
    if (!grid) return
    const top = place.row * ROW_HEIGHT
    if (top < grid.scrollTop) grid.scrollTop = top
    else if (top + 2 * ROW_HEIGHT > grid.scrollTop + grid.clientHeight)
      grid.scrollTop = top + 2 * ROW_HEIGHT - grid.clientHeight
  }

  const span = pick && spanOf(pick.anchor, pick.head)

  const handleCopy = (event: ClipboardEvent) => {
    if (!span || event.target instanceof HTMLInputElement) return
    event.preventDefault()
    event.clipboardData.setData('text/plain', rangeText(span, rowAt))
  }

  const sample = pages.byIndex.get(0)?.rows ?? []
  const widths = columnWidths(source.columns, sample)
  const template = `6ch ${widths.map((width) => `${width}ch`).join(' ')}`
  const shownCount = pages.total ?? Math.max(pages.known - 1, 0)
  const summary = pages.total === null ? labels.someRows(shownCount) : labels.rows(shownCount)
  const isEmpty = pages.byIndex.size > 0 && pages.known === 0
  return (
    <div className='mv-frame'>
      <div className='mv-bar mv-bar-top'>
        <input
          type='search'
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          placeholder={labels.search}
          aria-label={labels.search}
          className='mv-input'
        />
        <span>
          {pages.byIndex.size === 0 ? null : source.isCut && search === '' ? labels.cutRows(shownCount) : summary}
        </span>
      </div>
      <div
        ref={gridRef}
        role='grid'
        aria-label={name}
        aria-rowcount={pages.total ?? -1}
        aria-colcount={source.columns.length}
        tabIndex={0}
        className='mv-grid'
        onScroll={(event) => setView({ top: event.currentTarget.scrollTop, height: event.currentTarget.clientHeight })}
        onKeyDown={handleKeyDown}
        onCopy={handleCopy}
      >
        <div role='row' className='mv-row mv-head' style={{ gridTemplateColumns: template }}>
          <span role='columnheader' className='mv-count' />
          {source.columns.map((column, index) => {
            const title = column === '' ? labels.column(index + 1) : column
            const isSorted = sort?.column === index
            return (
              <span
                key={index}
                role='columnheader'
                aria-sort={isSorted ? (sort.isDescending ? 'descending' : 'ascending') : 'none'}
                className='mv-cell'
              >
                <button type='button' title={labels.sortBy(title)} onClick={() => handleSort(index)}>
                  <span className='mv-title'>{title}</span>
                  {isSorted ? <span aria-hidden>{sort.isDescending ? '↓' : '↑'}</span> : null}
                </button>
              </span>
            )
          })}
        </div>
        <div className='mv-rows' style={{ height: count * ROW_HEIGHT }}>
          {Array.from({ length: Math.max(last - first, 0) }, (_, offset) => first + offset).map((index) => {
            const row = rowAt(index)
            return (
              <div
                key={index}
                role='row'
                aria-rowindex={index + 1}
                className='mv-row'
                style={{ gridTemplateColumns: template, transform: `translateY(${index * ROW_HEIGHT}px)` }}
              >
                <span role='rowheader' className='mv-count'>
                  {index + 1}
                </span>
                {source.columns.map((_, column) => {
                  const cell = row?.[column] ?? null
                  const isPicked =
                    span !== null &&
                    index >= span.top &&
                    index <= span.bottom &&
                    column >= span.left &&
                    column <= span.right
                  return (
                    <span
                      key={column}
                      role='gridcell'
                      aria-selected={isPicked}
                      title={cell !== null && cell.length > 30 ? cell : undefined}
                      onPointerDown={(event) => handlePick(event, { row: index, column })}
                      className={cell === null && row ? 'mv-cell mv-null' : 'mv-cell'}
                    >
                      {cell ?? (row && column < row.length ? 'NULL' : '')}
                    </span>
                  )
                })}
              </div>
            )
          })}
        </div>
        {failure || isEmpty ? (
          <p className='mv-message' role='status'>
            {failure ?? labels.noRows}
          </p>
        ) : null}
      </div>
    </div>
  )
}
