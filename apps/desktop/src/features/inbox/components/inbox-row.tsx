import { Trans, useLingui } from '@lingui/react/macro'
import { memo, useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useEnvironments } from '@/features/environments/store'
import { withEnvironment } from '@/features/environments/utils'
import { useSchedules } from '@/features/schedules/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { SnoozeDropdownItems } from '@/features/sidebar/components/snooze-menu-items'
import { ThreadContextMenu } from '@/features/sidebar/components/thread-context-menu'
import { usePendingApprovals } from '@/features/threads/store'
import type { PendingApproval } from '@/features/threads/types'
import { answerApproval } from '@/features/threads/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import { formatDuration, lastActivityAt, setThreadUnread, settleThread } from '@/features/workspace/utils'
import { timeAgo, useDateFormat } from '@/lib/dates'
import type { ApprovalDecision } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import {
  AlarmClockIcon,
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ClockIcon,
  MailIcon,
  MailOpenIcon,
  MessageCircleQuestionMarkIcon,
  ShieldQuestionIcon
} from 'lucide-react'
import { replyLine } from '../sections'
import type { InboxEntry, InboxReason } from '../types'
import { reasonLabel } from '../utils'

type InboxRowProps = { entry: InboxEntry; now: number }

export const InboxRow = memo(({ entry, now }: InboxRowProps) => {
  const { t } = useLingui()
  const { thread, reason } = entry
  const scheduleId = thread.schedule?.role === 'run' ? thread.schedule.scheduleId : null

  const project = useWorkspace((state) => state.projects.find((item) => item.id === thread.projectId) ?? null)
  const scheduleName = useSchedules((state) =>
    scheduleId === null ? null : (state.schedules.find((schedule) => schedule.id === scheduleId)?.name ?? null)
  )
  const environments = useEnvironments((state) => state.environments)
  const approvals = usePendingApprovals(thread.id)
  useDateFormat()

  const projectName =
    scheduleId === null
      ? withEnvironment(project?.name ?? t`No project`, thread.environmentId, environments)
      : (scheduleName ?? t`Deleted schedule`)
  const approval = reason === 'approval' ? approvals[0] : undefined
  const reply = replyLine(thread.items)
  const status = reasonLabel(reason)
  const title = thread.title
  return (
    <li>
      <ThreadContextMenu thread={thread}>
        <div className='group/row relative flex flex-col gap-1 rounded-lg border bg-card px-3 py-2.5 hover:bg-accent/40 has-data-[state=open]:bg-accent/40'>
          <Link
            to='/threads/$threadId'
            params={{ threadId: thread.id }}
            aria-label={t`${title}, ${projectName}, ${status}`}
            className='absolute inset-0 rounded-lg focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
          />
          <div className='pointer-events-none flex h-4.5 items-center gap-1.5 text-xs text-muted-foreground'>
            {scheduleId === null ? (
              <ProjectAvatar project={project} size='sm' />
            ) : (
              <ClockIcon role='img' aria-label={t`Schedule run`} className='size-3.5 shrink-0' />
            )}
            <span className='min-w-0 truncate'>{projectName}</span>
            <span aria-hidden className='text-muted-foreground/50'>
              ·
            </span>
            <ReasonBadge reason={reason} />
            <span className='ml-auto shrink-0 tabular-nums'>
              {thread.turnStartedAt !== null ? (
                <Elapsed startedAt={thread.turnStartedAt} />
              ) : (
                timeAgo(lastActivityAt(thread), now)
              )}
            </span>
          </div>
          <div className='pointer-events-none flex items-center gap-1.5 text-sm leading-5'>
            {thread.unread ? (
              <span role='img' aria-label={t`Unread result`} className='size-1.5 shrink-0 rounded-full bg-[#61afef]' />
            ) : null}
            <span className={cn('min-w-0 truncate', thread.unread && 'font-medium')}>{title}</span>
          </div>
          {approval ? (
            <ApprovalLine key={approval.requestId} threadId={thread.id} approval={approval} />
          ) : reply ? (
            <p className='pointer-events-none truncate text-[13px] text-muted-foreground'>{reply}</p>
          ) : null}
          <RowActions threadId={thread.id} unread={thread.unread} settled={thread.settledAt !== null} />
        </div>
      </ThreadContextMenu>
    </li>
  )
})

InboxRow.displayName = 'InboxRow'

type ReasonBadgeProps = { reason: InboxReason }

const ReasonBadge = ({ reason }: ReasonBadgeProps) => {
  const label = reasonLabel(reason)
  switch (reason) {
    case 'approval':
      return (
        <span className='flex shrink-0 items-center gap-1 font-medium text-foreground'>
          <ShieldQuestionIcon className='size-3' />
          {label}
        </span>
      )
    case 'question':
      return (
        <span className='flex shrink-0 items-center gap-1 font-medium text-foreground'>
          <MessageCircleQuestionMarkIcon className='size-3' />
          {label}
        </span>
      )
    case 'failed':
      return (
        <span className='flex shrink-0 items-center gap-1 font-medium text-git-deleted'>
          <CircleAlertIcon className='size-3' />
          {label}
        </span>
      )
    case 'running':
      return (
        <span className='flex shrink-0 items-center gap-1 text-foreground'>
          <span className='size-1.5 animate-pulse rounded-full bg-[#61afef]' />
          {label}
        </span>
      )
    case 'done':
      return (
        <span className='flex shrink-0 items-center gap-1'>
          <CircleCheckIcon className='size-3' />
          {label}
        </span>
      )
  }
}

type ElapsedProps = { startedAt: number }

const Elapsed = ({ startedAt }: ElapsedProps) => {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  return formatDuration(now - startedAt)
}

type ApprovalLineProps = { threadId: string; approval: PendingApproval }

const ApprovalLine = ({ threadId, approval }: ApprovalLineProps) => {
  const [answering, setAnswering] = useState<ApprovalDecision | null>(null)

  // The row stays disabled after an answer: it moves once the CLI reports the request resolved.
  const handleAnswer = (decision: ApprovalDecision) => {
    if (answering) return
    setAnswering(decision)
    void answerApproval(threadId, approval.requestId, decision)
  }

  const tool = approval.tool
  const detail = approval.detail.split('\n')[0]?.trim() ?? ''
  return (
    <div className='relative flex min-w-0 items-center gap-2'>
      <span className='shrink-0 text-[13px]'>
        <Trans>Allow {tool}?</Trans>
      </span>
      {detail ? (
        <code className='min-w-0 flex-1 truncate rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground'>
          {detail}
        </code>
      ) : (
        <span className='flex-1' />
      )}
      <Button size='xs' disabled={answering !== null} onClick={() => handleAnswer('once')}>
        <Trans>Allow once</Trans>
      </Button>
      <Button size='xs' variant='secondary' disabled={answering !== null} onClick={() => handleAnswer('deny')}>
        <Trans>Deny</Trans>
      </Button>
    </div>
  )
}

type RowActionsProps = { threadId: string; unread: boolean; settled: boolean }

const RowActions = ({ threadId, unread, settled }: RowActionsProps) => {
  const { t } = useLingui()

  return (
    <div className='absolute top-2 right-2 hidden items-center gap-0.5 rounded-md bg-card group-focus-within/row:flex group-hover/row:flex group-has-data-[state=open]/row:flex'>
      <IconTooltip label={unread ? t`Mark as read` : t`Mark as unread`}>
        <button
          type='button'
          aria-label={unread ? t`Mark as read` : t`Mark as unread`}
          onClick={() => setThreadUnread(threadId, !unread)}
          className='icon-action'
        >
          {unread ? <MailOpenIcon /> : <MailIcon />}
        </button>
      </IconTooltip>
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
            <SnoozeDropdownItems threadId={threadId} />
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {settled ? null : (
        <IconTooltip label={t`Settle`}>
          <button
            type='button'
            aria-label={t`Settle`}
            onClick={() => settleThread(threadId, true)}
            className='icon-action'
          >
            <CheckIcon />
          </button>
        </IconTooltip>
      )}
    </div>
  )
}
