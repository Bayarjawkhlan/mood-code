import { Link, useMatch, useParams } from '@tanstack/react-router'
import { ClockIcon } from 'lucide-react'

import { Separator } from '@/components/ui/separator'
import { useSchedules } from '@/features/schedules/store'
import { useSplits } from '@/features/splits/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { findProject, useActiveLocation, useDraftProject } from '@/features/workspace/utils'

import { useLayout } from '../store'
import { PanelToggles } from './panel-toggles'
import { TitleRowContent } from './title-row'

export const TopBar = ({ hasSessionArea }: { hasSessionArea: boolean }) => {
  const { sessionId, subSessionId, scheduleId } = useParams({ strict: false })
  const isSchedulesList = useMatch({ from: '/sessions/schedules', shouldThrow: false }) !== undefined

  const scheduleName = useSchedules(
    (state) => state.schedules.find((schedule) => schedule.id === scheduleId)?.name ?? null
  )
  const sessionTitle = useWorkspace((state) => state.sessions.find((item) => item.id === sessionId)?.title ?? null)
  const subSessionTitle = useWorkspace((state) => {
    const sub = state.sessions
      .find((item) => item.id === sessionId)
      ?.subSessions.find((item) => item.id === subSessionId)
    return sub ? (sub.kind === 'side' ? 'Side question' : sub.title) : null
  })
  const sessionProject = useWorkspace((state) =>
    findProject(state.projects, state.sessions.find((item) => item.id === sessionId)?.projectId ?? null)
  )
  const draftProject = useDraftProject()
  const sidebarOpen = useLayout((state) => state.sidebarOpen)
  const rightSidebarOpen = useLayout((state) => state.rightSidebarOpen)
  const location = useActiveLocation()
  const isSplit = useSplits((state) => state.splits.length > 1)

  const isSchedulePage = isSchedulesList || scheduleId !== undefined
  const isStartPage = sessionId === undefined && !isSchedulePage
  const project = isStartPage ? draftProject : sessionProject
  const hasProjectContext = isStartPage || sessionTitle !== null
  const title = sessionTitle ?? 'New session'
  return (
    <header data-tauri-drag-region="deep" className="flex h-11 shrink-0 items-center gap-2 border-b bg-titlebar px-2">
      {sidebarOpen ? null : (
        <>
          <TitleRowContent />
          <Separator orientation="vertical" className="mx-1 data-vertical:h-4 data-vertical:self-center" />
        </>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-2 px-1">
        {!hasSessionArea ? (
          <>
            <ProjectAvatar project={location?.project ?? null} size="md" />
            <span className="truncate font-medium text-foreground">{location?.name ?? 'No project'}</span>
          </>
        ) : isSchedulePage ? (
          <>
            <ClockIcon className="size-4 shrink-0 text-muted-foreground" />
            {scheduleName === null ? (
              <span className="truncate font-medium text-foreground">Schedules</span>
            ) : (
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="shrink-0 text-muted-foreground">Schedules</span>
                <span className="text-muted-foreground/60">/</span>
                <span className="truncate font-medium text-foreground">{scheduleName}</span>
              </span>
            )}
          </>
        ) : isSplit && sessionId !== undefined ? null : hasProjectContext ? (
          <>
            <ProjectAvatar project={project} size="md" />
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="max-w-48 shrink-0 truncate text-muted-foreground">{project?.name ?? 'No project'}</span>
              <span className="text-muted-foreground/60">/</span>
              {subSessionTitle !== null && sessionId !== undefined ? (
                <>
                  <Link
                    to="/sessions/$sessionId"
                    params={{ sessionId }}
                    className="max-w-64 shrink-0 truncate text-muted-foreground hover:text-foreground"
                  >
                    {title}
                  </Link>
                  <span className="text-muted-foreground/60">/</span>
                  <span className="truncate font-medium text-foreground">{subSessionTitle}</span>
                </>
              ) : (
                <span className="truncate font-medium text-foreground">{title}</span>
              )}
            </span>
          </>
        ) : (
          <span className="truncate font-medium text-foreground">{title}</span>
        )}
      </div>
      {rightSidebarOpen ? null : (
        <div className="flex shrink-0 items-center gap-0.5">
          <PanelToggles />
        </div>
      )}
    </header>
  )
}
