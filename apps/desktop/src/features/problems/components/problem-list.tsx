import { useLingui } from '@lingui/react/macro'
import { useMemo, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ROW_HEIGHT } from '@/features/search/constants'
import { relativeFolder } from '@/features/search/utils'
import { useVirtualRows } from '@/hooks/use-virtual-rows'
import { buildRows } from '../list'
import { useProblems } from '../store'
import type { ProblemFile, ProblemRow as Row } from '../types'
import { openProblem } from '../utils'
import { ProblemRow } from './problem-row'

const rowDomId = (index: number) => `problem-${index}`

type ProblemListProps = {
  root: string
  files: ReadonlyArray<ProblemFile>
  onFix: ((files: ReadonlyArray<ProblemFile>) => void) | null
}

export const ProblemList = ({ root, files, onFix }: ProblemListProps) => {
  const { t } = useLingui()
  const collapsed = useProblems((state) => state.collapsed)
  const setCollapsed = useProblems((state) => state.setCollapsed)
  const { scrollRef, visible, scrollTo, page } = useVirtualRows(ROW_HEIGHT)
  const [activeId, setActiveId] = useState<string | null>(null)
  const rows = useMemo(() => buildRows(files, collapsed), [files, collapsed])
  const activeIndex = useMemo(() => rows.findIndex((row) => row.id === activeId), [rows, activeId])

  const handleToggle = (path: string) => {
    const next = new Set(collapsed)
    if (!next.delete(path)) next.add(path)
    setCollapsed(next)
  }

  const handleOpen = (row: Row, isPreview = true) => {
    setActiveId(row.id)
    if (row.kind === 'file') handleToggle(row.file.path)
    else openProblem(row.file.path, row.problem, isPreview)
  }

  const moveTo = (index: number) => {
    const at = Math.min(Math.max(index, 0), rows.length - 1)
    const row = rows[at]
    if (!row) return
    setActiveId(row.id)
    scrollTo(at)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.shiftKey) return
    const row = rows[activeIndex]
    if (event.metaKey) {
      if (event.key !== 'Enter' || !row || !onFix) return
      event.preventDefault()
      onFix([row.file])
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
        moveTo(activeIndex + page())
        break
      case 'PageUp':
        moveTo(activeIndex - page())
        break
      case 'Home':
        moveTo(0)
        break
      case 'End':
        moveTo(rows.length - 1)
        break
      case 'ArrowRight':
        if (row?.kind === 'file' && row.isCollapsed) handleToggle(row.file.path)
        else moveTo(activeIndex + 1)
        break
      case 'ArrowLeft':
        if (row?.kind === 'file' && !row.isCollapsed) handleToggle(row.file.path)
        else if (row?.kind === 'problem') moveTo(rows.findIndex((item) => item.id === row.file.path))
        break
      case 'Enter':
        if (row && !event.repeat) handleOpen(row)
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
      aria-label={t`Problems`}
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
            <ProblemRow
              key={row.id}
              id={rowDomId(index)}
              row={row}
              folder={row.kind === 'file' ? relativeFolder(root, row.file.path) : ''}
              isActive={index === activeIndex}
              onOpen={(isPreview) => handleOpen(row, isPreview)}
              onFix={onFix ? () => onFix([row.file]) : null}
              style={{ top: index * ROW_HEIGHT }}
            />
          )
        })}
      </div>
    </div>
  )
}
