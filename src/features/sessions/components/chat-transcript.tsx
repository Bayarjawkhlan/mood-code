import { GitForkIcon, PencilIcon } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { ChatItem, SubSession, UserItem } from '@/features/workspace/types'
import { formatDuration } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'

import { ChatItemView } from './chat-items'
import { SubSessionCard } from './sub-session-card'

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
}: ChatTranscriptProps) => (
  <>
    {items.map((item) => {
      switch (item.kind) {
        case 'subSession': {
          const subSession = subSessions.find((candidate) => candidate.id === item.subSessionId)
          return subSession ? <SubSessionCard key={item.id} sessionId={sessionId} subSession={subSession} /> : null
        }
        case 'user': {
          const editBlocked = isRunning
            ? 'Stop the current turn to edit'
            : item.messageId === null
              ? 'Sent before editing was supported'
              : null
          return (
            <MessageActions key={item.id} align="end">
              <ChatItemView item={item} />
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
        }
        case 'assistant':
          return onForkFrom ? (
            <MessageActions key={item.id} align="start">
              <ChatItemView item={item} />
              <ActionButton label="Fork from here" blocked={null} onClick={() => onForkFrom(item.id)}>
                <GitForkIcon />
              </ActionButton>
            </MessageActions>
          ) : (
            <ChatItemView key={item.id} item={item} />
          )
        case 'tool':
        case 'notice':
          return <ChatItemView key={item.id} item={item} />
      }
    })}
  </>
)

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
  <Tooltip>
    <TooltipTrigger asChild>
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
    </TooltipTrigger>
    <TooltipContent>{blocked ?? label}</TooltipContent>
  </Tooltip>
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
