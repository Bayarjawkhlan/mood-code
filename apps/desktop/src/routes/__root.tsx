import { useEffect } from 'react'
import { Outlet, createRootRoute, useNavigate, useParams, useRouterState } from '@tanstack/react-router'
import { usePanelRef } from 'react-resizable-panels'
import type { Layout, LayoutChangedMeta } from 'react-resizable-panels'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { BotDialogs } from '@/features/bots/components/bot-dialogs'
import { startLooking } from '@/features/bots/look-runner'
import { startBotTools } from '@/features/bots/tools'
import { startTriggerRuns } from '@/features/bots/trigger-runs'
import { botPath, watchBots, watchChannels } from '@/features/bots/utils'
import { watchSuggestionKeys } from '@/features/code-suggestions/utils'
import { watchConnections } from '@/features/connections/utils'
import { BookmarkList } from '@/features/editor/components/bookmark-list'
import { EditorPanel } from '@/features/editor/components/editor-panel'
import { QuickOpen } from '@/features/editor/components/quick-open'
import { QuitGuard } from '@/features/editor/components/quit-guard'
import { SaveChangesDialog } from '@/features/editor/components/save-changes-dialog'
import { useHasTabs } from '@/features/editor/store'
import { AddProjectDialog } from '@/features/environments/components/add-project-dialog'
import { onFilesChanged, watchEnvironments, watchFolder } from '@/features/environments/utils'
import { useFiles } from '@/features/files/store'
import { FindSessionsDialog } from '@/features/find-sessions/components/find-sessions-dialog'
import { BranchGuardDialog } from '@/features/git/components/branch-guard-dialog'
import { CommitDialog } from '@/features/git/components/commit-dialog'
import { useGit } from '@/features/git/store'
import { useFollowGit } from '@/features/git/utils'
import { IdeWorkbench } from '@/features/ide-window/components/ide-workbench'
import { syncAcrossWindows, watchSettingsRequests } from '@/features/ide-window/utils'
import { watchTray } from '@/features/inbox/utils'
import { JobDialogs } from '@/features/jobs/components/job-dialogs'
import { openJobOnBoard } from '@/features/jobs/open'
import { watchJobs } from '@/features/jobs/runner'
import { startJobTools } from '@/features/jobs/tools'
import { watchMemory } from '@/features/memory/utils'
import { watchCliUpdates } from '@/features/models/cli-updates'
import { watchMusic } from '@/features/music/utils'
import { NewThreadDialog } from '@/features/new-thread/components/new-thread-dialog'
import { watchDockBadge, watchNotificationClicks } from '@/features/notifications/utils'
import { ParentRemovalDialog } from '@/features/orchestration/components/parent-removal-dialog'
import { watchOrchestration } from '@/features/orchestration/utils'
import { PluginDialogs } from '@/features/plugins/components/plugin-dialogs'
import { BreakLayer } from '@/features/pomodoro/components/break-layer'
import { watchPomodoro, watchPomodoroCommands } from '@/features/pomodoro/utils'
import { guardPageFocus } from '@/features/previews/page-focus'
import { watchPullRequests } from '@/features/pull-requests/utils'
import { watchRemote } from '@/features/remote/utils'
import { RightSidebar } from '@/features/right-sidebar/components/right-sidebar'
import { startAutomationTools } from '@/features/schedules/tools'
import { startScheduler } from '@/features/schedules/utils'
import { isSetupPath } from '@/features/setup/open'
import { QuitHandler } from '@/features/shell/components/quit-handler'
import { RememberedPanel } from '@/features/shell/components/remembered-panel'
import { TitleRow } from '@/features/shell/components/title-row'
import { watchLostFocus } from '@/features/shell/focus-keeper'
import { fullPageOfPath } from '@/features/shell/pages'
import { PAGE_MIN, fullPageMinWidth, workbenchMinWidth } from '@/features/shell/rail-width'
import { useLayout } from '@/features/shell/store'
import { applyZoom, rememberWorkspaceHref, showPage, watchFullscreen, watchPageRequests } from '@/features/shell/utils'
import { CommandPalette } from '@/features/shortcuts/components/command-palette'
import { ShortcutHandler } from '@/features/shortcuts/components/shortcut-handler'
import { Rail } from '@/features/sidebar/components/rail'
import { SimulatorPicker } from '@/features/simulators/components/simulator-picker'
import { SplitThreadPicker } from '@/features/splits/components/split-thread-picker'
import { ThreadDragLayer } from '@/features/splits/components/thread-drag-layer'
import { useTabs } from '@/features/tabs/store'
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
import { Tour } from '@/features/tour/components/tour'
import { watchUpdates } from '@/features/updates/utils'
import { UserPluginDialogs } from '@/features/user-plugins/components/user-plugin-dialogs'
import { watchUserPlugins } from '@/features/user-plugins/utils'
import { watchDictateAnywhere } from '@/features/voice/anywhere'
import { watchVoiceDownload } from '@/features/voice/utils'
import { lookUpMissingProjectIcons, useActiveLocation } from '@/features/workspace/utils'
import { WorktreeDialogs } from '@/features/worktrees/components/worktree-dialogs'
import { watchInUseElsewhere } from '@/features/worktrees/in-use'
import { watchSettledWorktrees } from '@/features/worktrees/settled'
import { watchUnusedWorktrees } from '@/features/worktrees/unused'
import { watchWorktreeCleanup } from '@/features/worktrees/utils'
import { saveStateNow, watchSavedPromptsExport } from '@/lib/persist'
import { isIdeWindow } from '@/lib/window'

// An IDE window shows only the editor, the bottom panel and the right sidebar, whatever its URL.
export const Route = createRootRoute({ component: isIdeWindow ? IdeWorkbench : Page })

function Page() {
  const { threadId } = useParams({ strict: false })
  const navigate = useNavigate()
  const href = useRouterState({ select: (state) => state.location.href })
  const fullPage = useRouterState({ select: (state) => fullPageOfPath(state.location.pathname) })
  const isSetup = isSetupPath(useRouterState({ select: (state) => state.location.pathname }))

  const location = useActiveLocation()
  const shownRoot = location?.root ?? null
  // Git, the folder watcher and the commit dialogs only work on this Mac's folders.
  const rootPath = location?.environmentId === undefined ? shownRoot : null
  const hasEditor = useHasTabs()
  const resetFiles = useFiles((state) => state.reset)
  const refreshFiles = useFiles((state) => state.refreshLoaded)
  const refreshGit = useGit((state) => state.refresh)
  const rightSidebarOpen = useLayout((state) => state.rightSidebarOpen)
  const terminalOpen = useLayout((state) => state.terminalOpen)
  const zoom = useLayout((state) => state.zoom)
  const setRightSidebarWidth = useLayout((state) => state.setRightSidebarWidth)
  const setEditorWidth = useLayout((state) => state.setEditorWidth)
  const setTerminalHeight = useLayout((state) => state.setTerminalHeight)

  const rightSidebarRef = usePanelRef()
  const editorAreaRef = usePanelRef()
  const terminalRef = usePanelRef()

  useEffect(() => {
    lookUpMissingProjectIcons()
  }, [])

  useEffect(() => watchLostFocus(), [])
  useEffect(() => guardPageFocus(), [])

  useEffect(() => watchTerminalFocus(), [])

  useEffect(() => watchFullscreen(), [])

  useEffect(() => watchKeepAwake(), [])

  useEffect(() => watchPomodoro(() => isSetupPath(window.location.pathname)), [])
  useEffect(() => watchPomodoroCommands(), [])

  useEffect(() => watchAutoSettle(), [])

  useEffect(() => watchInUseElsewhere(), [])
  useEffect(() => watchWorktreeCleanup(), [])
  useEffect(() => watchSettledWorktrees(), [])
  useEffect(() => watchUnusedWorktrees(), [])
  useEffect(() => watchUpdates(), [])
  useEffect(() => watchCliUpdates(), [])
  useEffect(() => watchVoiceDownload(), [])
  useEffect(() => watchMusic(), [])
  useEffect(() => watchDictateAnywhere(), [])

  useEffect(() => watchLimitResumes(), [])
  useEffect(() => watchHandoffs(), [])
  useEffect(() => watchOrchestration(), [])

  useEffect(
    () =>
      watchNotificationClicks({
        thread: openThreadById,
        terminal: revealTerminalTab,
        job: openJobOnBoard,
        jobs: () => showPage('jobs')
      }),
    []
  )

  useEffect(() => watchDockBadge(), [])

  useEffect(() => watchTray(navigate), [navigate])

  useEffect(() => watchPageRequests(navigate), [navigate])

  useEffect(() => watchRemote(), [])

  useEffect(() => watchEnvironments(), [])

  useEffect(() => watchPullRequests(), [])

  useEffect(() => watchMemory(), [])

  useEffect(() => watchUserPlugins(), [])

  useEffect(() => watchConnections(), [])

  useEffect(() => watchSuggestionKeys(), [])

  useEffect(() => watchBots(), [])
  useEffect(() => watchChannels(), [])
  useEffect(() => startBotTools(), [])
  useEffect(() => startTriggerRuns(saveStateNow), [])
  useEffect(() => startLooking(), [])

  useEffect(() => startAutomationTools(), [])
  useEffect(() => startScheduler(saveStateNow), [])

  useEffect(() => startJobTools(), [])
  useEffect(() => watchJobs(saveStateNow), [])

  useEffect(() => syncAcrossWindows(), [])

  useEffect(() => watchSettingsRequests(), [])

  useEffect(() => watchSavedPromptsExport(), [])

  useEffect(() => {
    applyZoom(zoom)
  }, [zoom])

  useEffect(() => {
    if (isSetup) return
    if (fullPage === null) rememberWorkspaceHref(href)
    else if (fullPage === 'bot') {
      const botId = botPath(new URL(href, window.location.origin).pathname)
      if (botId !== null) useTabs.getState().openBot(botId)
    } else if (fullPage !== 'inbox') useTabs.getState().openPage(fullPage)
  }, [fullPage, href, isSetup])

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

  useFollowGit(rootPath)

  // Only a drag or a keyboard resize is remembered; a narrow window's clamped width must not replace the saved one.
  const handleOuterLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    if (!isUserInteraction) return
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
  const hasThreadArea = threadId !== undefined || !hasEditorArea
  const pageMin =
    fullPage === null
      ? workbenchMinWidth({ hasThreads: hasThreadArea, hasEditor: hasEditorArea, hasRightSidebar: rightSidebarOpen })
      : fullPageMinWidth(fullPage)
  return (
    <>
      {isSetup ? (
        <Outlet />
      ) : (
        <div className='flex h-full flex-col'>
          <TitleRow />
          <div className='flex min-h-0 flex-1'>
            <Rail pageMin={pageMin} />
            {fullPage !== null ? (
              <main className='h-full min-w-0 flex-1'>
                <Outlet />
              </main>
            ) : (
              <ResizablePanelGroup
                orientation='horizontal'
                className='h-full min-w-0 flex-1'
                onLayoutChanged={handleOuterLayoutChanged}
              >
                <ResizablePanel id='workbench' minSize={PAGE_MIN.workbench}>
                  <div className='flex h-full min-w-0 flex-col'>
                    <ResizablePanelGroup
                      orientation='horizontal'
                      className='min-h-0 flex-1'
                      onLayoutChanged={handleInnerLayoutChanged}
                    >
                      {hasThreadArea ? (
                        <ResizablePanel id='threads' minSize={PAGE_MIN.threads}>
                          <main data-thread-area className='h-full min-w-0 overflow-hidden bg-background'>
                            <Outlet />
                          </main>
                        </ResizablePanel>
                      ) : null}
                      {hasThreadArea && hasEditorArea ? <ResizableHandle /> : null}
                      {hasEditorArea ? (
                        <RememberedPanel
                          id='editor-area'
                          sizeKey='editorWidth'
                          panelRef={editorAreaRef}
                          minSize={PAGE_MIN.editor}
                        >
                          {/* The bottom panel lives only in here, so it never spans the thread area or the right sidebar. */}
                          <ResizablePanelGroup
                            orientation='vertical'
                            className='h-full'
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
                      minSize={PAGE_MIN.rightSidebar}
                      maxSize={560}
                    >
                      <RightSidebar />
                    </RememberedPanel>
                  </>
                ) : null}
              </ResizablePanelGroup>
            )}
          </div>
        </div>
      )}
      <ShortcutHandler />
      <QuickOpen />
      <BookmarkList />
      <SaveChangesDialog />
      <QuitGuard />
      <AddProjectDialog />
      <GrantDirsDialog />
      <ParentRemovalDialog />
      {rootPath === null ? null : (
        <>
          <CommitDialog root={rootPath} />
          <BranchGuardDialog root={rootPath} />
        </>
      )}
      <CommandPalette />
      <NewThreadDialog />
      <SimulatorPicker />
      <WorktreeDialogs />
      <PluginDialogs />
      <UserPluginDialogs />
      <BotDialogs />
      <JobDialogs />
      <FindSessionsDialog />
      <SplitThreadPicker />
      <ThreadDragLayer />
      <QuitHandler />
      <Tour />
      <BreakLayer />
    </>
  )
}
