import { useParams } from '@tanstack/react-router'
import { PanelBottomIcon, PanelLeftIcon, PanelRightIcon } from 'lucide-react'

import { Separator } from '@/components/ui/separator'
import { useEditor } from '@/features/editor/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { findProject } from '@/features/workspace/utils'

import { useLayout } from '../store'
import { isEditorVisible } from '../utils'
import { BarButton } from './bar-button'
import { TitleRowContent } from './title-row'

export const TopBar = () => {
  const { sessionId } = useParams({ strict: false })

  const session = useWorkspace((state) => state.sessions.find((item) => item.id === sessionId))
  const draftProject = useWorkspace((state) => state.draftProject)
  const projects = useWorkspace((state) => state.projects)
  const sidebarOpen = useLayout((state) => state.sidebarOpen)
  const editorOpen = useLayout((state) => state.editorOpen)
  const terminalOpen = useLayout((state) => state.terminalOpen)
  const toggleSidebar = useLayout((state) => state.toggleSidebar)
  const toggleEditor = useLayout((state) => state.toggleEditor)
  const tabCount = useEditor((state) => state.tabs.length)

  const project = findProject(projects, session ? session.projectId : draftProject)
  const hasProjectContext = session !== undefined || draftProject !== null
  const title = session?.title ?? 'New session'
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
        {sidebarOpen ? (
          <BarButton label="Toggle sidebar" isActive onClick={toggleSidebar}>
            <PanelLeftIcon />
          </BarButton>
        ) : null}
        <BarButton label="Toggle terminal (coming soon)" isActive={terminalOpen} disabled>
          <PanelBottomIcon />
        </BarButton>
        <BarButton
          label="Toggle editor panel"
          shortcut="⌥⌘B"
          isActive={isEditorVisible(editorOpen, tabCount)}
          onClick={toggleEditor}
        >
          <PanelRightIcon />
        </BarButton>
      </div>
    </header>
  )
}
