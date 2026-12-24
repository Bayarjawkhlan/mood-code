import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { useBots } from '@/features/bots/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { formatDate, useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { MaximizeIcon, SlidersHorizontalIcon, WaypointsIcon } from 'lucide-react'
import { GRAPH_CANVAS_ID } from '../constants'
import { botSoulLinks, matchingPaths, neighboursOf, visibleGraph } from '../graph'
import { useMemory } from '../store'
import type { FolderOption, GraphNode, VaultView } from '../types'
import { useGraphCanvas } from '../use-graph-canvas'
import { graphFolderName, openNote, vaultColors } from '../utils'
import { GraphSettingsPanel } from './graph-settings'
import { NoteContextMenuContent } from './note-menu'
import { SoulAvatars } from './soul-avatars'

const ARROWS: Partial<Record<string, readonly [-1 | 0 | 1, -1 | 0 | 1]>> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1]
}

type MemoryGraphProps = { vault: VaultView; folders: ReadonlyArray<FolderOption> }

export const MemoryGraph = ({ vault, folders }: MemoryGraphProps) => {
  const { t } = useLingui()
  const settings = useMemory((state) => state.graph)
  const query = useMemory((state) => state.query)
  const selectedPath = useMemory((state) => state.selectedPath)
  const updateGraph = useMemory((state) => state.updateGraph)
  const closeNote = useMemory((state) => state.closeNote)

  const bots = useBots((state) => state.bots)

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const avatarsRef = useRef<HTMLDivElement>(null)
  const settingsRef = useRef<HTMLButtonElement>(null)
  const [isPanelOpen, setIsPanelOpen] = useState(false)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  const [menuPath, setMenuPath] = useState<string | null>(null)

  const { search } = settings
  const graph = useMemo(
    () =>
      visibleGraph(
        vault.graph,
        settings,
        matchingPaths(vault.graph, vault.notes, search),
        botSoulLinks(bots, vault.projects)
      ),
    [vault, settings, search, bots]
  )
  const matches = useMemo(() => matchingPaths(vault.graph, vault.notes, query), [vault, query])
  const colors = useMemo(() => vaultColors(vault), [vault])
  const nodes = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph])
  const neighbours = useMemo(() => neighboursOf(graph.edges), [graph])

  const handleOpen = (id: string) => {
    const node = nodes.get(id)
    if (node?.kind === 'note') openNote(id)
    if (node?.kind === 'tag') updateGraph({ search: settings.search === id ? '' : id })
  }

  const {
    viewRef,
    hovered: hoveredId,
    isBusy,
    swatches
  } = useGraphCanvas(canvasRef, {
    isSmall: false,
    avatarsRef,
    graph,
    settings,
    colors,
    selected: selectedPath,
    matches,
    onOpen: handleOpen,
    onBackground: () => viewRef.current?.focus(null),
    onLeave: (camera) => useMemory.setState({ camera })
  })

  const moveFocus = (id: string | null | undefined) => {
    if (id) setFocusedId(id)
  }

  const clearFocus = () => {
    setFocusedId(null)
    viewRef.current?.focus(null)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const arrow = ARROWS[event.key]
    if (arrow) {
      event.preventDefault()
      const view = viewRef.current
      moveFocus(focusedId === null ? view?.focusFirst() : view?.step(...arrow))
    } else if (event.key === 'Enter' && focusedId !== null) {
      event.preventDefault()
      handleOpen(focusedId)
    } else if (event.key === 'Escape' && !isPanelOpen) {
      event.preventDefault()
      clearFocus()
      closeNote()
    } else if (event.key === '+' || event.key === '=') viewRef.current?.zoom(1.3)
    else if (event.key === '-') viewRef.current?.zoom(1 / 1.3)
  }

  // A click focuses the canvas too, and must not light a dot the pointer is not on.
  const handleFocus = () => {
    if (canvasRef.current?.matches(':focus-visible')) moveFocus(viewRef.current?.focusFirst())
  }

  const handleContextMenu = (event: MouseEvent) => {
    const id = viewRef.current?.idAt(event.nativeEvent) ?? null
    if (id !== null && nodes.get(id)?.kind === 'note') {
      setMenuPath(id)
      return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  const handleEscape = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || !isPanelOpen) return
    event.preventDefault()
    setIsPanelOpen(false)
    if (event.target !== canvasRef.current) settingsRef.current?.focus()
  }

  const menuNote = vault.notes.find((note) => note.path === menuPath)
  const hovered = hoveredId === null ? undefined : nodes.get(hoveredId)
  const focused = focusedId === null ? undefined : nodes.get(focusedId)
  const noteCount = graph.nodes.filter((node) => node.kind === 'note').length
  const lineCount = graph.edges.length
  if (vault.graph.notes.every((note) => note.isIndex)) {
    return (
      <Empty className='h-full'>
        <EmptyHeader>
          <EmptyMedia variant='icon'>
            <WaypointsIcon />
          </EmptyMedia>
          <EmptyTitle>
            <Trans>Nothing to draw yet</Trans>
          </EmptyTitle>
          <EmptyDescription>
            <Trans>
              Every note becomes a dot here, with a line to each note it links to or is related to. Notes appear as
              agents save them, or when you write one.
            </Trans>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  return (
    <div onKeyDown={handleEscape} className='relative h-full min-w-0 overflow-hidden bg-background'>
      <SoulAvatars hostRef={avatarsRef} vault={vault} />
      <ContextMenu onOpenChange={(isOpen) => !isOpen && setMenuPath(null)}>
        <ContextMenuTrigger asChild>
          <canvas
            ref={canvasRef}
            id={GRAPH_CANVAS_ID}
            role='application'
            tabIndex={0}
            aria-label={t`Memory graph, ${noteCount} notes and ${lineCount} lines. Arrow keys move between notes, Enter opens one, Escape clears.`}
            onContextMenuCapture={handleContextMenu}
            onKeyDown={handleKeyDown}
            onFocus={handleFocus}
            onBlur={clearFocus}
            className={cn(
              'block size-full touch-none transition-opacity duration-200 outline-none motion-reduce:transition-none',
              isBusy && 'opacity-0'
            )}
          />
        </ContextMenuTrigger>
        {menuNote ? <NoteContextMenuContent note={menuNote} folders={folders} /> : null}
      </ContextMenu>
      <p aria-live='polite' className='sr-only'>
        {focused ? <FocusedNote node={focused} vault={vault} lines={neighbours.get(focused.id)?.size ?? 0} /> : null}
      </p>
      {isBusy ? (
        <p className='pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-muted-foreground'>
          <Trans>Arranging the notes…</Trans>
        </p>
      ) : null}
      {hovered ? <HoverCard node={hovered} vault={vault} /> : null}
      <div className='pointer-events-none absolute inset-y-3 right-3 z-10 flex flex-col items-end gap-2 *:pointer-events-auto'>
        <div className='flex shrink-0 gap-1 rounded-md border border-line bg-background p-0.5'>
          <IconTooltip label={t`Fit the whole graph`}>
            <button
              type='button'
              aria-label={t`Fit the whole graph`}
              onClick={() => viewRef.current?.fit()}
              className='icon-action'
            >
              <MaximizeIcon />
            </button>
          </IconTooltip>
          <IconTooltip label={t`Graph settings`}>
            <button
              ref={settingsRef}
              type='button'
              aria-label={t`Graph settings`}
              aria-expanded={isPanelOpen}
              onClick={() => setIsPanelOpen(!isPanelOpen)}
              className={cn('icon-action', isPanelOpen && 'bg-raise text-foreground')}
            >
              <SlidersHorizontalIcon />
            </button>
          </IconTooltip>
        </div>
        {isPanelOpen ? <GraphSettingsPanel vault={vault} swatches={swatches} /> : null}
      </div>
      {graph.nodes.length === 0 ? (
        <GraphHint>
          <Trans>No note passes the filters.</Trans>
          <Button
            variant='outline'
            size='sm'
            onClick={() => updateGraph({ search: '', hiddenFolders: [], orphans: true })}
          >
            <Trans>Clear the filters</Trans>
          </Button>
        </GraphHint>
      ) : lineCount === 0 ? (
        <GraphHint>
          <Trans>
            No lines yet. A note gets one when it links to another with [[ ]], or shares a tag or a subject with it.
          </Trans>
        </GraphHint>
      ) : null}
      <p className='pointer-events-none absolute bottom-3 left-3 rounded-sm bg-background px-1 font-mono text-[11px] text-muted-foreground tabular-nums'>
        <Plural value={noteCount} one='# note' other='# notes' />
        {' · '}
        <Plural value={lineCount} one='# line' other='# lines' />
      </p>
    </div>
  )
}

const GraphHint = ({ children }: { children: React.ReactNode }) => (
  <div className='absolute inset-x-0 bottom-10 mx-auto flex w-fit max-w-md items-center gap-3 rounded-md border border-line bg-background px-3 py-2 text-center text-xs text-muted-foreground'>
    {children}
  </div>
)

const FocusedNote = ({ node, vault, lines }: { node: GraphNode; vault: VaultView; lines: number }) => {
  const { title } = node
  const folder = graphFolderName(node.folder, vault)
  return (
    <Trans>
      {title}, {folder}, <Plural value={lines} one='# line' other='# lines' />
    </Trans>
  )
}

// Docked in a corner: beside the dot it would cover the neighbours' titles.
const HoverCard = ({ node, vault }: { node: GraphNode; vault: VaultView }) => {
  useDateFormat()

  const folder = graphFolderName(node.folder, vault)
  const date = formatDate(node.updatedAt, { dateStyle: 'medium' })
  return (
    <div className='pointer-events-none absolute right-3 bottom-3 z-10 flex w-72 max-w-[calc(100%-1.5rem)] flex-col gap-0.5 rounded-md border border-line bg-popover px-3 py-2 text-popover-foreground'>
      <span className='text-[13px] font-medium break-words'>{node.title}</span>
      {node.kind === 'note' && node.label !== node.title ? (
        <span className='text-xs break-words text-muted-foreground'>{node.label}</span>
      ) : null}
      <span className='mt-0.5 truncate font-mono text-[11px] text-muted-foreground'>
        {node.kind === 'note' ? (
          `${folder} · ${date}`
        ) : node.kind === 'tag' ? (
          <Trans>Tag</Trans>
        ) : (
          <Trans>No note has this name yet</Trans>
        )}
      </span>
    </div>
  )
}
