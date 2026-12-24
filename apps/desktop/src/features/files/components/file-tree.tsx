import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useEditor } from '@/features/editor/store'
import { useGit } from '@/features/git/store'
import type { GitChange } from '@/features/git/types'
import { CommandMenuItem } from '@/features/shortcuts/components/command-menu-item'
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
import { isInside, stemLength } from '../paths'
import { useFiles } from '../store'
import type { FileDraft, TreeItem, TreeRow } from '../types'
import {
  buildTreeRows,
  copyItemPath,
  copyItems,
  copyRelativeItemPath,
  createDraft,
  cutItems,
  draftNameError,
  findInFolder,
  findScrollParent,
  foldersBetween,
  gitDecorations,
  offsetWithin,
  openInTerminal,
  openToSide,
  pasteInto,
  renameItem,
  requestTrash,
  revealInFinder,
  startDraft,
  startRename,
  stickyRowLimit,
  stickyRows,
  treeItem,
  useSelectedPath
} from '../utils'
import { FileIcon } from './file-icon'
import { TrashDialog } from './trash-dialog'
import { UpdateImportsDialog } from './update-imports-dialog'

type TreeRowButtonProps = {
  row: TreeRow
  top: number
  isSelected: boolean
  isTabStop: boolean
  isCut: boolean
  change: GitChange | undefined
  containedChange: GitChange | undefined
  isSticky?: boolean
  hasShadow?: boolean
  zIndex?: number
  onClick: (event: MouseEvent) => void
}

const TreeRowButton = ({
  row,
  top,
  isSelected,
  isTabStop,
  isCut,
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
        isCut && 'opacity-50',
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
    if (event.nativeEvent.isComposing) return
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

type RenameRowProps = { row: TreeRow; top: number; onDone: (path: string) => void }

const RenameRow = ({ row, top, onDone }: RenameRowProps) => {
  const { t } = useLingui()
  const setRenaming = useFiles((state) => state.setRenaming)

  const inputRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(row.entry.name)
  const [error, setError] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    const input = inputRef.current
    input?.focus()
    input?.setSelectionRange(0, stemLength(row.entry.name, row.entry.isDir))
  }, [row.entry.name, row.entry.isDir])

  // Leaving by a click elsewhere keeps focus where the click put it; ↩ and Esc hand it back to the row.
  const handleCancel = (refocus: boolean) => {
    setRenaming(null)
    if (refocus) onDone(row.entry.path)
  }

  const handleCommit = async (refocus: boolean) => {
    const trimmed = name.trim()
    if (!trimmed || trimmed === row.entry.name) return handleCancel(refocus)
    const invalid = draftNameError(trimmed)
    if (invalid) return setError(invalid)
    setIsSaving(true)
    const failure = await renameItem(row.entry.path, trimmed)
    setIsSaving(false)
    setError(failure)
    if (!failure && refocus) onDone(useFiles.getState().selection?.path ?? row.entry.path)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') void handleCommit(true)
    else if (event.key === 'Escape') handleCancel(true)
  }

  return (
    <div
      className='absolute inset-x-0 z-20 flex items-center pr-2'
      style={{ top, height: ROW_HEIGHT, paddingLeft: ROW_PADDING + row.depth * INDENT + TWISTIE_WIDTH }}
    >
      <FileIcon name={name || row.entry.name} isDir={row.entry.isDir} isOpen={row.isOpen} className='mr-1.5' />
      <input
        ref={inputRef}
        value={name}
        readOnly={isSaving}
        aria-label={row.entry.isDir ? t`Folder name` : t`File name`}
        aria-invalid={error !== null}
        aria-describedby={error ? 'file-rename-error' : undefined}
        onChange={(event) => {
          setName(event.target.value)
          setError(null)
        }}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          if (!isSaving && error === null) void handleCommit(false)
        }}
        className={cn(
          'h-[20px] min-w-0 flex-1 input-field px-1 text-[13px]',
          error && 'border-destructive focus-within:border-destructive'
        )}
      />
      {error ? (
        <p
          id='file-rename-error'
          role='alert'
          className='absolute top-full right-2 z-30 rounded-b-md border border-t-0 border-destructive bg-popover px-2 py-1 text-[12px] text-destructive'
          style={{ left: ROW_PADDING + row.depth * INDENT + TWISTIE_WIDTH + 20 }}
        >
          {error}
        </p>
      ) : null}
    </div>
  )
}

type TreeMenuProps = { item: TreeItem }

const TreeMenuItems = ({ item }: TreeMenuProps) => {
  const hasClipboard = useFiles((state) => state.clipboard !== null)

  const isRoot = item.path === item.root
  if (!item.isDir) {
    return (
      <>
        <CommandMenuItem command='files.openToSide' onSelect={() => openToSide(item)}>
          <Trans>Open to the Side</Trans>
        </CommandMenuItem>
        <ContextMenuSeparator />
        <CommandMenuItem command='files.revealInFinder' onSelect={() => revealInFinder(item.path)}>
          <Trans>Reveal in Finder</Trans>
        </CommandMenuItem>
        <CommandMenuItem command='files.openInTerminal' onSelect={() => openInTerminal(item)}>
          <Trans>Open in Integrated Terminal</Trans>
        </CommandMenuItem>
        <ContextMenuSeparator />
        <CommandMenuItem command='files.cut' onSelect={() => cutItems([item.path])}>
          <Trans>Cut</Trans>
        </CommandMenuItem>
        <CommandMenuItem command='files.copy' onSelect={() => copyItems([item.path])}>
          <Trans>Copy</Trans>
        </CommandMenuItem>
        <ContextMenuSeparator />
        <CommandMenuItem command='files.copyPath' onSelect={() => copyItemPath(item)}>
          <Trans>Copy Path</Trans>
        </CommandMenuItem>
        <CommandMenuItem command='files.copyRelativePath' onSelect={() => copyRelativeItemPath(item)}>
          <Trans>Copy Relative Path</Trans>
        </CommandMenuItem>
        <ContextMenuSeparator />
        <CommandMenuItem command='files.rename' onSelect={() => startRename(item)}>
          <Trans>Rename…</Trans>
        </CommandMenuItem>
        <CommandMenuItem command='files.delete' onSelect={() => requestTrash(item)}>
          <Trans>Delete</Trans>
        </CommandMenuItem>
      </>
    )
  }
  return (
    <>
      <CommandMenuItem command='files.newFile' onSelect={() => startDraft(item.root, item.path, 'file')}>
        <Trans>New File…</Trans>
      </CommandMenuItem>
      <CommandMenuItem command='files.newFolder' onSelect={() => startDraft(item.root, item.path, 'dir')}>
        <Trans>New Folder…</Trans>
      </CommandMenuItem>
      <ContextMenuSeparator />
      <CommandMenuItem command='files.revealInFinder' onSelect={() => revealInFinder(item.path)}>
        <Trans>Reveal in Finder</Trans>
      </CommandMenuItem>
      <CommandMenuItem command='files.openInTerminal' onSelect={() => openInTerminal(item)}>
        <Trans>Open in Integrated Terminal</Trans>
      </CommandMenuItem>
      <ContextMenuSeparator />
      <CommandMenuItem command='files.findInFolder' onSelect={() => findInFolder(item)}>
        <Trans>Find in Folder…</Trans>
      </CommandMenuItem>
      <ContextMenuSeparator />
      {isRoot ? null : (
        <CommandMenuItem command='files.cut' onSelect={() => cutItems([item.path])}>
          <Trans>Cut</Trans>
        </CommandMenuItem>
      )}
      <CommandMenuItem command='files.copy' onSelect={() => copyItems([item.path])}>
        <Trans>Copy</Trans>
      </CommandMenuItem>
      <CommandMenuItem command='files.paste' disabled={!hasClipboard} onSelect={() => void pasteInto(item)}>
        <Trans>Paste</Trans>
      </CommandMenuItem>
      <ContextMenuSeparator />
      <CommandMenuItem command='files.copyPath' onSelect={() => copyItemPath(item)}>
        <Trans>Copy Path</Trans>
      </CommandMenuItem>
      <CommandMenuItem command='files.copyRelativePath' onSelect={() => copyRelativeItemPath(item)}>
        <Trans>Copy Relative Path</Trans>
      </CommandMenuItem>
      {isRoot ? null : (
        <>
          <ContextMenuSeparator />
          <CommandMenuItem command='files.rename' onSelect={() => startRename(item)}>
            <Trans>Rename…</Trans>
          </CommandMenuItem>
          <CommandMenuItem command='files.delete' onSelect={() => requestTrash(item)}>
            <Trans>Delete</Trans>
          </CommandMenuItem>
        </>
      )}
    </>
  )
}

type FileTreeProps = { root: string; name: string }

export const FileTree = ({ root, name }: FileTreeProps) => {
  const { t } = useLingui()
  const children = useFiles((state) => state.children)
  const rootError = useFiles((state) => state.errors[root])
  const expanded = useFiles((state) => state.expanded)
  const draft = useFiles((state) => state.draft)
  const renaming = useFiles((state) => state.renaming)
  const clipboard = useFiles((state) => state.clipboard)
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

  const focusPending = () => {
    const path = pendingFocusRef.current
    if (!path) return
    const element = treeRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)
    if (!element) return
    pendingFocusRef.current = null
    element.focus({ preventScroll: true })
  }

  // Keyboard moves can target a row that is not rendered yet; focus it once the scroll brings it in.
  useEffect(focusPending)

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

  const handleRowClick = (row: TreeRow, isPreview: boolean) => {
    if (row.entry.isDir) {
      toggle(row.entry.path)
      select(row, activePath)
    } else {
      openFile(row.entry.path, { isPreview })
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

  // A new-entry or rename field has already taken focus; returning it to the tree would cancel that field.
  const handleMenuCloseAutoFocus = (event: Event) => {
    const { draft: openDraft, renaming: openRename } = useFiles.getState()
    if (openDraft || openRename) event.preventDefault()
  }

  const handleRenameDone = (path: string) => {
    pendingFocusRef.current = path
    // Nothing may render after this, and a later render would take the focus out of another field.
    focusPending()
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

  const cutPaths = clipboard?.mode === 'cut' ? clipboard.paths : []
  const rowProps = (row: TreeRow) => ({
    row,
    isSelected: row.entry.path === selectedPath,
    isTabStop: row === rows[tabStopIndex],
    isCut: cutPaths.some((path) => isInside(path, row.entry.path)),
    change: decorations.files.get(row.entry.path),
    containedChange: row.entry.isDir ? decorations.folders.get(row.entry.path) : undefined
  })

  const menuItem = treeItem(root, menuPath ?? root)
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={treeRef}
            role='tree'
            aria-label={t`${name} files`}
            data-shortcut-context='files'
            data-files-root={root}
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
              if (!row) return null
              return row.entry.path === renaming ? (
                <RenameRow key={row.entry.path} row={row} top={topOf(index)} onDone={handleRenameDone} />
              ) : (
                <TreeRowButton
                  key={row.entry.path}
                  {...rowProps(row)}
                  top={topOf(index)}
                  onClick={(event) => handleRowClick(row, event.detail < 2)}
                />
              )
            })}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className='min-w-60' onCloseAutoFocus={handleMenuCloseAutoFocus}>
          <TreeMenuItems item={menuItem} />
        </ContextMenuContent>
      </ContextMenu>
      <TrashDialog />
      <UpdateImportsDialog />
    </>
  )
}
