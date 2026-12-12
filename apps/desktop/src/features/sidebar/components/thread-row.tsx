import { Trans, useLingui } from '@lingui/react/macro'
import { memo, useEffect, useState } from 'react'
import { Link, useParams } from '@tanstack/react-router'
import { StatusRing } from '@/components/status-ring'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useEnvironments } from '@/features/environments/store'
import { isConnected, withEnvironment } from '@/features/environments/utils'
import { SubThreadOrigin } from '@/features/orchestration/components/sub-thread-origin'
import { isBusy } from '@/features/orchestration/views'
import { PrThreadBadge } from '@/features/pull-requests/components/pr-thread-badge'
import { latestPullRequest } from '@/features/pull-requests/utils'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useThreadDragStart } from '@/features/splits/thread-drag'
import { AgentLogo } from '@/features/threads/components/agent-logo'
import { NeedsApprovalBadge } from '@/features/threads/components/needs-approval-badge'
import { useNeedsApproval, useNeedsInput } from '@/features/threads/store'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { ParkedBucket, Thread } from '@/features/workspace/types'
import {
  activityTime,
  formatDuration,
  helpersRunningLabel,
  lastActivityAt,
  runningSubagents,
  setThreadPinned,
  settleThread,
  snoozeThread
} from '@/features/workspace/utils'
import { WorktreeBadge } from '@/features/worktrees/components/worktree-badge'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import {
  AlarmClockIcon,
  BotIcon,
  CheckIcon,
  CloudOffIcon,
  PinIcon,
  PinOffIcon,
  RotateCcwIcon,
  SunIcon,
  Trash2Icon
} from 'lucide-react'
import { requestDeleteThread, showDateTitle, threadRingState, threadRowLabel } from '../utils'
import { DeleteThreadDialog } from './delete-thread-dialog'
import { SnoozeDropdownItems } from './snooze-menu-items'
import { ThreadContextMenu } from './thread-context-menu'
import { ThreadHoverCard } from './thread-hover-card'

const useThreadProject = (thread: Thread) =>
  useWorkspace((state) => state.projects.find((project) => project.id === thread.projectId) ?? null)

type ThreadRowProps = { thread: Thread; now: number; depth?: number }

export const ThreadRow = memo(({ thread, now, depth = 0 }: ThreadRowProps) => {
  const params = useParams({ strict: false })
  const { t } = useLingui()

  const project = useThreadProject(thread)
  const environments = useEnvironments((state) => state.environments)
  const threadTimes = useSettings((state) => state.threadTimes)
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))
  const needsApproval = useNeedsApproval(thread.id)
  const needsInput = useNeedsInput(thread.id)
  useDateFormat()

  const handleDragStart = useThreadDragStart(thread)

  const isActive = params.threadId === thread.id
  const isRunning = thread.turnStartedAt !== null
  const activityAt = lastActivityAt(thread)
  const projectName = withEnvironment(project?.name ?? t`No project`, thread.environmentId, environments)
  const isOffline =
    thread.environmentId !== undefined &&
    !isConnected(environments.find((environment) => environment.id === thread.environmentId)?.status)
  const subagents = runningSubagents(thread)
  const subThreads = useWorkspace(
    (state) => state.threads.filter((item) => item.parent?.threadId === thread.id && isBusy(item)).length
  )
  const helpers = subagents + subThreads
  const pullRequest = isGithubOn ? latestPullRequest(thread) : null
  return (
    <ThreadContextMenu thread={thread}>
      <div
        className={cn(
          'group/row relative flex flex-col gap-1 rounded-lg px-2.5 py-2 hover:bg-sidebar-accent/60 has-data-[state=open]:bg-sidebar-accent/60',
          isActive && 'bg-sidebar-accent hover:bg-sidebar-accent',
          isOffline && 'opacity-60'
        )}
        style={depth > 0 ? { marginLeft: `${Math.min(depth, 4) * 0.875}rem` } : undefined}
      >
        <ThreadHoverCard thread={thread} project={project}>
          <Link
            to='/threads/$threadId'
            params={{ threadId: thread.id }}
            aria-label={threadRowLabel(thread, projectName, now, subThreads)}
            draggable={false}
            onPointerDown={handleDragStart}
            className='absolute inset-0 rounded-lg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
          />
        </ThreadHoverCard>
        <div className='pointer-events-none flex h-4.5 items-center gap-1.5 text-[0.75rem] text-muted-foreground'>
          <ProjectAvatar project={project} size='sm' />
          {thread.pinnedAt !== null ? <UnpinButton threadId={thread.id} /> : null}
          {thread.parent ? (
            <SubThreadOrigin
              parent={thread.parent}
              instanceId={thread.choice?.instanceId ?? null}
              agent={thread.agent}
            />
          ) : (
            <span className='min-w-0 flex-1 truncate'>{projectName}</span>
          )}
          {thread.worktree ? <WorktreeBadge worktree={thread.worktree} className='max-w-28' /> : null}
          {isOffline ? (
            <span className='flex shrink-0 items-center gap-0.5'>
              <CloudOffIcon aria-hidden className='size-3' />
              <Trans>Offline</Trans>
            </span>
          ) : null}
          <span
            onPointerEnter={isRunning ? undefined : showDateTitle(activityAt)}
            className='pointer-events-auto relative shrink-0 tabular-nums'
          >
            {isRunning ? t`now` : activityTime(activityAt, now, threadTimes)}
          </span>
        </div>
        <div className='pointer-events-none flex items-center gap-1.5 text-[0.875rem] leading-5 text-foreground'>
          <StatusRing state={threadRingState(thread, needsApproval || needsInput)} />
          <span className={cn('min-w-0 truncate', thread.unread && 'font-medium')}>{thread.title}</span>
        </div>
        <div className='pointer-events-none flex h-4.5 items-center gap-2 text-[0.75rem] text-muted-foreground'>
          <NeedsApprovalBadge threadId={thread.id} />
          <span className='min-w-0 flex-1 truncate'>
            {isRunning && thread.turnStartedAt !== null ? (
              <RunningStatus startedAt={thread.turnStartedAt} />
            ) : (
              <TurnSummary thread={thread} />
            )}
          </span>
          {pullRequest ? <PrThreadBadge pullRequest={pullRequest} /> : null}
          {helpers > 0 ? (
            <IconTooltip label={helpersRunningLabel(subagents, subThreads)}>
              <span
                aria-hidden
                className='pointer-events-auto relative flex shrink-0 items-center gap-0.5 tabular-nums'
              >
                <BotIcon className='size-3.5' />
                {helpers}
              </span>
            </IconTooltip>
          ) : null}
          <AgentLogo
            agent={thread.agent}
            className='size-3.5 group-focus-within/row:hidden group-hover/row:hidden group-has-data-[state=open]/row:hidden'
          />
          <div className='pointer-events-auto relative hidden shrink-0 items-center gap-0.5 group-focus-within/row:flex group-hover/row:flex group-has-data-[state=open]/row:flex'>
            <DropdownMenu>
              <IconTooltip label={t`Snooze`}>
                <DropdownMenuTrigger asChild>
                  <button type='button' aria-label={t`Snooze`} className='icon-action size-4.5! [&>svg]:size-3.5!'>
                    <AlarmClockIcon />
                  </button>
                </DropdownMenuTrigger>
              </IconTooltip>
              <DropdownMenuContent align='end' className='min-w-56'>
                <DropdownMenuGroup>
                  <DropdownMenuLabel>
                    <Trans>Snooze</Trans>
                  </DropdownMenuLabel>
                  <SnoozeDropdownItems threadId={thread.id} />
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <IconTooltip label={t`Settle`}>
              <button
                type='button'
                aria-label={t`Settle`}
                onClick={() => settleThread(thread.id, true)}
                className='icon-action size-4.5! [&>svg]:size-3.5!'
              >
                <CheckIcon />
              </button>
            </IconTooltip>
          </div>
        </div>
      </div>
    </ThreadContextMenu>
  )
})

ThreadRow.displayName = 'ThreadRow'

type UnpinButtonProps = { threadId: string }

const UnpinButton = ({ threadId }: UnpinButtonProps) => {
  const { t } = useLingui()

  return (
    <IconTooltip label={t`Unpin thread`}>
      <button
        type='button'
        aria-label={t`Unpin thread`}
        onClick={() => setThreadPinned(threadId, false)}
        className='group/pin pointer-events-auto relative -mx-0.5 flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-background/70 hover:text-foreground'
      >
        <PinIcon className='size-3 group-hover/pin:hidden' />
        <PinOffIcon className='hidden size-3 group-hover/pin:block' />
      </button>
    </IconTooltip>
  )
}

type RunningStatusProps = { startedAt: number }

const RunningStatus = ({ startedAt }: RunningStatusProps) => {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  return (
    <span className='text-foreground tabular-nums'>
      <Trans>Running · {formatDuration(now - startedAt)}</Trans>
    </span>
  )
}

type TurnSummaryProps = { thread: Thread }

const TurnSummary = ({ thread }: TurnSummaryProps) => {
  switch (thread.lastTurnStatus) {
    case null:
      return null
    case 'done':
      return thread.lastTurnDurationMs === null ? (
        <span>
          <Trans>Worked</Trans>
        </span>
      ) : (
        <span className='tabular-nums'>
          <Trans>Worked {formatDuration(thread.lastTurnDurationMs)}</Trans>
        </span>
      )
    case 'failed':
      return (
        <span className='text-git-deleted'>
          <Trans>Failed</Trans>
        </span>
      )
    case 'stopped':
      return (
        <span>
          <Trans>Stopped</Trans>
        </span>
      )
  }
}

type ParkedRowProps = { thread: Thread; bucket: ParkedBucket; now: number }

export const ParkedRow = memo(({ thread, bucket, now }: ParkedRowProps) => {
  const params = useParams({ strict: false })
  const { t } = useLingui()

  const project = useThreadProject(thread)
  const threadTimes = useSettings((state) => state.threadTimes)
  useDateFormat()

  const [deleting, setDeleting] = useState(false)

  const handleDragStart = useThreadDragStart(thread)

  const isActive = params.threadId === thread.id
  const activityAt = lastActivityAt(thread)
  return (
    <ThreadContextMenu thread={thread}>
      <div
        className={cn(
          'group/row relative flex h-9 shrink-0 items-center gap-2 rounded-lg px-2.5 text-[0.875rem] text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
          isActive && 'bg-sidebar-accent text-foreground'
        )}
      >
        <ThreadHoverCard thread={thread} project={project}>
          <Link
            to='/threads/$threadId'
            params={{ threadId: thread.id }}
            aria-label={threadRowLabel(thread, project?.name ?? t`No project`, now)}
            draggable={false}
            onPointerDown={handleDragStart}
            className='absolute inset-0 rounded-lg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
          />
        </ThreadHoverCard>
        <StatusRing state={bucket === 'snoozed' ? 'snoozed' : 'read'} className='pointer-events-none' />
        <ProjectAvatar project={project} size='sm' className='pointer-events-none' />
        <span className='pointer-events-none min-w-0 flex-1 truncate'>{thread.title}</span>
        <span className='shrink-0 text-[0.75rem] tabular-nums group-focus-within/row:hidden group-hover/row:hidden'>
          {activityTime(activityAt, now, threadTimes)}
        </span>
        <div className='relative hidden shrink-0 items-center gap-0.5 group-focus-within/row:flex group-hover/row:flex'>
          {bucket === 'settled' ? (
            <>
              <RowAction label={t`Restore`} onClick={() => settleThread(thread.id, false)}>
                <RotateCcwIcon />
              </RowAction>
              <RowAction label={t`Delete`} onClick={() => requestDeleteThread(thread.id, () => setDeleting(true))}>
                <Trash2Icon />
              </RowAction>
              <DeleteThreadDialog thread={thread} open={deleting} onOpenChange={setDeleting} />
            </>
          ) : (
            <RowAction label={t`Wake`} onClick={() => snoozeThread(thread.id, null)}>
              <SunIcon />
            </RowAction>
          )}
        </div>
      </div>
    </ThreadContextMenu>
  )
})

ParkedRow.displayName = 'ParkedRow'

type RowActionProps = { label: string; onClick: () => void; children: React.ReactNode }

const RowAction = ({ label, onClick, children }: RowActionProps) => (
  <IconTooltip label={label}>
    <button type='button' aria-label={label} onClick={onClick} className='icon-action'>
      {children}
    </button>
  </IconTooltip>
)
