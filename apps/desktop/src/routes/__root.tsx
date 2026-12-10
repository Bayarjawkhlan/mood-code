import { useEffect } from 'react'
import { Outlet, createRootRoute, useNavigate, useParams, useRouterState } from '@tanstack/react-router'
import { usePanelRef } from 'react-resizable-panels'
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { EditorPanel } from '@/features/editor/components/editor-panel'
import { QuickOpen } from '@/features/editor/components/quick-open'
import { SaveChangesDialog } from '@/features/editor/components/save-changes-dialog'
import { useHasTabs } from '@/features/editor/store'
import { AddProjectDialog } from '@/features/environments/components/add-project-dialog'
import { onFilesChanged, watchEnvironments, watchFolder } from '@/features/environments/utils'
import { useFiles } from '@/features/files/store'
import { BranchGuardDialog } from '@/features/git/components/branch-guard-dialog'
import { CommitDialog } from '@/features/git/components/commit-dialog'
import { useGit } from '@/features/git/store'
import { IdeWorkbench } from '@/features/ide-window/components/ide-workbench'
import { syncAcrossWindows, watchSettingsRequests } from '@/features/ide-window/utils'
import { watchTray } from '@/features/inbox/utils'
import { watchMemory } from '@/features/memory/utils'
import { watchDockBadge, watchNotificationClicks } from '@/features/notifications/utils'
import { watchOrchestration } from '@/features/orchestration/utils'
import { PluginDialogs } from '@/features/plugins/components/plugin-dialogs'
import { PullRequestsDialog } from '@/features/pull-requests/components/pull-requests-dialog'
import { watchPullRequests } from '@/features/pull-requests/utils'
import { watchRemote } from '@/features/remote/utils'
import { RightSidebar } from '@/features/right-sidebar/components/right-sidebar'
import { startScheduler } from '@/features/schedules/utils'
import { SettingsDialog } from '@/features/settings/components/settings-dialog'
import { ActivityBar } from '@/features/shell/components/activity-bar'
import { QuitHandler } from '@/features/shell/components/quit-handler'
import { RememberedPanel } from '@/features/shell/components/remembered-panel'
import { ThreadAreaFrame } from '@/features/shell/components/thread-area-frame'
import { TitleRow } from '@/features/shell/components/title-row'
import { fullPageOfPath } from '@/features/shell/pages'
import { useLayout } from '@/features/shell/store'
import {
  applyZoom,
  rememberWorkspaceHref,
  useHasTrafficLights,
  watchFullscreen,
  watchPageRequests
} from '@/features/shell/utils'
import { CommandPalette } from '@/features/shortcuts/components/command-palette'
import { ShortcutHandler } from '@/features/shortcuts/components/shortcut-handler'
import { AppSidebar } from '@/features/sidebar/components/app-sidebar'
import { NewThreadPalette } from '@/features/sidebar/components/new-thread-palette'
import { SimulatorPicker } from '@/features/simulators/components/simulator-picker'
import { SplitThreadPicker } from '@/features/splits/components/split-thread-picker'
import { ThreadDragLayer } from '@/features/splits/components/thread-drag-layer'
import { TerminalPanel } from '@/features/terminal/components/terminal-panel'
import { revealTerminalTab, watchTerminalFocus } from '@/features/terminal/utils'
import { GrantDirsDialog } from '@/features/threads/components/grant-dirs-dialog'
import {
  openThreadById,
  watchAutoSettle,
  watchHandoffs,
  watchKeepAwake,
  watchLimitResumes
} from '@/features/threads/utils'
import { watchUpdates } from '@/features/updates/utils'
import { UsageDashboard } from '@/features/usage/components/usage-dashboard'
import { useWorkspace } from '@/features/workspace/store'
import { lookUpMissingProjectIcons, useActiveLocation } from '@/features/workspace/utils'
import { WorktreeDialogs } from '@/features/worktrees/components/worktree-dialogs'
import { watchWorktreeCleanup } from '@/features/worktrees/utils'
import { watchSavedPromptsExport } from '@/lib/persist'
import { isIdeWindow } from '@/lib/window'

// An IDE window shows only the editor, the bottom panel and the right sidebar, whatever its URL.
export const Route = createRootRoute({ component: isIdeWindow ? IdeWorkbench : Page })

function Page() {
  const { threadId } = useParams({ strict: false })
  const navigate = useNavigate()
  const href = useRouterState({ select: (state) => state.location.href })
  const isFullPage = useRouterState({ select: (state) => fullPageOfPath(state.location.pathname) !== null })

  const location = useActiveLocation()
  const shownRoot = location?.root ?? null
  // Git, the folder watcher and the commit dialogs only work on this Mac's folders.
  const rootPath = location?.environmentId === undefined ? shownRoot : null
  const hasEditor = useHasTabs()
  const resetFiles = useFiles((state) => state.reset)
  const refreshFiles = useFiles((state) => state.refreshLoaded)
  const refreshGit = useGit((state) => state.refresh)
  const draftOpen = useWorkspace((state) => state.draftOpen)
  const sidebarOpen = useLayout((state) => state.sidebarOpen)
  const rightSidebarOpen = useLayout((state) => state.rightSidebarOpen)
  const terminalOpen = useLayout((state) => state.terminalOpen)
  const zoom = useLayout((state) => state.zoom)
  const setSidebarWidth = useLayout((state) => state.setSidebarWidth)
  const setRightSidebarWidth = useLayout((state) => state.setRightSidebarWidth)
  const setEditorWidth = useLayout((state) => state.setEditorWidth)
  const setTerminalHeight = useLayout((state) => state.setTerminalHeight)

  const hasTrafficLights = useHasTrafficLights()

  const sidebarRef = usePanelRef()
  const rightSidebarRef = usePanelRef()
  const editorAreaRef = usePanelRef()
  const terminalRef = usePanelRef()

  useEffect(() => {
    lookUpMissingProjectIcons()
  }, [])

  useEffect(() => watchTerminalFocus(), [])

  useEffect(() => watchFullscreen(), [])

  useEffect(() => watchKeepAwake(), [])

  useEffect(() => watchAutoSettle(), [])

  useEffect(() => watchWorktreeCleanup(), [])
  useEffect(() => watchUpdates(), [])

  useEffect(() => watchLimitResumes(), [])
  useEffect(() => watchHandoffs(), [])
  useEffect(() => watchOrchestration(), [])

  useEffect(() => watchNotificationClicks({ thread: openThreadById, terminal: revealTerminalTab }), [])

  useEffect(() => watchDockBadge(), [])

  useEffect(() => watchTray(navigate), [navigate])

  useEffect(() => watchPageRequests(navigate), [navigate])

  useEffect(() => watchRemote(), [])

  useEffect(() => watchEnvironments(), [])

  useEffect(() => watchPullRequests(), [])

  useEffect(() => watchMemory(), [])

  useEffect(() => startScheduler(), [])

  useEffect(() => syncAcrossWindows(), [])

  useEffect(() => watchSettingsRequests(), [])

  useEffect(() => watchSavedPromptsExport(), [])

  useEffect(() => {
    applyZoom(zoom)
  }, [zoom])

  useEffect(() => {
    if (!isFullPage) rememberWorkspaceHref(href)
  }, [isFullPage, href])

  useEffect(() => {
    resetFiles()
    void refreshGit(rootPath)
    return shownRoot ? watchFolder(shownRoot) : undefined
  }, [shownRoot, rootPath, resetFiles, refreshGit])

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

  // Only a drag or a keyboard resize is remembered; a narrow window's clamped width must not replace the saved one.
  const handleOuterLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    if (!isUserInteraction) return
    const width = sidebarRef.current?.getSize().inPixels
    if (width) setSidebarWidth(width)
    const rightWidth = rightSidebarRef.current?.getSize().inPixels
    if (rightWidth) setRightSidebarWidth(rightWidth)
  }

  const handleInnerLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    const width = editorAreaRef.current?.getSize().inPixels
    if (isUserInteraction && width) setEditorWidth(width)
  }

  const handleEditorAreaLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    const height = terminalRef.current?.getSize().inPixels
    if (isUserInteraction && height) setTerminalHeight(height)
  }

  const hasEditorArea = hasEditor || terminalOpen
  const hasThreadArea = threadId !== undefined || draftOpen || !hasEditorArea
  return (
    <>
      <div className='flex h-full'>
        <ActivityBar />
        {isFullPage ? (
          <main className='h-full min-w-0 flex-1'>
            <Outlet />
          </main>
        ) : (
          <ResizablePanelGroup
            orientation='horizontal'
            className='h-full min-w-0 flex-1'
            onLayoutChanged={handleOuterLayoutChanged}
          >
            {sidebarOpen ? (
              <>
                <RememberedPanel id='sidebar' sizeKey='sidebarWidth' panelRef={sidebarRef} minSize={220} maxSize={480}>
                  <div className='flex h-full flex-col bg-sidebar'>
                    <TitleRow />
                    <div className='min-h-0 flex-1'>
                      <AppSidebar />
                    </div>
                  </div>
                </RememberedPanel>
                <ResizableHandle />
              </>
            ) : null}
            <ResizablePanel id='workbench' minSize={360}>
              <div className='flex h-full min-w-0 flex-col'>
                <ResizablePanelGroup
                  orientation='horizontal'
                  className='min-h-0 flex-1'
                  onLayoutChanged={handleInnerLayoutChanged}
                >
                  {hasThreadArea ? (
                    <ResizablePanel id='threads' minSize={320}>
                      <ThreadAreaFrame>
                        <Outlet />
                      </ThreadAreaFrame>
                    </ResizablePanel>
                  ) : null}
                  {hasThreadArea && hasEditorArea ? <ResizableHandle /> : null}
                  {hasEditorArea ? (
                    <RememberedPanel id='editor-area' sizeKey='editorWidth' panelRef={editorAreaRef} minSize={280}>
                      <div className='flex h-full flex-col'>
                        {/* With no splits and no left sidebar the editor is leftmost, under the traffic lights. */}
                        {!hasThreadArea && !sidebarOpen && hasTrafficLights ? (
                          <div data-tauri-drag-region='deep' className='h-11 shrink-0 bg-sidebar' />
                        ) : null}
                        {/* The bottom panel lives only in here, so it never spans the thread area or the right sidebar. */}
                        <ResizablePanelGroup
                          orientation='vertical'
                          className='min-h-0 flex-1'
                          onLayoutChanged={handleEditorAreaLayoutChanged}
                        >
                          {hasEditor ? (
                            <ResizablePanel id='editor' minSize={120}>
                              <EditorPanel />
                            </ResizablePanel>
                          ) : null}
                          {hasEditor && terminalOpen ? <ResizableHandle /> : null}
                          {terminalOpen ? (
                            <RememberedPanel
                              id='bottom-panel'
                              sizeKey='terminalHeight'
                              panelRef={terminalRef}
                              minSize={100}
                            >
                              <TerminalPanel />
                            </RememberedPanel>
                          ) : null}
                        </ResizablePanelGroup>
                      </div>
                    </RememberedPanel>
                  ) : null}
                </ResizablePanelGroup>
              </div>
            </ResizablePanel>
            {rightSidebarOpen ? (
              <>
                <ResizableHandle />
                <RememberedPanel
                  id='right-sidebar'
                  sizeKey='rightSidebarWidth'
                  panelRef={rightSidebarRef}
                  minSize={260}
                  maxSize={560}
                >
                  <RightSidebar />
                </RememberedPanel>
              </>
            ) : null}
          </ResizablePanelGroup>
        )}
      </div>
      <ShortcutHandler />
      <QuickOpen />
      <SaveChangesDialog />
      <AddProjectDialog />
      <GrantDirsDialog />
      {rootPath === null ? null : (
        <>
          <CommitDialog root={rootPath} />
          <BranchGuardDialog root={rootPath} />
        </>
      )}
      <CommandPalette />
      <NewThreadPalette />
      <SettingsDialog />
      <SimulatorPicker />
      <UsageDashboard />
      <PullRequestsDialog />
      <WorktreeDialogs />
      <PluginDialogs />
      <SplitThreadPicker />
      <ThreadDragLayer />
      <QuitHandler />
    </>
  )
}
