import { Link } from '@tanstack/react-router'
import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react'
import { memo, useState } from 'react'

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type { SubSession, SubSessionStatus } from '@/features/workspace/types'
import { formatDuration } from '@/features/workspace/utils'
import type { AgentKind } from '@/lib/ipc'
import { cn } from '@/lib/utils'

import { SUB_SESSION_STATUS_LABELS } from '../constants'
import { subagentActivity, subagentElapsed, subagentGroupElapsed, subagentSummary, useNow } from '../utils'
import { AgentLogo } from './agent-logo'

// The light value is darkened so the running hue keeps AA contrast on light themes.
const RUNNING_TEXT = 'text-[#2a76c6] dark:text-[#61afef]'

const STATUS_DOTS: Record<SubSessionStatus, string> = {
  running: 'bg-[#2a76c6] dark:bg-[#61afef]',
  done: 'bg-git-added',
  failed: 'bg-destructive',
  stopped: 'bg-muted-foreground/60'
}

const SUMMARY_CLASSES: Record<SubSessionStatus, string | undefined> = {
  running: RUNNING_TEXT,
  done: undefined,
  failed: 'text-destructive',
  stopped: undefined
}

const MAX_AVATARS = 3

type SubagentAvatarProps = { agent: AgentKind; status?: SubSessionStatus }

const SubagentAvatar = ({ agent, status }: SubagentAvatarProps) => (
  <span
    aria-hidden
    className="relative inline-flex size-6 shrink-0 items-center justify-center rounded-full border bg-muted ring-2 ring-background"
  >
    <AgentLogo agent={agent} className="size-3.5" />
    {status ? (
      <span
        className={cn('absolute -top-px -right-px size-2 rounded-full ring-2 ring-background', STATUS_DOTS[status])}
      />
    ) : null}
  </span>
)

type SubagentEntryProps = { sessionId: string; agent: AgentKind; subSession: SubSession; now: number }

const SubagentEntry = ({ sessionId, agent, subSession, now }: SubagentEntryProps) => {
  const isRunning = subSession.status === 'running'
  const isFailed = subSession.status === 'failed'
  const elapsed = subagentElapsed(subSession, now)
  const detail = isRunning ? (subagentActivity(subSession) ?? 'Starting…') : subSession.title
  return (
    <Link
      to="/sessions/$sessionId/$subSessionId"
      params={{ sessionId, subSessionId: subSession.id }}
      className="group/entry flex min-w-0 items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
    >
      <SubagentAvatar agent={agent} status={subSession.status} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{subSession.description || subSession.title}</span>
        <span className={cn('truncate text-xs text-muted-foreground', isFailed && 'text-destructive')}>{detail}</span>
      </span>
      <span
        className={cn(
          'hidden shrink-0 text-xs text-muted-foreground @min-[420px]:inline',
          isFailed && 'text-destructive'
        )}
      >
        {SUB_SESSION_STATUS_LABELS[subSession.status]}
      </span>
      {elapsed !== null ? (
        <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
          {formatDuration(elapsed)}
        </span>
      ) : null}
      <ChevronRightIcon
        className="size-3.5 shrink-0 text-muted-foreground/60 transition-colors group-hover/entry:text-foreground"
      />
    </Link>
  )
}

type SubagentGroupProps = { sessionId: string; agent: AgentKind; subSessions: Array<SubSession> }

const sameMembers = (previous: SubagentGroupProps, next: SubagentGroupProps) =>
  previous.sessionId === next.sessionId &&
  previous.agent === next.agent &&
  previous.subSessions.length === next.subSessions.length &&
  previous.subSessions.every((sub, index) => sub === next.subSessions[index])

export const SubagentGroup = memo(({ sessionId, agent, subSessions }: SubagentGroupProps) => {
  const [toggled, setToggled] = useState<boolean | null>(null)

  const isRunning = subSessions.some((sub) => sub.status === 'running')
  const now = useNow(isRunning)

  const open = toggled ?? isRunning
  const elapsed = subagentGroupElapsed(subSessions, now)
  const summary = subagentSummary(subSessions)
  const label = `${subSessions.length} subagents`
  return (
    <Collapsible open={open} onOpenChange={setToggled}>
      <CollapsibleTrigger
        aria-label={`${label}: ${summary.map((part) => part.text).join(', ')}`}
        className={cn(
          'flex w-full min-w-0 items-center gap-2.5 rounded-md py-1 pr-3 text-left transition-opacity hover:opacity-100 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
          !open && !isRunning && 'opacity-70'
        )}
      >
        <span aria-hidden className="flex shrink-0 items-center -space-x-1.5">
          {subSessions.slice(0, MAX_AVATARS).map((sub) => (
            <SubagentAvatar key={sub.id} agent={agent} />
          ))}
          {subSessions.length > MAX_AVATARS ? (
            <span className="relative inline-flex size-6 items-center justify-center rounded-full border bg-muted text-[10px] font-medium text-muted-foreground ring-2 ring-background">
              +{subSessions.length - MAX_AVATARS}
            </span>
          ) : null}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-medium">{label}</span>
          <span className="truncate text-xs text-muted-foreground">
            {summary.map((part, index) => (
              <span key={part.status}>
                {index > 0 ? ' · ' : null}
                <span className={cn(SUMMARY_CLASSES[part.status])}>{part.text}</span>
              </span>
            ))}
          </span>
        </span>
        {elapsed !== null ? (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatDuration(elapsed)}</span>
        ) : null}
        <ChevronDownIcon
          className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-1 flex flex-col rounded-lg border bg-card/40 p-1">
          {subSessions.map((sub) => (
            <SubagentEntry key={sub.id} sessionId={sessionId} agent={agent} subSession={sub} now={now} />
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}, sameMembers)
