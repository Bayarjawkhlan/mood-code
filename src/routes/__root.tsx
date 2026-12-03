import { createRootRoute, Outlet } from '@tanstack/react-router'
import { useEffect } from 'react'

import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { Toaster } from '@/components/ui/sonner'
import { EditorPanel } from '@/features/editor/components/editor-panel'
import { QuickOpen } from '@/features/editor/components/quick-open'
import { useEditor } from '@/features/editor/store'
import { useFiles } from '@/features/files/store'
import { useGit } from '@/features/git/store'
import { useSettings } from '@/features/settings/store'
import { applyAppearance, resolvedMode } from '@/features/settings/utils'
import { AppSidebar } from '@/features/sidebar/components/app-sidebar'
import { useWorkspace } from '@/features/workspace/store'
import { ipc } from '@/lib/ipc'

export const Route = createRootRoute({ component: Page })

function Page() {
  const theme = useSettings((state) => state.theme)
  const mode = useSettings((state) => state.mode)
  const projectPath = useWorkspace(
    (state) => state.projects.find((project) => project.id === state.activeProjectId)?.path ?? null
  )
  const setQuickOpen = useEditor((state) => state.setQuickOpen)
  const resetFiles = useFiles((state) => state.reset)
  const refreshFiles = useFiles((state) => state.refreshLoaded)
  const refreshGit = useGit((state) => state.refresh)

  useEffect(() => {
    applyAppearance(theme, mode)
    if (mode !== 'system') return
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const handleChange = () => applyAppearance(theme, mode)
    media.addEventListener('change', handleChange)
    return () => media.removeEventListener('change', handleChange)
  }, [theme, mode])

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
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'p') {
        event.preventDefault()
        setQuickOpen(true)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [setQuickOpen])

  return (
    <>
      <ResizablePanelGroup orientation="horizontal" className="h-full">
        <ResizablePanel defaultSize="20" minSize="14" maxSize="35">
          <AppSidebar />
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel defaultSize="38" minSize="25">
          <main className="h-full min-w-0">
            <Outlet />
          </main>
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel defaultSize="42" minSize="20">
          <EditorPanel />
        </ResizablePanel>
      </ResizablePanelGroup>
      <QuickOpen />
      <Toaster theme={resolvedMode(mode)} position="bottom-right" />
    </>
  )
}
