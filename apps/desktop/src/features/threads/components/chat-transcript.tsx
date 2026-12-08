import { Trans, useLingui } from '@lingui/react/macro'
import { memo, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ComputeNotice } from '@/features/environments/components/compute-notice'
import { MemoryChatLine } from '@/features/memory/components/memory-chat-line'
import { PrCards } from '@/features/pull-requests/components/pr-card'
import { PathScopeProvider } from '@/features/response-links/components/path-scope-provider'
import { useSettings } from '@/features/settings/store'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import type { ChatItem, LinkedPullRequest, SubThread, UserItem } from '@/features/workspace/types'
import { formatDuration } from '@/features/workspace/utils'
import { cn } from '@/lib/utils'
import { GitForkIcon, PencilIcon } from 'lucide-react'
import { filterTranscript, transcriptRows, useSkillNames, useThreadField } from '../utils'
import { ChatItemView } from './chat-items'
import { SubThreadCard } from './sub-thread-card'
import { SubagentGroup } from './subagent-group'

type ChatTranscriptProps = {
  threadId: string
  items: Array<ChatItem>
  subThreads: Array<SubThread>
  isRunning: boolean
  onEdit?: (item: UserItem) => void
  onForkFrom?: (itemId: string) => void
}

export const ChatTranscript = ({ threadId, items, subThreads, isRunning, onEdit, onForkFrom }: ChatTranscriptProps) => {
  const { t } = useLingui()

  const skillNames = useSkillNames(threadId)
  const agent = useThreadField(threadId, 'agent')
  const toolCalls = useSettings((state) => state.toolCalls)
  const pullRequests = useThreadField(threadId, 'pullRequests')
  const isGithubOn = useSettings((state) => state.scmProviders.includes('github'))

  const rows = useMemo(
    () => transcriptRows(filterTranscript(items, toolCalls), subThreads),
    [items, toolCalls, subThreads]
  )
  const cardsByItem = useMemo(() => {
    const byItem = new Map<string, Array<LinkedPullRequest>>()
    if (!isGithubOn) return byItem
    for (const pullRequest of pullRequests ?? []) {
      if (pullRequest.itemId === null) continue
      byItem.set(pullRequest.itemId, [...(byItem.get(pullRequest.itemId) ?? []), pullRequest])
    }
    return byItem
  }, [pullRequests, isGithubOn])
  const editBlockedReason = (item: UserItem) => {
    if (isRunning) return t`Stop the current turn to edit`
    return item.messageId === null ? t`Sent before editing was supported` : null
  }
  return (
    <PathScopeProvider threadId={threadId}>
      {rows.map((row) => {
        if (row.kind === 'item') {
          return (
            <ChatRow
              key={row.item.id}
              threadId={threadId}
              item={row.item}
              skillNames={skillNames}
              subThread={row.subThread}
              pullRequests={cardsByItem.get(row.item.id)}
              editBlocked={row.item.kind === 'user' ? editBlockedReason(row.item) : null}
              onEdit={onEdit}
              onForkFrom={onForkFrom}
            />
          )
        }
        const [first] = row.subThreads
        if (row.subThreads.length === 1 || !agent) {
          return first ? <SubThreadCard key={row.id} threadId={threadId} subThread={first} /> : null
        }
        return <SubagentGroup key={row.id} threadId={threadId} agent={agent} subThreads={row.subThreads} />
      })}
    </PathScopeProvider>
  )
}

type ChatRowProps = {
  threadId: string
  item: ChatItem
  skillNames: ReadonlySet<string>
  subThread: SubThread | undefined
  // Linked pull requests whose card sits under this item.
  pullRequests: ReadonlyArray<LinkedPullRequest> | undefined
  editBlocked: string | null
  onEdit?: (item: UserItem) => void
  onForkFrom?: (itemId: string) => void
}

// Memoized so a streaming flush re-renders only the row whose item changed; callers must pass stable handlers.
const ChatRow = memo((props: ChatRowProps) => {
  const { pullRequests } = props
  const row = <ChatRowItem {...props} />
  if (!pullRequests) return row
  return (
    <>
      {row}
      <PrCards pullRequests={pullRequests} />
    </>
  )
})

ChatRow.displayName = 'ChatRow'

const ChatRowItem = ({ threadId, item, skillNames, subThread, editBlocked, onEdit, onForkFrom }: ChatRowProps) => {
  const { t } = useLingui()

  switch (item.kind) {
    case 'subThread':
      return subThread ? <SubThreadCard threadId={threadId} subThread={subThread} /> : null
    case 'user':
      return (
        <MessageActions align='end'>
          <ChatItemView item={item} skillNames={skillNames} />
          {onEdit ? (
            <ActionButton label={t`Edit from here`} blocked={editBlocked} onClick={() => onEdit(item)}>
              <PencilIcon />
            </ActionButton>
          ) : null}
          {onForkFrom ? (
            <ActionButton
              label={t`Fork from here`}
              blocked={item.messageId === null ? t`Sent before forking was supported` : null}
              onClick={() => onForkFrom(item.id)}
            >
              <GitForkIcon />
            </ActionButton>
          ) : null}
        </MessageActions>
      )
    case 'assistant':
      return onForkFrom ? (
        <MessageActions align='start'>
          <ChatItemView item={item} />
          <ActionButton label={t`Fork from here`} blocked={null} onClick={() => onForkFrom(item.id)}>
            <GitForkIcon />
          </ActionButton>
        </MessageActions>
      ) : (
        <ChatItemView item={item} />
      )
    case 'notice':
      return item.action || item.conflicts ? (
        <ComputeNotice threadId={threadId} item={item} />
      ) : (
        <ChatItemView item={item} />
      )
    case 'tool':
    case 'questions':
      return <ChatItemView item={item} />
    case 'memory':
      return <MemoryChatLine threadId={threadId} item={item} />
  }
}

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
  <IconTooltip label={blocked ?? label} side='top'>
    <span className='inline-flex'>
      <Button
        type='button'
        variant='ghost'
        size='icon-xs'
        aria-label={label}
        disabled={blocked !== null}
        onClick={onClick}
        className='text-muted-foreground hover:text-foreground'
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

  const duration = formatDuration(now - startedAt)
  return (
    <div className='flex items-center gap-2 text-xs text-muted-foreground' role='status'>
      <Spinner className='size-3' />
      <span className='tabular-nums'>
        <Trans>Working · {duration}</Trans>
      </span>
    </div>
  )
}
