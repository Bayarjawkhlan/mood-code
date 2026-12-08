import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useEditor } from '@/features/editor/store'
import { useGit } from '@/features/git/store'
import type { GitChange } from '@/features/git/types'
import { cn } from '@/lib/utils'
import { ChevronRightIcon } from 'lucide-react'
import {
  GIT_CHANGE_STYLES,
  INDENT,
  OVERSCAN_ROWS,
  REVEAL_TIMEOUT_MS,
  ROW_HEIGHT,
  ROW_PADDING,
  TWISTIE_WIDTH
} from '../constants'
import { useFiles } from '../store'
import type { FileDraft, TreeRow } from '../types'
import {
  buildTreeRows,
  createDraft,
  draftNameError,
  findScrollParent,
  foldersBetween,
  gitDecorations,
  isInside,
  offsetWithin,
  revealInFinder,
  startDraft,
  stickyRowLimit,
  stickyRows,
  useSelectedPath
} from '../utils'
import { FileIcon } from './file-icon'

type TreeRowButtonProps = {
  row: TreeRow
  top: number
  isSelected: boolean
  isTabStop: boolean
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
  isTabStop,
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
      type='button'
      role={isSticky ? undefined : 'treeitem'}
      aria-level={isSticky ? undefined : depth + 1}
      aria-expanded={entry.isDir && !isSticky ? isOpen : undefined}
      aria-selected={isSticky ? undefined : isSelected}
      tabIndex={isTabStop && !isSticky ? 0 : -1}
      data-path={isSticky ? undefined : entry.path}
      title={entry.path}
      onClick={onClick}
      onMouseDown={isSticky ? (event) => event.preventDefault() : undefined}
      style={{ top, height: ROW_HEIGHT, paddingLeft: ROW_PADDING + depth * INDENT, zIndex }}
      className={cn(
        'absolute inset-x-0 flex items-center pr-3 text-left text-[13px] focus-ring hover:bg-sidebar-accent focus-visible:ring-inset',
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
              className='pointer-events-none absolute inset-y-0 w-px bg-sidebar-border'
              style={{ left: ROW_PADDING + level * INDENT + TWISTIE_WIDTH / 2 }}
            />
          ))}
      <span className='flex shrink-0 items-center justify-center' style={{ width: TWISTIE_WIDTH }}>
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

type DraftRowProps = { draft: FileDraft; top: number; depth: number }

const DraftRow = ({ draft, top, depth }: DraftRowProps) => {
  const { t } = useLingui()
  const setDraft = useFiles((state) => state.setDraft)

  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isCreating, setIsCreating] = useState(false)

  const handleCommit = async () => {
    const trimmed = name.trim()
    if (!trimmed) {
      setDraft(null)
      return
    }
    const invalid = draftNameError(trimmed)
    if (invalid) {
      setError(invalid)
      return
    }
    setIsCreating(true)
    const failure = await createDraft(draft, trimmed)
    setIsCreating(false)
    setError(failure)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.key === 'Enter') void handleCommit()
    else if (event.key === 'Escape') setDraft(null)
  }

  return (
    <div
      className='absolute inset-x-0 z-20 flex items-center pr-2'
      style={{ top, height: ROW_HEIGHT, paddingLeft: ROW_PADDING + depth * INDENT + TWISTIE_WIDTH }}
    >
      <FileIcon
        name={name || (draft.kind === 'dir' ? 'folder' : 'file')}
        isDir={draft.kind === 'dir'}
        className='mr-1.5'
      />
      <input
        autoFocus
        value={name}
        readOnly={isCreating}
        aria-label={draft.kind === 'dir' ? t`New folder name` : t`New file name`}
        aria-invalid={error !== null}
        aria-describedby={error ? 'file-draft-error' : undefined}
        onChange={(event) => {
          setName(event.target.value)
          setError(null)
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          if (!name.trim()) setDraft(null)
        }}
        className={cn(
          'h-[20px] min-w-0 flex-1 input-field px-1 text-[13px]',
          error && 'border-destructive focus-within:border-destructive'
        )}
      />
      {error ? (
        <p
          id='file-draft-error'
          role='alert'
          className='absolute top-full right-2 z-30 rounded-b-md border border-t-0 border-destructive bg-popover px-2 py-1 text-[12px] text-destructive'
          style={{ left: ROW_PADDING + depth * INDENT + TWISTIE_WIDTH + 20 }}
        >
          {error}
        </p>
      ) : null}
    </div>
  )
}

type FileTreeProps = { root: string; name: string }

export const FileTree = ({ root, name }: FileTreeProps) => {
  const { t } = useLingui()
  const children = useFiles((state) => state.children)
  const rootError = useFiles((state) => state.errors[root])
  const expanded = useFiles((state) => state.expanded)
  const draft = useFiles((state) => state.draft)
  const loadDir = useFiles((state) => state.loadDir)
  const toggle = useFiles((state) => state.toggle)
  const setSelection = useFiles((state) => state.setSelection)
  const revealing = useFiles((state) => state.revealing)
  const expand = useFiles((state) => state.expand)
  const setRevealing = useFiles((state) => state.setRevealing)
  const openFile = useEditor((state) => state.openFile)
  const activePath = useEditor((state) => state.activePath)
  const gitFiles = useGit((state) => state.status?.files)
  const selectedPath = useSelectedPath()

  const treeRef = useRef<HTMLDivElement>(null)
  const scrollerRef = useRef<HTMLElement | null>(null)
  const [viewport, setViewport] = useState({ scrollY: 0, height: 0 })
  const [menuPath, setMenuPath] = useState<string | null>(null)
  const pendingFocusRef = useRef<string | null>(null)

  useEffect(() => {
    void loadDir(root)
  }, [root, loadDir])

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

  // Keyboard moves can target a row that is not rendered yet; focus it once the scroll brings it in.
  useEffect(() => {
    const path = pendingFocusRef.current
    if (!path) return
    const element = treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)
    if (!element) return
    pendingFocusRef.current = null
    element.focus({ preventScroll: true })
  })

  const rows = useMemo(() => buildTreeRows(root, children, expanded), [root, children, expanded])
  const decorations = useMemo(() => gitDecorations(root, gitFiles ?? []), [root, gitFiles])

  const revealRow = (index: number) => {
    const tree = treeRef.current
    const scroller = scrollerRef.current
    const row = rows[index]
    if (!tree || !scroller || !row) return
    const rowTop = offsetWithin(tree, scroller) + index * ROW_HEIGHT
    const stickyHeight = Math.min(row.depth, stickyRowLimit(scroller.clientHeight)) * ROW_HEIGHT
    if (rowTop - stickyHeight < scroller.scrollTop) scroller.scrollTop = rowTop - stickyHeight
    else if (rowTop + ROW_HEIGHT > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = rowTop + ROW_HEIGHT - scroller.clientHeight
    }
  }

  // Runs again as folders load, and after a location switch's `reset` closes them, until the row exists.
  useEffect(() => {
    if (!revealing || revealing === root || !isInside(root, revealing)) return
    const index = rows.findIndex((row) => row.entry.path === revealing)
    if (index === -1) {
      for (const folder of foldersBetween(root, revealing)) if (!expanded[folder]) expand(folder)
      return
    }
    setRevealing(null)
    revealRow(index)
  })

  // A row that never appears (deleted, or the path's case differs from disk) must not scroll the tree later on.
  useEffect(() => {
    if (!revealing) return
    const timer = setTimeout(() => {
      if (useFiles.getState().revealing === revealing) setRevealing(null)
    }, REVEAL_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [revealing, setRevealing])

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

  const moveTo = (index: number) => {
    const row = rows[index]
    if (!row) return
    revealRow(index)
    select(row, activePath)
    pendingFocusRef.current = row.entry.path
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const path = (event.target as HTMLElement).closest<HTMLElement>('[data-path]')?.dataset.path
    const index = rows.findIndex((row) => row.entry.path === path)
    const row = rows[index]
    if (!row) return
    switch (event.key) {
      case 'ArrowDown':
        moveTo(index + 1)
        break
      case 'ArrowUp':
        moveTo(index - 1)
        break
      case 'Home':
        moveTo(0)
        break
      case 'End':
        moveTo(rows.length - 1)
        break
      case 'ArrowRight':
        if (!row.entry.isDir) break
        if (!row.isOpen) toggle(row.entry.path)
        else if (rows[index + 1]?.parentIndex === index) moveTo(index + 1)
        break
      case 'ArrowLeft':
        if (row.isOpen) toggle(row.entry.path)
        else moveTo(row.parentIndex)
        break
      default:
        return
    }
    event.preventDefault()
  }

  const handleContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    const path = (event.target as HTMLElement).closest<HTMLElement>('[data-path]')?.dataset.path ?? null
    const row = rows.find((item) => item.entry.path === path)
    if (row) select(row, activePath)
    setMenuPath(path)
  }

  // A new-entry row has already taken focus; returning it to the tree would cancel that row.
  const handleMenuCloseAutoFocus = (event: Event) => {
    if (useFiles.getState().draft) event.preventDefault()
  }

  const handleStickyClick = (index: number, slot: number) => {
    const tree = treeRef.current
    const scroller = scrollerRef.current
    const row = rows[index]
    if (!tree || !scroller || !row) return
    scroller.scrollTop = offsetWithin(tree, scroller) + (index - slot) * ROW_HEIGHT
    select(row, activePath)
  }

  const draftParentIndex = draft ? rows.findIndex((row) => row.entry.path === draft.parent) : -1
  const draftIndex = draft && (draft.parent === root || draftParentIndex >= 0) ? draftParentIndex + 1 : null
  const draftDepth = draftParentIndex >= 0 ? (rows[draftParentIndex]?.depth ?? 0) + 1 : 0
  const topOf = (index: number) => (draftIndex !== null && index >= draftIndex ? index + 1 : index) * ROW_HEIGHT
  const rowCount = rows.length + (draftIndex === null ? 0 : 1)
  const rootEntries = children[root]
  const scrollY = Math.max(0, viewport.scrollY)
  const viewportHeight = viewport.height || window.innerHeight
  const firstVisible = Math.max(0, Math.floor(scrollY / ROW_HEIGHT) - OVERSCAN_ROWS)
  const lastVisible = Math.min(rows.length, Math.ceil((scrollY + viewportHeight) / ROW_HEIGHT) + OVERSCAN_ROWS)
  const sticky = stickyRows(rows, scrollY, stickyRowLimit(viewportHeight))
  const selectedIndex = rows.findIndex((row) => row.entry.path === selectedPath)
  const tabStopIndex = Math.max(0, selectedIndex)
  const renderedIndexes = Array.from(
    { length: Math.max(0, lastVisible - firstVisible) },
    (_, offset) => firstVisible + offset
  )
  // The tab stop stays mounted while scrolled away, in the same keyed list so focus survives it scrolling back in.
  if (rows[tabStopIndex] && tabStopIndex < firstVisible) renderedIndexes.unshift(tabStopIndex)
  if (rows[tabStopIndex] && tabStopIndex >= lastVisible) renderedIndexes.push(tabStopIndex)

  const rowProps = (row: TreeRow) => ({
    row,
    isSelected: row.entry.path === selectedPath,
    isTabStop: row === rows[tabStopIndex],
    change: decorations.files.get(row.entry.path),
    containedChange: row.entry.isDir ? decorations.folders.get(row.entry.path) : undefined
  })

  const menuTarget = menuPath ?? root
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={treeRef}
          role='tree'
          aria-label={t`${name} files`}
          className='relative'
          style={rowCount > 0 ? { height: rowCount * ROW_HEIGHT } : undefined}
          onKeyDown={handleKeyDown}
          onContextMenu={handleContextMenu}
        >
          {rootEntries === undefined && rootError ? (
            <div className='flex flex-col items-start gap-2 p-3 text-xs'>
              <p className='break-all text-muted-foreground'>{rootError}</p>
              <Button variant='outline' size='xs' onClick={() => void loadDir(root)}>
                <Trans>Try again</Trans>
              </Button>
            </div>
          ) : null}
          {rootEntries === undefined && !rootError ? (
            <p className='p-3 text-xs text-muted-foreground'>
              <Trans>Loading…</Trans>
            </p>
          ) : null}
          {rootEntries?.length === 0 && draftIndex === null ? (
            <p className='p-3 text-xs text-muted-foreground'>
              <Trans>This folder is empty.</Trans>
            </p>
          ) : null}
          {draft && draftIndex !== null ? (
            <DraftRow
              key={`${draft.parent}:${draft.kind}`}
              draft={draft}
              top={draftIndex * ROW_HEIGHT}
              depth={draftDepth}
            />
          ) : null}
          <div aria-hidden className='sticky top-0 z-10 h-0'>
            {sticky.map(({ index, top }, slot) => {
              const row = rows[index]
              return row ? (
                <TreeRowButton
                  key={row.entry.path}
                  {...rowProps(row)}
                  top={top}
                  isSticky
                  hasShadow={slot === sticky.length - 1}
                  zIndex={sticky.length - slot}
                  onClick={() => handleStickyClick(index, slot)}
                />
              ) : null
            })}
          </div>
          {renderedIndexes.map((index) => {
            const row = rows[index]
            return row ? (
              <TreeRowButton
                key={row.entry.path}
                {...rowProps(row)}
                top={topOf(index)}
                onClick={() => handleRowClick(row)}
              />
            ) : null
          })}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className='min-w-48' onCloseAutoFocus={handleMenuCloseAutoFocus}>
        <ContextMenuItem onSelect={() => startDraft(root, menuTarget, 'file')}>
          <Trans>New File…</Trans>
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => startDraft(root, menuTarget, 'dir')}>
          <Trans>New Folder…</Trans>
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => revealInFinder(menuTarget)}>
          <Trans>Reveal in Finder</Trans>
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
