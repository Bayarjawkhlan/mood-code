import { GitForkIcon, PencilIcon } from 'lucide-react'
import { memo, type ReactNode, useEffect, useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { MemoryChatLine } from '@/features/memory/components/memory-chat-line'
import { useCapabilities } from '@/features/models/store'
import { PathScopeProvider } from '@/features/response-links/components/path-scope-provider'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { ChatItem, SubSession, UserItem } from '@/features/workspace/types'
import { formatDuration } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { usePendingApprovals } from '../store'
import { answerApproval, filterTranscript, transcriptRows, useSessionField, useSkillNames } from '../utils'
import { ApprovalCard, ChatItemView } from './chat-items'
import { SubSessionCard } from './sub-session-card'
import { SubagentGroup } from './subagent-group'

type ChatTranscriptProps = {
  sessionId: string
  items: Array<ChatItem>
  subSessions: Array<SubSession>
  isRunning: boolean
  onEdit?: (item: UserItem) => void
  onForkFrom?: (itemId: string) => void
}

export const ChatTranscript = ({
  sessionId,
  items,
  subSessions,
  isRunning,
  onEdit,
  onForkFrom
}: ChatTranscriptProps) => {
  const skillNames = useSkillNames(sessionId)
  const agent = useSessionField(sessionId, 'agent')
  const toolCalls = useSettings((state) => state.toolCalls)

  const rows = useMemo(
    () => transcriptRows(filterTranscript(items, toolCalls), subSessions),
    [items, toolCalls, subSessions]
  )
  return (
    <PathScopeProvider sessionId={sessionId}>
      {rows.map((row) => {
        if (row.kind === 'item') {
          return (
            <ChatRow
              key={row.item.id}
              sessionId={sessionId}
              item={row.item}
              skillNames={skillNames}
              subSession={row.subSession}
              editBlocked={row.item.kind === 'user' ? editBlockedReason(row.item, isRunning) : null}
              onEdit={onEdit}
              onForkFrom={onForkFrom}
            />
          )
        }
        const [first] = row.subSessions
        if (row.subSessions.length === 1 || !agent) {
          return first ? <SubSessionCard key={row.id} sessionId={sessionId} subSession={first} /> : null
        }
        return <SubagentGroup key={row.id} sessionId={sessionId} agent={agent} subSessions={row.subSessions} />
      })}
      <PendingApprovals sessionId={sessionId} />
    </PathScopeProvider>
  )
}

type PendingApprovalsProps = { sessionId: string }

const PendingApprovals = ({ sessionId }: PendingApprovalsProps) => {
  const approvals = usePendingApprovals(sessionId)
  const agent = useSessionField(sessionId, 'agent')
  const canAllowForSession = useCapabilities(agent)?.allowForSession === true

  const latest = approvals.at(-1)
  return (
    <>
      {approvals.map((approval) => (
        <ApprovalCard
          key={approval.requestId}
          approval={approval}
          canAllowForSession={canAllowForSession}
          onAnswer={(decision) => answerApproval(sessionId, approval.requestId, decision)}
        />
      ))}
      {/* Always mounted: a live region inserted together with its text is not announced. */}
      <div aria-live="assertive" className="sr-only">
        {latest ? `${latest.tool} needs approval` : ''}
      </div>
    </>
  )
}

const editBlockedReason = (item: UserItem, isRunning: boolean) => {
  if (isRunning) return 'Stop the current turn to edit'
  return item.messageId === null ? 'Sent before editing was supported' : null
}

type ChatRowProps = {
  sessionId: string
  item: ChatItem
  skillNames: ReadonlySet<string>
  subSession: SubSession | undefined
  editBlocked: string | null
  onEdit?: (item: UserItem) => void
  onForkFrom?: (itemId: string) => void
}

// Memoized so a streaming flush re-renders only the row whose item changed; callers must pass stable handlers.
const ChatRow = memo(({ sessionId, item, skillNames, subSession, editBlocked, onEdit, onForkFrom }: ChatRowProps) => {
  switch (item.kind) {
    case 'subSession':
      return subSession ? <SubSessionCard sessionId={sessionId} subSession={subSession} /> : null
    case 'user':
      return (
        <MessageActions align="end">
          <ChatItemView item={item} skillNames={skillNames} />
          {onEdit ? (
            <ActionButton label="Edit from here" blocked={editBlocked} onClick={() => onEdit(item)}>
              <PencilIcon />
            </ActionButton>
          ) : null}
          {onForkFrom ? (
            <ActionButton
              label="Fork from here"
              blocked={item.messageId === null ? 'Sent before forking was supported' : null}
              onClick={() => onForkFrom(item.id)}
            >
              <GitForkIcon />
            </ActionButton>
          ) : null}
        </MessageActions>
      )
    case 'assistant':
      return onForkFrom ? (
        <MessageActions align="start">
          <ChatItemView item={item} />
          <ActionButton label="Fork from here" blocked={null} onClick={() => onForkFrom(item.id)}>
            <GitForkIcon />
          </ActionButton>
        </MessageActions>
      ) : (
        <ChatItemView item={item} />
      )
    case 'tool':
    case 'notice':
      return <ChatItemView item={item} />
    case 'memory':
      return <MemoryChatLine sessionId={sessionId} item={item} />
  }
})

type MessageActionsProps = { align: 'start' | 'end'; children: [ReactNode, ...Array<ReactNode>] }

const MessageActions = ({ align, children: [message, ...actions] }: MessageActionsProps) => (
  <div className={cn('group/message flex flex-col gap-0.5', align === 'end' ? 'items-end' : 'items-stretch')}>
    {message}
    <div
      className={cn(
        'flex h-6 items-center gap-0.5 opacity-0 transition-opacity group-focus-within/message:opacity-100 group-hover/message:opacity-100',
        align === 'end' ? 'justify-end' : 'justify-start'
      )}
    >
      {actions}
    </div>
  </div>
)

type ActionButtonProps = { label: string; blocked: string | null; onClick: () => void; children: ReactNode }

const ActionButton = ({ label, blocked, onClick, children }: ActionButtonProps) => (
  <IconTooltip label={blocked ?? label} side="top">
    <span className="inline-flex">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        disabled={blocked !== null}
        onClick={onClick}
        className="text-muted-foreground hover:text-foreground"
      >
        {children}
      </Button>
    </span>
  </IconTooltip>
)

type WorkingIndicatorProps = { startedAt: number }

export const WorkingIndicator = ({ startedAt }: WorkingIndicatorProps) => {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
      <Spinner className="size-3" />
      <span className="tabular-nums">Working · {formatDuration(now - startedAt)}</span>
    </div>
  )
}
