import { useLingui } from '@lingui/react/macro'
import { Link, useParams } from '@tanstack/react-router'
import { useSplits } from '@/features/splits/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { findProject, useActiveLocation, useDraftProject } from '@/features/workspace/utils'
import { useLayout } from '../store'
import { useHasTrafficLights } from '../utils'
import { PanelToggles } from './panel-toggles'
import { ThreadCardButton } from './thread-card-button'

export const TopBar = ({ hasThreadArea }: { hasThreadArea: boolean }) => {
  const { t } = useLingui()
  const { threadId, subThreadId } = useParams({ strict: false })

  const threadTitle = useWorkspace((state) => state.threads.find((item) => item.id === threadId)?.title ?? null)
  const subThread = useWorkspace(
    (state) =>
      state.threads.find((item) => item.id === threadId)?.subThreads.find((item) => item.id === subThreadId) ?? null
  )
  const subThreadTitle = subThread ? (subThread.kind === 'side' ? t`Side question` : subThread.title) : null
  const threadProject = useWorkspace((state) =>
    findProject(state.projects, state.threads.find((item) => item.id === threadId)?.projectId ?? null)
  )
  const draftProject = useDraftProject()
  const sidebarOpen = useLayout((state) => state.sidebarOpen)
  const rightSidebarOpen = useLayout((state) => state.rightSidebarOpen)
  const cardThreadId = useLayout((state) => state.threadCardOverflow)
  const location = useActiveLocation()
  const isSplit = useSplits((state) => state.splits.length > 1)

  const hasTrafficLights = useHasTrafficLights()

  const isStartPage = threadId === undefined
  const project = isStartPage ? draftProject : threadProject
  const hasProjectContext = isStartPage || threadTitle !== null
  const title = threadTitle ?? t`New thread`
  return (
    <header data-tauri-drag-region='deep' className='flex h-11 shrink-0 items-center gap-2 border-b bg-titlebar px-2'>
      {sidebarOpen || !hasTrafficLights ? null : <span aria-hidden className='w-5 shrink-0' />}
      <div className='flex min-w-0 flex-1 items-center gap-2 px-1'>
        {!hasThreadArea ? (
          <>
            <ProjectAvatar project={location?.project ?? null} size='md' />
            <span className='truncate font-medium text-foreground'>{location?.name ?? t`No project`}</span>
          </>
        ) : isSplit && threadId !== undefined ? null : hasProjectContext ? (
          <>
            <ProjectAvatar project={project} size='md' />
            <span className='flex min-w-0 items-center gap-1.5'>
              <span className='max-w-48 shrink-0 truncate text-muted-foreground'>{project?.name ?? t`No project`}</span>
              <span className='text-muted-foreground/60'>/</span>
              {subThreadTitle !== null && threadId !== undefined ? (
                <>
                  <Link
                    to='/threads/$threadId'
                    params={{ threadId }}
                    className='max-w-64 shrink-0 truncate text-muted-foreground hover:text-foreground'
                  >
                    {title}
                  </Link>
                  <span className='text-muted-foreground/60'>/</span>
                  <span className='truncate font-medium text-foreground'>{subThreadTitle}</span>
                </>
              ) : (
                <span className='truncate font-medium text-foreground'>{title}</span>
              )}
            </span>
          </>
        ) : (
          <span className='truncate font-medium text-foreground'>{title}</span>
        )}
      </div>
      {cardThreadId !== null && cardThreadId === threadId && subThreadId === undefined ? (
        <ThreadCardButton threadId={cardThreadId} />
      ) : null}
      {rightSidebarOpen ? null : (
        <div className='flex shrink-0 items-center gap-0.5'>
          <PanelToggles />
        </div>
      )}
    </header>
  )
}
