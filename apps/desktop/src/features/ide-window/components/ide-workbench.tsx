import { useEffect } from 'react'
import { usePanelRef } from 'react-resizable-panels'
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { watchSuggestionKeys } from '@/features/code-suggestions/utils'
import { BookmarkList } from '@/features/editor/components/bookmark-list'
import { EditorPanel } from '@/features/editor/components/editor-panel'
import { QuickOpen } from '@/features/editor/components/quick-open'
import { QuitGuard } from '@/features/editor/components/quit-guard'
import { SaveChangesDialog } from '@/features/editor/components/save-changes-dialog'
import { onFilesChanged, watchFolder } from '@/features/environments/utils'
import { useFiles } from '@/features/files/store'
import { BranchGuardDialog } from '@/features/git/components/branch-guard-dialog'
import { CommitDialog } from '@/features/git/components/commit-dialog'
import { useGit } from '@/features/git/store'
import { useFollowGit } from '@/features/git/utils'
import { BreakLayer } from '@/features/pomodoro/components/break-layer'
import { mirrorPomodoro, watchPomodoroCommands } from '@/features/pomodoro/utils'
import { RightSidebar } from '@/features/right-sidebar/components/right-sidebar'
import { useSettings } from '@/features/settings/store'
import { PanelToggles } from '@/features/shell/components/panel-toggles'
import { RememberedPanel } from '@/features/shell/components/remembered-panel'
import { useLayout } from '@/features/shell/store'
import { applyZoom } from '@/features/shell/utils'
import { CommandPalette } from '@/features/shortcuts/components/command-palette'
import { ShortcutHandler } from '@/features/shortcuts/components/shortcut-handler'
import { TerminalPanel } from '@/features/terminal/components/terminal-panel'
import { watchTerminalFocus } from '@/features/terminal/utils'
import { UserPluginDialogs } from '@/features/user-plugins/components/user-plugin-dialogs'
import { watchUserPlugins } from '@/features/user-plugins/utils'
import { useActiveLocation } from '@/features/workspace/utils'
import { shareInUse } from '@/features/worktrees/in-use'
import { syncAcrossWindows, watchRevealRequests } from '../utils'
import { CloseWindowGuard } from './close-window-guard'

export const IdeWorkbench = () => {
  const location = useActiveLocation()
  const root = location?.root ?? null
  const rootPath = location?.environmentId === undefined ? root : null
  const resetFiles = useFiles((state) => state.reset)
  const refreshFiles = useFiles((state) => state.refreshLoaded)
  const refreshGit = useGit((state) => state.refresh)
  const rightSidebarOpen = useLayout((state) => state.rightSidebarOpen)
  const movedSide = useLayout((state) => state.ideSidebarSide)
  const initialSide = useSettings((state) => state.ideSidebarSide)
  const sidebarLeft = (movedSide ?? initialSide) === 'left'
  const terminalOpen = useLayout((state) => state.terminalOpen)
  const zoom = useLayout((state) => state.zoom)
  const setRightSidebarWidth = useLayout((state) => state.setRightSidebarWidth)
  const setTerminalHeight = useLayout((state) => state.setTerminalHeight)

  const rightSidebarRef = usePanelRef()
  const terminalRef = usePanelRef()

  useEffect(() => syncAcrossWindows(), [])
  useEffect(() => shareInUse(), [])
  useEffect(() => mirrorPomodoro(), [])
  useEffect(() => watchPomodoroCommands(), [])
  useEffect(() => watchRevealRequests(), [])
  useEffect(() => watchUserPlugins(), [])
  useEffect(() => watchSuggestionKeys(), [])

  useEffect(() => watchTerminalFocus(), [])

  useEffect(() => {
    applyZoom(zoom)
  }, [zoom])

  useEffect(() => {
    resetFiles()
    void refreshGit(rootPath)
    return root ? watchFolder(root) : undefined
  }, [root, rootPath, resetFiles, refreshGit])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const unlisten = onFilesChanged(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        void refreshFiles()
        void refreshGit(rootPath)
      }, 300)
    })
    return () => {
      clearTimeout(timer)
      void unlisten.then((stop) => stop())
    }
  }, [rootPath, refreshFiles, refreshGit])

  useFollowGit(rootPath)

  const handleOuterLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    const width = rightSidebarRef.current?.getSize().inPixels
    if (isUserInteraction && width) setRightSidebarWidth(width)
  }

  const handleEditorAreaLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    const height = terminalRef.current?.getSize().inPixels
    if (isUserInteraction && height) setTerminalHeight(height)
  }

  const sidebar = (
    <RememberedPanel
      id='right-sidebar'
      sizeKey='rightSidebarWidth'
      panelRef={rightSidebarRef}
      minSize={260}
      maxSize={560}
    >
      <RightSidebar />
    </RememberedPanel>
  )

  return (
    <>
      <ResizablePanelGroup orientation='horizontal' className='h-full' onLayoutChanged={handleOuterLayoutChanged}>
        {rightSidebarOpen && sidebarLeft ? (
          <>
            {sidebar}
            <ResizableHandle />
          </>
        ) : null}
        <ResizablePanel id='editor-area' minSize={360}>
          <div className='flex h-full min-w-0 flex-col'>
            {/* The toggles sit in the right sidebar's header; with it closed they need a row of their own. */}
            {rightSidebarOpen ? null : (
              <div className='flex h-11 shrink-0 items-center justify-end border-b px-2'>
                <PanelToggles />
              </div>
            )}
            <ResizablePanelGroup
              orientation='vertical'
              className='min-h-0 flex-1'
              onLayoutChanged={handleEditorAreaLayoutChanged}
            >
              <ResizablePanel id='editor' minSize={120}>
                <EditorPanel />
              </ResizablePanel>
              {terminalOpen ? (
                <>
                  <ResizableHandle />
                  <RememberedPanel id='bottom-panel' sizeKey='terminalHeight' panelRef={terminalRef} minSize={100}>
                    <TerminalPanel />
                  </RememberedPanel>
                </>
              ) : null}
            </ResizablePanelGroup>
          </div>
        </ResizablePanel>
        {rightSidebarOpen && !sidebarLeft ? (
          <>
            <ResizableHandle />
            {sidebar}
          </>
        ) : null}
      </ResizablePanelGroup>
      <ShortcutHandler />
      <QuickOpen />
      <BookmarkList />
      <SaveChangesDialog />
      <QuitGuard />
      {rootPath === null ? null : (
        <>
          <CommitDialog root={rootPath} />
          <BranchGuardDialog root={rootPath} />
        </>
      )}
      <CommandPalette />
      <UserPluginDialogs />
      <CloseWindowGuard />
      <BreakLayer />
    </>
  )
}
