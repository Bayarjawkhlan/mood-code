import { Trans } from '@lingui/react/macro'
import { useEffect, useMemo, useState } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { usePanelRef } from 'react-resizable-panels'
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { MemoryGraph } from '@/features/memory/components/memory-graph'
import { MemoryHeader } from '@/features/memory/components/memory-header'
import { MemorySidebar } from '@/features/memory/components/memory-sidebar'
import { NoteEditor } from '@/features/memory/components/note-editor'
import { NoteView } from '@/features/memory/components/note-view'
import { RecentChanges } from '@/features/memory/components/recent-changes'
import { useMemory } from '@/features/memory/store'
import { useNoteName } from '@/features/memory/use-note-name'
import { focusGraph, folderOptions, loadVault } from '@/features/memory/utils'
import { useSettingsPage } from '@/features/settings/store'
import { RememberedPanel } from '@/features/shell/components/remembered-panel'
import { useLayout } from '@/features/shell/store'
import { useWorkspace } from '@/features/workspace/store'
import { localProjects } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { BrainIcon } from 'lucide-react'

// onEnter runs once per visit; a mount effect would run twice in development and lose the previous visit's time.
export const Route = createFileRoute('/memory')({
  component: Page,
  onEnter: () => useMemory.getState().markPageOpened(Date.now())
})

const NOW_TICK_MS = 60_000

function Page() {
  const isEnabled = useMemory((state) => state.enabled)
  const files = useMemory((state) => state.vault)
  const revision = useMemory((state) => state.revision)
  const vaultDir = useMemory((state) => state.vaultDir)
  const selectedPath = useMemory((state) => state.selectedPath)
  const draft = useMemory((state) => state.draft)
  const draftKey = useMemory((state) => state.draftKey)
  const selectedFolder = useMemory((state) => state.selectedFolder)
  const view = useMemory((state) => state.view)
  const isFullPage = useMemory((state) => state.isFullPage)
  const projects = useWorkspace((state) => state.projects)
  const setSidebarWidth = useLayout((state) => state.setSidebarWidth)

  const withName = useNoteName()
  const vault = useMemo(
    () =>
      files && {
        ...files,
        notes: files.notes.map(withName),
        graph: { ...files.graph, notes: files.graph.notes.map(withName) }
      },
    [files, withName]
  )

  const sidebarRef = usePanelRef()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    void loadVault()
  }, [revision, vaultDir, projects])

  useEffect(() => {
    const handleFocus = () => void loadVault()
    window.addEventListener('focus', handleFocus)
    const timer = setInterval(() => setNow(Date.now()), NOW_TICK_MS)
    return () => {
      window.removeEventListener('focus', handleFocus)
      clearInterval(timer)
    }
  }, [])

  // Only a drag or a keyboard resize is remembered; a narrow window's clamped width must not replace the saved one.
  const handleLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    const width = sidebarRef.current?.getSize().inPixels
    if (isUserInteraction && width) setSidebarWidth(width)
  }

  if (!isEnabled) {
    return (
      <Empty className='h-full'>
        <EmptyHeader>
          <EmptyMedia variant='icon'>
            <BrainIcon />
          </EmptyMedia>
          <EmptyTitle>
            <Trans>Memory is off</Trans>
          </EmptyTitle>
          <EmptyDescription>
            <Trans>Turn on Mood Code memory to keep notes about you and your projects that agents can read.</Trans>
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant='secondary' size='sm' onClick={() => useSettingsPage.getState().open('memory')}>
            <Trans>Open Settings → Memory</Trans>
          </Button>
        </EmptyContent>
      </Empty>
    )
  }

  const folders = folderOptions(vault, localProjects(projects))
  const editedPath = draft?.kind === 'edit' ? draft.path : null
  const note = vault?.notes.find((candidate) => candidate.path === (editedPath ?? selectedPath)) ?? null
  // The editor saves its title and label into the file, so it starts from the file's own.
  const edited = files?.notes.find((candidate) => candidate.path === editedPath)
  const fillsPage = isFullPage && (note !== null || draft?.kind === 'new')
  const shownView = view === 'graph' && fillsPage ? 'notes' : view
  const isGraph = shownView === 'graph' && vault !== null
  const open =
    draft?.kind === 'new' ? (
      <NoteEditor key={draftKey} note={null} folder={draft.folder} folders={folders} />
    ) : edited ? (
      <NoteEditor key={draftKey} note={edited} folder={edited.scope} folders={folders} />
    ) : note && vault ? (
      <NoteView note={note} vault={vault} folders={folders} isBesideGraph={isGraph} isFromGraph={view === 'graph'} />
    ) : null
  return (
    <div className='flex h-full min-w-0 flex-col bg-background'>
      <MemoryHeader count={vault?.notes.length ?? null} view={shownView} />
      <div className='relative flex min-h-0 flex-1'>
        {isGraph && vault.notes.length > 0 ? (
          <Button
            variant='outline'
            size='sm'
            onClick={focusGraph}
            className='sr-only transition-none focus-visible:not-sr-only focus-visible:absolute focus-visible:top-2 focus-visible:left-2 focus-visible:z-10 focus-visible:bg-background focus-visible:px-2.5'
          >
            <Trans>Skip to the graph</Trans>
          </Button>
        ) : null}
        <ResizablePanelGroup orientation='horizontal' className='min-w-0 flex-1' onLayoutChanged={handleLayoutChanged}>
          <RememberedPanel id='sidebar' sizeKey='sidebarWidth' panelRef={sidebarRef} minSize={220} maxSize={480}>
            <div className='flex h-full flex-col border-r border-line bg-background'>
              <MemorySidebar vault={vault} folders={folders} now={now} />
            </div>
          </RememberedPanel>
          <ResizableHandle />
          {isGraph ? (
            <ResizablePanel id='graph' minSize={300}>
              <MemoryGraph vault={vault} folders={folders} />
            </ResizablePanel>
          ) : null}
          {isGraph && open ? <ResizableHandle /> : null}
          {/* The same panel in both views: a new one would start the open editor over and lose what it holds. */}
          {open || !isGraph ? (
            <ResizablePanel key='note' id='note' defaultSize={isGraph ? '38%' : undefined} minSize={320}>
              <div className={cn('h-full min-w-0 overflow-hidden', isGraph && 'border-l border-line')}>
                {open ?? (
                  <Empty className='h-full'>
                    <EmptyHeader>
                      <EmptyMedia variant='icon'>
                        <BrainIcon />
                      </EmptyMedia>
                      <EmptyTitle>
                        <Trans>No note open</Trans>
                      </EmptyTitle>
                      <EmptyDescription>
                        <Trans>
                          Pick a note on the left to read it, or write one yourself. Agents read these notes by their
                          labels; the ones you write are never changed by the curator.
                        </Trans>
                      </EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent>
                      <Button
                        size='sm'
                        onClick={() => useMemory.getState().setDraft({ kind: 'new', folder: selectedFolder })}
                      >
                        <Trans>New note</Trans>
                      </Button>
                    </EmptyContent>
                  </Empty>
                )}
              </div>
            </ResizablePanel>
          ) : null}
        </ResizablePanelGroup>
        {!isGraph && vault && vault.changes.length > 0 ? (
          <aside className='hidden w-[clamp(16rem,24%,22rem)] shrink-0 flex-col border-l border-line xl:flex'>
            <RecentChanges changes={vault.changes} now={now} layout='column' />
          </aside>
        ) : null}
      </div>
    </div>
  )
}
