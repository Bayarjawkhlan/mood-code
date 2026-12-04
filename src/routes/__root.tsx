import { createRootRoute, Outlet } from '@tanstack/react-router'
import { useEffect } from 'react'
import { type Layout, type LayoutChangedMeta, usePanelRef } from 'react-resizable-panels'

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { Toaster } from '@/components/ui/sonner'
import { EditorPanel } from '@/features/editor/components/editor-panel'
import { QuickOpen } from '@/features/editor/components/quick-open'
import { useEditor } from '@/features/editor/store'
import { useFiles } from '@/features/files/store'
import { FormatterInstallPrompt } from '@/features/formatter/components/formatter-install-prompt'
import { useGit } from '@/features/git/store'
import { SettingsDialog } from '@/features/settings/components/settings-dialog'
import { useSettingsDialog } from '@/features/settings/store'
import { RememberedPanel } from '@/features/shell/components/remembered-panel'
import { TitleRow } from '@/features/shell/components/title-row'
import { TopBar } from '@/features/shell/components/top-bar'
import { useLayout } from '@/features/shell/store'
import { isEditorVisible } from '@/features/shell/utils'
import { AppSidebar } from '@/features/sidebar/components/app-sidebar'
import { NewSessionPalette } from '@/features/sidebar/components/new-session-palette'
import { TerminalPanel } from '@/features/terminal/components/terminal-panel'
import { isInTerminal, watchTerminalFocus } from '@/features/terminal/utils'
import { lookUpMissingProjectIcons, useActiveProject } from '@/features/workspace/utils'
import { ipc } from '@/lib/ipc'

export const Route = createRootRoute({ component: Page })

function Page() {
  const projectPath = useActiveProject()?.path ?? null
  const setQuickOpen = useEditor((state) => state.setQuickOpen)
  const tabCount = useEditor((state) => state.tabs.length)
  const resetFiles = useFiles((state) => state.reset)
  const refreshFiles = useFiles((state) => state.refreshLoaded)
  const refreshGit = useGit((state) => state.refresh)
  const sidebarOpen = useLayout((state) => state.sidebarOpen)
  const editorOpen = useLayout((state) => state.editorOpen)
  const setSidebarWidth = useLayout((state) => state.setSidebarWidth)
  const setEditorWidth = useLayout((state) => state.setEditorWidth)
  const terminalOpen = useLayout((state) => state.terminalOpen)
  const terminalPosition = useLayout((state) => state.terminalPosition)
  const setTerminalHeight = useLayout((state) => state.setTerminalHeight)
  const setTerminalWidth = useLayout((state) => state.setTerminalWidth)

  const sidebarRef = usePanelRef()
  const editorRef = usePanelRef()
  const terminalRef = usePanelRef()

  useEffect(() => {
    lookUpMissingProjectIcons()
  }, [])

  useEffect(() => watchTerminalFocus(), [])

  useEffect(() => {
    resetFiles()
    void refreshGit(projectPath)
    if (projectPath) ipc.watchDir(projectPath).catch((error: unknown) => console.error('Watch failed', error))
  }, [projectPath, resetFiles, refreshGit])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const unlisten = ipc.onFsChanged(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        void refreshFiles()
        void refreshGit(projectPath)
      }, 300)
    })
    return () => {
      clearTimeout(timer)
      void unlisten.then((stop) => stop())
    }
  }, [projectPath, refreshFiles, refreshGit])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return
      // Ctrl chords in a shell are its own keys (Ctrl-P is previous history), not app shortcuts.
      if (!event.metaKey && isInTerminal(event.target)) return
      // Option changes `event.key` on macOS (⌥B gives "∫"), so the chord is matched on the physical key.
      if (event.altKey && event.code === 'KeyB') {
        event.preventDefault()
        useLayout.getState().toggleEditor()
        return
      }
      if (event.altKey || event.shiftKey) return
      if (event.key === ',') {
        event.preventDefault()
        useSettingsDialog.getState().open()
      } else if (event.key.toLowerCase() === 'p') {
        event.preventDefault()
        setQuickOpen(true)
      } else if (event.key.toLowerCase() === 'j') {
        event.preventDefault()
        useLayout.getState().toggleTerminal()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [setQuickOpen])

  // Only a drag or a keyboard resize is remembered; a narrow window's clamped width must not replace the saved one.
  const handleOuterLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    const width = sidebarRef.current?.getSize().inPixels
    if (isUserInteraction && width) setSidebarWidth(width)
  }

  const handleInnerLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    if (!isUserInteraction) return
    const width = editorRef.current?.getSize().inPixels
    if (width) setEditorWidth(width)
    const terminalWidth = terminalPosition === 'right' ? terminalRef.current?.getSize().inPixels : undefined
    if (terminalWidth) setTerminalWidth(terminalWidth)
  }

  const handleMainLayoutChanged = (_layout: Layout, { isUserInteraction }: LayoutChangedMeta) => {
    const height = terminalPosition === 'bottom' ? terminalRef.current?.getSize().inPixels : undefined
    if (isUserInteraction && height) setTerminalHeight(height)
  }

  const showEditor = isEditorVisible(editorOpen, tabCount)
  return (
    <>
      <ResizablePanelGroup orientation="horizontal" className="h-full" onLayoutChanged={handleOuterLayoutChanged}>
        {sidebarOpen ? (
          <>
            <RememberedPanel id="sidebar" sizeKey="sidebarWidth" panelRef={sidebarRef} minSize={220} maxSize={480}>
              <div className="flex h-full flex-col bg-sidebar">
                <TitleRow />
                <div className="min-h-0 flex-1">
                  <AppSidebar />
                </div>
              </div>
            </RememberedPanel>
            <ResizableHandle />
          </>
        ) : null}
        <ResizablePanel id="workbench" minSize="40">
          <div className="flex h-full min-w-0 flex-col">
            <TopBar />
            {/* The vertical group is always there, so showing or moving the terminal never remounts the chat. */}
            <ResizablePanelGroup
              orientation="vertical"
              className="min-h-0 flex-1"
              onLayoutChanged={handleMainLayoutChanged}
            >
              <ResizablePanel id="main" minSize={160}>
                <ResizablePanelGroup
                  orientation="horizontal"
                  className="h-full"
                  onLayoutChanged={handleInnerLayoutChanged}
                >
                  <ResizablePanel id="chat" minSize={320}>
                    <main className="h-full min-w-0">
                      <Outlet />
                    </main>
                  </ResizablePanel>
                  {showEditor ? (
                    <>
                      <ResizableHandle />
                      <RememberedPanel id="editor" sizeKey="editorWidth" panelRef={editorRef} minSize={280}>
                        <EditorPanel />
                      </RememberedPanel>
                    </>
                  ) : null}
                  {terminalOpen && terminalPosition === 'right' ? (
                    <>
                      <ResizableHandle />
                      <RememberedPanel id="terminal-right" sizeKey="terminalWidth" panelRef={terminalRef} minSize={280}>
                        <TerminalPanel />
                      </RememberedPanel>
                    </>
                  ) : null}
                </ResizablePanelGroup>
              </ResizablePanel>
              {terminalOpen && terminalPosition === 'bottom' ? (
                <>
                  <ResizableHandle />
                  <RememberedPanel id="terminal-bottom" sizeKey="terminalHeight" panelRef={terminalRef} minSize={120}>
                    <TerminalPanel />
                  </RememberedPanel>
                </>
              ) : null}
            </ResizablePanelGroup>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
      <QuickOpen />
      <NewSessionPalette />
      <SettingsDialog />
      <FormatterInstallPrompt />
      <Toaster theme="dark" position="bottom-right" />
    </>
  )
}
