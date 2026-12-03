import { Link } from '@tanstack/react-router'
import { open } from '@tauri-apps/plugin-dialog'
import {
  ChevronLeftIcon,
  FilesIcon,
  FolderPlusIcon,
  GitBranchIcon,
  ListCollapseIcon,
  MessagesSquareIcon,
  RefreshCwIcon,
  SearchIcon,
  SettingsIcon
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { Input } from '@/components/ui/input'
import { ScrollArea } from '@/components/ui/scroll-area'
import { FileTree } from '@/features/files/components/file-tree'
import { useFiles } from '@/features/files/store'
import { GitView } from '@/features/git/components/git-view'
import { useGit } from '@/features/git/store'
import { useWorkspace } from '@/features/workspace/store'
import type { SidebarView } from '@/features/workspace/types'
import { sessionBucket } from '@/features/workspace/utils'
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
  const filter = useWorkspace((state) => state.sessionFilter)
  const setFilter = useWorkspace((state) => state.setSessionFilter)
  const search = useWorkspace((state) => state.search)
  const setSearch = useWorkspace((state) => state.setSearch)
  const sessions = useWorkspace((state) => state.sessions)
  const addProject = useWorkspace((state) => state.addProject)
  const project = useWorkspace((state) => state.projects.find((item) => item.id === state.activeProjectId))
  const collapseAll = useFiles((state) => state.collapseAll)
  const refreshFiles = useFiles((state) => state.refreshLoaded)
  const refreshGit = useGit((state) => state.refresh)

  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), NOW_TICK_MS)
    return () => clearInterval(timer)
  }, [])

  const handleAddProject = async () => {
    const selected = await open({ directory: true, multiple: false, title: 'Open project folder' })
    if (typeof selected === 'string') addProject(selected)
  }

  const handleRefresh = () => {
    if (view === 'files') void refreshFiles()
    if (view === 'git') void refreshGit(project?.path ?? null)
  }

  const snoozedCount = sessions.filter((session) => sessionBucket(session, now) === 'snoozed').length
  const settledCount = sessions.filter((session) => sessionBucket(session, now) === 'settled').length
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
        <div className="ml-auto flex items-center gap-0.5">
          <button type="button" title="Add project" className="icon-action size-6!" onClick={handleAddProject}>
            <FolderPlusIcon />
          </button>
          {view !== 'sessions' ? (
            <button type="button" title="Refresh" className="icon-action size-6!" onClick={handleRefresh}>
              <RefreshCwIcon />
            </button>
          ) : null}
          {view === 'files' ? (
            <button type="button" title="Collapse folders" className="icon-action size-6!" onClick={collapseAll}>
              <ListCollapseIcon />
            </button>
          ) : null}
        </div>
      </div>

      {view === 'sessions' ? (
        <div className="relative shrink-0 p-1.5">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search sessions"
            className="h-7 pl-7 text-xs"
          />
        </div>
      ) : (
        <div className="shrink-0 truncate px-3 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
          {project?.name ?? 'No project'}
        </div>
      )}

      <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:block!">
        {view === 'sessions' ? <SessionsView now={now} /> : null}
        {view === 'files' && project ? <FileTree key={project.id} project={project} /> : null}
        {view === 'git' && project ? <GitView project={project} /> : null}
        {view !== 'sessions' && !project ? (
          <p className="p-3 text-xs text-muted-foreground">Select a project in the Sessions tab.</p>
        ) : null}
      </ScrollArea>

      <div className="flex shrink-0 flex-col border-t p-1.5 text-xs">
        {filter === 'active' ? (
          <>
            {snoozedCount > 0 ? (
              <FooterRow label="Snoozed" count={snoozedCount} onClick={() => setFilter('snoozed')} />
            ) : null}
            <FooterRow label="Settled" count={settledCount} onClick={() => setFilter('settled')} />
          </>
        ) : (
          <button
            type="button"
            onClick={() => setFilter('active')}
            className="flex h-7 items-center gap-1 rounded-md px-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <ChevronLeftIcon className="size-3.5" />
            Back to active · showing {filter}
          </button>
        )}
        <div className="flex items-center pt-1">
          <Link
            to="/settings"
            title="Settings"
            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
          >
            <SettingsIcon className="size-4" />
          </Link>
        </div>
      </div>
    </aside>
  )
}

type FooterRowProps = { label: string; count: number; onClick: () => void }

const FooterRow = ({ label, count, onClick }: FooterRowProps) => (
  <button
    type="button"
    onClick={onClick}
    className="flex h-7 items-center justify-between rounded-md px-1.5 text-muted-foreground hover:bg-sidebar-accent hover:text-foreground"
  >
    {label}
    <span>{count} ›</span>
  </button>
)
