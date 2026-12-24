import { useLingui } from '@lingui/react/macro'
import { memo, useRef, useState } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { StatusRing } from '@/components/status-ring'
import { useEnvironments } from '@/features/environments/store'
import { isConnected, withEnvironment } from '@/features/environments/utils'
import { busySubThreads } from '@/features/orchestration/views'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useThreadDragStart } from '@/features/splits/thread-drag'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { useNeedsApproval, useNeedsInput } from '@/features/threads/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { activityTime, lastActivityAt, setThreadPinned, settleThread } from '@/features/workspace/utils'
import { shownWorktree } from '@/features/worktrees/targets'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import { CheckIcon, FolderIcon, GitBranchIcon, HouseIcon, PinOffIcon, RotateCcwIcon, Trash2Icon } from 'lucide-react'
import { startPinDrag } from '../pin-place'
import type { PinSpot } from '../pin-place'
import { requestDeleteThread, showDateTitle, threadRingState, threadRowLabel } from '../utils'
import { DeleteThreadDialog } from './delete-thread-dialog'
import { RowAction } from './row-action'
import { ThreadContextMenu } from './thread-context-menu'
import { ThreadHoverCard } from './thread-hover-card'
import { THREAD_ROW_CLASS } from './thread-row-content'

type CompactCardProps = { thread: Thread; now: number; spot?: PinSpot }

type Place = { kind: 'worktree' | 'removed' | 'project' | 'scratch'; name: string }

const PLACE_ICONS = { worktree: GitBranchIcon, removed: GitBranchIcon, project: HouseIcon, scratch: FolderIcon }

export const CompactCard = memo(({ thread, now, spot }: CompactCardProps) => {
  const params = useParams({ strict: false })
  const { t } = useLingui()
  const project = useWorkspace((state) => state.projects.find((item) => item.id === thread.projectId) ?? null)
  const subThreads = useWorkspace((state) => (spot ? (busySubThreads(state.threads).get(thread.id) ?? 0) : 0))
  // A sub-thread that shares its parent's worktree knows only the folder.
  const sharedBranch = useWorkspace((state) =>
    thread.cwd === undefined
      ? null
      : (state.threads.find((other) => shownWorktree(other)?.path === thread.cwd)?.worktree?.branch ?? null)
  )
  const environments = useEnvironments((state) => state.environments)
  const threadTimes = useSettings((state) => state.threadTimes)
  const needsApproval = useNeedsApproval(thread.id)
  const needsInput = useNeedsInput(thread.id)
  useDateFormat()

  const linkRef = useRef<HTMLAnchorElement>(null)
  const [deleting, setDeleting] = useState(false)

  const handleDragStart = useThreadDragStart(thread)

  const handlePointerDown = (event: React.PointerEvent) => {
    handleDragStart(event)
    if (spot) startPinDrag(event, spot.key)
  }

  const isRemote = thread.environmentId !== undefined
  const isActive = params.threadId === thread.id
  const isRunning = spot !== undefined && thread.turnStartedAt !== null
  const at = spot ? lastActivityAt(thread) : (thread.settledAt ?? 0)
  const projectName = withEnvironment(project?.name ?? t`No project`, thread.environmentId, environments)
  const isOffline =
    isRemote && !isConnected(environments.find((environment) => environment.id === thread.environmentId)?.status)

  const placeOf = (): Place => {
    const branch = shownWorktree(thread)?.branch ?? sharedBranch
    if (branch !== null) return { kind: 'worktree', name: branch }
    if (thread.removedWorktree && !thread.removedWorktree.exact)
      return { kind: 'removed', name: thread.removedWorktree.branch }
    return { kind: project ? 'project' : 'scratch', name: projectName }
  }
  const place = placeOf()
  const placeName = place.name
  const label = [
    threadRowLabel(thread, projectName, now, { subThreads, needsApproval, needsInput }),
    ...(place.kind === 'worktree' ? [t`worktree ${placeName}`] : []),
    ...(place.kind === 'removed' ? [t`removed worktree ${placeName}`] : [])
  ].join(', ')
  return (
    <ThreadContextMenu thread={thread} offersWorktreePin spot={spot}>
      <div
        className={cn(
          THREAD_ROW_CLASS,
          'h-12 pl-2 hover:bg-raise/60 hover:text-foreground has-data-[state=open]:bg-raise/60 data-[state=open]:bg-raise/60',
          !spot && 'text-muted-foreground',
          isActive && 'bg-raise text-foreground hover:bg-raise',
          isOffline && 'opacity-60'
        )}
      >
        <ThreadHoverCard thread={thread} project={project}>
          <Link
            ref={linkRef}
            to='/threads/$threadId'
            params={{ threadId: thread.id }}
            aria-label={label}
            draggable={false}
            onPointerDown={handlePointerDown}
            className='absolute inset-0 rounded-[3px] focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset'
          />
        </ThreadHoverCard>
        {spot ? (
          <StatusRing state={threadRingState(thread, needsApproval || needsInput)} className='pointer-events-none' />
        ) : null}
        <span className='pointer-events-none flex min-w-0 flex-1 flex-col'>
          <span className='flex min-w-0 items-center gap-2'>
            <ProjectAvatar project={project} size='sm' className={cn(!spot && 'opacity-60')} />
            <span className={cn('min-w-0 flex-1 truncate', spot && thread.unread && 'font-medium')}>
              {thread.title}
            </span>
            <span
              onPointerEnter={isRunning ? undefined : showDateTitle(at)}
              className='pointer-events-auto relative shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums group-focus-within/row:hidden group-hover/row:hidden group-has-data-[state=open]/row:hidden'
            >
              {isRunning ? t`now` : activityTime(at, now, threadTimes)}
            </span>
            <span className='pointer-events-auto relative hidden shrink-0 items-center gap-0.5 group-focus-within/row:flex group-hover/row:flex group-has-data-[state=open]/row:flex'>
              {spot ? (
                <>
                  {isRemote ? null : (
                    <RowAction label={t`Unpin`} onClick={() => setThreadPinned(thread.id, false)}>
                      <PinOffIcon />
                    </RowAction>
                  )}
                  <RowAction label={t`Settle`} onClick={() => settleThread(thread.id, true)}>
                    <CheckIcon />
                  </RowAction>
                </>
              ) : (
                <>
                  <RowAction label={t`Restore`} onClick={() => settleThread(thread.id, false)}>
                    <RotateCcwIcon />
                  </RowAction>
                  <RowAction label={t`Delete`} onClick={() => requestDeleteThread(thread.id, () => setDeleting(true))}>
                    <Trash2Icon />
                  </RowAction>
                </>
              )}
            </span>
          </span>
          <span className='flex h-4 min-w-0 items-center gap-2 text-[11px] leading-4 text-muted-foreground'>
            <PlaceText place={place} onClick={() => linkRef.current?.click()} />
            <AgentLogo agent={thread.agent} className={cn('size-3', !spot && 'opacity-60')} />
          </span>
        </span>
        {spot ? null : <DeleteThreadDialog thread={thread} open={deleting} onOpenChange={setDeleting} />}
      </div>
    </ThreadContextMenu>
  )
})

CompactCard.displayName = 'CompactCard'

const PlaceText = ({ place, onClick }: { place: Place; onClick: () => void }) => {
  const { t } = useLingui()

  const Icon = PLACE_ICONS[place.kind]
  return (
    <>
      <span aria-hidden className='flex size-4 shrink-0 items-center justify-center'>
        <Icon className='size-3' />
      </span>
      <span className='flex min-w-0 flex-1'>
        {place.kind === 'removed' ? (
          <IconTooltip label={t`The worktree was removed. Its branch is kept.`}>
            {/* It covers a part of the row's link for its tooltip, so it passes the click on. */}
            <span
              aria-hidden
              onClick={onClick}
              className='pointer-events-auto relative truncate font-mono line-through'
            >
              {place.name}
            </span>
          </IconTooltip>
        ) : (
          <span className={cn('truncate', place.kind === 'worktree' && 'font-mono')}>{place.name}</span>
        )}
      </span>
    </>
  )
}
