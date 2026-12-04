import {
  FilesIcon,
  GitBranchIcon,
  ListCollapseIcon,
  MessagesSquareIcon,
  RefreshCwIcon,
  SettingsIcon
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ScrollArea } from '@/components/ui/scroll-area'
import { FileTree } from '@/features/files/components/file-tree'
import { useFiles } from '@/features/files/store'
import { GitView } from '@/features/git/components/git-view'
import { useGit } from '@/features/git/store'
import { useSettingsDialog } from '@/features/settings/store'
import { useCommandKeys } from '@/features/shortcuts/store'
import { titleWithKeys } from '@/features/shortcuts/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { SidebarView } from '@/features/workspace/types'
import { useActiveProject, useActiveSessionId } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { SessionsView } from './sessions-view'

const VIEWS: Array<{ id: SidebarView; label: string; icon: typeof FilesIcon }> = [
  { id: 'sessions', label: 'Sessions', icon: MessagesSquareIcon },
  { id: 'files', label: 'Files', icon: FilesIcon },
  { id: 'git', label: 'Source control', icon: GitBranchIcon }
]

const NOW_TICK_MS = 30_000

export const AppSidebar = () => {
  const view = useWorkspace((state) => state.sidebarView)
  const setView = useWorkspace((state) => state.setSidebarView)
  const activeSessionId = useActiveSessionId()
  const collapseAll = useFiles((state) => state.collapseAll)
  const refreshFiles = useFiles((state) => state.refreshLoaded)
  const refreshGit = useGit((state) => state.refresh)
  const settingsKeys = useCommandKeys('general.settings')

  const project = useActiveProject()
  const hasSession = useWorkspace((state) => state.sessions.some((session) => session.id === activeSessionId))

  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), NOW_TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const handleRefresh = () => {
    if (view === 'files') void refreshFiles()
    if (view === 'git') void refreshGit(project?.path ?? null)
  }

  return (
    <aside className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-9 shrink-0 items-center gap-0.5 border-b px-1.5">
        {VIEWS.map((item) => (
          <button
            key={item.id}
            type="button"
            title={item.label}
            aria-label={item.label}
            aria-pressed={view === item.id}
            onClick={() => setView(item.id)}
            className={cn(
              'flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground',
              view === item.id && 'bg-sidebar-accent text-foreground'
            )}
          >
            <item.icon className="size-4" />
          </button>
        ))}
        {view !== 'sessions' && project ? (
          <div className="ml-auto flex items-center gap-0.5">
            <button type="button" title="Refresh" className="icon-action size-6!" onClick={handleRefresh}>
              <RefreshCwIcon />
            </button>
            {view === 'files' ? (
              <button type="button" title="Collapse folders" className="icon-action size-6!" onClick={collapseAll}>
                <ListCollapseIcon />
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {view === 'sessions' ? (
        <SessionsView now={now} />
      ) : (
        <>
          <div className="flex h-7 shrink-0 items-center gap-1.5 px-3 pt-1 text-[11px] font-medium text-muted-foreground">
            <ProjectAvatar project={project} size="xs" />
            <span className="truncate" title={project?.path}>
              {project?.name ?? 'No project'}
            </span>
          </div>
          {project ? (
            <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!">
              {view === 'files' ? <FileTree key={project.id} project={project} /> : <GitView project={project} />}
            </ScrollArea>
          ) : (
            <Empty className="flex-1 justify-start gap-2 p-4 pt-8">
              <EmptyHeader>
                <EmptyTitle className="text-[13px]">No project</EmptyTitle>
                <EmptyDescription className="text-[12px]">
                  {hasSession ? 'This session runs in a scratch folder.' : 'Open a session to see its project here.'}
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          )}
        </>
      )}

      <div className="flex shrink-0 items-center border-t p-1.5">
        <button
          type="button"
          title={titleWithKeys('Settings', settingsKeys)}
          aria-label="Settings"
          onClick={() => useSettingsDialog.getState().open()}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
        >
          <SettingsIcon className="size-4" />
        </button>
      </div>
    </aside>
  )
}
