import { useParams } from '@tanstack/react-router'
import { PanelBottomIcon, PanelLeftIcon, PanelRightIcon } from 'lucide-react'

import { Separator } from '@/components/ui/separator'
import { useEditor } from '@/features/editor/store'
import { GitPopover } from '@/features/git/components/git-popover'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { findProject, useActiveProject, useDraftProject } from '@/features/workspace/utils'

import { useLayout } from '../store'
import { isEditorVisible } from '../utils'
import { BarButton } from './bar-button'
import { TitleRowContent } from './title-row'

export const TopBar = () => {
  const { sessionId } = useParams({ strict: false })

  const sessionTitle = useWorkspace((state) => state.sessions.find((item) => item.id === sessionId)?.title ?? null)
  const sessionProject = useWorkspace((state) =>
    findProject(state.projects, state.sessions.find((item) => item.id === sessionId)?.projectId ?? null)
  )
  const draftProject = useDraftProject()
  const sidebarOpen = useLayout((state) => state.sidebarOpen)
  const editorOpen = useLayout((state) => state.editorOpen)
  const terminalOpen = useLayout((state) => state.terminalOpen)
  const toggleSidebar = useLayout((state) => state.toggleSidebar)
  const toggleEditor = useLayout((state) => state.toggleEditor)
  const toggleTerminal = useLayout((state) => state.toggleTerminal)
  const tabCount = useEditor((state) => state.tabs.length)
  const gitRoot = useActiveProject()?.path ?? null

  const isStartPage = sessionId === undefined
  const project = isStartPage ? draftProject : sessionProject
  const hasProjectContext = isStartPage || sessionTitle !== null
  const title = sessionTitle ?? 'New session'
  return (
    <header data-tauri-drag-region="deep" className="flex h-11 shrink-0 items-center gap-2 border-b px-2">
      {sidebarOpen ? null : (
        <>
          <TitleRowContent />
          <Separator orientation="vertical" className="mx-1 data-vertical:h-4 data-vertical:self-center" />
        </>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-2 px-1">
        {hasProjectContext ? (
          <>
            <ProjectAvatar project={project} size="md" />
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="max-w-48 shrink-0 truncate text-muted-foreground">{project?.name ?? 'No project'}</span>
              <span className="text-muted-foreground/60">/</span>
              <span className="truncate font-medium text-foreground">{title}</span>
            </span>
          </>
        ) : (
          <span className="truncate font-medium text-foreground">{title}</span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <GitPopover root={gitRoot} />
        <Separator orientation="vertical" className="mx-1 data-vertical:h-4 data-vertical:self-center" />
        {sidebarOpen ? (
          <BarButton label="Toggle sidebar" command="view.toggleSidebar" isActive onClick={toggleSidebar}>
            <PanelLeftIcon />
          </BarButton>
        ) : null}
        <BarButton label="Toggle terminal" command="view.toggleTerminal" isActive={terminalOpen} onClick={toggleTerminal}>
          <PanelBottomIcon />
        </BarButton>
        <BarButton
          label="Toggle editor panel"
          command="view.toggleEditor"
          isActive={isEditorVisible(editorOpen, tabCount)}
          onClick={toggleEditor}
        >
          <PanelRightIcon />
        </BarButton>
      </div>
    </header>
  )
}
