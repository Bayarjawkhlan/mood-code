import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { memo } from 'react'
import { Link } from '@tanstack/react-router'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type { SubThread, SubThreadStatus } from '@/features/workspace/types'
import { formatDuration } from '@/features/workspace/utils'
import { useTranslate } from '@/lib/i18n'
import type { AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react'
import { SUB_THREAD_STATUS_LABELS } from '../constants'
import { useRevealAt, useRevealable } from '../reveal'
import { subagentActivity, subagentElapsed, subagentGroupElapsed, subagentSummary, useNow } from '../utils'
import { AgentLogo } from './agent-logo'

// The light value is darkened so the running hue keeps AA contrast on light themes.
const RUNNING_TEXT = 'text-[#2a76c6] dark:text-[#61afef]'

const STATUS_DOTS: Record<SubThreadStatus, string> = {
  running: 'bg-[#2a76c6] dark:bg-[#61afef]',
  done: 'bg-git-added',
  failed: 'bg-destructive',
  stopped: 'bg-muted-foreground/60'
}

const SUMMARY_CLASSES: Record<SubThreadStatus, string | undefined> = {
  running: RUNNING_TEXT,
  done: undefined,
  failed: 'text-destructive',
  stopped: undefined
}

const MAX_AVATARS = 3

type SubagentAvatarProps = { agent: AgentKind; status?: SubThreadStatus }

const SubagentAvatar = ({ agent, status }: SubagentAvatarProps) => (
  <span
    aria-hidden
    className='relative inline-flex size-6 shrink-0 items-center justify-center rounded-full border bg-muted ring-2 ring-background'
  >
    <AgentLogo agent={agent} className='size-3.5' />
    {status ? (
      <span
        className={cn('absolute -top-px -right-px size-2 rounded-full ring-2 ring-background', STATUS_DOTS[status])}
      />
    ) : null}
  </span>
)

type SubagentEntryProps = {
  threadId: string
  agent: AgentKind
  subThread: SubThread
  now: number
  isChildThread: boolean
}

const SubagentEntry = ({ threadId, agent, subThread, now, isChildThread }: SubagentEntryProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  const isRunning = subThread.status === 'running'
  const isFailed = subThread.status === 'failed'
  const elapsed = subagentElapsed(subThread, now)
  const detail = isRunning ? (subagentActivity(subThread) ?? t`Starting…`) : subThread.title
  return (
    <Link
      data-find-id={subThread.id}
      {...(isChildThread
        ? { to: '/threads/$threadId', params: { threadId: subThread.id } }
        : { to: '/threads/$threadId/$subThreadId', params: { threadId, subThreadId: subThread.id } })}
      className='group/entry flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
    >
      <SubagentAvatar agent={agent} status={subThread.status} />
      <span className='flex min-w-0 flex-1 flex-col'>
        <span className='truncate text-sm font-medium'>{subThread.description || subThread.title}</span>
        <span className={cn('truncate text-xs text-muted-foreground', isFailed && 'text-destructive')}>{detail}</span>
      </span>
      <span
        className={cn(
          'hidden shrink-0 text-xs text-muted-foreground @min-[420px]:inline',
          isFailed && 'text-destructive'
        )}
      >
        {translate(SUB_THREAD_STATUS_LABELS[subThread.status])}
      </span>
      {elapsed !== null ? (
        <span className='shrink-0 text-right text-xs text-muted-foreground tabular-nums'>
          {formatDuration(elapsed)}
        </span>
      ) : null}
      <ChevronRightIcon className='size-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover/entry:text-foreground' />
    </Link>
  )
}

type SubagentGroupProps = {
  threadId: string
  agent: AgentKind
  subThreads: Array<SubThread>
  // Set for threads made with thread_create: each has its own agent and page.
  agentOf?: ReadonlyMap<string, AgentKind>
}

const sameMembers = (previous: SubagentGroupProps, next: SubagentGroupProps) =>
  previous.threadId === next.threadId &&
  previous.agent === next.agent &&
  previous.subThreads.length === next.subThreads.length &&
  previous.subThreads.every((sub, index) => sub === next.subThreads[index]) &&
  previous.agentOf === next.agentOf

export const SubagentGroup = memo(({ threadId, agent, subThreads, agentOf }: SubagentGroupProps) => {
  const { t } = useLingui()
  const revealAt = useRevealAt(subThreads.map((sub) => sub.id))

  const [toggled, setToggled] = useRevealable<boolean | null>(null, true, revealAt)

  const isRunning = subThreads.some((sub) => sub.status === 'running')
  const now = useNow(isRunning)

  // Several rows would push the chat away, so only a lone running subagent opens by itself.
  const open = toggled ?? (isRunning && subThreads.length === 1)
  const elapsed = subagentGroupElapsed(subThreads, now)
  const summary = subagentSummary(subThreads)
  const label = agentOf
    ? plural(subThreads.length, { one: '# sub-thread', other: '# sub-threads' })
    : plural(subThreads.length, { one: '# subagent', other: '# subagents' })
  const summaryText = summary.map((part) => part.text).join(', ')
  return (
    <Collapsible open={open} onOpenChange={setToggled}>
      <CollapsibleTrigger
        aria-label={t`${label}: ${summaryText}`}
        className={cn(
          'flex w-full min-w-0 items-center gap-2.5 rounded-md py-1 pr-3 text-left transition-opacity hover:opacity-100 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
          !open && !isRunning && 'opacity-70'
        )}
      >
        <span aria-hidden className='flex shrink-0 items-center -space-x-1.5'>
          {subThreads.slice(0, MAX_AVATARS).map((sub) => (
            <SubagentAvatar key={sub.id} agent={agentOf?.get(sub.id) ?? agent} status={sub.status} />
          ))}
          {subThreads.length > MAX_AVATARS ? (
            <span className='relative inline-flex size-6 items-center justify-center rounded-full border bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-background'>
              +{subThreads.length - MAX_AVATARS}
            </span>
          ) : null}
        </span>
        <span className='flex min-w-0 flex-1 flex-col'>
          <span className='text-sm font-medium'>{label}</span>
          <span className='truncate text-xs text-muted-foreground'>
            {summary.map((part, index) => (
              <span key={part.status}>
                {index > 0 ? ' · ' : null}
                <span className={cn(SUMMARY_CLASSES[part.status])}>{part.text}</span>
              </span>
            ))}
          </span>
        </span>
        {elapsed !== null ? (
          <span className='shrink-0 text-xs text-muted-foreground tabular-nums'>{formatDuration(elapsed)}</span>
        ) : null}
        <ChevronDownIcon
          className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className='mt-1 flex max-h-72 flex-col overflow-y-auto rounded-lg border bg-card/40 p-1'>
          {subThreads.map((sub) => (
            <SubagentEntry
              key={sub.id}
              threadId={threadId}
              agent={agentOf?.get(sub.id) ?? agent}
              subThread={sub}
              now={now}
              isChildThread={agentOf !== undefined}
            />
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}, sameMembers)

SubagentGroup.displayName = 'SubagentGroup'
