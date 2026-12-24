import { Trans, useLingui } from '@lingui/react/macro'
import { memo, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { StatusRing } from '@/components/status-ring'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { BotAvatar } from '@/features/bots/components/bot-avatar'
import { faceOf } from '@/features/bots/faces'
import { useBots } from '@/features/bots/store'
import { useEnvironments } from '@/features/environments/store'
import { withEnvironment } from '@/features/environments/utils'
import { reasonLabel as jobReasonLabel } from '@/features/jobs/labels'
import { useJobs } from '@/features/jobs/store'
import { PROVIDERS } from '@/features/models/constants'
import { useCapabilities } from '@/features/models/store'
import { useSchedules } from '@/features/schedules/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { SnoozeDropdownItems } from '@/features/sidebar/components/snooze-menu-items'
import { ThreadContextMenu } from '@/features/sidebar/components/thread-context-menu'
import { threadRingState } from '@/features/sidebar/utils'
import { usePendingApprovals, usePendingQuestions } from '@/features/threads/store'
import { callInfo, formatTimer, lineTotals, liveSummary } from '@/features/threads/tool-runs'
import type { PendingApproval, PendingQuestion } from '@/features/threads/types'
import { answerApproval, answerQuestion } from '@/features/threads/utils'
import { ProjectAvatar } from '@/features/workspace/components/project-avatar'
import { useWorkspace } from '@/features/workspace/store'
import type { Thread } from '@/features/workspace/types'
import { formatDuration, lastActivityAt, setThreadUnread, settleThread } from '@/features/workspace/utils'
import { shownWorktree } from '@/features/worktrees/targets'
import { timeAgo, useDateFormat } from '@/lib/dates'
import type { ApprovalDecision } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { AlarmClockIcon, CheckIcon, ClockIcon, MailIcon, MailOpenIcon } from 'lucide-react'
import { QUICK_ANSWER_MAX_OPTIONS } from '../constants'
import { lastTurnTools, replyLine, runningTool, turnCount } from '../sections'
import type { InboxEntry } from '../types'
import { approvalVerb, reasonLabel } from '../utils'

type InboxRowProps = {
  entry: InboxEntry
  now: number
  isSelected: boolean
  onSelect: (threadId: string) => void
  onOpen: (threadId: string) => void
}

export const InboxRow = memo(({ entry, now, isSelected, onSelect, onOpen }: InboxRowProps) => {
  const { t } = useLingui()
  const { thread, reason } = entry
  const scheduleId = thread.schedule?.role === 'run' ? thread.schedule.scheduleId : null

  const project = useWorkspace(
    (state) => state.projects.find((item) => item.id === (thread.asks?.projectId ?? thread.projectId)) ?? null
  )
  const parentTitle = useWorkspace((state) =>
    thread.parent ? (state.threads.find((item) => item.id === thread.parent?.threadId)?.title ?? null) : null
  )
  const scheduleName = useSchedules((state) =>
    scheduleId === null ? null : (state.schedules.find((schedule) => schedule.id === scheduleId)?.name ?? null)
  )
  const bot = useBots((state) => state.bots.find((candidate) => candidate.id === thread.bot?.botId))
  const environments = useEnvironments((state) => state.environments)
  const approvals = usePendingApprovals(thread.id)
  const questions = usePendingQuestions(thread.id)
  useDateFormat()

  const botName = bot?.name ?? null
  const projectName =
    scheduleId !== null
      ? (scheduleName ?? t`Deleted automation`)
      : thread.bot?.role === 'chat'
        ? (botName ?? t`Deleted bot`)
        : withEnvironment(project?.name ?? t`No project`, thread.environmentId, environments)
  const approval = reason === 'approval' ? approvals[0] : undefined
  const question = reason === 'question' ? questions[0] : undefined
  const ring = threadRingState(thread, reason === 'approval' || reason === 'question')
  const agent = PROVIDERS.find((provider) => provider.id === thread.agent)?.label ?? thread.agent
  const branch = shownWorktree(thread)?.branch
  const status = reasonLabel(reason)
  const title = thread.title
  return (
    <li>
      <ThreadContextMenu thread={thread}>
        <div
          data-selected={isSelected || undefined}
          className='group/row relative flex gap-3 border-b border-line px-7 py-3.5 hover:bg-raise/50 has-data-[state=open]:bg-raise/50 data-selected:bg-raise'
        >
          <button
            type='button'
            data-inbox-row={thread.id}
            aria-label={t`${title}, ${projectName}, ${status}`}
            aria-current={isSelected || undefined}
            onClick={() => onSelect(thread.id)}
            onDoubleClick={() => onOpen(thread.id)}
            className='absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset'
          />
          <span className='pointer-events-none mt-0.5'>
            <StatusRing state={ring} className='size-3.5' />
          </span>
          <div className='pointer-events-none flex min-w-0 flex-1 flex-col gap-1'>
            <div className='flex h-4.5 items-center gap-1.5 text-[12.5px] text-muted-foreground'>
              {thread.bot?.role === 'chat' ? (
                bot ? (
                  <BotAvatar face={faceOf(bot)} />
                ) : null
              ) : scheduleId === null ? (
                <ProjectAvatar project={project} size='sm' />
              ) : (
                <ClockIcon role='img' aria-label={t`Automation run`} className='size-3.5 shrink-0' />
              )}
              <span className='min-w-0 truncate text-fg2'>{projectName}</span>
              <Dot />
              <span className='shrink-0 font-mono text-[11.5px]'>
                {thread.bot?.role === 'worker' && botName !== null ? (
                  <Trans>worker of {botName}</Trans>
                ) : thread.parent ? (
                  <Trans>sub-thread</Trans>
                ) : (
                  agent
                )}
              </span>
              {branch ? (
                <>
                  <Dot />
                  <span className='min-w-0 truncate font-mono text-[11.5px]'>{branch}</span>
                </>
              ) : null}
              <span className='ml-auto shrink-0 font-mono text-[11.5px] tabular-nums'>
                {timeAgo(lastActivityAt(thread), now)}
              </span>
            </div>
            <span className={cn('min-w-0 truncate text-[14.5px] leading-6', thread.unread && 'font-medium')}>
              {title}
            </span>
            {approval ? (
              <ApprovalLine key={approval.requestId} thread={thread} approval={approval} onOpen={onOpen} />
            ) : question ? (
              <QuestionLine key={question.requestId} threadId={thread.id} pending={question} onOpen={onOpen} />
            ) : reason === 'job' ? (
              <JobLine threadId={thread.id} now={now} />
            ) : reason === 'running' ? (
              <WorkingLine thread={thread} parentTitle={parentTitle} />
            ) : (
              <FinishedLine thread={thread} isFailed={reason === 'failed'} />
            )}
          </div>
          <RowActions threadId={thread.id} unread={thread.unread} settled={thread.settledAt !== null} />
        </div>
      </ThreadContextMenu>
    </li>
  )
})

InboxRow.displayName = 'InboxRow'

const Dot = () => (
  <span aria-hidden className='text-muted-foreground/50'>
    ·
  </span>
)

const Kind = ({ children, tone }: { children: ReactNode; tone: 'warn' | 'bad' }) => (
  <span className={cn('shrink-0 label', tone === 'warn' ? 'text-warn' : 'text-bad')}>{children}</span>
)

type ApprovalLineProps = { thread: Thread; approval: PendingApproval; onOpen: (threadId: string) => void }

const ApprovalLine = ({ thread, approval, onOpen }: ApprovalLineProps) => {
  const canAllowForThread = useCapabilities(thread.agent)?.allowForSession === true

  const [answering, setAnswering] = useState<ApprovalDecision | null>(null)

  // The row stays disabled after an answer: it moves once the CLI reports the request resolved.
  const handleAnswer = (decision: ApprovalDecision) => {
    if (answering) return
    setAnswering(decision)
    void answerApproval(thread.id, approval.requestId, decision)
  }

  const verb = approvalVerb(approval.kind, approval.tool)
  const detail = approval.detail.split('\n')[0]?.trim() ?? ''
  return (
    <>
      <div className='flex min-w-0 items-center gap-2 text-[13px]'>
        <Kind tone='warn'>
          <Trans>Approval</Trans>
        </Kind>
        <span className='shrink-0'>{verb}</span>
        {detail ? (
          <code className='min-w-0 truncate rounded-[3px] bg-raise px-1.5 py-0.5 font-mono text-[11.5px] text-fg2'>
            {detail}
          </code>
        ) : null}
      </div>
      <div className='pointer-events-auto relative mt-1 flex items-center gap-1.5'>
        <Button size='sm' disabled={answering !== null} onClick={() => handleAnswer('once')}>
          <Trans>Allow once</Trans>
        </Button>
        {canAllowForThread ? (
          <Button size='sm' variant='outline' disabled={answering !== null} onClick={() => handleAnswer('session')}>
            <Trans>Allow for this thread</Trans>
          </Button>
        ) : null}
        <Button size='sm' variant='ghost' disabled={answering !== null} onClick={() => handleAnswer('deny')}>
          <Trans>Deny</Trans>
        </Button>
        <Button size='sm' variant='ghost' className='text-muted-foreground' onClick={() => onOpen(thread.id)}>
          <Trans>Open thread</Trans>
        </Button>
      </div>
    </>
  )
}

type QuestionLineProps = { threadId: string; pending: PendingQuestion; onOpen: (threadId: string) => void }

const QuestionLine = ({ threadId, pending, onOpen }: QuestionLineProps) => {
  const [isSending, setIsSending] = useState(false)

  const handleAnswer = (label: string) => {
    if (isSending) return
    setIsSending(true)
    void answerQuestion(threadId, pending.requestId, [label])
  }

  const [first] = pending.questions
  const canAnswerHere =
    pending.questions.length === 1 &&
    first !== undefined &&
    !first.multiSelect &&
    first.options.length > 0 &&
    first.options.length <= QUICK_ANSWER_MAX_OPTIONS
  const extra = pending.questions.length - 1
  return (
    <>
      <div className='flex min-w-0 items-center gap-2 text-[13px]'>
        <Kind tone='warn'>
          <Trans>Question</Trans>
        </Kind>
        <span className='min-w-0 truncate'>{first?.question}</span>
        {extra > 0 ? (
          <span className='shrink-0 font-mono text-[11.5px] text-muted-foreground'>
            <Trans>+{extra} more</Trans>
          </span>
        ) : null}
      </div>
      <div className='pointer-events-auto relative mt-1 flex flex-wrap items-center gap-1.5'>
        {canAnswerHere
          ? first.options.map((option) => (
              <Button
                key={option.label}
                size='sm'
                variant='outline'
                title={option.description || undefined}
                disabled={isSending}
                onClick={() => handleAnswer(option.label)}
              >
                {option.label}
              </Button>
            ))
          : null}
        <Button size='sm' variant='ghost' className='text-muted-foreground' onClick={() => onOpen(threadId)}>
          <Trans>Answer in thread</Trans>
        </Button>
      </div>
    </>
  )
}

const RunningCall = ({ thread }: { thread: Thread }) => {
  const tool = runningTool(thread.items)
  if (!tool) return <span className='min-w-0 truncate'>{liveSummary(lastTurnTools(thread.items))}</span>
  const call = callInfo(tool)
  const target = call.target || call.title
  switch (call.kind) {
    case 'command':
      return (
        <span className='min-w-0 truncate'>
          <Trans>
            Running <span className='text-foreground'>{target}</span>
          </Trans>
        </span>
      )
    case 'edit':
      return (
        <span className='min-w-0 truncate'>
          <Trans>
            Editing <span className='text-foreground'>{target}</span>
          </Trans>
        </span>
      )
    case 'read':
    case 'search':
    case 'web':
    case 'task':
    case 'mcp':
    case 'other':
      return <span className='min-w-0 truncate'>{liveSummary([tool])}</span>
  }
}

const Elapsed = ({ startedAt }: { startedAt: number }) => {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  return formatTimer(now - startedAt)
}

type WorkingLineProps = { thread: Thread; parentTitle: string | null }

const WorkingLine = ({ thread, parentTitle }: WorkingLineProps) => {
  const turn = turnCount(thread.items)
  return (
    <div className='flex min-w-0 items-center gap-2 font-mono text-[12px] text-signal'>
      <RunningCall thread={thread} />
      {thread.turnStartedAt === null ? null : (
        <span className='shrink-0 tabular-nums'>
          <Elapsed startedAt={thread.turnStartedAt} />
        </span>
      )}
      {parentTitle !== null ? (
        <span className='min-w-0 truncate text-muted-foreground'>
          <Trans>from {parentTitle}</Trans>
        </span>
      ) : turn > 0 ? (
        <span className='shrink-0 text-muted-foreground'>
          <Trans>turn {turn}</Trans>
        </span>
      ) : null}
    </div>
  )
}

type FinishedLineProps = { thread: Thread; isFailed: boolean }

const JobLine = ({ threadId, now }: { threadId: string; now: number }) => {
  const job = useJobs((state) => state.jobs.find((candidate) => candidate.threadId === threadId))
  const reason = useJobs((state) => (job ? state.views.get(job.id)?.reason : null))

  return (
    <div className='flex min-w-0 items-center gap-2 text-[13px] text-fg2'>
      <Kind tone='warn'>
        <Trans>Job</Trans>
      </Kind>
      {reason ? <span className='min-w-0 truncate'>{jobReasonLabel(reason, now)}</span> : null}
    </div>
  )
}

const FinishedLine = ({ thread, isFailed }: FinishedLineProps) => {
  const reply = replyLine(thread.items)
  const totals = lineTotals(lastTurnTools(thread.items))
  const duration = thread.lastTurnDurationMs === null ? null : formatDuration(thread.lastTurnDurationMs)
  return (
    <>
      <div className='flex min-w-0 items-center gap-2 text-[13px] text-fg2'>
        {isFailed ? (
          <Kind tone='bad'>
            <Trans>Failed</Trans>
          </Kind>
        ) : null}
        {reply ? <span className='min-w-0 truncate'>{reply}</span> : null}
      </div>
      {duration !== null || totals !== null ? (
        <div className='flex items-center gap-2 font-mono text-[11.5px] text-muted-foreground'>
          {duration !== null ? (
            <span>
              <Trans>Worked {duration}</Trans>
            </span>
          ) : null}
          {totals ? (
            <>
              <span className='text-ok'>+{totals.added}</span>
              <span className='text-bad'>−{totals.removed}</span>
            </>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

type RowActionsProps = { threadId: string; unread: boolean; settled: boolean }

const RowActions = ({ threadId, unread, settled }: RowActionsProps) => {
  const { t } = useLingui()

  return (
    <div className='absolute top-2.5 right-5 hidden items-center gap-0.5 rounded-[3px] border border-line bg-panel p-0.5 group-focus-within/row:flex group-hover/row:flex group-has-data-[state=open]/row:flex'>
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
