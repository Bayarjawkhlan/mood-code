import { ChevronRightIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { useEditor } from '@/features/editor/store'
import { useGit } from '@/features/git/store'
import type { GitChange } from '@/features/git/types'
import type { Project } from '@/features/workspace/types'
import { cn } from '@/lib/utils'

import { GIT_CHANGE_STYLES, INDENT, OVERSCAN_ROWS, ROW_HEIGHT, ROW_PADDING, TWISTIE_WIDTH } from '../constants'
import { useFiles } from '../store'
import type { TreeRow } from '../types'
import {
  buildTreeRows,
  findScrollParent,
  gitDecorations,
  offsetWithin,
  stickyRowLimit,
  stickyRows
} from '../utils'
import { FileIcon } from './file-icon'

type TreeRowButtonProps = {
  row: TreeRow
  top: number
  isSelected: boolean
  change: GitChange | undefined
  containedChange: GitChange | undefined
  isSticky?: boolean
  hasShadow?: boolean
  zIndex?: number
  onClick: () => void
}

const TreeRowButton = ({
  row,
  top,
  isSelected,
  change,
  containedChange,
  isSticky = false,
  hasShadow = false,
  zIndex,
  onClick
}: TreeRowButtonProps) => {
  const { entry, depth, isOpen, isIgnored } = row
  const nameChange = change ?? containedChange ?? (isIgnored ? 'ignored' : undefined)
  return (
    <button
      type="button"
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={entry.isDir ? isOpen : undefined}
      aria-selected={isSelected}
      title={entry.path}
      onClick={onClick}
      style={{ top, height: ROW_HEIGHT, paddingLeft: ROW_PADDING + depth * INDENT, zIndex }}
      className={cn(
        'absolute inset-x-0 flex items-center pr-3 text-left text-[13px] outline-none hover:bg-sidebar-accent focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-sidebar-ring',
        isSticky && 'bg-sidebar',
        hasShadow && 'shadow-[0_3px_4px_-2px] shadow-black/40',
        isSelected && 'bg-sidebar-accent text-sidebar-accent-foreground'
      )}
    >
      {isSticky
        ? null
        : Array.from({ length: depth }, (_, level) => (
            <span
              key={level}
              aria-hidden
              className="pointer-events-none absolute inset-y-0 w-px bg-sidebar-border"
              style={{ left: ROW_PADDING + level * INDENT + TWISTIE_WIDTH / 2 }}
            />
          ))}
      <span className="flex shrink-0 items-center justify-center" style={{ width: TWISTIE_WIDTH }}>
        {entry.isDir ? (
          <ChevronRightIcon className={cn('size-4 text-muted-foreground', isOpen && 'rotate-90')} />
        ) : null}
      </span>
      <FileIcon
        name={entry.name}
        isDir={entry.isDir}
        isOpen={isOpen}
        className={cn('mr-1.5', isIgnored && 'opacity-50')}
      />
      <span className={cn('min-w-0 flex-1 truncate', nameChange && GIT_CHANGE_STYLES[nameChange].text)}>
        {entry.name}
      </span>
      {change && !entry.isDir ? (
        <span className={cn('shrink-0 pl-2 text-[11px] font-medium', GIT_CHANGE_STYLES[change].text)}>
          {GIT_CHANGE_STYLES[change].letter}
        </span>
      ) : null}
      {containedChange && entry.isDir ? (
        <span
          aria-hidden
          className={cn('ml-2 size-1.5 shrink-0 rounded-full', GIT_CHANGE_STYLES[containedChange].dot)}
        />
      ) : null}
    </button>
  )
}

type FileTreeProps = { project: Project }

export const FileTree = ({ project }: FileTreeProps) => {
  const children = useFiles((state) => state.children)
  const expanded = useFiles((state) => state.expanded)
  const loadDir = useFiles((state) => state.loadDir)
  const toggle = useFiles((state) => state.toggle)
  const openFile = useEditor((state) => state.openFile)
  const activePath = useEditor((state) => state.activePath)
  const gitFiles = useGit((state) => state.status?.files)

  const treeRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLElement | null>(null)
  const [viewport, setViewport] = useState({ scrollY: 0, height: 0 })
  const [selection, setSelection] = useState<{ path: string; activePath: string | null } | null>(null)

  useEffect(() => {
    void loadDir(project.path)
  }, [project.path, loadDir])

  useEffect(() => {
    const tree = treeRef.current
    const scroller = tree ? findScrollParent(tree) : null
    if (!tree || !scroller) return
    scrollerRef.current = scroller
    const measure = () => {
      const scrollY = scroller.scrollTop - offsetWithin(tree, scroller)
      const height = scroller.clientHeight
      setViewport((previous) =>
        previous.scrollY === scrollY && previous.height === height ? previous : { scrollY, height }
      )
    }
    measure()
    scroller.addEventListener('scroll', measure, { passive: true })
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => {
      scroller.removeEventListener('scroll', measure)
      observer.disconnect()
    }
  }, [])

  const rows = useMemo(() => buildTreeRows(project.path, children, expanded), [project.path, children, expanded])
  const decorations = useMemo(() => gitDecorations(project.path, gitFiles ?? []), [project.path, gitFiles])

  const select = (row: TreeRow, nextActivePath: string | null) =>
    setSelection({ path: row.entry.path, activePath: nextActivePath })

  const handleRowClick = (row: TreeRow) => {
    if (row.entry.isDir) {
      toggle(row.entry.path)
      select(row, activePath)
    } else {
      openFile(row.entry.path)
      select(row, row.entry.path)
    }
  }

  const handleStickyClick = (index: number, slot: number) => {
    const tree = treeRef.current
    const scroller = scrollerRef.current
    const row = rows[index]
    if (!tree || !scroller || !row) return
    scroller.scrollTop = offsetWithin(tree, scroller) + (index - slot) * ROW_HEIGHT
    select(row, activePath)
  }

  const rootEntries = children[project.path]
  const selectedPath = selection && selection.activePath === activePath ? selection.path : activePath
  const scrollY = Math.max(0, viewport.scrollY)
  const viewportHeight = viewport.height || window.innerHeight
  const firstVisible = Math.max(0, Math.floor(scrollY / ROW_HEIGHT) - OVERSCAN_ROWS)
  const lastVisible = Math.min(rows.length, Math.ceil((scrollY + viewportHeight) / ROW_HEIGHT) + OVERSCAN_ROWS)
  const sticky = stickyRows(rows, scrollY, stickyRowLimit(viewportHeight))

  const renderRow = (row: TreeRow, top: number, extra?: Partial<TreeRowButtonProps>) => (
    <TreeRowButton
      key={row.entry.path}
      row={row}
      top={top}
      isSelected={row.entry.path === selectedPath}
      change={decorations.files.get(row.entry.path)}
      containedChange={row.entry.isDir ? decorations.folders.get(row.entry.path) : undefined}
      onClick={() => handleRowClick(row)}
      {...extra}
    />
  )

  return (
    <div
      ref={treeRef}
      role="tree"
      aria-label={`${project.name} files`}
      className="relative"
      style={rows.length > 0 ? { height: rows.length * ROW_HEIGHT } : undefined}
    >
      {rootEntries === undefined ? <p className="p-3 text-xs text-muted-foreground">Loading…</p> : null}
      {rootEntries?.length === 0 ? <p className="p-3 text-xs text-muted-foreground">This folder is empty.</p> : null}
      <div className="sticky top-0 z-10 h-0">
        {sticky.map(({ index, top }, slot) => {
          const row = rows[index]
          return row
            ? renderRow(row, top, {
                isSticky: true,
                hasShadow: slot === sticky.length - 1,
                zIndex: sticky.length - slot,
                onClick: () => handleStickyClick(index, slot)
              })
            : null
        })}
      </div>
      {rows.slice(firstVisible, lastVisible).map((row, offset) => renderRow(row, (firstVisible + offset) * ROW_HEIGHT))}
    </div>
  )
}
