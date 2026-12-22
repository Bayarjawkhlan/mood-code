import { Trans, useLingui } from '@lingui/react/macro'
import { memo, useState } from 'react'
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
import { TimeLeft, UnmergedFlag } from '@/features/orchestration/components/auto-close'
import { useAutoClose } from '@/features/orchestration/store'
import { keepSubThreadOpen } from '@/features/orchestration/utils'
import { busySubThreads } from '@/features/orchestration/views'
import { PrThreadBadge } from '@/features/pull-requests/components/pr-thread-badge'
import { latestPullRequest } from '@/features/pull-requests/utils'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { useThreadDragStart } from '@/features/splits/thread-drag'
import { useNeedsApproval, useNeedsInput } from '@/features/threads/store'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread, ThreadBucket } from '@/features/workspace/types'
import {
  activityTime,
  helpersRunningLabel,
  lastActivityAt,
  runningSubagents,
  settleThread,
  snoozeThread
} from '@/features/workspace/utils'
import { useDateFormat } from '@/lib/dates'
import { cn } from '@/lib/utils'
import {
  AlarmClockIcon,
  BotIcon,
  CheckIcon,
  PinIcon,
  RotateCcwIcon,
  SunIcon,
  TimerIcon,
  TimerOffIcon,
  Trash2Icon
} from 'lucide-react'
import { requestDeleteThread, showDateTitle, threadRingState, threadRowLabel } from '../utils'
import { DeleteThreadDialog } from './delete-thread-dialog'
import { SnoozeDropdownItems } from './snooze-menu-items'
import { ThreadContextMenu } from './thread-context-menu'
import { ThreadHoverCard } from './thread-hover-card'

type RailThreadRowProps = {
  thread: Thread
  now: number
  depth?: number
  // A row that is not under a branch row names its worktree's branch on a second line.
  showsBranch?: boolean
  bucket: Exclude<ThreadBucket, 'archived'>
}

export const RailThreadRow = memo(({ thread, now, depth = 0, bucket, showsBranch = false }: RailThreadRowProps) => {
  const params = useParams({ strict: false })
  const { t } = useLingui()

  const project = useWorkspace((state) => state.projects.find((item) => item.id === thread.projectId) ?? null)
  const subThreads = useWorkspace((state) => busySubThreads(state.threads).get(thread.id) ?? 0)
  const environments = useEnvironments((state) => state.environments)
  const threadTimes = useSettings((state) => state.threadTimes)
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))
  const closesAt = useAutoClose((state) => state.closesAt[thread.id])
  const needsApproval = useNeedsApproval(thread.id)
  const needsInput = useNeedsInput(thread.id)
  useDateFormat()

  const [deleting, setDeleting] = useState(false)

  const handleDragStart = useThreadDragStart(thread)

  const isActive = params.threadId === thread.id
  const isRunning = thread.turnStartedAt !== null
  const activityAt = lastActivityAt(thread)
  const projectName = withEnvironment(project?.name ?? t`No project`, thread.environmentId, environments)
  const isOffline =
    thread.environmentId !== undefined &&
    !isConnected(environments.find((environment) => environment.id === thread.environmentId)?.status)
  const subagents = runningSubagents(thread)
  const helpers = subagents + subThreads
  const pullRequest = isGithubOn && bucket === 'active' ? latestPullRequest(thread) : null
  const branch = showsBranch ? (thread.worktree?.branch ?? null) : null
  const ring =
    bucket === 'snoozed'
      ? 'snoozed'
      : bucket === 'settled'
        ? 'read'
        : threadRingState(thread, needsApproval || needsInput)
  return (
    <ThreadContextMenu thread={thread}>
      <div
        className={cn(
          'group/row relative flex shrink-0 items-center gap-2.5 rounded-[3px] py-1.5 pr-1.5 text-[13px] text-fg2 hover:bg-raise/60 hover:text-foreground has-data-[state=open]:bg-raise/60 data-[state=open]:bg-raise/60',
          branch === null ? 'h-9' : 'h-12',
          bucket !== 'active' && 'text-muted-foreground',
          isActive && 'bg-raise text-foreground hover:bg-raise',
          isOffline && 'opacity-60'
        )}
        style={{ paddingLeft: `${0.5 + Math.min(depth, 4) * 0.875}rem` }}
      >
        <ThreadHoverCard thread={thread} project={project}>
          <Link
            to='/threads/$threadId'
            params={{ threadId: thread.id }}
            aria-label={threadRowLabel(thread, projectName, now, subThreads)}
            draggable={false}
            onPointerDown={handleDragStart}
            className='absolute inset-0 rounded-[3px] focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
          />
        </ThreadHoverCard>
        <StatusRing state={ring} className='pointer-events-none' />
        <span className='pointer-events-none flex min-w-0 flex-1 flex-col'>
          <span className={cn('truncate', thread.unread && 'font-medium')}>{thread.title}</span>
          {branch === null ? null : (
            <span className='truncate font-mono text-[11px] leading-4 text-muted-foreground'>{branch}</span>
          )}
        </span>
        {thread.pinnedAt !== null && bucket === 'active' ? (
          <PinIcon aria-hidden className='pointer-events-none size-3 shrink-0 text-muted-foreground' />
        ) : null}
        {pullRequest ? <PrThreadBadge pullRequest={pullRequest} className='font-mono text-[11px]' /> : null}
        <UnmergedFlag files={thread.parent?.unmerged} />
        {helpers > 0 ? (
          <IconTooltip label={helpersRunningLabel(subagents, subThreads)}>
            <span
              aria-hidden
              className='pointer-events-auto relative flex shrink-0 items-center gap-0.5 font-mono text-[11px] text-muted-foreground'
            >
              <BotIcon className='size-3' />
              {helpers}
            </span>
          </IconTooltip>
        ) : null}
        <span
          onPointerEnter={isRunning ? undefined : showDateTitle(activityAt)}
          className='pointer-events-auto relative shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums group-focus-within/row:hidden group-hover/row:hidden group-has-data-[state=open]/row:hidden'
        >
          {isRunning ? (
            t`now`
          ) : closesAt === undefined ? (
            activityTime(activityAt, now, threadTimes)
          ) : (
            <span className='flex items-center gap-1' title={t`Closes by itself when the time is up`}>
              <TimerIcon aria-hidden className='size-3' />
              <TimeLeft closesAt={closesAt} />
            </span>
          )}
        </span>
        <div className='relative hidden shrink-0 items-center gap-0.5 group-focus-within/row:flex group-hover/row:flex group-has-data-[state=open]/row:flex'>
          {bucket === 'active' ? (
            <>
              {closesAt === undefined ? null : (
                <RowAction label={t`Keep open`} onClick={() => keepSubThreadOpen(thread.id)}>
                  <TimerOffIcon />
                </RowAction>
              )}
              <DropdownMenu>
                <IconTooltip label={t`Snooze`}>
                  <DropdownMenuTrigger asChild>
                    <button type='button' aria-label={t`Snooze`} className='icon-action'>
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
              <RowAction label={t`Settle`} onClick={() => settleThread(thread.id, true)}>
                <CheckIcon />
              </RowAction>
            </>
          ) : bucket === 'settled' ? (
            <>
              <RowAction label={t`Restore`} onClick={() => settleThread(thread.id, false)}>
                <RotateCcwIcon />
              </RowAction>
              <RowAction label={t`Delete`} onClick={() => requestDeleteThread(thread.id, () => setDeleting(true))}>
                <Trash2Icon />
              </RowAction>
            </>
          ) : (
            <RowAction label={t`Wake`} onClick={() => snoozeThread(thread.id, null)}>
              <SunIcon />
            </RowAction>
          )}
        </div>
        {bucket === 'settled' ? (
          <DeleteThreadDialog thread={thread} open={deleting} onOpenChange={setDeleting} />
        ) : null}
      </div>
    </ThreadContextMenu>
  )
})

RailThreadRow.displayName = 'RailThreadRow'

type RowActionProps = { label: string; onClick: () => void; children: React.ReactNode }

const RowAction = ({ label, onClick, children }: RowActionProps) => (
  <IconTooltip label={label}>
    <button type='button' aria-label={label} onClick={onClick} className='icon-action'>
      {children}
    </button>
  </IconTooltip>
)
