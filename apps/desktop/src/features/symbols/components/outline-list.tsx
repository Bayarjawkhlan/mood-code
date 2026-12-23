import { Trans, useLingui } from '@lingui/react/macro'
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, KeyboardEvent, MouseEvent } from 'react'
import { Input } from '@/components/ui/input'
import { revealInFile } from '@/features/editor/buffers'
import { ROW_HEIGHT } from '@/features/search/constants'
import { useVirtualRows } from '@/hooks/use-virtual-rows'
import { useSymbols } from '../store'
import type { FileSymbols, OutlineRow as Row } from '../types'
import { flatten, outlineRows, placeOf } from '../utils'
import { OutlineRow } from './outline-row'

const rowDomId = (index: number) => `outline-${index}`

const foldKey = (path: string, id: string) => `${path}\n${id}`

type OutlineListProps = {
  path: string
  file: FileSymbols
  pos: number
}

export const OutlineList = ({ path, file, pos }: OutlineListProps) => {
  const { t } = useLingui()
  const folded = useSymbols((state) => state.folded)
  const filter = useSymbols((state) => state.filter)
  const setFolded = useSymbols((state) => state.setFolded)
  const setFilter = useSymbols((state) => state.setFilter)
  const { scrollRef, visible, scrollTo, page } = useVirtualRows(ROW_HEIGHT)

  const treeRef = useRef<HTMLDivElement>(null)
  const [activeId, setActiveId] = useState<string | null>(null)
  const wanted = useDeferredValue(filter)
  const flat = useMemo(() => flatten(file.symbols), [file])
  const rows = useMemo(
    () => outlineRows(flat, (id) => folded.has(foldKey(path, id)), wanted),
    [flat, folded, path, wanted]
  )
  // The innermost row around the cursor that is not folded away.
  const hereIndex = useMemo(
    () => rows.findLastIndex(({ symbol }) => symbol.from <= pos && pos <= symbol.to),
    [rows, pos]
  )
  const activeIndex = useMemo(() => rows.findIndex((row) => row.id === activeId), [rows, activeId])

  // Whoever walks through the outline by key is not pulled back to the cursor.
  useEffect(() => {
    if (hereIndex >= 0 && document.activeElement !== treeRef.current) scrollTo(hereIndex)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `scrollTo` only reads the DOM, and is new on every render
  }, [hereIndex, path])

  const handleToggle = (row: Row) => {
    const next = new Set(folded)
    const key = foldKey(path, row.id)
    if (!next.delete(key)) next.add(key)
    setFolded(next)
  }

  const handleOpen = (row: Row) => {
    setActiveId(row.id)
    revealInFile(path, placeOf(file.doc, row.symbol))
  }

  const handleClick = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return
    const row = rows[Number(event.target.closest<HTMLElement>('[data-index]')?.dataset.index ?? -1)]
    if (!row) return
    if (event.target.closest('[data-toggle]')) handleToggle(row)
    else handleOpen(row)
  }

  const moveTo = (index: number) => {
    const at = Math.min(Math.max(index, 0), rows.length - 1)
    const row = rows[at]
    if (!row) return
    setActiveId(row.id)
    scrollTo(at)
  }

  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.shiftKey || event.metaKey) return
    const row = rows[activeIndex]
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
        if (row?.hasChildren && row.isFolded) handleToggle(row)
        else moveTo(activeIndex + 1)
        break
      case 'ArrowLeft':
        if (row?.hasChildren && !row.isFolded && !wanted) handleToggle(row)
        else if (row) moveTo(rows.findLastIndex((item, index) => index < activeIndex && item.depth < row.depth))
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
    <div className='flex min-h-0 flex-1 flex-col'>
      <div className='shrink-0 px-2 pt-2 pb-1.5'>
        <Input
          value={filter}
          aria-label={t`Filter the outline`}
          placeholder={t`Filter by name`}
          spellCheck={false}
          onChange={(event: ChangeEvent<HTMLInputElement>) => setFilter(event.target.value)}
          className='h-7 text-[13px]'
        />
      </div>
      <div ref={scrollRef} className='min-h-0 flex-1 overflow-y-auto'>
        <div
          ref={treeRef}
          role='tree'
          tabIndex={rows.length > 0 ? 0 : -1}
          aria-label={t`Outline`}
          aria-activedescendant={activeIndex >= 0 ? rowDomId(activeIndex) : undefined}
          onClick={handleClick}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            if (activeIndex < 0) moveTo(Math.max(hereIndex, 0))
          }}
          className='group/outline relative min-h-full outline-none'
          style={{ height: rows.length * ROW_HEIGHT + 8 }}
        >
          {shown.map((row, offset) => {
            const index = visible.first + offset
            return (
              <OutlineRow
                key={row.id}
                id={rowDomId(index)}
                index={index}
                name={row.symbol.name}
                kind={row.symbol.kind}
                depth={row.depth}
                hasChildren={row.hasChildren}
                isFolded={row.isFolded}
                isHere={index === hereIndex}
                isActive={index === activeIndex}
              />
            )
          })}
        </div>
      </div>
      {rows.length === 0 ? (
        <p className='px-3 pb-4 text-[12px] text-muted-foreground'>
          <Trans>No symbols found.</Trans>
        </p>
      ) : null}
    </div>
  )
}
